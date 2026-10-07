import assert from 'node:assert/strict';

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const kinds = Object.freeze({
  quote: { table: 'sales_quote', lines: 'sales_quote_line', parent: 'quote_id', type: 'salesQuote', prefix: 'XSBJ' },
  order: { table: 'sales_order', lines: 'sales_order_line', parent: 'order_id', type: 'salesOrder', prefix: 'XSDD' },
  notice: { table: 'delivery_notice', lines: 'delivery_notice_line', parent: 'bill_id', type: 'deliveryNotice', prefix: 'FHTZD' }
});
const literal = value => `'${String(value).replaceAll("'", "''")}'`;
const json = value => `${literal(JSON.stringify(value))}::jsonb`;
const identifier = value => { assert.match(value, /^[a-z][a-z0-9_]{0,62}$/); return `"${value}"`; };
const inValues = values => values.length ? `IN (${values.map(literal).join(',')})` : 'IN (SELECT NULL::text WHERE FALSE)';
const rowsSql = (table, predicate) => `(SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)::text),'[]'::jsonb) FROM public.${identifier(table)} r WHERE ${predicate})`;
const digestSql = (table, predicate) => `(SELECT jsonb_build_object('count',count(*),'sha256',encode(public.digest(COALESCE(string_agg(to_jsonb(r)::text,E'\n' ORDER BY to_jsonb(r)::text),''),'sha256'),'hex')) FROM public.${identifier(table)} r WHERE ${predicate})`;

// Select the intended request, then let the caller assert status and identities.
// Filtering success or a desired row here would conceal a real regression.
export function matchesA112ListResponse(candidate, listKey, expected = null) {
  if (candidate.request().method() !== 'GET') return false;
  const url = new URL(candidate.url());
  return ['http://127.0.0.1:5173','http://127.0.0.1:8080'].includes(url.origin)
    && url.pathname === `/api/lists/${listKey}`
    && (!expected || Object.entries(expected).every(([key, value]) => url.searchParams.get(key) === value));
}

export function assertA112MutationIntent({ pathname, method, body, intentIndex, state }) {
  assert.equal(method,'POST'); const intent=state.intents[intentIndex];
  assert(intent?.state==='INTENT' && !state.unknown && !state.commitAttempted && !state.cleaned);
  const family = kind => kind==='quote' ? 'sales-quotes' : kind==='order' ? 'sales-orders' : 'delivery-notices';
  if (intent.action==='CREATE') {
    assert.equal(pathname,`/api/${family(intent.kind)}/draft`); assert.deepEqual(body,intent.body);
  } else {
    assert.equal(intent.action,'AUDIT'); const doc=state.documents.find(row=>row.id===intent.documentId);
    assert(doc && doc.kind!=='quote' && !doc.audited); assert.equal(body,undefined);
    assert.equal(pathname,`/api/${family(doc.kind)}/${doc.billNo}/audit`);
  }
}

export function createA112OperationTracker() {
  const pending = new Set(); let rejected = 0;
  function observe(operation) {
    const original = Promise.resolve(operation); pending.add(original);
    original.then(() => pending.delete(original), () => { rejected += 1; pending.delete(original); });
    return original;
  }
  async function bounded(operation, milliseconds = 10000) {
    const original = observe(operation); let timer;
    try { return await Promise.race([original, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('A112 observation deadline exceeded; original operation retained')), milliseconds);
    })]); } finally { clearTimeout(timer); }
  }
  async function drain(milliseconds = 10000) {
    const deadline = Date.now() + milliseconds;
    while (pending.size) {
      const remaining = deadline - Date.now();
      assert(remaining > 0, 'A112 original operations remain pending');
      await bounded(Promise.allSettled([...pending]), remaining);
    }
    return { pending: pending.size, rejected };
  }
  return { observe, bounded, drain, state: () => ({ pending: pending.size, rejected }) };
}

export function createA112RequestLifecycle({ operations, onUnknownWrite }) {
  const requests = new Map(), completions = new Map();
  const write = event => !['GET', 'HEAD'].includes(event.method);
  function finish(request) { const resolve = completions.get(request); if (resolve) { completions.delete(request); resolve(); } }
  function start(request, event) {
    assert(!requests.has(request)); let resolve;
    const terminal = new Promise(done => { resolve = done; });
    requests.set(request, event); completions.set(request, resolve); operations.observe(terminal);
  }
  function failed(request) {
    const event = requests.get(request); if (!event) return;
    event.settled = true; event.failed = true; if (write(event)) onUnknownWrite(); finish(request);
  }
  function response(request, status, finished, complete = null) {
    const event = requests.get(request); if (!event) return;
    return operations.observe((async () => {
      try {
        assert(!await finished(), 'A112 response transport did not finish');
        assert(!event.failed, 'A112 request already failed');
        if (complete) await complete();
        event.status = status; event.settled = true;
        if (write(event) && status >= 400) onUnknownWrite();
      } catch { event.failed = true; event.settled = true; if (write(event)) onUnknownWrite(); }
      finally { finish(request); }
    })());
  }
  return { start, failed, response, evidence: () => [...requests.values()].map(event => ({ ...event })) };
}

// Preserve PostgreSQL microseconds when comparing its timestamptz JSON with
// the Java HTTP timestamp. Date.parse alone silently drops those digits.
export function a112Instant(value) {
  assert.equal(typeof value, 'string');
  const match = value.match(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.(\d{1,6}))?(?:Z|[+-]\d{2}:\d{2})$/);
  assert(match && Number.isFinite(Date.parse(value)), 'A112 timestamp is not a complete instant');
  return `${new Date(value).toISOString().slice(0, 19)}.${(match[1] ?? '').padEnd(6, '0')}Z`;
}

export function assertA112LockRequest({ url, method, body, intent }) {
  const parsed = new URL(url);
  assert(['http://127.0.0.1:5173', 'http://127.0.0.1:8080'].includes(parsed.origin));
  assert.equal(method, 'POST'); assert.equal(body, null);
  assert.equal(parsed.search, ''); assert.equal(parsed.hash, '');
  assert.equal(intent?.state, 'INTENT');
  assert.equal(parsed.pathname, `/api/document-locks/${intent.type}/${intent.billNo}/acquire`);
}

export function validateA112LockReceipt({ intent, receipt, row, actor, baselineAt, displayName }) {
  assert.equal(intent.state, 'REQUESTED');
  assert.equal(receipt.sessionVerified, true); assert.equal(receipt.status, 200); assert.equal(receipt.bodyFinished, true);
  for (const [key, value] of Object.entries({ mode: 'editable', locked: false, readOnly: false, overridden: false,
    holderUsername: actor.username, holderName: displayName })) assert.equal(receipt.data?.[key], value);
  assert.equal(typeof receipt.data.canOverride, 'boolean');
  assert.deepEqual(Object.keys(row).sort(), ['document_type', 'bill_no', 'holder_user_id', 'holder_username', 'holder_display_name', 'acquired_at', 'expires_at'].sort());
  for (const [key, value] of Object.entries({ document_type: intent.type, bill_no: intent.billNo,
    holder_user_id: actor.userId, holder_username: actor.username, holder_display_name: displayName })) assert.equal(row[key], value);
  // The actual Spring Boot DateSerializer emits JDBC Timestamp at millisecond
  // precision. Bind that exact HTTP representation; retain all PG microseconds
  // in the frozen row, lock CAS and original-lock expiry authorization below.
  assert.match(receipt.data.expiresAt ?? '', /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}(?:Z|[+-]\d{2}:\d{2})$/);
  assert.equal(a112Instant(receipt.data.expiresAt), a112Instant(new Date(row.expires_at).toISOString()));
  assert(a112Instant(row.acquired_at) >= a112Instant(baselineAt));
  const acquired = a112Instant(row.acquired_at);
  const expectedExpiry = `${new Date(Date.parse(row.acquired_at) + 30 * 60 * 1000).toISOString().slice(0, 19)}${acquired.slice(19)}`;
  assert.equal(a112Instant(row.expires_at), expectedExpiry);
}

export function validateA112LockClosure({ baseline, current, locks = [] }) {
  assert(locks.every(lock => lock.state === 'ACQUIRED'), 'A112 unfinished lock intent');
  assert(locks.length <= 2);
  const key = row => `${row.document_type}/${row.bill_no}`;
  const sort = rows => [...rows].sort((a, b) => key(a).localeCompare(key(b)));
  assert.deepEqual(sort(current.graph.doc_edit_lock), sort(locks.map(lock => lock.row)), 'A112 exact owned lock changed');
  // Older direct zero-lock contracts use no originalLocks field. Real prepare
  // always captures complete original rows, including expired rows.
  if (!baseline.originalLocks) {
    assert.equal(locks.length, 0); assert.equal(current.graph.doc_edit_lock.length, 0);
    assert.deepEqual(current.protected, baseline.protected); return [];
  }
  assert(Array.isArray(current.originalLocks));
  const original = new Map(baseline.originalLocks.map(row => [key(row), row]));
  assert.equal(original.size, baseline.originalLocks.length);
  for (const row of current.originalLocks) assert.deepEqual(row, original.get(key(row)), 'A112 original lock added or replaced');
  assert.equal(new Set(current.originalLocks.map(key)).size, current.originalLocks.length);
  const missing = baseline.originalLocks.filter(row => !current.originalLocks.some(found => key(found) === key(row)));
  if (missing.length) {
    assert(locks.length > 0, 'A112 missing original lock has no acknowledged lock operation');
    const firstAcquired = locks.map(lock => a112Instant(lock.row.acquired_at)).sort()[0];
    for (const row of missing) assert(a112Instant(row.expires_at) <= firstAcquired, 'A112 nonexpired original lock lost');
  }
  const beforeProtected = { ...baseline.protected }, afterProtected = { ...current.protected };
  delete beforeProtected.doc_edit_lock; delete afterProtected.doc_edit_lock;
  assert.deepEqual(afterProtected, beforeProtected);
  if (!missing.length) assert.deepEqual(current.protected.doc_edit_lock, baseline.protected.doc_edit_lock);
  return missing;
}

export const A112_CONTEXT_SQL = `jsonb_build_object('database',current_database(),'databaseOid',(SELECT oid::text FROM pg_database WHERE datname=current_database()),
  'startedAt',pg_postmaster_start_time(),'schemaOid',(SELECT oid::text FROM pg_namespace WHERE nspname='public'),
  'schemaOwner',(SELECT nspowner::text FROM pg_namespace WHERE nspname='public'),
  'schemaAcl',(SELECT nspacl::text FROM pg_namespace WHERE nspname='public'),
  'tenantSchemas',(SELECT COALESCE(jsonb_agg(nspname ORDER BY nspname),'[]'::jsonb) FROM pg_namespace WHERE nspname LIKE 'tenant_%'),
  'metadata',encode(public.digest((SELECT COALESCE(jsonb_agg(to_jsonb(t) ORDER BY t.name),'[]'::jsonb)::text FROM (
    SELECT c.relname AS name,c.oid::text,c.relkind,c.relowner::text AS relation_owner,c.relacl::text AS acl,c.relpersistence,c.reltablespace::text AS tablespace,
      (SELECT COALESCE(jsonb_agg(jsonb_build_array(a.attname,a.atttypid,a.atttypmod,a.attnotnull,a.attidentity,a.attgenerated,pg_get_expr(d.adbin,d.adrelid)) ORDER BY a.attnum),'[]'::jsonb)
        FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped) AS columns,
      (SELECT COALESCE(jsonb_agg(pg_get_constraintdef(k.oid,true) ORDER BY k.conname),'[]'::jsonb) FROM pg_constraint k WHERE k.conrelid=c.oid) AS constraints,
      (SELECT COALESCE(jsonb_agg(pg_get_indexdef(i.indexrelid) ORDER BY i.indexrelid),'[]'::jsonb) FROM pg_index i WHERE i.indrelid=c.oid) AS indexes,
      (SELECT COALESCE(jsonb_agg(pg_get_triggerdef(g.oid,true) ORDER BY g.tgname),'[]'::jsonb) FROM pg_trigger g WHERE g.tgrelid=c.oid AND NOT g.tgisinternal) AS triggers
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p','S','v')
  ) t),'sha256'),'hex'))`;
const contextSql = A112_CONTEXT_SQL;

/** Narrow fixture for A112 only. It never adopts rows by a prefix or marker.
 * SQL is supplied by the suite's guarded caller; private journals retain full
 * returned UUIDs, observed rows and mutation receipts before assertions run. */
export function createA112OwnedFixture({ sql, runId, actor, persist }) {
  assert.match(runId, UUID); assert.match(actor.userId, UUID);
  assert.match(actor.username, /^r_a112_[0-9a-f]{12,32}$/);
  assert.equal(typeof persist, 'function');
  const documents = [], intents = [], locks = [];
  let baseline, tables, unknown = false, commitAttempted = false, cleaned = false, cleanupBefore, cleanupReceipt, cleanupAfter;
  const state = () => ({ runId, actor: { userId: actor.userId, username: actor.username }, documents, intents, locks,
    baseline, unknown, commitAttempted, cleaned, cleanupBefore, cleanupReceipt, cleanupAfter });
  const save = stage => persist(stage, structuredClone(state()));
  const read = statement => JSON.parse(sql(statement));
  function markUnknown() { unknown = true; save('unknown-write'); }
  function filters() {
    const predicates = Object.fromEntries(tables.map(table => [table, 'TRUE']));
    predicates.sys_user = `r.id IS DISTINCT FROM ${literal(actor.userId)}::uuid`;
    for (const table of ['sys_user_role', 'sys_user_account_set', 'sys_session_account_scope']) predicates[table] = `r.user_id IS DISTINCT FROM ${literal(actor.userId)}::uuid`;
    predicates.sys_operation_log = `r.operated_by IS DISTINCT FROM ${literal(actor.userId)}::uuid`;
    predicates.doc_edit_lock = `r.holder_user_id IS DISTINCT FROM ${literal(actor.userId)}::uuid`;
    predicates.inv_stock_balance = `r.id IS DISTINCT FROM ${literal(baseline.balance.id)}::uuid`;
    predicates.document_number_sequence = `NOT COALESCE((r.account_set_id=${literal(baseline.numberingScope)}::uuid AND r.document_type ${inValues(Object.values(kinds).map(kind => kind.type))}),FALSE)`;
    for (const [kind, info] of Object.entries(kinds)) {
      const ids = documents.filter(doc => doc.kind === kind && doc.id).map(doc => doc.id);
      predicates[info.table] = `NOT COALESCE((r.id::text ${inValues(ids)}),FALSE)`;
      predicates[info.lines] = `NOT COALESCE((r.${identifier(info.parent)}::text ${inValues(ids)}),FALSE)`;
    }
    predicates.inv_stock_txn = `NOT COALESCE((r.source_bill_id::text ${inValues(documents.filter(doc => doc.kind === 'notice' && doc.id).map(doc => doc.id))}),FALSE)`;
    return predicates;
  }
  function protectedSql() {
    const predicates = filters();
    return `(SELECT jsonb_object_agg(name,state) FROM (VALUES ${tables.map(table => `(${literal(table)},${digestSql(table, predicates[table])})`).join(',')}) snapshots(name,state))`;
  }
  function graphPredicates() {
    const out = {};
    for (const [kind, info] of Object.entries(kinds)) {
      const ids = documents.filter(doc => doc.kind === kind && doc.id).map(doc => doc.id);
      out[info.table] = `r.id::text ${inValues(ids)}`;
      out[info.lines] = `r.${identifier(info.parent)}::text ${inValues(ids)}`;
    }
    out.inv_stock_txn = `r.source_bill_id::text ${inValues(documents.filter(doc => doc.kind === 'notice' && doc.id).map(doc => doc.id))}`;
    out.doc_edit_lock = `r.holder_user_id=${literal(actor.userId)}::uuid`;
    return out;
  }
  function capture() {
    const graph = graphPredicates();
    return read(`BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET LOCAL timezone TO 'UTC'; SELECT jsonb_build_object(
      'at',clock_timestamp(),'context',${contextSql},'protected',${protectedSql()},
      'originalLocks',${rowsSql('doc_edit_lock', `r.holder_user_id IS DISTINCT FROM ${literal(actor.userId)}::uuid`)},
      'graph',(SELECT jsonb_object_agg(name,rows) FROM (VALUES ${Object.entries(graph).map(([table, predicate]) => `(${literal(table)},${rowsSql(table, predicate)})`).join(',')}) g(name,rows)),
      'graphDigests',(SELECT jsonb_object_agg(name,state) FROM (VALUES ${Object.entries(graph).map(([table, predicate]) => `(${literal(table)},${digestSql(table, predicate)})`).join(',')}) g(name,state)),
      'balance',(SELECT to_jsonb(r) FROM public.inv_stock_balance r WHERE r.id=${literal(baseline.balance.id)}::uuid),
      'numbers',${rowsSql('document_number_sequence', `r.account_set_id=${literal(baseline.numberingScope)}::uuid AND r.document_type ${inValues(Object.values(kinds).map(kind => kind.type))}`)},
      'actorLogs',${rowsSql('sys_operation_log', `r.operated_by=${literal(actor.userId)}::uuid`)}); COMMIT;`);
  }
  function prepare() {
    assert(!baseline);
    tables = read("SELECT jsonb_agg(tablename ORDER BY tablename) FROM pg_tables WHERE schemaname='public'");
    assert.equal(tables.length, 105, 'A112 reviewed public table topology changed'); tables.forEach(identifier);
    const setup = read(`SELECT jsonb_build_object('balance',(SELECT to_jsonb(b) FROM public.inv_stock_balance b JOIN public.md_product p ON p.id=b.product_id JOIN public.md_warehouse w ON w.id=b.warehouse_id JOIN public.sys_account_set a ON a.id=b.account_set_id WHERE p.code='CP-001' AND w.code='CK-001' AND a.code='BLD-TEST' AND a.schema_name='public'),
      'numberingScope',(SELECT account_set_id::text FROM public.document_number_sequence WHERE document_type='salesOrder'),
      'actorDisplayName',(SELECT display_name FROM public.sys_user WHERE id=${literal(actor.userId)}::uuid AND username=${literal(actor.username)}),
      'customerId',(SELECT id::text FROM public.md_customer WHERE code='KH-001'),
      'products',(SELECT jsonb_object_agg(code,id::text) FROM public.md_product WHERE code IN ('CP-001','PJ-014')),
      'warehouses',(SELECT jsonb_object_agg(code,id::text) FROM public.md_warehouse WHERE code IN ('CK-001','CK-002')))`);
    assert.match(setup.balance?.id ?? '', UUID); assert.match(setup.numberingScope ?? '', UUID);
    // This table-layout fixture posts exactly eight whole pieces against the
    // reviewed integer seed balance. Reject other numeric scales before CREATE;
    // the fixture must not approximate a fractional or unsafe original quantity.
    for (const field of ['qty_on_hand','qty_reserved','qty_available','version']) assert(Number.isSafeInteger(setup.balance[field]),'A112 requires its reviewed integer seed balance');
    baseline = setup; const first = capture();
    assert.equal(first.context.tenantSchemas.length, 0, 'A112 only the reviewed isolated public account is admitted');
    assert.equal(first.actorLogs.length, 1, 'new A112 actor must have exactly its acknowledged initial login');
    const login = first.actorLogs[0];
    for (const [key,value] of Object.entries({ actor_type:'USER', operated_by:actor.userId, actor_username:actor.username,
      module_code:'SYSTEM', action_code:'LOGIN', target_type:'sys_user', target_id:actor.userId, target_no:'', success:true })) assert.equal(login[key],value);
    baseline = { ...setup, ...first }; save('baseline');
    return { tables: tables.length, database: first.context.database, protectedBefore: first.protected };
  }
  function createIntent(kind, body) {
    assert(baseline && !unknown && !cleaned); assert(kinds[kind]);
    assert.equal(body.billNo, null); assert.equal(body.customerCode, 'KH-001'); assert.equal(body.billDate, '2026-06-26');
    assert.equal(body.department, '销售部'); assert(body.remark.includes(runId));
    assert(Array.isArray(body.lines) && body.lines.length > 0 && body.lines.length <= 2);
    assert(documents.filter(doc => doc.kind === kind).length < (kind === 'order' ? 25 : 1));
    const intent = { index: intents.length, kind, action: 'CREATE', state: 'INTENT', body: structuredClone(body) };
    intents.push(intent); save('create-intent'); return intent.index;
  }
  function created(index, receipt) {
    const intent = intents[index]; assert(intent?.state === 'INTENT' && intent.action === 'CREATE');
    // The full receipt and whatever identities were actually returned survive a
    // malformed response. Such a response never grants cleanup authority.
    intent.receipt = structuredClone(receipt);
    const doc = { kind: intent.kind, id: receipt.data?.id ?? null, billNo: receipt.data?.billNo ?? null,
      intentIndex: index, body: intent.body, audited: false };
    documents.push(doc); save('create-receipt');
    try {
      assert.equal(receipt.status, 201); assert.equal(receipt.bodyFinished, true);
      assert.match(doc.id ?? '', UUID); assert.match(doc.billNo ?? '', new RegExp(`^${kinds[doc.kind].prefix}\\d{6}$`));
      assert.equal(documents.filter(row => row.id === doc.id).length, 1);
      assert.equal(documents.filter(row => row.billNo === doc.billNo).length, 1);
      intent.state = 'COMPLETE'; freezeDocument(doc); save('created'); return doc;
    } catch (error) { markUnknown(); throw error; }
  }
  function freezeDocument(doc) {
    const info = kinds[doc.kind];
    const header = read(`SELECT to_jsonb(r) FROM public.${identifier(info.table)} r WHERE id=${literal(doc.id)}::uuid`);
    const lines = read(`SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY line_no),'[]'::jsonb) FROM public.${identifier(info.lines)} r WHERE ${identifier(info.parent)}=${literal(doc.id)}::uuid`);
    assert.equal(header.id, doc.id); assert.equal(header.bill_no, doc.billNo); assert.equal(header.created_by, actor.userId);
    assert.equal(header.remark, doc.body.remark); assert.equal(header.customer_id, baseline.customerId); assert.equal(header.bill_date, doc.body.billDate);
    assert.equal(header.status, doc.audited ? 'AUDITED' : 'DRAFT'); assert.equal(header.version, doc.audited ? 1 : 0);
    assert.equal(lines.length, doc.body.lines.length);
    for (let i = 0; i < lines.length; i += 1) {
      const row = lines[i], input = doc.body.lines[i]; assert.match(row.id, UUID); assert.equal(row.line_no, i + 1);
      assert.equal(row.product_id, baseline.products[input.productCode]); assert.equal(row.warehouse_id, baseline.warehouses[input.warehouseCode]);
      for (const [key, name] of [['qty','qty'],['unitPrice','unit_price'],['taxRate','tax_rate']]) assert.equal(Number(row[name]), input[key]);
      assert.equal(row.line_remark, input.lineRemark); assert.equal(row.plan_delivery_date, input.planDeliveryDate ?? null);
      if (doc.kind === 'order') { assert.equal(Number(row.shipped_qty), 0); assert.equal(row.line_close_status, 'OPEN'); assert.equal(row.line_frozen_status, 'NORMAL'); }
      if (doc.kind === 'notice') { assert.equal(row.source_order_no, input.sourceOrderNo); assert.equal(row.source_line_no, input.sourceLineNo); }
    }
    if (doc.audited) { assert.equal(header.close_status, 'OPEN'); assert.equal(header.frozen_status, 'NORMAL'); }
    doc.header = header; doc.lines = lines;
    if (doc.kind === 'notice') {
      const current = capture();
      validateA112Reservation({ baseline, doc, transactions: current.graph.inv_stock_txn, balance: current.balance });
      doc.transactions = current.graph.inv_stock_txn; doc.balance = current.balance;
    }
  }
  function auditIntent(doc) {
    assert(!unknown && !doc.audited && doc.kind !== 'quote');
    const intent = { index: intents.length, action: 'AUDIT', documentId: doc.id, state: 'INTENT' };
    intents.push(intent); save('audit-intent'); return intent.index;
  }
  function audited(index, receipt) {
    const intent = intents[index]; assert(intent?.action === 'AUDIT' && intent.state === 'INTENT');
    intent.receipt = structuredClone(receipt); save('audit-receipt');
    try {
      const doc = documents.find(row => row.id === intent.documentId); assert(doc);
      assert.equal(receipt.status, 200); assert.equal(receipt.bodyFinished, true);
      assert.equal(receipt.data?.id, doc.id); assert.equal(receipt.data?.billNo, doc.billNo); assert.equal(receipt.data?.status, 'AUDITED');
      doc.audited = true; intent.state = 'COMPLETE'; freezeDocument(doc); save('audited');
    } catch (error) { markUnknown(); throw error; }
  }
  function planUiLock(kind, billNo) {
    assert(!unknown && !cleaned && !commitAttempted); assert(['order', 'notice'].includes(kind));
    const doc = documents.find(value => value.kind === kind && value.billNo === billNo);
    assert(doc?.audited && intents[doc.intentIndex]?.state === 'COMPLETE');
    assert(!locks.some(lock => lock.kind === kind)); assert(locks.length < 2);
    const existingOwned = read(`SELECT ${rowsSql('doc_edit_lock', `r.holder_user_id=${literal(actor.userId)}::uuid`)}`);
    const key = row => `${row.document_type}/${row.bill_no}`;
    assert(locks.every(lock => lock.state === 'ACQUIRED'));
    assert.deepEqual(existingOwned.sort((a,b)=>key(a).localeCompare(key(b))), locks.map(lock=>lock.row).sort((a,b)=>key(a).localeCompare(key(b))), 'A112 unregistered or changed preexisting actor lock');
    const type = kinds[kind].type;
    const existing = read(`SELECT count(*) FROM public.doc_edit_lock WHERE document_type=${literal(type)} AND bill_no=${literal(billNo)}`);
    assert.equal(existing, 0, 'A112 planned owned document already has a lock');
    locks.push({ index: locks.length, state: 'INTENT', kind, type, billNo, documentId: doc.id }); save('lock-intent');
  }
  function beginUiLockRequest(request) {
    assert(!unknown && !cleaned && !commitAttempted);
    const pathname = new URL(request.url).pathname;
    const lock = locks.find(value => pathname === `/api/document-locks/${value.type}/${value.billNo}/acquire`);
    assertA112LockRequest({ ...request, intent: lock });
    lock.state = 'REQUESTED'; save('lock-request'); return lock.index;
  }
  function uiLockAcquired(index, receipt) {
    assert(!unknown && !commitAttempted && !cleaned);
    const lock = locks[index]; assert(lock?.state === 'REQUESTED');
    lock.receipt = structuredClone(receipt); save('lock-receipt');
    try {
      const rows = read(`SELECT COALESCE(jsonb_agg(to_jsonb(r)),'[]'::jsonb) FROM public.doc_edit_lock r WHERE document_type=${literal(lock.type)} AND bill_no=${literal(lock.billNo)}`);
      assert.equal(rows.length, 1); lock.row = rows[0]; save('lock-row');
      validateA112LockReceipt({ intent: lock, receipt, row: lock.row, actor, baselineAt: baseline.at, displayName: baseline.actorDisplayName });
      lock.state = 'ACQUIRED'; save('lock-acquired');
    } catch (error) { markUnknown(); throw error; }
  }
  function assertUiLockAcquired(kind) {
    assert(!unknown); assert.equal(locks.find(lock => lock.kind === kind)?.state, 'ACQUIRED');
  }
  return { prepare, createIntent, created, auditIntent, audited, planUiLock, beginUiLockRequest, uiLockAcquired, assertUiLockAcquired, capture, markUnknown,
    state, evidence: () => ({ runId, actorId: actor.userId, created: documents.map(({ kind,id,billNo,audited }) => ({ kind,id,billNo,audited })),
      unresolvedIntents: intents.filter(intent => intent.state !== 'COMPLETE').length,
      acquiredLocks: locks.filter(lock => lock.state === 'ACQUIRED').length,
      unresolvedLocks: locks.filter(lock => lock.state !== 'ACQUIRED').length, unknown, commitAttempted, cleaned }),
    // Cleanup implementation below is deliberately kept in this same controller
    // so the private lifecycle registry is the only source of deletion authority.
    cleanup: options => {
      assert(!commitAttempted && !cleaned, 'A112 cleanup COMMIT cannot be replayed');
      return cleanupA112OwnedGraph({ options, baseline, tables, documents, intents, locks, unknown,
      actor, capture, filters, graphPredicates, protectedSql, save, setCommitAttempted: () => { commitAttempted = true; save('commit-intent'); },
      recordBefore: current => { cleanupBefore=current; save('cleanup-frozen'); },
      recordReceipt: receipt => { cleanupReceipt=receipt; save('commit-receipt'); },
      recordAfter: after => { cleanupAfter=after; save('after-observed'); },
      setCleaned: () => { cleaned = true; save('cleaned'); }, markUnknown, sql });
    },
    verifyAfterActorCleanup: () => {
      assert(cleaned); const after = capture();
      assert.deepEqual(after.protected, baseline.protected); assert.deepEqual(after.context, baseline.context);
      assert.deepEqual(after.balance,cleanupAfter.balance); assert.deepEqual(after.numbers,cleanupAfter.numbers);
      assert.equal(after.actorLogs.length, 0); assert(Object.values(after.graph).every(rows => rows.length === 0));
      return { ok: true, protectedTables: tables.length, actorLogResidue: 0, businessGraphResidue: 0 };
    } };
}

export function validateA112Reservation({ baseline, doc, transactions, balance }) {
  const expected = structuredClone(baseline.balance);
  if (doc.audited) {
    assert.equal(transactions.length, 1); const fact = transactions[0]; assert.match(fact.id, UUID);
    for (const [key, value] of Object.entries({ source_bill_id: doc.id, source_bill_line_id: doc.lines[0].id,
      source_bill_no: doc.billNo, source_bill_type: 'DELIVERY_NOTICE', posting_action: 'RESERVE',
      txn_type: 'DELIVERY_NOTICE_RESERVE', trace_quality: 'EXACT', product_id: baseline.balance.product_id,
      warehouse_id: baseline.balance.warehouse_id, account_set_id: baseline.balance.account_set_id })) assert.equal(fact[key], value);
    assert.equal(Number(fact.qty_delta), 0); assert.equal(Number(fact.qty_on_hand_after), Number(baseline.balance.qty_on_hand));
    assert.equal(Number(doc.body.lines[0].qty), 8);
    expected.qty_reserved = Number(expected.qty_reserved) + 8; expected.qty_available = Number(expected.qty_available) - 8;
    expected.version += 1; expected.updated_at = balance.updated_at;
    assert(Date.parse(balance.updated_at) >= Date.parse(baseline.at));
  } else assert.equal(transactions.length, 0);
  assert.deepEqual(balance, expected, 'A112 stock change must equal its single acknowledged reservation');
}

export function validateA112CleanupSnapshot({ options, baseline, documents, intents, locks = [], unknown, actor, current }) {
  assert.equal(options.clientsClosed, true); assert.equal(options.operationsPending, 0);
  assert.equal(options.fence?.state, 'CLOSED'); assert.equal(options.fence?.activeCount, 0);
  assert.equal(unknown, false, 'A112 unknown write prevents cleanup');
  assert(intents.every(intent => intent.state === 'COMPLETE'), 'A112 unresolved mutation intent');
  assert.deepEqual(current.context, baseline.context);
  const lockRestore = validateA112LockClosure({ baseline, current, locks });
  for (const [kind, info] of Object.entries(kinds)) {
    const owned = documents.filter(doc => doc.kind === kind);
    const sort = rows => [...rows].sort((a, b) => a.id.localeCompare(b.id));
    assert.deepEqual(sort(current.graph[info.table]), sort(owned.map(doc => doc.header)), 'A112 complete owned header changed');
    assert.deepEqual(sort(current.graph[info.lines]), sort(owned.flatMap(doc => doc.lines)), 'A112 complete owned lines changed');
  }
  const notice = documents.find(doc => doc.kind === 'notice');
  if (notice) {
    validateA112Reservation({ baseline, doc: notice, transactions: current.graph.inv_stock_txn, balance: current.balance });
    assert.deepEqual(current.graph.inv_stock_txn, notice.transactions);
    assert.deepEqual(current.balance, notice.balance);
  } else { assert.equal(current.graph.inv_stock_txn.length, 0); assert.deepEqual(current.balance, baseline.balance); }
  // A numbered CREATE is a normal monotonic allocation. Preserve the confirmed
  // latest sequence row; never rewind or recycle a number during teardown.
  for (const [kind, info] of Object.entries(kinds)) {
    const count = documents.filter(doc => doc.kind === kind).length;
    const before = baseline.numbers.find(row => row.document_type === info.type);
    const after = current.numbers.find(row => row.document_type === info.type);
    assert(before && after, 'A112 requires the existing reviewed numbering row');
    assert(Number.isSafeInteger(before.last_number) && Number.isSafeInteger(before.version));
    const expected = { ...before, last_number: before.last_number + count, version: before.version + count };
    if (count) expected.updated_at = after.updated_at;
    assert.deepEqual(after, expected, 'A112 unexpected numbering change');
    const allocated = documents.filter(doc => doc.kind === kind).map(doc => Number(doc.billNo.slice(info.prefix.length))).sort((a,b) => a-b);
    assert.deepEqual(allocated, Array.from({ length: count }, (_, i) => before.last_number + i + 1));
  }
  assert.equal(current.numbers.length, baseline.numbers.length);
  const audited = documents.filter(doc => doc.audited);
  assert.equal(current.actorLogs.length, baseline.actorLogs.length + audited.length, 'A112 unexpected owned actor operation log');
  for (const old of baseline.actorLogs) assert.deepEqual(current.actorLogs.find(log => log.id===old.id),old);
  const targets = new Set();
  for (const log of current.actorLogs.filter(log => !baseline.actorLogs.some(old => old.id===log.id))) {
    const doc = audited.find(row => row.id === log.target_id); assert(doc); assert(!targets.has(doc.id)); targets.add(doc.id);
    assert.equal(log.actor_type, 'USER'); assert.equal(log.operated_by, actor.userId); assert.equal(log.actor_username, actor.username);
    assert.equal(log.action_code, 'AUDIT'); assert.equal(log.target_type, kinds[doc.kind].table); assert.equal(log.target_no, doc.billNo);
    assert.equal(log.success, true); assert(Date.parse(log.operated_at) >= Date.parse(baseline.at));
  }
  return { reservation: notice?.audited ? 8 : 0, ownedRows: Object.values(current.graph).reduce((sum, rows) => sum + rows.length, 0), lockRestore };
}

// This constructor is exported for the direct/PG contracts. The caller must
// still prove its private lifecycle registry and closure before execution.
export function buildA112CleanupSql({ tables, current, predicates, graphPredicates, reservation, actorId, needles, terminal = 'COMMIT', lockRestore = [], protectedAfter = current.protected }) {
  assert(['COMMIT','ROLLBACK'].includes(terminal)); assert.match(actorId, UUID);
  assert.equal(reservation === 0 || reservation === 8, true); tables.forEach(identifier);
  const protectedPlan = tables.map(table => ({ table, predicate: predicates[table], expected: current.protected[table] }));
  const protectedAfterPlan = tables.map(table => ({ table, predicate: predicates[table], expected: protectedAfter[table] }));
  for (const row of lockRestore) {
    assert.notEqual(row.holder_user_id, actorId); a112Instant(row.acquired_at); a112Instant(row.expires_at);
    assert.deepEqual(Object.keys(row).sort(), ['document_type', 'bill_no', 'holder_user_id', 'holder_username', 'holder_display_name', 'acquired_at', 'expires_at'].sort());
  }
  const ownPlan = Object.entries(graphPredicates).map(([table, predicate]) => ({ table, predicate, expected: current.graphDigests[table] }));
  const checkRows = (plan, references) => `FOR item IN SELECT value FROM jsonb_array_elements(${json(plan)}) LOOP
    EXECUTE format('SELECT jsonb_build_object(''count'',count(*),''sha256'',encode(public.digest(COALESCE(string_agg(to_jsonb(r)::text,E''\\n'' ORDER BY to_jsonb(r)::text),''''),''sha256''),''hex'')) FROM public.%I r WHERE %s',item->>'table',item->>'predicate') INTO observed;
    IF observed IS DISTINCT FROM item->'expected' THEN RAISE EXCEPTION 'A112_EXACT_ROW_CAS_REFUSAL'; END IF;
    ${references ? `EXECUTE format('SELECT count(*) FROM public.%I r WHERE (%s) AND EXISTS (SELECT 1 FROM jsonb_path_query(to_jsonb(r),''$.** ? (@.type() == "string")'') leaf WHERE leaf#>>''{}'' = ANY($1))',item->>'table',item->>'predicate') INTO n USING ${needles.length ? `ARRAY[${needles.map(literal).join(',')}]::text[]` : 'ARRAY[]::text[]'};
      IF n<>0 THEN RAISE EXCEPTION 'A112_EXTERNAL_REFERENCE_REFUSAL'; END IF;` : ''} END LOOP;`;
  const balanceSql = `(SELECT to_jsonb(r) FROM public.inv_stock_balance r WHERE id=${literal(current.balance.id)}::uuid)`;
  const numbersSql = rowsSql('document_number_sequence', `r.id::text ${inValues(current.numbers.map(row => row.id))}`);
  const logsSql = rowsSql('sys_operation_log', `r.operated_by=${literal(actorId)}::uuid`);
  const expectedAfter = { ...current.balance }; delete expectedAfter.updated_at;
  if (reservation) {
    expectedAfter.qty_reserved = Number(expectedAfter.qty_reserved) - reservation;
    expectedAfter.qty_available = Number(expectedAfter.qty_available) + reservation; expectedAfter.version += 1;
  }
  let statement = `SET timezone TO 'UTC'; SET statement_timeout TO '45s'; SET lock_timeout TO '5s'; BEGIN;
    LOCK TABLE ${tables.map(table => `public.${identifier(table)}`).join(',')} IN ACCESS EXCLUSIVE MODE;
    DO $a112$ DECLARE item jsonb; observed jsonb; n bigint; BEGIN
    IF ${contextSql} IS DISTINCT FROM ${json(current.context)} OR ${balanceSql} IS DISTINCT FROM ${json(current.balance)}
      OR ${numbersSql} IS DISTINCT FROM ${json(current.numbers)} OR ${logsSql} IS DISTINCT FROM ${json(current.actorLogs)} THEN RAISE EXCEPTION 'A112_CONTEXT_CAS_REFUSAL'; END IF;
    ${checkRows(protectedPlan, true)} ${checkRows(ownPlan, false)}
    `;
  if (reservation) statement += `UPDATE public.inv_stock_balance SET qty_reserved=qty_reserved-8,qty_available=qty_available+8,version=version+1,updated_at=transaction_timestamp()
    WHERE id=${literal(current.balance.id)}::uuid AND version=${current.balance.version}; GET DIAGNOSTICS n=ROW_COUNT; IF n<>1 THEN RAISE EXCEPTION 'A112_BALANCE_COUNT_REFUSAL'; END IF;\n`;
  for (const table of ['inv_stock_txn','delivery_notice_line','delivery_notice','sales_order_line','sales_order','sales_quote_line','sales_quote']) {
    const rows = current.graph[table];
    statement += `DELETE FROM public.${identifier(table)} WHERE id::text ${inValues(rows.map(row => row.id))}; GET DIAGNOSTICS n=ROW_COUNT; IF n<>${rows.length} THEN RAISE EXCEPTION 'A112_DELETE_COUNT_REFUSAL'; END IF;\n`;
  }
  const ownedLocks = current.graph.doc_edit_lock;
  if (ownedLocks.length) statement += `DELETE FROM public.doc_edit_lock WHERE holder_user_id=${literal(actorId)}::uuid AND (document_type,bill_no) IN (${ownedLocks.map(row => `(${literal(row.document_type)},${literal(row.bill_no)})`).join(',')});
    GET DIAGNOSTICS n=ROW_COUNT; IF n<>${ownedLocks.length} THEN RAISE EXCEPTION 'A112_LOCK_DELETE_COUNT_REFUSAL'; END IF;\n`;
  if (lockRestore.length) statement += `INSERT INTO public.doc_edit_lock SELECT r.* FROM jsonb_populate_recordset(NULL::public.doc_edit_lock,${json(lockRestore)}) r;
    GET DIAGNOSTICS n=ROW_COUNT; IF n<>${lockRestore.length} THEN RAISE EXCEPTION 'A112_ORIGINAL_LOCK_RESTORE_COUNT_REFUSAL'; END IF;\n`;
  statement += `observed:=${balanceSql}; IF (observed-'updated_at') IS DISTINCT FROM ${json(expectedAfter)}
    OR ${reservation ? "(observed->>'updated_at')::timestamptz IS DISTINCT FROM transaction_timestamp()" : `observed IS DISTINCT FROM ${json(current.balance)}`}
    OR ${numbersSql} IS DISTINCT FROM ${json(current.numbers)} OR ${logsSql} IS DISTINCT FROM ${json(current.actorLogs)}
    OR ${contextSql} IS DISTINCT FROM ${json(current.context)} THEN RAISE EXCEPTION 'A112_AFTER_IMAGE_REFUSAL'; END IF;
    ${checkRows(protectedAfterPlan, true)}
    ${Object.entries(graphPredicates).map(([table,predicate]) => `IF EXISTS(SELECT 1 FROM public.${identifier(table)} r WHERE ${predicate}) THEN RAISE EXCEPTION 'A112_GRAPH_RESIDUE_REFUSAL'; END IF;`).join('\n')}
    END $a112$; ${terminal}; SELECT jsonb_build_object('terminal',${literal(terminal)},'runOwnedRowsDeleted',${Object.values(current.graph).reduce((sum,rows) => sum+rows.length,0)},'businessRowsDeleted',${Object.values(current.graph).reduce((sum,rows) => sum+rows.length,0)-ownedLocks.length},'ownedLocksDeleted',${ownedLocks.length},'originalExpiredLocksRestored',${lockRestore.length},'reservationReleased',${reservation},'protectedTables',${tables.length});`;
  assert(Buffer.byteLength(statement,'utf8') < 120 * 1024, 'A112 guarded SQL UTF8 limit exceeded'); return statement;
}

function cleanupA112OwnedGraph({ options, baseline, tables, documents, intents, locks, unknown, actor, capture, filters, graphPredicates, recordBefore, recordReceipt, recordAfter, setCommitAttempted, setCleaned, markUnknown, sql }) {
  const current = capture();
  recordBefore(current);
  const validated = validateA112CleanupSnapshot({ options, baseline, documents, intents, locks, unknown, actor, current });
  const needles = [...new Set([actor.userId,actor.username,...documents.flatMap(doc => [doc.id, doc.billNo, ...doc.lines.map(line => line.id)]),
    ...current.graph.inv_stock_txn.map(fact=>fact.id)])];
  const build = terminal => buildA112CleanupSql({ tables, current, predicates: filters(), graphPredicates: graphPredicates(),
    reservation: validated.reservation, actorId: actor.userId, needles, terminal, lockRestore: validated.lockRestore, protectedAfter: baseline.protected });
  // COMMIT is attempted once. A transport error keeps commitAttempted=true and
  // the durable private graph; it is never retried or changed into a cleanup PASS.
  const statement = build('COMMIT');
  setCommitAttempted();
  try {
  const receipt = JSON.parse(sql(statement));
  recordReceipt(receipt);
  assert.deepEqual(receipt, { terminal: 'COMMIT', runOwnedRowsDeleted: validated.ownedRows,
    businessRowsDeleted: validated.ownedRows - locks.length,
    ownedLocksDeleted: locks.length, originalExpiredLocksRestored: validated.lockRestore.length,
    reservationReleased: validated.reservation, protectedTables: tables.length });
  const after = capture();
  recordAfter(after);
  assert.deepEqual(after.context,current.context); assert.deepEqual(after.protected,baseline.protected);
  assert.deepEqual(after.numbers,current.numbers); assert.deepEqual(after.actorLogs,current.actorLogs);
  assert(Object.values(after.graph).every(rows => rows.length===0));
  const expected = { ...baseline.balance, version: current.balance.version + (validated.reservation ? 1 : 0), updated_at: after.balance.updated_at };
  if (!validated.reservation) expected.updated_at = baseline.balance.updated_at;
  assert.deepEqual(after.balance,expected); setCleaned();
  return { ok:true, receipt, originalRowsProtected:true, numberingPreserved:true, actorLogsPreserved:true,
    ownedGraphAbsent:true, metadataPolicy:validated.reservation ? 'known reservation compensated; balance version/time advance' : 'no reservation; complete balance unchanged' };
  } catch (error) { markUnknown(); throw error; }
}

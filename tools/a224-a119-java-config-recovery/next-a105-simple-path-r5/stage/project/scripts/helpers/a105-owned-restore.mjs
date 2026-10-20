import assert from 'node:assert/strict';
const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const check = (value, code) => { if (!value) throw Object.assign(new Error(code), { code }); };
const lit = value => { const text = String(value); check(!text.includes('$a105_owned$'), 'A105_RESERVED_SQL_DELIMITER_REFUSED'); return `'${text.replaceAll("'", "''")}'`; };
const ident = value => { check(/^[a-z][a-z0-9_]{0,62}$/.test(value), 'A105_IDENTIFIER_INVALID'); return `"${value}"`; };
const jsonRaw = value => { check(typeof value === 'string', 'A105_PG_CANONICAL_REQUIRED'); JSON.parse(value); return `${lit(value)}::jsonb`; };
const json = value => `${lit(JSON.stringify(value))}::jsonb`;
export const A105_DOCUMENTS = Object.freeze({ order: ['sales_order','sales_order_line','order_id'], notice: ['delivery_notice','delivery_notice_line','bill_id'], out: ['sales_out','sales_out_line','bill_id'] });
const DELETE_ORDER = ['ar_receivable','inv_stock_txn','sales_out_line','sales_out','delivery_notice_line','delivery_notice','sales_order_line','sales_order'];
const rowsSql = table => `(SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)::text),'[]'::jsonb) FROM public.${ident(table)} r)`;

// A105-specific renderer; data is a restoration plan, never execution permission.
// The existing owner must supply private canonical snapshots and verified receipts.
export function buildA105RestoreSql(plan) {
  const { tables, reviewedTables, baseline, expected, registry, inventory, context, metadata, protectedDelta = {} } = plan;
  check(tables?.length === 105 && new Set(tables).size === 105, 'A105_FULL105_REQUIRED');
  assert.deepEqual([...tables].sort(), [...reviewedTables].sort(), 'A105 reviewed table roster drift'); tables.forEach(ident);
  check(registry?.intents?.length && registry.intents.every(r => r.state === 'COMPLETE' && r.bodyFinished === true)
    && !registry.unknown && !registry.commitAttempted, 'A105_INCOMPLETE_REQUEST_RECEIPTS');
  const receiptIds = new Set(registry.intents.map(r => r.receiptId));
  check(receiptIds.size === registry.intents.length && [...receiptIds].every(id => typeof id === 'string' && id), 'A105_UNIQUE_RECEIPT_IDS_REQUIRED');
  const completed = new Map(registry.intents.map(r => [r.receiptId, r]));
  check(registry.intents.every(r => r.intent && r.receipt?.bodyFinished === true && Number.isInteger(r.receipt.status)), 'A105_COMPLETED_INTENT_RECEIPT_MAP_REQUIRED');
  check(Array.isArray(registry.documents), 'A105_DOCUMENT_REGISTRY_REQUIRED');
  const deleted = Object.fromEntries(DELETE_ORDER.map(table => [table, []]));
  const needles = [];
  for (const doc of registry.documents ?? []) {
    const kind = A105_DOCUMENTS[doc.kind];
    check(kind && UUID.test(doc.id) && doc.billNo && ['LIVE','DELETED'].includes(doc.state)
      && [200,201].includes(doc.creationReceipt?.status) && doc.creationReceipt.id === doc.id
      && doc.creationReceipt.billNo === doc.billNo && doc.creationReceipt.bodyFinished === true && receiptIds.has(doc.creationReceipt.receiptId)
      && Array.isArray(doc.lineIds) && doc.lineIds.every(id => UUID.test(id)), 'A105_DOCUMENT_CREATION_RECEIPT_REQUIRED');
    const create = completed.get(doc.creationReceipt.receiptId);
    const api = { order:'sales-orders', notice:'delivery-notices', out:'sales-outs' }[doc.kind];
    check(create.intent.pathname === `/api/${api}/draft` && create.intent.method === 'POST'
      && create.intent.body && !create.intent.body.billNo && Array.isArray(create.intent.body.lines)
      && create.intent.body.lines.length === doc.lineIds.length && doc.lineIds.length > 0
      && create.receipt.status === doc.creationReceipt.status && create.receipt.data?.id === doc.id
      && create.receipt.data?.billNo === doc.billNo && typeof create.after?.[kind[0]] === 'string', 'A105_CREATE_RECEIPT_TARGET_REQUIRED');
    jsonRaw(create.after[kind[0]]);
    if (doc.state === 'DELETED') {
      const remove = completed.get(doc.deletionReceipt?.receiptId);
      check(doc.deletionReceipt?.bodyFinished && doc.deletionReceipt.status === 200 && remove
        && remove.intent.method === 'DELETE' && remove.intent.pathname === `/api/${api}/${encodeURIComponent(doc.billNo)}`
        && remove.receipt.status === 200 && typeof remove.before?.[kind[0]] === 'string', 'A105_DELETED_TOMBSTONE_RECEIPT_REQUIRED');
      jsonRaw(remove.before[kind[0]]);
    }
    if (doc.state === 'LIVE') { deleted[kind[0]].push(doc.id); deleted[kind[1]].push(...doc.lineIds); }
    needles.push(doc.id, doc.billNo, ...doc.lineIds);
  }
  for (const [table, key] of [['inv_stock_txn','transactions'],['ar_receivable','receivables']]) {
    for (const row of registry[key] ?? []) {
      check(UUID.test(row.id) && receiptIds.has(row.receiptId) && row.sourceIdentity, 'A105_SIDE_EFFECT_RECEIPT_REQUIRED');
      deleted[table].push(row.id); needles.push(row.id, row.sourceIdentity);
    }
  }
  for (const ids of Object.values(deleted)) check(new Set(ids).size === ids.length, 'A105_DUPLICATE_OWNED_ID');
  const balanceId = inventory?.balanceId;
  check(UUID.test(balanceId) && context?.database && context?.databaseOid && context?.systemIdentifier
    && UUID.test(context?.accountSetId) && context.user && UUID.test(context.actorId) && context.actorUsername, 'A105_PRIVATE_CONTEXT_REQUIRED');
  const loginLogs = registry.loginLogs ?? [];
  check(Array.isArray(loginLogs) && new Set(loginLogs.map(r => r.id)).size === loginLogs.length, 'A105_LOGIN_LOG_REGISTRY_REQUIRED');
  for (const log of loginLogs) {
    const entry = completed.get(log.receiptId);
    check(UUID.test(log.id) && entry?.intent.kind === 'MANUAL_LOGIN' && entry.intent.roleCode === 'ADMIN'
      && entry.intent.accountSetCode === 'BLD-TEST' && entry.receipt.status === 200
      && entry.receipt.publicIdentity?.userId === context.actorId && entry.receipt.publicIdentity?.username === context.actorUsername
      && entry.receipt.publicIdentity?.accountSetId === context.accountSetId, 'A105_LOGIN_LOG_RECEIPT_BINDING_REQUIRED');
  }
  check(inventory.postings?.length === deleted.inv_stock_txn.length
    && inventory.postings.every(p => deleted.inv_stock_txn.includes(p.id) && /^-?\d+(\.\d+)?$/.test(p.onHandDelta)
      && /^-?\d+(\.\d+)?$/.test(p.reservedDelta) && p.sourceIdentity && receiptIds.has(p.receiptId) && ['seed','notice','out'].includes(p.kind)), 'A105_INVENTORY_POSTING_MAP_REQUIRED');
  check(new Set(inventory.postings.map(p => p.id)).size === inventory.postings.length, 'A105_DUPLICATE_POSTING_ID');
  for (const table of tables) {
    jsonRaw(baseline[table]); jsonRaw(expected[table]);
    if (protectedDelta[table]) {
      check(['sys_user','sys_session_account_scope','sys_operation_log','document_number_sequence'].includes(table)
        && protectedDelta[table].receiptIds?.length && protectedDelta[table].receiptIds.every(id => receiptIds.has(id)), 'A105_PROTECTED_DELTA_RECEIPT_REQUIRED');
      jsonRaw(protectedDelta[table].before); jsonRaw(protectedDelta[table].after);
    }
  }
  const ownedLockRows = JSON.parse(registry.ownedLocksCanonical ?? '[]');
  const expiredLockRows = JSON.parse(registry.originalExpiredLocksCanonical ?? '[]');
  check(Array.isArray(ownedLockRows) && Array.isArray(expiredLockRows), 'A105_LOCK_ARRAY_REQUIRED');
  const lockReceipts = registry.lockReceipts ?? [], expirationReceipts = registry.expirationReceipts ?? [];
  for (const lock of ownedLockRows) check(lock.holder_user_id === context.actorId && lock.holder_username === context.actorUsername
    && registry.documents.some(doc => ({ order:'salesOrder', notice:'deliveryNotice', out:'salesOut' }[doc.kind]) === lock.document_type && doc.billNo === lock.bill_no)
    && lockReceipts.some(r => receiptIds.has(r.receiptId) && r.documentType === lock.document_type && r.billNo === lock.bill_no), 'A105_LOCK_OWNERSHIP_RECEIPT_REQUIRED');
  for (const lock of expiredLockRows) check(expirationReceipts.some(r => receiptIds.has(r.receiptId) && r.documentType === lock.document_type && r.billNo === lock.bill_no
    && Number.isFinite(Date.parse(r.observedAt)) && Number.isFinite(Date.parse(lock.expires_at)) && Date.parse(lock.expires_at) <= Date.parse(r.observedAt)), 'A105_EXPIRED_LOCK_RECEIPT_REQUIRED');
  const deltaBindings = Object.entries(protectedDelta).map(([table,d]) => `
    IF EXISTS(SELECT 1 FROM jsonb_array_elements(${jsonRaw(d.before)}) v WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements(${jsonRaw(baseline[table])}) b0 WHERE b0=v))
      OR EXISTS(SELECT 1 FROM jsonb_array_elements(${jsonRaw(d.after)}) v WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements(${jsonRaw(expected[table])}) a0 WHERE a0=v))
    THEN RAISE EXCEPTION 'A105_PROTECTED_DELTA_SNAPSHOT_BINDING'; END IF;
    ${table === 'sys_user' ? `IF jsonb_array_length(${jsonRaw(d.before)})<>1 OR jsonb_array_length(${jsonRaw(d.after)})<>1
      OR (${jsonRaw(d.before)}->0->>'id') IS DISTINCT FROM ${lit(context.actorId)} OR (${jsonRaw(d.after)}->0->>'id') IS DISTINCT FROM ${lit(context.actorId)}
      OR ((${jsonRaw(d.before)}->0)-ARRAY['active_session_token','active_session_started_at','last_session_replaced_at','failed_login_count','locked_until','last_login_at','updated_at','version']) IS DISTINCT FROM ((${jsonRaw(d.after)}->0)-ARRAY['active_session_token','active_session_started_at','last_session_replaced_at','failed_login_count','locked_until','last_login_at','updated_at','version'])
      OR (${jsonRaw(d.after)}->0->>'version')::bigint<(${jsonRaw(d.before)}->0->>'version')::bigint
      THEN RAISE EXCEPTION 'A105_ACTOR_SESSION_DELTA_ONLY'; END IF;` : table === 'sys_session_account_scope' ? `IF EXISTS(SELECT 1 FROM jsonb_array_elements(${jsonRaw(d.before)}||${jsonRaw(d.after)}) v WHERE (v->>'user_id') IS DISTINCT FROM ${lit(context.actorId)}) THEN RAISE EXCEPTION 'A105_FOREIGN_SESSION_SCOPE_DELTA'; END IF;` : table === 'sys_operation_log' ? `IF jsonb_array_length(${jsonRaw(d.before)})<>0 OR EXISTS(SELECT 1 FROM jsonb_array_elements(${jsonRaw(d.after)}) v WHERE (v->>'actor_username') IS DISTINCT FROM ${lit(context.actorUsername)} OR (v->>'operated_by') IS DISTINCT FROM ${lit(context.actorId)} OR ((v->>'account_set_id')=${lit(context.accountSetId)} OR ((v->'account_set_id')='null'::jsonb AND v->>'account_set_code'='platform' AND v->>'account_set_name'='平台' AND v->>'module_code'='SYSTEM' AND v->>'action_code'='LOGIN' AND v->>'target_type'='sys_user' AND v->>'target_id'=${lit(context.actorId)} AND (v->>'target_no') IS NOT DISTINCT FROM '' AND v->>'actor_type'='USER' AND (v->>'success')::boolean IS TRUE AND v->'before_state'='null'::jsonb AND v->'after_state'='null'::jsonb AND EXISTS(SELECT 1 FROM jsonb_array_elements(${json(loginLogs)}) l WHERE l->>'id'=v->>'id'))) IS NOT TRUE OR EXISTS(SELECT 1 FROM jsonb_array_elements(${jsonRaw(baseline[table])}) old WHERE old->>'id'=v->>'id')) THEN RAISE EXCEPTION 'A105_NEW_OWN_ACTOR_LOGS_ONLY'; END IF;
      IF EXISTS(SELECT 1 FROM jsonb_array_elements(${json(loginLogs)}) l WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements(${jsonRaw(d.after)}) v WHERE v->>'id'=l->>'id')) THEN RAISE EXCEPTION 'A105_LOGIN_LOG_DELTA_BINDING'; END IF;` : `IF EXISTS(SELECT 1 FROM jsonb_array_elements(${jsonRaw(d.before)}||${jsonRaw(d.after)}) v WHERE (v->>'account_set_id') IS DISTINCT FROM ${lit(context.accountSetId)} OR (v->>'document_type') NOT IN ('salesOrder','deliveryNotice','salesOut')) THEN RAISE EXCEPTION 'A105_ONLY_CURRENT_NUMBER_TYPES'; END IF;`}`).join('\n');

  const documentProofs = registry.documents.map(doc => ({ ...doc,
    creationHeaderRowsCanonical: completed.get(doc.creationReceipt.receiptId).after[A105_DOCUMENTS[doc.kind][0]],
    deletionHeaderRowsCanonical: doc.state === 'DELETED' ? completed.get(doc.deletionReceipt.receiptId).before[A105_DOCUMENTS[doc.kind][0]] : '[]' }));
  const currentPlan = tables.map(table => ({ table, beforeCanonical: expected[table] }));
  const idsJson = json(deleted);
  const locks = jsonRaw(registry.ownedLocksCanonical ?? '[]');
  const expiredLocks = jsonRaw(registry.originalExpiredLocksCanonical ?? '[]');
  const keepLogs = json(registry.keptOperationLogIds ?? []);
  const normalized = (expr, table, kind) => {
    const delta = protectedDelta[table];
    const exclusions = [
      `EXISTS(SELECT 1 FROM jsonb_array_elements_text(${idsJson}->${lit(table)}) own WHERE own=v->>'id')`,
      ...(table === 'inv_stock_balance' ? [`v->>'id'=${lit(balanceId)}`] : []),
      ...(table === 'doc_edit_lock' ? [`v IN (SELECT value FROM jsonb_array_elements(${locks}))`, ...(kind === 'baseline' ? [`v IN (SELECT value FROM jsonb_array_elements(${expiredLocks}))`] : [])] : []),
      ...(delta ? [`v IN (SELECT value FROM jsonb_array_elements(${jsonRaw(delta[kind === 'baseline' ? 'before' : 'after'])}))`] : [])
    ];
    return `(SELECT COALESCE(jsonb_agg(v ORDER BY v::text),'[]'::jsonb) FROM jsonb_array_elements(${expr}) v WHERE NOT (${exclusions.join(' OR ')}))`;
  };
  const originalGuard = tables.map(table => `IF ${normalized(jsonRaw(expected[table]), table, 'current')} IS DISTINCT FROM ${normalized(jsonRaw(baseline[table]), table, 'baseline')}
      THEN RAISE EXCEPTION 'A105_UNREGISTERED_TABLE_DELTA'; END IF;`).join('\n');
  const postGuard = tables.map(table => {
    if (table === 'inv_stock_balance') return `IF ${normalized(rowsSql(table),table,'current')} IS DISTINCT FROM ${normalized(jsonRaw(expected[table]),table,'current')}
      THEN RAISE EXCEPTION 'A105_OTHER_BALANCE_CHANGED'; END IF;`;
    if (table === 'doc_edit_lock') return `IF ${rowsSql(table)} IS DISTINCT FROM (SELECT COALESCE(jsonb_agg(v ORDER BY v::text),'[]'::jsonb) FROM (
      SELECT v FROM jsonb_array_elements(${jsonRaw(expected[table])}) v WHERE v NOT IN (SELECT value FROM jsonb_array_elements(${locks}))
      UNION ALL SELECT value FROM jsonb_array_elements(${expiredLocks})) restored(v)) THEN RAISE EXCEPTION 'A105_LOCK_POSTIMAGE'; END IF;`;
    return `IF ${rowsSql(table)} IS DISTINCT FROM (SELECT COALESCE(jsonb_agg(v ORDER BY v::text),'[]'::jsonb)
      FROM jsonb_array_elements(${jsonRaw(expected[table])}) v WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(${idsJson}->${lit(table)}) own WHERE own=v->>'id'))
      THEN RAISE EXCEPTION 'A105_COMPLETE_TABLE_POSTIMAGE'; END IF;`;
  }).join('\n');
  const statement = `BEGIN; SET LOCAL timezone TO 'UTC'; SET LOCAL statement_timeout TO '45s'; SET LOCAL lock_timeout TO '5s';
    LOCK TABLE ${tables.map(t => 'public.' + ident(t)).join(',')} IN ACCESS EXCLUSIVE MODE;
    DO $a105_owned$ DECLARE item jsonb; observed jsonb; n bigint; fk record; join_sql text; child_sql text;
      b jsonb := ${jsonRaw(inventory.baselineRowCanonical)}; latest jsonb := ${jsonRaw(inventory.currentRowCanonical)};
      owned jsonb := ${idsJson}; old_seq jsonb; old_version bigint; quantity_changed boolean;
    BEGIN
      IF current_database()<>${lit(context.database)} OR current_user<>${lit(context.user)}
        OR (SELECT oid::text FROM pg_database WHERE datname=current_database())<>${lit(String(context.databaseOid))}
        OR (SELECT system_identifier::text FROM pg_control_system())<>${lit(String(context.systemIdentifier))}
        OR NOT EXISTS(SELECT 1 FROM public.sys_account_set WHERE id=${lit(context.accountSetId)}::uuid AND code='BLD-TEST' AND schema_name='public')
      THEN RAISE EXCEPTION 'A105_TARGET_IDENTITY_CHANGED'; END IF;
      IF (SELECT jsonb_agg(tablename ORDER BY tablename) FROM pg_tables WHERE schemaname='public') IS DISTINCT FROM ${json([...tables].sort())}
      OR (SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.table_name,x.ordinal_position),'[]'::jsonb) FROM
        (SELECT table_name,column_name,ordinal_position,data_type,is_nullable,column_default FROM information_schema.columns WHERE table_schema='public') x) IS DISTINCT FROM ${jsonRaw(metadata)}
      THEN RAISE EXCEPTION 'A105_METADATA_CHANGED'; END IF;
      FOR item IN SELECT value FROM jsonb_array_elements(${json(currentPlan)}) LOOP
        EXECUTE format('SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)::text),''[]''::jsonb) FROM public.%I r',item->>'table') INTO observed;
        IF observed IS DISTINCT FROM (item->>'beforeCanonical')::jsonb THEN RAISE EXCEPTION 'A105_FULL_TABLE_CAS_REFUSAL'; END IF;
      END LOOP;
      ${originalGuard}
      IF (SELECT count(*) FROM jsonb_array_elements(${jsonRaw(baseline.inv_stock_balance)}) v WHERE v->>'id'=${lit(balanceId)})<>1
        OR b IS DISTINCT FROM (SELECT v FROM jsonb_array_elements(${jsonRaw(baseline.inv_stock_balance)}) v WHERE v->>'id'=${lit(balanceId)})
        OR b->>'id' IS DISTINCT FROM ${lit(balanceId)} OR latest->>'id' IS DISTINCT FROM ${lit(balanceId)}
        OR b->>'account_set_id' IS DISTINCT FROM ${lit(context.accountSetId)}
      THEN RAISE EXCEPTION 'A105_BASELINE_BALANCE_BINDING'; END IF;
      IF NOT EXISTS(SELECT 1 FROM public.sys_account_set WHERE id=${lit(context.accountSetId)}::uuid AND inventory_opening_locked=TRUE)
      THEN RAISE EXCEPTION 'A105_PREPARED_SEALED_BASELINE_REQUIRED'; END IF;
      ${deltaBindings}
      IF EXISTS(SELECT 1 FROM jsonb_array_elements(${locks}) v WHERE EXISTS(SELECT 1 FROM jsonb_array_elements(${jsonRaw(baseline.doc_edit_lock)}) old WHERE old->>'document_type'=v->>'document_type' AND old->>'bill_no'=v->>'bill_no'))
        OR EXISTS(SELECT 1 FROM jsonb_array_elements(${expiredLocks}) v WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements(${jsonRaw(baseline.doc_edit_lock)}) old WHERE old=v)
          OR EXISTS(SELECT 1 FROM public.doc_edit_lock r WHERE r.document_type=v->>'document_type' AND r.bill_no=v->>'bill_no'))
      THEN RAISE EXCEPTION 'A105_BASELINE_LOCK_BINDING'; END IF;
      ${DELETE_ORDER.map(table => `IF EXISTS(SELECT 1 FROM jsonb_array_elements(${jsonRaw(baseline[table])}) original WHERE original->>'id' IN (SELECT jsonb_array_elements_text(owned->${lit(table)}))) THEN RAISE EXCEPTION 'A105_BASELINE_ROW_CANNOT_BE_OWNED'; END IF;`).join('\n')}
      ${Object.entries(A105_DOCUMENTS).map(([kind,[header,line,parent]]) => `FOR item IN SELECT value FROM jsonb_array_elements(${json(documentProofs)}) WHERE value->>'kind'=${lit(kind)} LOOP
        IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements((item->>'creationHeaderRowsCanonical')::jsonb) h WHERE h->>'id'=item->>'id' AND h->>'bill_no'=item->>'billNo' AND h->>'created_by'=${lit(context.actorId)})
          OR EXISTS(SELECT 1 FROM jsonb_array_elements(${jsonRaw(baseline[header])}) h WHERE h->>'id'=item->>'id' OR h->>'bill_no'=item->>'billNo')
          OR (item->>'state'='DELETED' AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements((item->>'deletionHeaderRowsCanonical')::jsonb) h WHERE h->>'id'=item->>'id' AND h->>'bill_no'=item->>'billNo' AND h->>'created_by'=${lit(context.actorId)}))
        THEN RAISE EXCEPTION 'A105_PRIVATE_DOCUMENT_CREATOR_PROOF_REQUIRED'; END IF;
        IF item->>'state'='LIVE' THEN
          IF NOT EXISTS(SELECT 1 FROM public.${ident(header)} h WHERE h.id::text=item->>'id' AND h.bill_no=item->>'billNo' AND h.created_by=${lit(context.actorId)}::uuid)
            OR EXISTS(SELECT 1 FROM public.${ident(line)} l WHERE l.id::text IN (SELECT jsonb_array_elements_text(item->'lineIds')) AND l.${ident(parent)}::text<>item->>'id')
            OR (SELECT count(*) FROM public.${ident(line)} l WHERE l.${ident(parent)}::text=item->>'id')<>jsonb_array_length(item->'lineIds')
          THEN RAISE EXCEPTION 'A105_DOCUMENT_LINE_IDENTITY_MISMATCH'; END IF;
        ELSE IF EXISTS(SELECT 1 FROM public.${ident(header)} h WHERE h.id::text=item->>'id') OR EXISTS(SELECT 1 FROM public.${ident(line)} l WHERE l.${ident(parent)}::text=item->>'id') THEN RAISE EXCEPTION 'A105_DELETED_DOCUMENT_REAPPEARED'; END IF; END IF;
      END LOOP;`).join('\n')}
      ${Object.entries(A105_DOCUMENTS).map(([kind]) => {
        const type={order:'salesOrder',notice:'deliveryNotice',out:'salesOut'}[kind];
        const docs=registry.documents.filter(d=>d.kind===kind), prefix={order:'XSDD',notice:'FHTZD',out:'XSCKD'}[kind];
        return `IF ${docs.length}>0 THEN
          SELECT to_jsonb(r) INTO observed FROM public.document_number_sequence r WHERE r.account_set_id=${lit(context.accountSetId)}::uuid AND r.document_type=${lit(type)};
          SELECT v INTO old_seq FROM jsonb_array_elements(${jsonRaw(baseline.document_number_sequence)}) v WHERE v->>'account_set_id'=${lit(context.accountSetId)} AND v->>'document_type'=${lit(type)};
          IF observed IS NULL OR (observed->>'last_number')::bigint<>COALESCE((old_seq->>'last_number')::bigint,0)+${docs.length}
            OR (observed->>'version')::bigint<>COALESCE((old_seq->>'version')::bigint,0)+${docs.length}
            OR (old_seq IS NOT NULL AND (observed-ARRAY['last_number','version','updated_at']) IS DISTINCT FROM (old_seq-ARRAY['last_number','version','updated_at']))
            OR (old_seq IS NULL AND (observed->>'prefix' IS DISTINCT FROM ${lit(prefix)} OR (observed->>'width')::int IS DISTINCT FROM 6 OR (observed->>'enabled')::boolean IS DISTINCT FROM TRUE))
          THEN RAISE EXCEPTION 'A105_NUMBERING_NATURAL_PROGRESS'; END IF;
          ${docs.map((doc,i)=>`IF ${lit(doc.billNo)} IS DISTINCT FROM (observed->>'prefix')||LPAD((COALESCE((old_seq->>'last_number')::bigint,0)+${i+1})::text,(observed->>'width')::int,'0') THEN RAISE EXCEPTION 'A105_NUMBER_ALLOCATION_RECEIPT_MISMATCH'; END IF;`).join('\n')}
        END IF;`;
      }).join('\n')}
      FOR item IN SELECT value FROM jsonb_array_elements(${json(inventory.postings)}) LOOP
        SELECT to_jsonb(r) INTO observed FROM public.inv_stock_txn r WHERE r.id::text=item->>'id';
        IF observed IS NULL OR observed->>'account_set_id' IS DISTINCT FROM b->>'account_set_id' OR observed->>'product_id' IS DISTINCT FROM b->>'product_id' OR observed->>'warehouse_id' IS DISTINCT FROM b->>'warehouse_id'
          OR (observed->>'qty_delta')::numeric IS DISTINCT FROM (item->>'onHandDelta')::numeric
          OR observed->>'source_bill_no' IS DISTINCT FROM item->>'sourceIdentity' THEN RAISE EXCEPTION 'A105_POSTING_FACT_MISMATCH'; END IF;
        IF item->>'kind'='notice' THEN
          IF observed->>'posting_action' IS DISTINCT FROM 'RESERVE' OR observed->>'trace_quality' IS DISTINCT FROM 'EXACT' OR observed->>'source_bill_type' IS DISTINCT FROM 'DELIVERY_NOTICE' OR observed->>'txn_type' IS DISTINCT FROM 'DELIVERY_NOTICE_RESERVE' OR (item->>'onHandDelta')::numeric<>0
            OR NOT EXISTS(SELECT 1 FROM public.delivery_notice_line l WHERE l.id::text=observed->>'source_bill_line_id' AND l.bill_id::text=observed->>'source_bill_id' AND l.qty=(item->>'reservedDelta')::numeric AND l.id::text IN (SELECT jsonb_array_elements_text(owned->'delivery_notice_line')))
          THEN RAISE EXCEPTION 'A105_RESERVATION_SOURCE_MISMATCH'; END IF;
        ELSIF item->>'kind'='out' THEN
          IF observed->>'posting_action' IS DISTINCT FROM 'AUDIT' OR observed->>'trace_quality' IS DISTINCT FROM 'EXACT' OR observed->>'source_bill_type' IS DISTINCT FROM 'SALES_OUT' OR observed->>'txn_type' IS DISTINCT FROM 'SALES_OUT' OR (item->>'reservedDelta')::numeric<>(item->>'onHandDelta')::numeric
            OR NOT EXISTS(SELECT 1 FROM public.sales_out_line l WHERE l.id::text=observed->>'source_bill_line_id' AND l.bill_id::text=observed->>'source_bill_id' AND l.qty=-(item->>'onHandDelta')::numeric AND l.id::text IN (SELECT jsonb_array_elements_text(owned->'sales_out_line')))
          THEN RAISE EXCEPTION 'A105_SHIPMENT_SOURCE_MISMATCH'; END IF;
        ELSIF item->>'kind'='seed' THEN
          IF observed->>'trace_quality' IS DISTINCT FROM 'TEST' OR observed->>'posting_action' IS DISTINCT FROM 'AUDIT' OR observed->>'txn_type' IS DISTINCT FROM 'A105_SEED_IN' OR observed->>'source_bill_type' IS DISTINCT FROM item->>'sourceIdentity' OR item->>'sourceIdentity' NOT LIKE 'A105:%' OR (item->>'reservedDelta')::numeric<>0 THEN RAISE EXCEPTION 'A105_SEED_SOURCE_MISMATCH'; END IF;
        ELSE RAISE EXCEPTION 'A105_UNKNOWN_POSTING_KIND'; END IF;
      END LOOP;
      FOR item IN SELECT value FROM jsonb_array_elements(${json(registry.documents ?? [])}) LOOP
        IF EXISTS(SELECT 1 FROM jsonb_array_elements(${jsonRaw(baseline.sales_order)} || ${jsonRaw(baseline.delivery_notice)} || ${jsonRaw(baseline.sales_out)}) r WHERE r->>'id'=item->>'id' OR r->>'bill_no'=item->>'billNo')
        THEN RAISE EXCEPTION 'A105_BASELINE_DOCUMENT_CANNOT_BE_OWNED'; END IF;
      END LOOP;
      FOR fk IN SELECT c.*,pn.nspname parent_schema,p.relname parent_table,cn.nspname child_schema,ch.relname child_table
        FROM pg_constraint c JOIN pg_class p ON p.oid=c.confrelid JOIN pg_namespace pn ON pn.oid=p.relnamespace
        JOIN pg_class ch ON ch.oid=c.conrelid JOIN pg_namespace cn ON cn.oid=ch.relnamespace
        WHERE c.contype='f' AND pn.nspname='public' AND p.relname IN (${DELETE_ORDER.map(lit).join(',')}) LOOP
        SELECT string_agg(format('c.%I=p.%I',ca.attname,pa.attname),' AND ' ORDER BY ck.ord) INTO join_sql
          FROM unnest(fk.conkey) WITH ORDINALITY ck(num,ord) JOIN unnest(fk.confkey) WITH ORDINALITY pk(num,ord) USING(ord)
          JOIN pg_attribute ca ON ca.attrelid=fk.conrelid AND ca.attnum=ck.num JOIN pg_attribute pa ON pa.attrelid=fk.confrelid AND pa.attnum=pk.num;
        child_sql := CASE WHEN fk.child_schema='public' AND owned ? fk.child_table
          THEN format('NOT (to_jsonb(c)->>''id''=ANY(ARRAY(SELECT jsonb_array_elements_text($1->%L))))',fk.child_table) ELSE 'TRUE' END;
        EXECUTE format('SELECT count(*) FROM %I.%I c JOIN %I.%I p ON %s WHERE p.id::text=ANY(ARRAY(SELECT jsonb_array_elements_text($1->%L))) AND (%s)',fk.child_schema,fk.child_table,fk.parent_schema,fk.parent_table,join_sql,fk.parent_table,child_sql) INTO n USING owned;
        IF n<>0 THEN RAISE EXCEPTION 'A105_EXTERNAL_FK_REFERENCE'; END IF;
      END LOOP;
      ${tables.map(table => `IF EXISTS(SELECT 1 FROM public.${ident(table)} r WHERE
        NOT EXISTS(SELECT 1 FROM jsonb_array_elements_text(owned->${lit(table)}) own WHERE own=to_jsonb(r)->>'id')
        AND NOT (${table === 'doc_edit_lock' ? `to_jsonb(r) IN (SELECT value FROM jsonb_array_elements(${locks}))` : table === 'sys_operation_log' ? `r.id::text IN (SELECT jsonb_array_elements_text(${keepLogs}))` : 'FALSE'})
        AND EXISTS(SELECT 1 FROM jsonb_path_query(to_jsonb(r),'$.** ? (@.type() == "string")') leaf WHERE leaf#>>'{}'=ANY(ARRAY[${[...new Set(needles)].map(lit).join(',')}]::text[])))
        THEN RAISE EXCEPTION 'A105_EXTERNAL_LOGICAL_REFERENCE'; END IF;`).join('\n')}
      IF (SELECT to_jsonb(r) FROM public.inv_stock_balance r WHERE id=${lit(balanceId)}::uuid) IS DISTINCT FROM latest
        OR (latest-ARRAY['qty_on_hand','qty_reserved','qty_available','version','updated_at']) IS DISTINCT FROM (b-ARRAY['qty_on_hand','qty_reserved','qty_available','version','updated_at'])
        OR (latest->>'qty_on_hand')::numeric<>(b->>'qty_on_hand')::numeric+(SELECT COALESCE(sum((p->>'onHandDelta')::numeric),0) FROM jsonb_array_elements(${json(inventory.postings)}) p)
        OR (latest->>'qty_reserved')::numeric<>(b->>'qty_reserved')::numeric+(SELECT COALESCE(sum((p->>'reservedDelta')::numeric),0) FROM jsonb_array_elements(${json(inventory.postings)}) p)
        OR (latest->>'qty_available')::numeric<>(latest->>'qty_on_hand')::numeric-(latest->>'qty_reserved')::numeric
        OR (latest->>'version')::bigint<>(b->>'version')::bigint+${inventory.postings.length}
      THEN RAISE EXCEPTION 'A105_INVENTORY_DELTA_MISMATCH'; END IF;
      FOR item IN SELECT value FROM jsonb_array_elements(${json(registry.receivables ?? [])}) LOOP
        IF NOT EXISTS(SELECT 1 FROM public.ar_receivable ar JOIN public.sales_out so ON so.bill_no=ar.source_bill_no
          WHERE ar.id::text=item->>'id' AND so.bill_no=item->>'sourceIdentity' AND so.id::text IN (SELECT jsonb_array_elements_text(owned->'sales_out'))
            AND so.status='AUDITED' AND ar.customer_id=so.customer_id AND ar.currency=so.currency AND ar.amount=so.total_amount
            AND ar.received_amount=0 AND ar.return_offset_amount=0 AND ar.status='OPEN' AND ar.bill_no='YS-'||so.bill_no)
          OR EXISTS(SELECT 1 FROM public.ar_receipt_allocation WHERE receivable_id::text=item->>'id')
          OR EXISTS(SELECT 1 FROM public.sales_return_finance_allocation WHERE receivable_id::text=item->>'id')
        THEN RAISE EXCEPTION 'A105_EXACT_UNSETTLED_AR_SOURCE_REQUIRED'; END IF;
      END LOOP;
      ${DELETE_ORDER.map(table => `DELETE FROM public.${ident(table)} WHERE id::text IN (SELECT jsonb_array_elements_text(owned->${lit(table)})); GET DIAGNOSTICS n=ROW_COUNT;
        IF n<>${deleted[table].length} THEN RAISE EXCEPTION 'A105_EXACT_DELETE_COUNT'; END IF;`).join('\n')}
      DELETE FROM public.doc_edit_lock r WHERE to_jsonb(r) IN (SELECT value FROM jsonb_array_elements(${locks})); GET DIAGNOSTICS n=ROW_COUNT;
      IF n<>jsonb_array_length(${locks}) THEN RAISE EXCEPTION 'A105_TYPED_LOCK_DELETE_COUNT'; END IF;
      INSERT INTO public.doc_edit_lock SELECT * FROM jsonb_populate_recordset(NULL::public.doc_edit_lock,${expiredLocks}); GET DIAGNOSTICS n=ROW_COUNT;
      IF n<>jsonb_array_length(${expiredLocks}) THEN RAISE EXCEPTION 'A105_EXPIRED_LOCK_RESTORE_COUNT'; END IF;
      old_version := (latest->>'version')::bigint;
      quantity_changed := (latest->'qty_on_hand' IS DISTINCT FROM b->'qty_on_hand' OR latest->'qty_reserved' IS DISTINCT FROM b->'qty_reserved' OR latest->'qty_available' IS DISTINCT FROM b->'qty_available');
      IF quantity_changed THEN UPDATE public.inv_stock_balance SET qty_on_hand=(b->>'qty_on_hand')::numeric,qty_reserved=(b->>'qty_reserved')::numeric,qty_available=(b->>'qty_available')::numeric,version=version+1,updated_at=transaction_timestamp() WHERE id=${lit(balanceId)}::uuid AND to_jsonb(inv_stock_balance)=latest;
        GET DIAGNOSTICS n=ROW_COUNT; IF n<>1 THEN RAISE EXCEPTION 'A105_BALANCE_RESTORE_CAS'; END IF; END IF;
      SELECT to_jsonb(r) INTO observed FROM public.inv_stock_balance r WHERE id=${lit(balanceId)}::uuid;
      IF (observed-ARRAY['qty_on_hand','qty_reserved','qty_available','version','updated_at']) IS DISTINCT FROM (latest-ARRAY['qty_on_hand','qty_reserved','qty_available','version','updated_at'])
        OR observed->'qty_on_hand' IS DISTINCT FROM b->'qty_on_hand' OR observed->'qty_reserved' IS DISTINCT FROM b->'qty_reserved' OR observed->'qty_available' IS DISTINCT FROM b->'qty_available'
        OR (observed->>'version')::bigint<>old_version+(CASE WHEN quantity_changed THEN 1 ELSE 0 END)
        OR (quantity_changed AND (observed->>'updated_at')::timestamptz IS DISTINCT FROM transaction_timestamp())
        OR (NOT quantity_changed AND observed IS DISTINCT FROM latest)
      THEN RAISE EXCEPTION 'A105_BALANCE_POSTIMAGE'; END IF;
      ${postGuard}
    END $a105_owned$; COMMIT;
    SELECT jsonb_build_object('terminal','COMMIT','protectedTables',105,'numberingPreserved',TRUE);`;
  return statement;
}

export function createA105OwnedRecovery(owner) {
  check(owner?.taskId === 'A105' && ['assertOwnedScope','observeCanonical','persistPrivate','validateRequestDelta','freezeRestorePlan','sqlPrivate','closeAndDrainRequestFence','verifyRestored'].every(key => typeof owner[key] === 'function'), 'A105_BOUND_OWNER_REQUIRED');
  let initialized = false, unknown = false, pending = 0, commitAttempted = false;
  const intents = [];
  return {
    async initialize() { await owner.assertOwnedScope(); const snapshot = await owner.observeCanonical(); await owner.persistPrivate('baseline', snapshot); initialized = true; return { initialSalesOutSequenceRows: JSON.parse(snapshot.tables.document_number_sequence).filter(row => row.account_set_id === snapshot.accountSetId && row.document_type === 'salesOut').length }; },
    assertReady() { check(initialized && !unknown && !commitAttempted, 'A105_OWNED_BUSINESS_RECOVERY_REQUIRED'); },
    async beforeRequest(intent) {
      this.assertReady(); const item = { index: intents.length, intent, before: await owner.observeCanonical(), state: 'INTENT' };
      intents.push(item); pending++; await owner.persistPrivate('intent', item); return item;
    },
    async afterRequest(item, receipt) {
      try {
        await owner.persistPrivate('receipt', { index: item.index, receipt });
        const after = await owner.observeCanonical();
        await owner.validateRequestDelta(item, receipt, after);
        item.state = 'COMPLETE'; await owner.persistPrivate('confirmed', { index: item.index, after });
      } catch (error) { unknown = true; item.state = 'UNKNOWN'; throw error; } finally { pending--; }
    },
    async markUnknown(item) { unknown = true; if (item.state === 'INTENT') { item.state = 'UNKNOWN'; pending--; } await owner.persistPrivate('unknown', { index: item.index }); },
    async recordPublicBoundary(intent, operation) {
      const item = await this.beforeRequest(intent);
      try { const receipt = await operation(); await this.afterRequest(item, receipt); return receipt; }
      catch (error) { if (item.state === 'INTENT') await this.markUnknown(item); throw error; }
    },
    async cleanup(clientClosure) {
      check(clientClosure?.clientsClosed && clientClosure.errors?.length === 0 && pending === 0 && !unknown && !commitAttempted, 'A105_CLIENT_OR_REQUEST_CLOSURE_UNPROVEN');
      const fence = await owner.closeAndDrainRequestFence();
      check(fence?.state === 'CLOSED' && fence.activeCount === 0 && fence.runId === owner.runId
        && Array.isArray(fence.pendingRequestIds) && fence.pendingRequestIds.length === 0
        && Array.isArray(fence.uncertainRequestIds) && fence.uncertainRequestIds.length === 0, 'A105_REQUEST_FENCE_CLOSURE_UNPROVEN');
      const plan = await owner.freezeRestorePlan({ intents, fence, current: await owner.observeCanonical() });
      const statement = buildA105RestoreSql(plan);
      await owner.persistPrivate('cleanup-frozen', plan); commitAttempted = true;
      await owner.persistPrivate('commit-intent', { commitAttempted });
      try {
        const receipt = await owner.sqlPrivate(statement); await owner.persistPrivate('commit-receipt', receipt);
        check(receipt.terminal === 'COMMIT' && receipt.protectedTables === 105 && receipt.numberingPreserved === true, 'A105_COMMIT_RECEIPT_REQUIRED');
        const after = await owner.observeCanonical(); await owner.verifyRestored(plan, after);
        return { ok: true, originalRowsProtected: true, numberingPreserved: true, commitAttempts: 1 };
      } catch (error) { unknown = true; await owner.persistPrivate('cleanup-unknown', { commitAttempted }); throw error; }
    },
    state() { return { initialized, unknown, pending, commitAttempted }; }
  };
}

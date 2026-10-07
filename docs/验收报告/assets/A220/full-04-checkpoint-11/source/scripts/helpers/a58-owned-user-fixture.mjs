import assert from 'node:assert/strict';
import { pbkdf2Sync, timingSafeEqual, createHash } from 'node:crypto';

const tables = { users: 'sys_user', roles: 'sys_user_role', grants: 'sys_user_account_set', scopes: 'sys_session_account_scope', logs: 'sys_operation_log' };
export const canonical = value => Array.isArray(value) ? `[${value.map(canonical).join(',')}]`
  : value && typeof value === 'object' ? `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}` : JSON.stringify(value);
const same = (a, b) => canonical(a) === canonical(b);
const requireCondition = (value, label) => assert(value, `A58 ${label}`);
const literal = value => `'${String(value).replaceAll("'", "''")}'`;
const identifier = value => { requireCondition(/^[a-z][a-z0-9_]{0,62}$/.test(value), 'invalid SQL identifier'); return `"${value}"`; };
const uuidList = values => { requireCondition(values.every(value => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value)), 'invalid UUID'); return values.length ? values.map(value => `${literal(value)}::uuid`).join(',') : 'NULL::uuid'; };
const digest = value => createHash('sha256').update(canonical(value)).digest('hex');
const securePasswordFunctionBody = `
BEGIN
    IF NEW.password_hash IS NULL OR NOT (
        NEW.password_hash = '{disabled}' OR
        NEW.password_hash ~ '^[{]pbkdf2-sha256-v1[}][0-9a-f]{96}$'
    ) THEN
        RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Invalid credential storage format';
    END IF;
    RETURN NEW;
END;
`;

// A196's ordinary UI-created user model is reused here. UI users have no fixture
// sentinel and must never be passed to the r_* principal recovery helper.
export function createA58OwnedUserFixture({ sql, username, displayName, startedAt, adminId, adminUsername, password, persist }) {
  let metadata = null, dependencies = null, creationSnapshot = null, latest = null, userId = '', latestExpected = { successfulLogins: 0, resets: 0, ordinaryLogouts: 0 };
  const user = process.env.JDY_DATABASE_USER || 'jdy';
  const knownLogs = new Map(), knownScopeTokens = new Set();
  const jsonSql = statement => JSON.parse(sql(statement));
function metadataSnapshotSql() {
  const targets = Object.values(tables).map(table => `${literal(`public.${table}`)}::regclass`).join(',');
  return `/* A58 metadata */ SELECT jsonb_build_object(
    'databaseOid',(SELECT oid::text FROM pg_database WHERE datname=current_database()),'schemaOid',(SELECT oid::text FROM pg_namespace WHERE nspname='public'),
    'tables',(SELECT jsonb_agg(jsonb_build_object('name',c.relname,'oid',c.oid::text,'unsafe',c.relkind<>'r' OR c.relrowsecurity OR c.relforcerowsecurity
      OR EXISTS(SELECT 1 FROM pg_rewrite r WHERE r.ev_class=c.oid)
      OR EXISTS(SELECT 1 FROM pg_inherits i WHERE i.inhrelid=c.oid OR i.inhparent=c.oid),
      'triggers',(SELECT COALESCE(jsonb_agg(jsonb_build_object('oid',t.oid::text,'name',t.tgname,'definition',pg_get_triggerdef(t.oid),
        'type',t.tgtype,'enabled',t.tgenabled,'columns',ARRAY(SELECT a.attname FROM unnest(t.tgattr) WITH ORDINALITY x(attnum,position)
          JOIN pg_attribute a ON a.attrelid=t.tgrelid AND a.attnum=x.attnum ORDER BY x.position),
        'args',encode(t.tgargs,'hex'),'when',pg_get_expr(t.tgqual,t.tgrelid),'oldTable',t.tgoldtable,'newTable',t.tgnewtable,
        'constraintOid',t.tgconstraint::text,'deferrable',t.tgdeferrable,'initiallyDeferred',t.tginitdeferred,
        'function',jsonb_build_object('oid',p.oid::text,'schema',n.nspname,'name',p.proname,'owner',pg_get_userbyid(p.proowner),
          'language',l.lanname,'kind',p.prokind,'returns',format_type(p.prorettype,NULL),'securityDefiner',p.prosecdef,
          'leakproof',p.proleakproof,'strict',p.proisstrict,'returnsSet',p.proretset,'volatility',p.provolatile,'parallel',p.proparallel,
          'argumentCount',p.pronargs,'argumentDefaults',p.pronargdefaults,'argumentTypes',p.proargtypes::text,
          'defaultExpression',p.proargdefaults::text,'variadic',p.provariadic::text,'support',p.prosupport::oid::text,
          'config',p.proconfig,'source',p.prosrc,'binary',p.probin,'sqlBody',p.prosqlbody::text,
          'allArgTypes',p.proallargtypes,'argModes',p.proargmodes,'argNames',p.proargnames,'definition',pg_get_functiondef(p.oid))) ORDER BY t.tgname),'[]'::jsonb)
        FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_language l ON l.oid=p.prolang
        WHERE t.tgrelid=c.oid AND NOT t.tgisinternal),
      'columns',(SELECT jsonb_agg(jsonb_build_object('name',a.attname,'type',format_type(a.atttypid,a.atttypmod),'notNull',a.attnotnull,'default',pg_get_expr(d.adbin,d.adrelid)) ORDER BY a.attnum)
        FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped)) ORDER BY c.relname) FROM pg_class c WHERE c.oid IN (${targets})),
    'foreignKeys',(SELECT COALESCE(jsonb_agg(jsonb_build_object('oid',f.oid::text,'definition',pg_get_constraintdef(f.oid),'schema',n.nspname,'table',c.relname,
      'column',a.attname,'targetColumn',b.attname,'width',array_length(f.conkey,1),'targetWidth',array_length(f.confkey,1),'unsafe',c.relkind<>'r' OR c.relrowsecurity OR c.relforcerowsecurity) ORDER BY f.oid),'[]'::jsonb)
      FROM pg_constraint f JOIN pg_class c ON c.oid=f.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace
      LEFT JOIN pg_attribute a ON a.attrelid=f.conrelid AND a.attnum=f.conkey[1] LEFT JOIN pg_attribute b ON b.attrelid=f.confrelid AND b.attnum=f.confkey[1]
      WHERE f.contype='f' AND f.confrelid IN (${targets})),
    'logSchemas',(SELECT jsonb_agg(schemaname ORDER BY schemaname) FROM pg_tables WHERE tablename='sys_operation_log'),
    'markerTables',(SELECT COALESCE(jsonb_agg(jsonb_build_object('schema',n.nspname,'table',c.relname,'oid',c.oid::text,
      'unsafe',c.relkind<>'r' OR c.relrowsecurity OR c.relforcerowsecurity OR EXISTS(SELECT 1 FROM pg_inherits i WHERE i.inhrelid=c.oid OR i.inhparent=c.oid))
      ORDER BY n.nspname,c.relname),'[]'::jsonb) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE c.relkind IN ('r','p') AND n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_toast%'
      AND n.nspname NOT LIKE 'pg_temp%'))`;
}
function validateMetadata(value) {
  requireCondition(value.tables.length === 5 && value.tables.every(row => Object.values(tables).includes(row.name) && !row.unsafe), 'unsupported identity table or deletion side effect');
  for (const table of value.tables) {
    requireCondition(Array.isArray(table.triggers) && table.triggers.length === (table.name === 'sys_user' ? 1 : 0), 'unknown or missing identity trigger');
    if (table.name !== 'sys_user') continue;
    const trigger = table.triggers[0], implementation = trigger.function;
    requireCondition(/^\d+$/.test(trigger.oid) && trigger.name === 'trg_sys_user_secure_password' && trigger.type === 23 && trigger.enabled === 'O'
      && same(trigger.columns, ['password_hash']) && trigger.args === '' && trigger.when === null
      && trigger.oldTable === null && trigger.newTable === null && trigger.constraintOid === '0'
      && trigger.deferrable === false && trigger.initiallyDeferred === false && typeof trigger.definition === 'string',
    'V124 password trigger shape changed');
    requireCondition(implementation && /^\d+$/.test(implementation.oid)
      && implementation.schema === 'public' && implementation.name === 'jdy_require_secure_user_password' && implementation.owner === user
      && implementation.language === 'plpgsql' && implementation.kind === 'f' && implementation.returns === 'trigger'
      && implementation.securityDefiner === false && implementation.leakproof === false && implementation.strict === false && implementation.returnsSet === false
      && implementation.volatility === 'v' && implementation.parallel === 'u' && implementation.argumentCount === 0 && implementation.argumentDefaults === 0
      && implementation.argumentTypes === '' && implementation.defaultExpression === null && implementation.variadic === '0' && implementation.support === '0'
      && same(implementation.config, ['search_path=pg_catalog']) && implementation.source === securePasswordFunctionBody
      && implementation.binary === null && implementation.sqlBody === null && implementation.allArgTypes === null && implementation.argModes === null && implementation.argNames === null
      && typeof implementation.definition === 'string', 'V124 password trigger function changed');
  }
  requireCondition(value.foreignKeys.every(row => !row.unsafe && row.width === 1 && row.targetWidth === 1 && ['id', 'session_token'].includes(row.targetColumn)), 'unknown composite or masked identity dependency');
  for (const row of value.foreignKeys) { identifier(row.schema); identifier(row.table); identifier(row.column); }
  requireCondition(value.logSchemas.includes('public'), 'public operation log schema missing');
  value.logSchemas.forEach(identifier);
  requireCondition(Array.isArray(value.markerTables) && value.markerTables.length > 0 && value.markerTables.every(table => !table.unsafe), 'masked or inherited identity marker table');
  for (const table of value.markerTables) { identifier(table.schema); identifier(table.table); }
}
function identitySnapshotSql(targetIdentity = {}) {
  const selectedUsername = targetIdentity.username ?? username, selectedUserId = targetIdentity.userId ?? userId;
  const grantIds = targetIdentity.grantIds ?? creationSnapshot?.grants.map(row => row.id) ?? [];
  const logIds = targetIdentity.logIds ?? [...knownLogs.keys()], scopeTokens = targetIdentity.scopeTokens ?? [...knownScopeTokens];
  const selectedMetadata = targetIdentity.metadata ?? metadata;
  const userFilter = `username=${literal(selectedUsername)}${selectedUserId ? ` OR id=${literal(selectedUserId)}::uuid` : ''}`;
  const userIds = `SELECT id FROM public.sys_user WHERE ${userFilter}`;
  const target = selectedUserId ? `${literal(selectedUserId)}::uuid` : 'NULL::uuid';
  const confirmedIds = [...new Set([...(selectedUserId ? [selectedUserId] : []), ...grantIds, ...logIds, ...scopeTokens])];
  const logFilter = `operated_by IN (${userIds}) OR operated_by=${target} OR actor_username=${literal(selectedUsername)} OR target_id IN (${userIds}) OR target_id=${target} OR target_no=${literal(selectedUsername)}`;
  const filters = {
    users: userFilter,
    roles: `user_id IN (${userIds}) OR user_id=${target}`,
    grants: `user_id IN (${userIds}) OR user_id=${target} OR id IN (${uuidList(grantIds)})`,
    scopes: `user_id IN (${userIds}) OR user_id=${target} OR session_token IN (${uuidList(scopeTokens)})`,
    logs: `${logFilter} OR id IN (${uuidList(logIds)})`
  };
  const fields = Object.entries(tables).map(([key, table]) => `${literal(key)},(SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)::text),'[]'::jsonb) FROM public.${identifier(table)} r WHERE ${filters[key]})`);
  const refs = new Map();
  for (const dependency of selectedMetadata?.foreignKeys ?? []) if (!(dependency.schema === 'public' && Object.values(tables).includes(dependency.table))) {
    const name = `${dependency.schema}.${dependency.table}`;
    if (!refs.has(name)) refs.set(name, { schema: dependency.schema, table: dependency.table, predicates: new Set() });
    refs.get(name).predicates.add(`${identifier(dependency.column)} IN (SELECT id FROM a58_owned_ids)`);
  }
  for (const schema of selectedMetadata?.logSchemas ?? []) if (schema !== 'public') refs.set(`${schema}.sys_operation_log`, { schema, table: 'sys_operation_log', predicates: new Set([logFilter]) });
  for (const table of selectedMetadata?.markerTables ?? []) {
    const name = `${table.schema}.${table.table}`;
    if (!refs.has(name)) refs.set(name, { schema: table.schema, table: table.table, predicates: new Set() });
    const controlledKey = table.schema === 'public' ? Object.keys(tables).find(key => tables[key] === table.table) : null;
    const exclusion = controlledKey ? `(${filters[controlledKey]}) IS NOT TRUE AND ` : '';
    refs.get(name).predicates.add(`${exclusion}jsonb_path_exists(to_jsonb(r), '$.** ? (@ == $identity || @ == $username)',
      jsonb_build_object('identity',${selectedUserId ? literal(selectedUserId) : `COALESCE((SELECT id::text FROM public.sys_user WHERE username=${literal(selectedUsername)}),'__A58_UNCONFIRMED_UUID__')`}, 'username',${literal(selectedUsername)}))`);
  }
  const entries = [...refs].sort(([a], [b]) => a.localeCompare(b)).map(([name, row]) => `(${literal(name)},(SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)::text),'[]'::jsonb) FROM ${identifier(row.schema)}.${identifier(row.table)} r WHERE ${[...row.predicates].join(' OR ')}))`);
  fields.push(`'references',${entries.length ? `(SELECT jsonb_object_agg(d.name,d.data) FROM (VALUES ${entries.join(',')}) d(name,data))` : "'{}'::jsonb"}`);
  return `/* A58 identity snapshot */ WITH a58_owned_ids AS (SELECT id FROM public.sys_user WHERE ${userFilter}
    UNION SELECT id FROM public.sys_user_account_set WHERE ${filters.grants} UNION SELECT id FROM public.sys_operation_log WHERE ${filters.logs}
    UNION SELECT session_token FROM public.sys_session_account_scope WHERE ${filters.scopes}
    UNION SELECT unnest(ARRAY[${uuidList(confirmedIds)}]::uuid[])) SELECT jsonb_build_object(${fields.join(',')})`;
}
function lockTablesSql(expectedMetadata = metadata) {
  const names = new Set(Object.values(tables).map(table => `public.${table}`));
  for (const row of expectedMetadata?.foreignKeys ?? []) names.add(`${row.schema}.${row.table}`);
  for (const table of expectedMetadata?.markerTables ?? []) names.add(`${table.schema}.${table.table}`);
  for (const schema of expectedMetadata?.logSchemas ?? []) names.add(`${schema}.sys_operation_log`);
  return [...names].sort().map(name => `LOCK TABLE ${name.split('.').map(identifier).join('.')} IN SHARE ROW EXCLUSIVE MODE;`).join('\n');
}
function metadataCasSql(expectedMetadata = metadata) {
  return `IF (${metadataSnapshotSql()}) IS DISTINCT FROM ${literal(JSON.stringify(expectedMetadata))}::jsonb THEN RAISE EXCEPTION 'A58 identity metadata changed'; END IF;`;
}
function lockedSnapshot(targetIdentity = {}) {
  const expectedMetadata = targetIdentity.metadata ?? metadata;
  return jsonSql(`BEGIN; SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='30s'; ${lockTablesSql(expectedMetadata)}
    DO $a58_read$ BEGIN ${metadataCasSql(expectedMetadata)} END $a58_read$; ${identitySnapshotSql(targetIdentity)}; COMMIT;`);
}
function passwordMatches(password, encoded) {
  if (!/^\{pbkdf2-sha256-v1\}[0-9a-f]{96}$/.test(encoded)) return false;
  const bytes = Buffer.from(encoded.slice('{pbkdf2-sha256-v1}'.length), 'hex');
  return timingSafeEqual(pbkdf2Sync(password, bytes.subarray(0, 16), 600_000, 32, 'sha256'), bytes.subarray(16));
}
function cleanupUserSql(snapshot, targetIdentity = {}) {
  const row = snapshot.users[0];
  const expectedMetadata = targetIdentity.metadata ?? metadata;
  const roleDeletes = snapshot.roles.map(role => `DELETE FROM public.sys_user_role WHERE user_id=${literal(role.user_id)}::uuid AND role_id=${literal(role.role_id)}::uuid;
    GET DIAGNOSTICS deleted_count=ROW_COUNT; IF deleted_count<>1 THEN RAISE EXCEPTION 'A58 exact role delete mismatch'; END IF;`).join('\n');
  return `BEGIN; SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='30s'; ${lockTablesSql(expectedMetadata)}
    DO $a58_cleanup$ DECLARE deleted_count bigint; BEGIN
      IF (SELECT to_jsonb(u) FROM public.sys_user u WHERE id=${literal(row.id)}::uuid) IS DISTINCT FROM ${literal(JSON.stringify(row))}::jsonb
        THEN RAISE EXCEPTION 'A58_R13_EXPECTED_OWNERSHIP_REFUSAL'; END IF;
      ${metadataCasSql(expectedMetadata)}
      IF (${identitySnapshotSql(targetIdentity)}) IS DISTINCT FROM ${literal(JSON.stringify(snapshot))}::jsonb THEN RAISE EXCEPTION 'A58 complete identity fact set changed'; END IF;
      DELETE FROM public.sys_operation_log WHERE id IN (${uuidList(snapshot.logs.map(log => log.id))});
      GET DIAGNOSTICS deleted_count=ROW_COUNT; IF deleted_count<>${snapshot.logs.length} THEN RAISE EXCEPTION 'A58 exact log delete mismatch'; END IF;
      DELETE FROM public.sys_session_account_scope WHERE session_token IN (${uuidList(snapshot.scopes.map(scope => scope.session_token))});
      GET DIAGNOSTICS deleted_count=ROW_COUNT; IF deleted_count<>${snapshot.scopes.length} THEN RAISE EXCEPTION 'A58 exact scope delete mismatch'; END IF;
      DELETE FROM public.sys_user_account_set WHERE id IN (${uuidList(snapshot.grants.map(grant => grant.id))});
      GET DIAGNOSTICS deleted_count=ROW_COUNT; IF deleted_count<>${snapshot.grants.length} THEN RAISE EXCEPTION 'A58 exact grant delete mismatch'; END IF;
      ${roleDeletes}
      DELETE FROM public.sys_user WHERE id=${literal(row.id)}::uuid;
      GET DIAGNOSTICS deleted_count=ROW_COUNT; IF deleted_count<>1 THEN RAISE EXCEPTION 'A58 exact user delete mismatch'; END IF;
    END $a58_cleanup$; COMMIT;`;
}

  const refsEmpty = state => { requireCondition(Object.values(state.references).every(rows => rows.length === 0), 'external identity references prevent cleanup'); };
  const snapshot = () => lockedSnapshot();
  async function inspect() {
    metadata = jsonSql(metadataSnapshotSql()); validateMetadata(metadata);
    const current = snapshot();
    await persist('read-only-existing-identity', { metadata, current, username, startedAt });
    return current;
  }
  async function recordObservation(stage) {
    requireCondition(metadata, 'original metadata was not established');
    const current = snapshot();
    await persist(stage, { metadata, creationSnapshot, latest, current, userId, confirmed: Boolean(creationSnapshot) });
  }
  async function prepare() {
    requireCondition(typeof persist === 'function', 'durable private persistence is required');
    metadata = jsonSql(metadataSnapshotSql()); validateMetadata(metadata);
    dependencies = jsonSql(`SELECT jsonb_build_object('role',(SELECT to_jsonb(r) FROM public.sys_role r WHERE code='WAREHOUSE' AND enabled),
      'account',(SELECT to_jsonb(a) FROM public.sys_account_set a WHERE code='BLD-TEST' AND schema_name='public' AND enabled))`);
    requireCondition(dependencies.role?.id && dependencies.account?.id, 'intended active role or account missing');
    const before = snapshot(); refsEmpty(before);
    requireCondition(Object.keys(tables).every(key => before[key].length === 0), 'unique username already exists');
    await persist('identity-intent', { username, displayName, startedAt, adminId, adminUsername, password, metadata, before });
    return { metadataSHA: digest(metadata), emptyBefore: true };
  }
  async function adoptCreation(receipt) {
    requireCondition(receipt?.settled === true && receipt.status === 200 && receipt.usernameMatches && receipt.passwordMatches && receipt.roleMatches,
      'creation requires the exact complete UI HTTP receipt');
    const current = snapshot(); await persist('creation-observed', { metadata, receipt, current }); refsEmpty(current);
    requireCondition(current.users.length === 1 && current.roles.length === 1 && current.grants.length === 1 && current.scopes.length === 0, 'creation relation set changed');
    const row = current.users[0];
    requireCondition(same(Object.keys(row).sort(), ['id','username','display_name','password_hash','enabled','created_at','created_by','updated_at','updated_by','version','failed_login_count','locked_until','last_login_at','active_session_token','active_session_started_at','last_session_replaced_at','session_generation','default_account_set_id'].sort()), 'unknown initial user fields');
    requireCondition(row.username === username && row.display_name === displayName && row.enabled && row.created_by === null && row.updated_by === null
      && row.failed_login_count === 0 && row.session_generation === 0 && row.active_session_token === null && row.active_session_started_at === null
      && row.last_login_at === null && row.locked_until === null && row.last_session_replaced_at === null && passwordMatches(password, row.password_hash)
      && Date.parse(row.created_at) >= Date.parse(startedAt) && row.version === 1 && row.updated_at === row.created_at
      && row.default_account_set_id === dependencies.account.id, 'creation full identity or credential mismatch');
    requireCondition(same(current.roles, [{ user_id: row.id, role_id: dependencies.role.id }]), 'creation role mapping mismatch');
    const grant = current.grants[0];
    requireCondition(grant.user_id === row.id && grant.account_set_id === dependencies.account.id && grant.role_code === 'MEMBER'
      && grant.enabled === true && grant.is_default === true && grant.version === 0 && grant.employee_code === null
      && grant.created_at === row.created_at && grant.updated_at === row.created_at, 'creation exact account grant mismatch');
    requireCondition(current.logs.length === 1 && current.logs[0].action_code === 'CREATE_USER' && current.logs[0].success === true && current.logs[0].module_code === 'SYSTEM' && current.logs[0].target_type === 'sys_user' && current.logs[0].actor_type === 'USER'
      && current.logs[0].target_id === row.id && current.logs[0].target_no === username && current.logs[0].operated_by === adminId
      && current.logs[0].actor_username === adminUsername, 'creation audit source mismatch');
    userId = row.id; creationSnapshot = current; latest = current;
    current.logs.forEach(log => knownLogs.set(log.id, log));
    await persist('creation-source-confirmed', { metadata, receipt, creationSnapshot, userId });
    return { userId, snapshotSHA: digest(current), creationLogId: current.logs[0].id };
  }
  async function capture(stage, expected) {
    requireCondition(creationSnapshot, 'creation receipt has not been confirmed');
    const current = snapshot(); await persist(`${stage}-observed`, { metadata, current, userId, expected }); refsEmpty(current);
    requireCondition(current.users.length === 1 && current.users[0].id === userId && current.users[0].username === username
      && current.users[0].display_name === displayName, 'confirmed identity drifted');
    const immutable = ['id','username','display_name','enabled','created_at','created_by','updated_by','default_account_set_id'];
    for (const key of immutable) requireCondition(same(current.users[0][key], creationSnapshot.users[0][key]), 'immutable identity changed');
    requireCondition(same(current.roles, creationSnapshot.roles) && same(current.grants, creationSnapshot.grants), 'role or grant facts changed');
    requireCondition(expected && passwordMatches(expected.password, current.users[0].password_hash), 'expected credential was not committed');
    const row = current.users[0];
    const loginDelta = expected.successfulLogins - latestExpected.successfulLogins;
    const resetDelta = expected.resets - latestExpected.resets;
    const logoutDelta = expected.ordinaryLogouts - latestExpected.ordinaryLogouts;
    requireCondition([loginDelta,resetDelta,logoutDelta].every(delta => Number.isInteger(delta) && delta >= 0), 'owned action history regressed');
    const allowed = new Set(['updated_at','version']);
    if (loginDelta) ['last_login_at','active_session_token','active_session_started_at'].forEach(key => allowed.add(key));
    if (resetDelta) ['password_hash','failed_login_count','locked_until','active_session_token','active_session_started_at','last_session_replaced_at','session_generation'].forEach(key => allowed.add(key));
    if (logoutDelta) ['active_session_token','active_session_started_at'].forEach(key => allowed.add(key));
    if (!loginDelta && !resetDelta && !logoutDelta) allowed.clear();
    requireCondition(same(Object.keys(row).sort(), Object.keys(latest.users[0]).sort()) && Object.keys(row).filter(key => !allowed.has(key)).every(key => same(row[key], latest.users[0][key])), 'user changed outside completed actions');
    requireCondition(row.version - latest.users[0].version === loginDelta + resetDelta + logoutDelta, 'exact version delta does not match completed actions');
    requireCondition(row.version === expected.version && row.session_generation === expected.generation && row.failed_login_count === expected.failedLoginCount
      && row.locked_until === null && Boolean(row.active_session_token) === expected.active && Boolean(row.active_session_started_at) === expected.active
      && current.scopes.length === (expected.active ? 1 : 0) && current.scopes.every(scope => scope.user_id === userId && scope.account_set_id === dependencies.account.id && scope.session_token === row.active_session_token && scope.version === 0), 'credential lifecycle does not match complete owned requests');
    requireCondition(current.logs.filter(log => log.action_code === 'LOGIN' && log.success === true).length === expected.successfulLogins
      && current.logs.filter(log => log.action_code === 'RESET_PASSWORD' && log.success === true).length === expected.resets
      && current.logs.filter(log => log.action_code === 'WRITE_DENIED').length <= expected.deniedReads,
      'lifecycle audit counts do not match complete requests');
    if (expected.active) {
      const scope = current.scopes[0]; uuidList([row.active_session_token, scope.scope_token]);
      requireCondition(same(scope, { session_token: row.active_session_token, user_id: userId, account_set_id: dependencies.account.id,
        scope_token: scope.scope_token, version: 0, created_at: row.active_session_started_at, updated_at: row.active_session_started_at }), 'unknown complete session scope');
      const previous = latest.scopes.find(old => old.session_token === scope.session_token);
      requireCondition(previous ? same(previous, scope) : !knownScopeTokens.has(scope.session_token), 'closed token reused or known scope changed');
    }
    for (const id of knownLogs.keys()) requireCondition(current.logs.some(log => log.id === id), 'confirmed audit is missing');
    for (const log of current.logs) {
      if (knownLogs.has(log.id)) requireCondition(same(log, knownLogs.get(log.id)), 'confirmed audit changed');
      else {
        requireCondition(log.actor_type === 'USER' && (log.action_code === 'WRITE_DENIED' ? log.module_code === 'SECURITY' : log.module_code === 'SYSTEM' && log.target_type === 'sys_user' && [username,''].includes(log.target_no))
          && ['LOGIN','RESET_PASSWORD','WRITE_DENIED'].includes(log.action_code)
          && (log.action_code === 'RESET_PASSWORD' ? log.operated_by === adminId && log.actor_username === adminUsername && log.success === true && log.target_id === userId
            : log.operated_by === userId && log.actor_username === username && (log.action_code === 'LOGIN' ? log.success === true && log.target_id === userId
              : log.success === false && log.target_id === null && log.target_type === 'http_endpoint' && log.target_no === 'GET /api/system/managed-users')), 'unexplained user audit');
        if (log.action_code === 'RESET_PASSWORD') requireCondition(same(log.before_state, { sessionGeneration: expected.resets - 1, locked: false })
          && same(log.after_state, { sessionGeneration: expected.resets, locked: false }), 'reset audit credential state mismatch');
        knownLogs.set(log.id, log);
      }
    }
    current.scopes.forEach(scope => knownScopeTokens.add(scope.session_token));
    latest = current; latestExpected = { ...expected }; await persist(stage, { metadata, creationSnapshot, latest, userId });
    return { snapshotSHA: digest(current), version: current.users[0].version, generation: current.users[0].session_generation,
      failedLoginCount: current.users[0].failed_login_count, scopes: current.scopes.length, logs: current.logs.length };
  }
  async function cleanup({ clientsClosed, requestsSettled, adminDrained, redisEmpty }) {
    requireCondition(clientsClosed && requestsSettled && adminDrained && redisEmpty, 'caller/session closure incomplete');
    const current = snapshot(); refsEmpty(current);
    if (!creationSnapshot) { requireCondition(Object.keys(tables).every(key => current[key].length === 0), 'unconfirmed creation must be retained'); return { absent: true }; }
    requireCondition(current.users.length === 1 && current.users[0].active_session_token === null && current.users[0].active_session_started_at === null
      && current.scopes.length === 0 && same(current, latest), 'complete final identity facts changed');
    await persist('before-exact-cleanup', { metadata, creationSnapshot, latest, userId });
    const wrong = { ...current, users: [{ ...current.users[0], version: current.users[0].version + 1 }] };
    let refused = false;
    try { sql(cleanupUserSql(wrong), { expectedRefusal: true }); }
    catch (error) { requireCondition(error.code === 'A58_OWNERSHIP_REFUSED', 'wrong-row probe failed for an unrelated reason'); refused = true; }
    requireCondition(refused && same(snapshot(), current), 'wrong complete-row CAS must roll back all related rows');
    sql(cleanupUserSql(current));
    const after = snapshot(); refsEmpty(after); requireCondition(Object.keys(tables).every(key => after[key].length === 0), 'exact identity residue remains');
    await persist('identity-removed', { metadata, userId, after });
    return { identityRemoved: true, exactRoles: current.roles.length, exactGrants: current.grants.length, exactLogs: current.logs.length, negativeCASRefusedWithoutChanges: true, residue: 0 };
  }
  return { inspect, recordObservation, prepare, adoptCreation, capture, cleanup, snapshot, evidence: () => ({ userId, confirmed: Boolean(creationSnapshot), metadataSHA: metadata && digest(metadata) }) };
}

// A timeout ends the caller's wait, never the ownership of the original operation.
export function createA58OperationTracker() {
  const pending = new Set(); let rejected = 0;
  function observe(operation) {
    const original = Promise.resolve(operation); pending.add(original);
    original.then(() => pending.delete(original), () => { rejected += 1; pending.delete(original); });
    return original;
  }
  async function bounded(operation, milliseconds = 10000) {
    const original = observe(operation); let timer;
    try {
      return await Promise.race([original, new Promise((_, reject) => {
        timer = setTimeout(() => reject(Object.assign(new Error('A58 observation deadline exceeded'), { code: 'A58_OBSERVATION_TIMEOUT' })), milliseconds);
      })]);
    } finally { clearTimeout(timer); }
  }
  async function drain(milliseconds = 10000) {
    const deadline = Date.now() + milliseconds;
    while (pending.size) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw Object.assign(new Error('A58 original operations remain pending'), { code: 'A58_OBSERVATION_TIMEOUT' });
      await bounded(Promise.allSettled([...pending]), remaining);
    }
    return { pending: pending.size, rejected };
  }
  return { observe, bounded, drain, state: () => ({ pending: pending.size, rejected }) };
}

// A request owns work from the request event, including the pre-response interval.
export function createA58RequestLifecycle({ operations, requests, onUnknownWrite }) {
  const completions = new Map();
  const isWrite = event => !['GET', 'HEAD'].includes(event.method);
  function finish(request) {
    const resolve = completions.get(request);
    if (resolve) { completions.delete(request); resolve(); }
  }
  function start(request, event) {
    requireCondition(!requests.has(request), 'request lifecycle already exists');
    let resolve;
    const terminal = new Promise(done => { resolve = done; });
    requests.set(request, event); completions.set(request, resolve);
    operations.observe(terminal);
  }
  function failed(request) {
    const event = requests.get(request); if (!event) return;
    event.settled = true; event.failed = true;
    if (isWrite(event)) onUnknownWrite();
    finish(request);
  }
  function response(request, status, finished) {
    const event = requests.get(request); if (!event) return;
    // Keep the original body operation owned even if requestfailed arrives first.
    return operations.observe((async () => {
      try {
        const transportError = await finished();
        requireCondition(!transportError, 'response transport did not finish');
        event.status = status; event.settled = true;
        if (isWrite(event) && status >= 400) onUnknownWrite();
      } catch {
        event.failed = true; event.settled = true;
        if (isWrite(event)) onUnknownWrite();
      } finally { finish(request); }
    })());
  }
  return { start, failed, response };
}

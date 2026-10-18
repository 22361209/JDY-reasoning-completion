import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { constants, closeSync, fstatSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, writeSync } from "node:fs";
import path from "node:path";

const addedTables = ["production_material_return", "production_material_return_line"];
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const identifierPattern = /^[a-z_][a-z0-9_]{0,62}$/;
const hashPattern = /^[0-9a-f]{64}$/;
const workspaceRoot = path.resolve(import.meta.dirname, "../..");
// Reviewed heads retain the two-table, data-only repair. V129/V130 additionally
// permit only their exact nullable metadata columns to be absent from old backups.
// V131 changes only public permissions; both metadata exceptions remain exact.
const reviewedCurrentMigrations = Object.freeze([
  Object.freeze({ version: "126", script: "V126__normalize_material_return_status_constraint.sql", checksum: -859030951,
    sourceSha256: "1648bc6f28881d5323530c6cfa0eafd7bccd76b431768a705af44c9c68fa0fc0" }),
  Object.freeze({ version: "127", script: "V127__product_name_import_type.sql", checksum: 197296285,
    sourceSha256: "9967fa0c9f6196f1ece73b3bd07623bdce1ca9c7b47c265114b1873814af1f11" }),
  Object.freeze({ version: "128", script: "V128__account_set_inventory_activation.sql", checksum: 1818653541,
    sourceSha256: "269380f02f3cacd0e04a859ee134ec7c5e684b00d50d1c60fd07cfcd7a6a8763" }),
  Object.freeze({ version: "129", script: "V129__stock_count_baseline_registry.sql", checksum: -482538685,
    sourceSha256: "60c4375c672103b739fc768f2d6029b23439194807afbb0ebdb79829628246d4" }),
  Object.freeze({ version: "130", script: "V130__purchase_return_replenishment_basis.sql", checksum: -58723461,
    sourceSha256: "b1875d75b6bf1f92ab830e2eacec050b7212f7922b001dd4f90303312c7006c2" }),
  Object.freeze({ version: "131", script: "V131__document_action_permissions.sql", checksum: -585677237,
    sourceSha256: "971405c7ec012b28a7f98c59336f075361eb537e66e3bd71f0cf3e021d309013" })
]);
const fixtureSources = new Map([
  ["scripts/a141-restore-only.mjs", { version: "101", tableCount: 74, prefix: "jdy_a141_mig_" }],
  ["scripts/a141-settlement-migration-regression.mjs", { version: "101", tableCount: 74, prefix: "jdy_a141_mig_" }],
  ["scripts/a151-material-scrap-migration-regression.mjs", { version: "107", tableCount: 82, prefix: "jdy_a151_mig_" }],
  ["scripts/legacy-backup-material-return-pg-contract.mjs", { version: "123", tableCount: 90, prefix: "jdy_a209r5_contract_" }]
]);

export function canonicalLegacyBackupJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalLegacyBackupJson).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalLegacyBackupJson(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
}
const digest = (value) => createHash("sha256").update(typeof value === "string" ? value : canonicalLegacyBackupJson(value)).digest("hex");
const same = (left, right) => canonicalLegacyBackupJson(left) === canonicalLegacyBackupJson(right);
const literal = (value) => `'${String(value).replaceAll("'", "''")}'`;
const identifier = (value) => { assert(identifierPattern.test(value), "unsafe backup identifier"); return `"${value}"`; };
const exactIds = (ids) => {
  assert(Array.isArray(ids) && ids.length > 0 && ids.length <= 16, "explicit backup IDs required (maximum 16)");
  assert(ids.every((id) => typeof id === "string" && uuidPattern.test(id)), "invalid backup UUID");
  assert(new Set(ids).size === ids.length, "duplicate backup UUID");
  return [...ids].sort();
};
const sqlIds = (ids) => `ARRAY[${exactIds(ids).map((id) => `${literal(id)}::uuid`).join(",")}]`;

export function assertLegacyBackupReviewedHistory(history) {
  assert(Array.isArray(history) && history.length > 0, "reviewed current history required");
  let previousRank = 0;
  for (const row of history) {
    assert(row && typeof row === "object" && !Array.isArray(row), "invalid current history row");
    assert(Number.isSafeInteger(row.installed_rank) && row.installed_rank > previousRank,
      "current history installed_rank must be positive, unique and strictly increasing");
    previousRank = row.installed_rank;
    assert(typeof row.version === "string" && /^[1-9]\d*$/.test(row.version) && Number.isSafeInteger(Number(row.version)),
      "current history version must be a canonical positive integer string");
    assert(row.success === true, "current history has failure");
  }
  const baseRows = history.filter((row) => row.version === "126");
  assert.equal(baseRows.length, 1, "reviewed V126 baseline must occur exactly once");
  const baseIndex = history.indexOf(baseRows[0]);
  assert(history.slice(0, baseIndex).every((row) => Number(row.version) < 126),
    "reviewed current history has a future or suffix migration before V126");
  // Validate the complete installed-order suffix; filtering or version sorting could hide unknown rows.
  const suffix = history.slice(baseIndex);
  assert(suffix.length <= reviewedCurrentMigrations.length
    && suffix.every((row, index) => row.version === reviewedCurrentMigrations[index].version),
    "only reviewed V126 with ordered suffix [], [127], [127,128], [127,128,129], [127,128,129,130] or [127,128,129,130,131] is supported");
  for (const [index, row] of suffix.entries()) {
    const reviewed = reviewedCurrentMigrations[index];
    assert.equal(row.type, "SQL", `reviewed V${row.version} must be SQL`);
    assert.equal(row.script, reviewed.script, `reviewed V${row.version} script changed`);
    assert.equal(row.checksum, reviewed.checksum, `reviewed V${row.version} checksum changed`);
    const source = readFileSync(path.join(workspaceRoot, "backend/src/main/resources/db/migration", reviewed.script));
    assert.equal(createHash("sha256").update(source).digest("hex"), reviewed.sourceSha256,
      `reviewed V${row.version} source SHA changed`);
  }
  return suffix.at(-1).version;
}

// These functions live only in this psql connection's temporary namespace.
// They never install a function or metadata table in an application schema.
const snapshotFunctions = String.raw`
SET timezone='UTC'; SET datestyle='ISO, YMD'; SET client_min_messages='warning';
CREATE OR REPLACE FUNCTION pg_temp.jdy_backup_digest(value jsonb) RETURNS text
LANGUAGE sql IMMUTABLE AS $fn$ SELECT encode(sha256(convert_to(value::text,'UTF8')),'hex') $fn$;
CREATE OR REPLACE FUNCTION pg_temp.jdy_backup_columns(relation oid) RETURNS jsonb
LANGUAGE sql STABLE AS $fn$
 SELECT coalesce(jsonb_agg(jsonb_build_object(
  'name',a.attname,'position',a.attnum,'typeOid',a.atttypid::text,'typeMod',a.atttypmod,
  'collation',a.attcollation::text,'notNull',a.attnotnull,'identity',a.attidentity,'generated',a.attgenerated,
  'default',pg_get_expr(d.adbin,d.adrelid),'storage',a.attstorage,'compression',a.attcompression,
  'acl',a.attacl,'options',a.attoptions,'statisticsTarget',a.attstattarget
 ) ORDER BY a.attnum),'[]'::jsonb)
 FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
 WHERE a.attrelid=relation AND a.attnum>0 AND NOT a.attisdropped
$fn$;
CREATE OR REPLACE FUNCTION pg_temp.jdy_backup_schema(schema_name text) RETURNS jsonb
LANGUAGE plpgsql AS $fn$
DECLARE n record; t record; tables jsonb:='[]'; data jsonb; item jsonb; result jsonb;
BEGIN
 SELECT oid,nspowner,nspacl INTO n FROM pg_namespace WHERE nspname=schema_name;
 IF NOT FOUND THEN RETURN NULL; END IF;
 FOR t IN SELECT c.* FROM pg_class c WHERE c.relnamespace=n.oid
   AND c.relkind NOT IN ('i','I','t') ORDER BY c.relname COLLATE "C"
 LOOP
  data:=NULL;
  IF t.relkind='r' THEN
   EXECUTE format('SELECT jsonb_build_object(''rowCount'',count(*)::text,''dataSha256'',encode(sha256(convert_to(coalesce(string_agg(to_jsonb(r)::text,E''\\n'' ORDER BY to_jsonb(r)::text COLLATE "C"),''''),''UTF8'')),''hex'')) FROM %I.%I r',schema_name,t.relname) INTO data;
  END IF;
  item:=jsonb_build_object(
   'name',t.relname,'oid',t.oid::text,'kind',t.relkind,'owner',t.relowner::text,'acl',t.relacl,
   'options',t.reloptions,'tablespace',t.reltablespace::text,'persistence',t.relpersistence,
   'rowSecurity',t.relrowsecurity,'forceRowSecurity',t.relforcerowsecurity,'partition',t.relispartition,
   'columns',pg_temp.jdy_backup_columns(t.oid),'data',data,
   'constraints',(SELECT coalesce(jsonb_agg(to_jsonb(c) || jsonb_build_object('definition',pg_get_constraintdef(c.oid,true)) ORDER BY c.conname),'[]') FROM pg_constraint c WHERE c.conrelid=t.oid),
   'indexes',(SELECT coalesce(jsonb_agg(to_jsonb(i) || jsonb_build_object('definition',pg_get_indexdef(i.indexrelid)) ORDER BY i.indexrelid),'[]') FROM pg_index i WHERE i.indrelid=t.oid),
   'triggers',(SELECT coalesce(jsonb_agg(to_jsonb(g) || jsonb_build_object('definition',pg_get_triggerdef(g.oid,true)) ORDER BY g.tgname),'[]') FROM pg_trigger g WHERE g.tgrelid=t.oid),
   'inherits',(SELECT coalesce(jsonb_agg(to_jsonb(i) ORDER BY i.inhseqno),'[]') FROM pg_inherits i WHERE i.inhrelid=t.oid OR i.inhparent=t.oid),
   'rules',(SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.rulename),'[]') FROM pg_rewrite r WHERE r.ev_class=t.oid),
   'policies',(SELECT coalesce(jsonb_agg(to_jsonb(p) ORDER BY p.polname),'[]') FROM pg_policy p WHERE p.polrelid=t.oid)
  );
  tables:=tables || jsonb_build_array(item);
 END LOOP;
 result:=jsonb_build_object('name',schema_name,'oid',n.oid::text,'owner',n.nspowner::text,'acl',n.nspacl,'tables',tables);
 RETURN result || jsonb_build_object('digest',pg_temp.jdy_backup_digest(result));
END $fn$;
CREATE OR REPLACE FUNCTION pg_temp.jdy_backup_state(backup_ids uuid[]) RETURNS jsonb
LANGUAGE plpgsql AS $fn$
DECLARE db jsonb; hist jsonb; cat jsonb; accounts jsonb; targets jsonb; templates jsonb; clients jsonb;
BEGIN
 SELECT jsonb_build_object('name',d.datname,'oid',d.oid::text,'owner',d.datdba::text,'systemIdentifier',(SELECT system_identifier::text FROM pg_control_system())) INTO db FROM pg_database d WHERE d.datname=current_database();
 SELECT coalesce(jsonb_agg(to_jsonb(h) ORDER BY h.installed_rank),'[]') INTO hist FROM public.flyway_schema_history h;
 SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY c.restore_order,c.table_name),'[]') INTO cat FROM public.sys_tenant_managed_table c;
 SELECT coalesce(jsonb_agg(to_jsonb(a) ORDER BY a.id),'[]') INTO accounts FROM public.sys_account_set a;
 SELECT coalesce(jsonb_agg(jsonb_build_object('name',c.table_name,'columns',pg_temp.jdy_backup_columns(to_regclass(format('public.%I',c.table_name)))) ORDER BY c.table_name),'[]') INTO templates FROM public.sys_tenant_managed_table c;
 SELECT coalesce(jsonb_agg(jsonb_build_object('backup',to_jsonb(b),'backupDigest',pg_temp.jdy_backup_digest(to_jsonb(b)),
   'account',to_jsonb(a),'schema',pg_temp.jdy_backup_schema(b.backup_schema_name)) ORDER BY b.id),'[]') INTO targets
   FROM public.sys_account_set_backup b LEFT JOIN public.sys_account_set a ON a.id=b.account_set_id WHERE b.id=ANY(backup_ids);
 -- A transaction otherwise reuses its first activity snapshot at the post-DDL check.
 PERFORM pg_stat_clear_snapshot();
 SELECT coalesce(jsonb_agg(jsonb_build_object('pid',pid,'applicationName',application_name,'state',state) ORDER BY pid),'[]') INTO clients
   FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND backend_type='client backend';
 RETURN jsonb_build_object('database',db,'history',hist,'historyDigest',pg_temp.jdy_backup_digest(hist),
  'catalog',cat,'catalogDigest',pg_temp.jdy_backup_digest(cat),'accounts',accounts,'accountRegistryDigest',pg_temp.jdy_backup_digest(accounts),
  'clientBackends',clients,'templates',templates,'templatesDigest',pg_temp.jdy_backup_digest(templates),'targets',targets);
END $fn$;
`;

function jsonOutput(output) {
  const rows = String(output).split(/\r?\n/).filter((row) => row.startsWith("{"));
  assert.equal(rows.length, 1, "expected exactly one JSON SQL result");
  return JSON.parse(rows[0]);
}
export function inspectLegacyBackups({ sql, backupIds }) {
  assert.equal(typeof sql, "function");
  return jsonOutput(sql(`${snapshotFunctions}\nSELECT pg_temp.jdy_backup_state(${sqlIds(backupIds)})::text;`));
}
function durableJson(filePath, document) {
  const resolved = path.resolve(filePath);
  mkdirSync(path.dirname(resolved), { recursive: true, mode: 0o700 });
  const text = `${canonicalLegacyBackupJson(document)}\n`;
  const fd = openSync(resolved, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  try {
    const bytes = Buffer.from(text, "utf8");
    let offset = 0;
    while (offset < bytes.length) {
      const written = writeSync(fd, bytes, offset, bytes.length - offset, offset);
      assert(Number.isInteger(written) && written > 0 && written <= bytes.length - offset, "evidence write made no valid forward progress");
      offset += written;
    }
    fsyncSync(fd);
  } finally { closeSync(fd); }
  const directory = openSync(path.dirname(resolved), constants.O_RDONLY);
  try { fsyncSync(directory); } finally { closeSync(directory); }
  return { filePath: resolved, sha256: digest(text) };
}
function readSealedJson(filePath) {
  const fd = openSync(filePath, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const before = fstatSync(fd);
    assert(before.isFile() && before.nlink === 1 && before.size <= 32 * 1024 * 1024, "evidence must be a bounded regular single-link file");
    const text = readFileSync(fd, "utf8");
    const after = fstatSync(fd);
    assert(before.size === after.size && before.mtimeMs === after.mtimeMs && before.ctimeMs === after.ctimeMs, "evidence changed during reading");
    const document = JSON.parse(text);
    assert.equal(text, `${canonicalLegacyBackupJson(document)}\n`, "evidence must be canonical single JSON with unique keys");
    return { document, sha256: digest(text) };
  } finally { closeSync(fd); }
}
const names = (tables) => tables.map((table) => table.name).sort();
function checkTargets(state, ids) {
  assert(same(state.targets.map((target) => target.backup.id).sort(), exactIds(ids)), "backup registration missing or duplicated");
  const live = new Set(["public", ...state.accounts.map((account) => {
    const schema = String(account.schema_name ?? "").trim().toLowerCase() || "public";
    assert(identifierPattern.test(schema), "invalid live schema registration");
    return schema;
  })]);
  const schemas = new Set();
  for (const target of state.targets) {
    const name = target.backup.backup_schema_name;
    identifier(name);
    assert(!live.has(name) && !name.startsWith("pg_") && name !== "information_schema", "backup overlaps a live or system schema");
    assert(!schemas.has(name), "duplicate backup schema"); schemas.add(name);
    assert(target.account && target.account.id === target.backup.account_set_id, "backup account identity missing");
    assert(target.schema && target.schema.name === name && hashPattern.test(target.schema.digest), "backup schema missing or malformed");
    assert(target.schema.tables.every((table) => table.kind === "r"), "backup contains non-table objects");
  }
}
function checkSourceCatalog(state, expectedCount) {
  const catalogNames = state.catalog.map((table) => table.table_name);
  assert.equal(catalogNames.length, expectedCount, "source catalog differs from its reviewed historical phase");
  assert.equal(new Set(catalogNames).size, expectedCount, "duplicate source catalog name");
  assert(catalogNames.every((name) => identifierPattern.test(name) && !addedTables.includes(name)), "invalid historical catalog name");
  for (const target of state.targets) {
    assert(same(names(target.schema.tables), [...catalogNames].sort()), "source backup must contain the complete historical catalog");
    assert.equal(Number(target.backup.table_count), expectedCount, "source backup registration must match its complete catalog");
  }
}
export function captureLegacyBackupProof({ sql, database, ownedDatabases, backupIds, expectedVersion, runId, sourceScript, filePath }) {
  const ids = exactIds(backupIds);
  const source = fixtureSources.get(sourceScript);
  assert(source && source.version === String(expectedVersion), "unregistered legacy source phase");
  assert(/^[0-9a-f]{12}$/.test(runId) && database === `${source.prefix}${runId}`, "source run/database identity mismatch");
  assert(ownedDatabases instanceof Set && ownedDatabases.has(database), "source database must have been successfully created by this run");
  const state = inspectLegacyBackups({ sql, backupIds: ids });
  checkTargets(state, ids);
  assert.equal(state.database.name, database);
  assert(state.history.length > 0 && state.history.every((row) => row.success === true), "source migration history is incomplete");
  assert.equal(state.history.at(-1).version, String(expectedVersion), "source proof must be captured at its actual historical phase");
  assert(state.history.every((row) => Number(row.version) < 125), "source proof must precede V125");
  checkSourceCatalog(state, source.tableCount);
  const proof = { format: "jdy-legacy-backup-origin-v1", origin: { kind: "run-owned-pre-v125", runId, sourceScript,
    sourceSha256: digest(readFileSync(path.join(workspaceRoot, sourceScript), "utf8")), createdDatabase: database }, capturedAt: new Date().toISOString(), backupIds: ids, state };
  return { ...durableJson(filePath, proof), proof };
}
function validatedProofs(proofs) {
  assert(Array.isArray(proofs) && proofs.length > 0, "independent pre-V125 source proof required");
  return proofs.map((entry) => {
    assert(entry && hashPattern.test(entry.sha256), "source proof digest required");
    const sealed = readSealedJson(entry.filePath);
    assert.equal(sealed.sha256, entry.sha256, "source proof file drift");
    if (entry.proof) assert(same(entry.proof, sealed.document), "source proof payload drift");
    const proof = sealed.document;
    assert.equal(proof.format, "jdy-legacy-backup-origin-v1");
    const origin = proof.origin;
    const registered = fixtureSources.get(origin?.sourceScript);
    assert(registered && origin.kind === "run-owned-pre-v125" && /^[0-9a-f]{12}$/.test(origin.runId), "unknown source provenance; manual review required");
    assert(hashPattern.test(origin.sourceSha256) && origin.createdDatabase === `${registered.prefix}${origin.runId}`, "source creation identity mismatch");
    assert.equal(proof.state.database.name, origin.createdDatabase, "source actual database identity mismatch");
    assert.equal(origin.sourceSha256, digest(readFileSync(path.join(workspaceRoot, origin.sourceScript), "utf8")), "source script is not the reviewed current content");
    assert(proof.state.history.length > 0 && proof.state.history.every((row) => row.success && Number(row.version) < 125), "invalid source history");
    assert.equal(proof.state.history.at(-1).version, registered.version);
    checkTargets(proof.state, proof.backupIds);
    checkSourceCatalog(proof.state, registered.tableCount);
    return { ...entry, proof };
  });
}
function validateOrigin(state, target, proofs) {
  const candidates = proofs.filter((entry) => entry.proof.backupIds.includes(target.backup.id));
  assert.equal(candidates.length, 1, "exactly one independent source proof required per backup");
  const entry = candidates[0]; const proof = entry.proof;
  assert(same(proof.state.database, state.database), "source database/instance identity drift");
  assert(same(state.history.slice(0, proof.state.history.length), proof.state.history), "historical migration prefix drift");
  const before = proof.state.targets.find((row) => row.backup.id === target.backup.id);
  assert(before && before.schema.oid === target.schema.oid && before.schema.name === target.schema.name, "source schema identity drift");
  for (const field of ["id", "account_set_id", "account_set_code", "account_set_name", "backup_name", "backup_schema_name", "attachment_prefix", "table_count", "row_count", "created_at", "created_by"]) {
    assert(same(before.backup[field], target.backup[field]), `source registration ${field} drift`);
  }
  assert(same(names(before.schema.tables), proof.state.catalog.map((row) => row.table_name).sort()), "source catalog was not complete");
  assert.equal(Number(before.backup.table_count), proof.state.catalog.length);
  assert(proof.state.catalog.every((row) => state.catalog.some((current) => current.table_name === row.table_name)), "source catalog not preserved");
  return entry.sha256;
}
// CTAS omits dropped attributes, so compare visible column order, not physical attnum gaps.
// Full physical metadata remains in schemaDigest and must stay unchanged during apply.
const columnShape = (columns) => columns.map(({ name, typeOid, typeMod, collation }) => ({ name, typeOid, typeMod, collation }));
function legacyColumnShape(template, head) {
  const metadata = ["129", "130", "131"].includes(head) && template.name === "stock_count"
    ? { name: "baseline_registry", label: "V129 stock count registry" }
    : ["130", "131"].includes(head) && template.name === "purchase_return"
      ? { name: "replenishment_basis", label: "V130 purchase return replenishment basis" } : null;
  if (!metadata) return columnShape(template.columns);
  const registryColumns = template.columns.filter((column) => column.name === metadata.name);
  assert.equal(registryColumns.length, 1, `${metadata.label} column missing or duplicated`);
  const registry = registryColumns[0];
  assert(template.columns.at(-1) === registry && registry.typeOid === "3802" && registry.typeMod === -1
    && registry.collation === "0" && registry.notNull === false && registry.default === null
    && registry.identity === "" && registry.generated === "",
    `${metadata.label} column must be the reviewed trailing nullable JSONB without default`);
  // Preserve the old table verbatim. Restore already accepts missing nullable columns;
  // adding a column to the backup here would change its frozen structure and digest.
  return columnShape(template.columns.slice(0, -1));
}
const guard = (state) => ({ database: state.database, historyDigest: state.historyDigest, catalogDigest: state.catalogDigest, templatesDigest: state.templatesDigest,
  accountRegistryDigest: state.accountRegistryDigest, targets: state.targets.map((target) => ({ backupId: target.backup.id,
    accountId: target.account.id, schema: target.schema.name, schemaOid: target.schema.oid,
    backupDigest: target.backupDigest, schemaDigest: target.schema.digest })) });
function validateCurrentOld(state, ids, proofs) {
  checkTargets(state, ids);
  for (const field of ["historyDigest", "catalogDigest", "templatesDigest", "accountRegistryDigest"]) assert(hashPattern.test(state[field]), `missing ${field}`);
  assert.equal(state.catalog.length, 92, "unknown current catalog size");
  const head = assertLegacyBackupReviewedHistory(state.history);
  assert(addedTables.every((name) => state.catalog.some((row) => row.table_name === name)), "current return catalog missing");
  const expected = state.catalog.map((row) => row.table_name).filter((name) => !addedTables.includes(name)).sort();
  assert.equal(new Set(expected).size, 90);
  for (const target of state.targets) {
    assert(Number(target.backup.table_count) < 92, "a current 92-table backup cannot be repaired as legacy");
    assert(same(names(target.schema.tables), expected), "only complete old 90-table backups missing exactly the return pair are supported");
    validateOrigin(state, target, proofs);
    for (const table of target.schema.tables) {
      const template = state.templates.find((row) => row.name === table.name);
      assert(template && same(columnShape(table.columns), legacyColumnShape(template, head)), `unknown legacy table column shape: ${table.name}`);
    }
  }
}
function validateAuthorization(authorization, ids, sealed) {
  assert(authorization?.kind === "run-owned-fixture" && /^[0-9a-f]{12}$/.test(authorization.runId), "explicit authorized fixture identity required");
  assert(same(exactIds(authorization.backupIds), ids), "authorization must name exactly the selected backups");
  assert(sealed.every((entry) => entry.proof.origin.runId === authorization.runId), "authorization/source run mismatch");
}
export function prepareLegacyBackupAllowlist({ state, proofs, backupIds, authorization }) {
  const ids = exactIds(backupIds); const sealed = validatedProofs(proofs);
  validateAuthorization(authorization, ids, sealed);
  validateCurrentOld(state, ids, sealed);
  const manifest = { format: "jdy-legacy-backup-allowlist-v1", authorization, backupIds: ids,
    proofDigests: sealed.map((entry) => entry.sha256).sort(), before: guard(state),
    sourceByBackup: state.targets.map((target) => ({ backupId: target.backup.id, sourceSha256: validateOrigin(state, target, sealed) })) };
  return { ...manifest, sha256: digest(manifest) };
}

function validateManifest(manifest, proofs) {
  const { sha256, ...body } = manifest;
  assert.equal(manifest.format, "jdy-legacy-backup-allowlist-v1");
  assert.equal(digest(body), sha256, "allowlist digest mismatch");
  assert(same(manifest.proofDigests, proofs.map((entry) => entry.sha256).sort()), "allowlist source proof mismatch");
  const ids = exactIds(manifest.backupIds);
  validateAuthorization(manifest.authorization, ids, proofs);
  const expectedSources = ids.map((backupId) => {
    const matches = proofs.filter((entry) => entry.proof.backupIds.includes(backupId));
    assert.equal(matches.length, 1, "exactly one independent source proof required per backup");
    return { backupId, sourceSha256: matches[0].sha256 };
  });
  assert(same(manifest.sourceByBackup, expectedSources), "allowlist per-backup source binding mismatch");
}
function applySql(manifest, state) {
  const expected = manifest.before;
  const targetLocks = state.targets.flatMap((target) => target.schema.tables.map((table) => `${identifier(target.schema.name)}.${identifier(table.name)}`)).sort();
  const json = (value) => `${literal(canonicalLegacyBackupJson(value))}::jsonb`;
  const stateGuardSql = `jsonb_build_object('database',s->'database','historyDigest',s->'historyDigest','catalogDigest',s->'catalogDigest','templatesDigest',s->'templatesDigest','accountRegistryDigest',s->'accountRegistryDigest','targets',(SELECT jsonb_agg(jsonb_build_object('backupId',t->'backup'->'id','accountId',t->'account'->'id','schema',t->'schema'->'name','schemaOid',t->'schema'->'oid','backupDigest',t->'backupDigest','schemaDigest',t->'schema'->'digest') ORDER BY t->'backup'->>'id') FROM jsonb_array_elements(s->'targets') t))`;
  return `BEGIN; SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='120s';
${snapshotFunctions}
LOCK TABLE public.sys_account_set,public.sys_account_set_backup,public.sys_tenant_managed_table,public.flyway_schema_history IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE public.production_material_return,public.production_material_return_line IN ACCESS SHARE MODE;
LOCK TABLE ${targetLocks.join(",")} IN ACCESS EXCLUSIVE MODE;
DO $apply$
DECLARE s jsonb; before_state jsonb; after_state jsonb; target jsonb; old_target jsonb; tbl jsonb; template jsonb; schema_name text;
BEGIN
 s:=pg_temp.jdy_backup_state(${sqlIds(manifest.backupIds)});
 IF jsonb_array_length(s->'clientBackends')<>0 THEN RAISE EXCEPTION 'maintenance window has another database client'; END IF;
 IF ${stateGuardSql} IS DISTINCT FROM ${json(expected)} THEN RAISE EXCEPTION 'backup identity/structure/data drift after locks'; END IF;
 before_state:=s;
 -- All targets have been rechecked before the first DDL.
 FOR target IN SELECT value FROM jsonb_array_elements(s->'targets') ORDER BY value->'schema'->>'name' LOOP
  schema_name:=target->'schema'->>'name';
  EXECUTE format('CREATE TABLE %I.production_material_return AS TABLE public.production_material_return WITH NO DATA',schema_name);
  EXECUTE format('CREATE TABLE %I.production_material_return_line AS TABLE public.production_material_return_line WITH NO DATA',schema_name);
 END LOOP;
 after_state:=pg_temp.jdy_backup_state(${sqlIds(manifest.backupIds)});
 IF jsonb_array_length(after_state->'clientBackends')<>0 THEN RAISE EXCEPTION 'maintenance window lost during apply'; END IF;
 IF (after_state - ARRAY['targets','templates','clientBackends']) IS DISTINCT FROM (before_state - ARRAY['targets','templates','clientBackends']) THEN RAISE EXCEPTION 'global backup metadata changed'; END IF;
 FOR target IN SELECT value FROM jsonb_array_elements(after_state->'targets') LOOP
  SELECT value INTO old_target FROM jsonb_array_elements(before_state->'targets') WHERE value->'backup'->>'id'=target->'backup'->>'id';
  IF (target - 'schema') IS DISTINCT FROM (old_target - 'schema')
     OR ((target->'schema') - ARRAY['tables','digest']) IS DISTINCT FROM ((old_target->'schema') - ARRAY['tables','digest'])
     OR (SELECT jsonb_agg(value ORDER BY value->>'name' COLLATE "C") FROM jsonb_array_elements(target->'schema'->'tables') WHERE value->>'name' NOT IN ('production_material_return','production_material_return_line')) IS DISTINCT FROM old_target->'schema'->'tables'
     OR jsonb_array_length(target->'schema'->'tables')<>92 THEN RAISE EXCEPTION 'existing backup state changed'; END IF;
  FOR tbl IN SELECT value FROM jsonb_array_elements(target->'schema'->'tables') WHERE value->>'name' IN ('production_material_return','production_material_return_line') LOOP
   SELECT value INTO template FROM jsonb_array_elements(after_state->'templates') WHERE value->>'name'=tbl->>'name';
   IF tbl->>'kind'<>'r' OR tbl->'data'->>'rowCount'<>'0'
     OR tbl->'constraints'<>'[]'::jsonb OR tbl->'indexes'<>'[]'::jsonb OR tbl->'triggers'<>'[]'::jsonb
     OR tbl->'inherits'<>'[]'::jsonb OR tbl->'rules'<>'[]'::jsonb OR tbl->'policies'<>'[]'::jsonb
     OR EXISTS(SELECT 1 FROM jsonb_array_elements(tbl->'columns') c WHERE c->'default'<>'null'::jsonb OR c->>'identity'<>'' OR c->>'generated'<>'' OR (c->>'notNull')::boolean)
     OR (SELECT jsonb_agg(jsonb_build_object('name',c->'name','position',c->'position','typeOid',c->'typeOid','typeMod',c->'typeMod','collation',c->'collation') ORDER BY (c->>'position')::int) FROM jsonb_array_elements(tbl->'columns') c)
       IS DISTINCT FROM (SELECT jsonb_agg(jsonb_build_object('name',c->'name','position',c->'position','typeOid',c->'typeOid','typeMod',c->'typeMod','collation',c->'collation') ORDER BY (c->>'position')::int) FROM jsonb_array_elements(template->'columns') c)
   THEN RAISE EXCEPTION 'new return tables are not empty data-only copies'; END IF;
  END LOOP;
 END LOOP;
END $apply$;
SELECT pg_temp.jdy_backup_state(${sqlIds(manifest.backupIds)})::text;
COMMIT;`;
}
export function applyLegacyBackupCompatibility({ sql, manifest, proofs, pendingPath, receiptPath, maintenanceWindow, receipt = null }) {
  assert.equal(maintenanceWindow, true, "explicit exclusive maintenance window required");
  const sealed = validatedProofs(proofs); validateManifest(manifest, sealed);
  const state = inspectLegacyBackups({ sql, backupIds: manifest.backupIds });
  assert.equal(state.clientBackends.length, 0, "maintenance window has another database client");
  if (receipt) {
    const saved = readSealedJson(receiptPath).document;
    const { changed: ignoredCallerChanged, ...caller } = receipt;
    const { changed: ignoredSavedChanged, ...recorded } = saved;
    assert(same(caller, recorded) && saved.ok === true && saved.changed === true, "recorded success receipt required");
    assert.equal(saved.manifestSha256, manifest.sha256, "receipt belongs to another allowlist");
    assert(same(guard(state), saved.afterGuard), "repaired backup no longer matches the exact recorded state");
    return { ...saved, changed: false };
  }
  validateCurrentOld(state, manifest.backupIds, sealed);
  assert(same(guard(state), manifest.before), "backup state differs from the explicitly approved snapshot");
  const statement = applySql(manifest, state);
  assert(Buffer.byteLength(statement, "utf8") <= 96 * 1024, "explicit target list exceeds the bounded SQL command size; split reviewed lists before applying");
  try { lstatSync(receiptPath); throw new Error("success receipt path already exists; provide the recorded receipt to verify a repeat"); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  durableJson(pendingPath, { format: "jdy-legacy-backup-pending-v1", manifestSha256: manifest.sha256, before: manifest.before,
    state: "prepared-not-proof-of-commit", createdAt: new Date().toISOString() });
  let after;
  try { after = jsonOutput(sql(statement)); } catch (error) {
    throw new Error(`Compatibility execution has no recorded success. Preserve pending evidence and verify the database before retrying; a lost SQL response does not prove rollback. ${error.message}`, { cause: error });
  }
  const result = { ok: true, changed: true, manifestSha256: manifest.sha256,
    before: manifest.before.targets.map(({ backupId, schemaDigest }) => ({ backupId, schemaDigest })),
    after: after.targets.map((target) => ({ backupId: target.backup.id, schemaDigest: target.schema.digest })),
    afterGuard: guard(after), receiptPath: path.resolve(receiptPath) };
  try { durableJson(receiptPath, result); } catch (error) {
    throw new Error(`Database transaction committed; success receipt could not be saved. Preserve pending evidence and manually review; do not infer success from 92 tables. ${error.message}`);
  }
  return result;
}

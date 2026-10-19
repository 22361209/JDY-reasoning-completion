import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {backupDigestSql, exactOwnedInternalToastPredicate as predicate} from '../stage/scripts/a136-full-cas.mjs';

// File-only generation. No SQL execution, native process, private input or app import.
assert(backupDigestSql('synthetic_owned').includes(`AND NOT (${predicate})`));
const sql = `BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout='8s';
SET LOCAL lock_timeout='2s';
WITH owned_set AS (
 SELECT id FROM public.sys_account_set
 WHERE code='A136-E13DF28A80EFD212B98820EFA9C0395B'
 AND schema_name='tenant_a136_e13df28a80efd212b98820efa9c0395b'
), backups AS (
 SELECT b.* FROM public.sys_account_set_backup b JOIN owned_set a ON b.account_set_id=a.id
), deps AS (
 SELECT (${predicate}) AS excluded
 FROM pg_depend d
 JOIN pg_class owned ON owned.oid=d.refobjid
 JOIN pg_namespace ownedn ON ownedn.oid=owned.relnamespace
 JOIN pg_class outside ON outside.oid=d.objid
 JOIN pg_namespace onsp ON onsp.oid=outside.relnamespace
 WHERE ownedn.nspname IN (SELECT backup_schema_name FROM backups)
 AND onsp.nspname<>ownedn.nspname AND d.classid='pg_class'::regclass
), vectors(deptype,classid,refclassid,nspname,reltoastrelid,oid,relkind,expected) AS (
 VALUES
 ('i','pg_class','pg_class','pg_toast',42,42,'t',true),
 ('i','pg_class','pg_class','pg_toast',43,42,'t',false),
 ('n','pg_class','pg_class','pg_toast',42,42,'t',false),
 ('a','pg_class','pg_class','pg_toast',42,42,'t',false),
 ('i','pg_proc','pg_class','pg_toast',42,42,'t',false),
 ('i','pg_class','pg_proc','pg_toast',42,42,'t',false),
 ('i','pg_class','pg_class','pg_catalog',42,42,'t',false),
 ('i','pg_class','pg_class','other_tenant',42,42,'t',false),
 ('i','pg_class','pg_class','pg_toast',42,42,'r',false),
 ('i','pg_class','pg_class','pg_toast',42,44,'t',false)
), vector_results AS (
 SELECT (${predicate}) IS NOT DISTINCT FROM v.expected AS matched
 FROM vectors v
 CROSS JOIN LATERAL (SELECT v.deptype AS deptype,v.classid::regclass AS classid,v.refclassid::regclass AS refclassid) d
 CROSS JOIN LATERAL (SELECT v.nspname AS nspname) onsp
 CROSS JOIN LATERAL (SELECT v.reltoastrelid AS reltoastrelid) owned
 CROSS JOIN LATERAL (SELECT v.oid AS oid,v.relkind AS relkind) outside
)
SELECT json_build_object(
 'databaseNameMatch',current_database()='jdy_erp',
 'databaseUserMatch',current_user='jdy',
 'readOnly',current_setting('transaction_read_only')='on',
 'ownedSetCount',(SELECT count(*) FROM owned_set),
 'backupMetadataCount',(SELECT count(*) FROM backups),
 'backupSchemaCount',(SELECT count(*) FROM pg_namespace WHERE nspname IN (SELECT backup_schema_name FROM backups)),
 'originalExternalDependencyCount',(SELECT count(*) FROM deps),
 'exactOwnedInternalToastCount',(SELECT count(*) FROM deps WHERE excluded),
 'remainingAfterExactToastExclusionCount',(SELECT count(*) FROM deps WHERE excluded IS DISTINCT FROM true),
 'negativeAndPositiveVectorCount',(SELECT count(*) FROM vector_results),
 'negativeAndPositiveVectorsMatchedCount',(SELECT count(*) FROM vector_results WHERE matched)
);
ROLLBACK;
`;
writeFileSync(fileURLToPath(new URL('./retained-toast-readonly.sql', import.meta.url)), sql, {flag:'wx', mode:0o644});

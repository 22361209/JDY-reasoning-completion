BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout='8s';
SET LOCAL lock_timeout='2s';
WITH owned_set AS (
 SELECT id FROM public.sys_account_set WHERE code='A136-E13DF28A80EFD212B98820EFA9C0395B' AND schema_name='tenant_a136_e13df28a80efd212b98820efa9c0395b'
), backups AS (
 SELECT b.* FROM public.sys_account_set_backup b JOIN owned_set a ON b.account_set_id=a.id
), deps AS (
 SELECT d.deptype,d.classid='pg_class'::regclass AS class_is_relation,d.refclassid='pg_class'::regclass AS refclass_is_relation,onsp.nspname AS ns,
 (d.deptype='i' AND d.classid='pg_class'::regclass AND d.refclassid='pg_class'::regclass AND onsp.nspname='pg_toast' AND owned.reltoastrelid=outside.oid) AS exact_owned_internal_toast
 FROM pg_depend d JOIN pg_class owned ON owned.oid=d.refobjid JOIN pg_namespace ownedn ON ownedn.oid=owned.relnamespace
 JOIN pg_class outside ON outside.oid=d.objid JOIN pg_namespace onsp ON onsp.oid=outside.relnamespace
 WHERE ownedn.nspname IN (SELECT backup_schema_name FROM backups) AND onsp.nspname<>ownedn.nspname AND d.classid='pg_class'::regclass
)
SELECT json_build_object(
 'databaseNameMatch',current_database()='jdy_erp','databaseUserMatch',current_user='jdy','readOnly',current_setting('transaction_read_only')='on',
 'ownedSetCount',(SELECT count(*) FROM owned_set),'backupMetadataCount',(SELECT count(*) FROM backups),
 'backupSchemaCount',(SELECT count(*) FROM pg_namespace WHERE nspname IN (SELECT backup_schema_name FROM backups)),
 'restoredMetadataCount',(SELECT count(*) FROM backups WHERE restored_at IS NOT NULL AND restored_by IS NOT NULL),
 'restoreActorMatchesOwnedRunCount',(SELECT count(*) FROM backups b JOIN public.sys_user u ON b.restored_by=u.id WHERE u.username='r_a136_tenant_admin_e13df28a80efd212b98820efa9c0395b'),
 'originalExternalDependencyCount',(SELECT count(*) FROM deps),
 'exactOwnedInternalToastCount',(SELECT count(*) FROM deps WHERE exact_owned_internal_toast),
 'pgToastOtherCount',(SELECT count(*) FROM deps WHERE ns='pg_toast' AND NOT exact_owned_internal_toast),
 'pgCatalogCount',(SELECT count(*) FROM deps WHERE ns='pg_catalog'),
 'otherNamespaceCount',(SELECT count(*) FROM deps WHERE ns NOT IN ('pg_toast','pg_catalog')),
 'nonInternalDependencyCount',(SELECT count(*) FROM deps WHERE deptype<>'i'),
 'refclassOtherCount',(SELECT count(*) FROM deps WHERE NOT refclass_is_relation),
 'remainingAfterExactToastExclusionCount',(SELECT count(*) FROM deps WHERE NOT exact_owned_internal_toast),
 'publicFixtureBillCount',(SELECT count(*) FROM public.stock_count WHERE bill_no ~ '^A136_CURRENT_e13df28a80efd212b98820efa9c0395b_[01]$')
);
ROLLBACK;

BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL search_path = pg_catalog;
SET LOCAL statement_timeout = '15s';
SET LOCAL lock_timeout = '5s';
WITH expected_tables(name) AS (VALUES ('ap_payable'),('ap_payment'),('ap_payment_allocation'),('ap_payment_fund_line'),('ar_receipt'),('ar_receipt_allocation'),('ar_receipt_fund_line'),('ar_receivable'),('cash_transfer'),('cash_transfer_fact'),('delivery_notice'),('delivery_notice_line'),('doc_edit_lock'),('document_number_sequence'),('flyway_schema_history'),('inv_safety_stock_setting'),('inv_stock_balance'),('inv_stock_opening'),('inv_stock_txn'),('md_customer'),('md_employee'),('md_financial_account'),('md_import_batch'),('md_product'),('md_product_category'),('md_product_name'),('md_product_partner_code'),('md_production_department'),('md_supplier'),('md_unit'),('md_warehouse'),('other_stock_in'),('other_stock_in_line'),('other_stock_out'),('other_stock_out_line'),('outsourcing_material_issue'),('outsourcing_material_issue_line'),('outsourcing_receipt'),('outsourcing_receipt_line'),('outsourcing_return'),('outsourcing_return_line'),('outsourcing_scrap'),('outsourcing_scrap_line'),('outsourcing_surface_process'),('outsourcing_work_order'),('outsourcing_work_order_component'),('outsourcing_work_order_line'),('prod_bom'),('prod_bom_line'),('production_completion'),('production_completion_line'),('production_material_issue'),('production_material_issue_line'),('production_material_return'),('production_material_return_line'),('production_material_scrap'),('production_material_scrap_line'),('production_plan'),('production_plan_line'),('production_task'),('production_task_material_snapshot'),('purchase_in'),('purchase_in_line'),('purchase_order'),('purchase_order_line'),('purchase_plan'),('purchase_plan_line'),('purchase_requisition'),('purchase_requisition_line'),('purchase_return'),('purchase_return_line'),('sales_order'),('sales_order_line'),('sales_out'),('sales_out_line'),('sales_quote'),('sales_quote_line'),('sales_return'),('sales_return_finance_allocation'),('sales_return_line'),('stock_count'),('stock_count_gain'),('stock_count_gain_line'),('stock_count_line'),('stock_count_loss'),('stock_count_loss_line'),('stock_transfer'),('stock_transfer_line'),('sys_account_set'),('sys_account_set_backup'),('sys_list_filter_preset'),('sys_notification_outbox'),('sys_operation_log'),('sys_outbox_event'),('sys_password_reset_request'),('sys_permission'),('sys_permission_catalog'),('sys_print_template'),('sys_role'),('sys_session_account_scope'),('sys_setting'),('sys_tenant_managed_table'),('sys_user'),('sys_user_account_set'),('sys_user_role')),
expected_sequences(name) AS (VALUES ('md_customer_system_no_seq'),('md_employee_system_no_seq'),('md_financial_account_system_no_seq'),('md_product_system_no_seq'),('md_production_department_system_no_seq'),('md_supplier_system_no_seq'),('md_warehouse_system_no_seq')),
public_relations AS (SELECT c.* FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public'),
public_functions AS (SELECT p.* FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend d WHERE d.classid='pg_catalog.pg_proc'::regclass AND d.objid=p.oid AND d.deptype='e')),
expected_functions(value) AS (VALUES ('{"name":"fill_product_material_snapshot_attrs","argumentTypeOids":[],"returnTypeOid":2279,"language":"plpgsql","owner":"jdy","kind":"f","argumentCount":0,"allArgumentTypes":null,"argumentModes":null,"argumentNames":null,"defaultCount":0,"defaultExpression":null,"returnsSet":false,"securityDefiner":false,"leakproof":false,"strict":false,"volatility":"v","parallel":"u","configuration":null,"binary":null,"acl":null,"support":0}'::jsonb),('{"name":"jdy_sync_tenant_schema","argumentTypeOids":[25,16],"returnTypeOid":23,"language":"plpgsql","owner":"jdy","kind":"f","argumentCount":2,"allArgumentTypes":null,"argumentModes":null,"argumentNames":["requested_schema","create_missing"],"defaultCount":1,"defaultExpression":"false","returnsSet":false,"securityDefiner":false,"leakproof":false,"strict":false,"volatility":"v","parallel":"u","configuration":null,"binary":null,"acl":null,"support":0}'::jsonb),('{"name":"jdy_sync_tenant_schema_v98","argumentTypeOids":[25,16],"returnTypeOid":23,"language":"plpgsql","owner":"jdy","kind":"f","argumentCount":2,"allArgumentTypes":null,"argumentModes":null,"argumentNames":["requested_schema","create_missing"],"defaultCount":1,"defaultExpression":"false","returnsSet":false,"securityDefiner":false,"leakproof":false,"strict":false,"volatility":"v","parallel":"u","configuration":null,"binary":null,"acl":null,"support":0}'::jsonb),('{"name":"jdy_require_secure_user_password","argumentTypeOids":[],"returnTypeOid":2279,"language":"plpgsql","owner":"jdy","kind":"f","argumentCount":0,"allArgumentTypes":null,"argumentModes":null,"argumentNames":null,"defaultCount":0,"defaultExpression":null,"returnsSet":false,"securityDefiner":false,"leakproof":false,"strict":false,"volatility":"v","parallel":"u","configuration":["search_path=pg_catalog"],"binary":null,"acl":null,"support":0}'::jsonb)),
function_descriptors AS (SELECT p.oid,p.proname,p.prosrc,p.prosqlbody,
 jsonb_build_object('name',p.proname,'argumentTypeOids',to_jsonb(p.proargtypes::oid[]),'returnTypeOid',p.prorettype,
 'language',l.lanname,'owner',r.rolname,'kind',p.prokind,'argumentCount',p.pronargs,
 'allArgumentTypes',p.proallargtypes,'argumentModes',p.proargmodes,'argumentNames',p.proargnames,
 'defaultCount',p.pronargdefaults,'defaultExpression',pg_catalog.pg_get_expr(p.proargdefaults,0),
 'returnsSet',p.proretset,'securityDefiner',p.prosecdef,'leakproof',p.proleakproof,'strict',p.proisstrict,
 'volatility',p.provolatile,'parallel',p.proparallel,'configuration',p.proconfig,'binary',p.probin,'acl',p.proacl,'support',p.prosupport::oid) AS value
 FROM public_functions p JOIN pg_catalog.pg_language l ON l.oid=p.prolang JOIN pg_catalog.pg_roles r ON r.oid=p.proowner),
secure_user_table AS (SELECT oid FROM public_relations WHERE relname='sys_user' AND relkind='r'),
secure_password_column AS (SELECT a.* FROM pg_catalog.pg_attribute a JOIN secure_user_table t ON t.oid=a.attrelid WHERE a.attname='password_hash' AND a.attnum>0 AND NOT a.attisdropped),
secure_password_function AS (SELECT * FROM function_descriptors WHERE value='{"name":"jdy_require_secure_user_password","argumentTypeOids":[],"returnTypeOid":2279,"language":"plpgsql","owner":"jdy","kind":"f","argumentCount":0,"allArgumentTypes":null,"argumentModes":null,"argumentNames":null,"defaultCount":0,"defaultExpression":null,"returnsSet":false,"securityDefiner":false,"leakproof":false,"strict":false,"volatility":"v","parallel":"u","configuration":["search_path=pg_catalog"],"binary":null,"acl":null,"support":0}'::jsonb AND prosrc='
BEGIN
    IF NEW.password_hash IS NULL OR NOT (
        NEW.password_hash = ''{disabled}'' OR
        NEW.password_hash ~ ''^[{]pbkdf2-sha256-v1[}][0-9a-f]{96}$''
    ) THEN
        RAISE EXCEPTION USING ERRCODE = ''23514'', MESSAGE = ''Invalid credential storage format'';
    END IF;
    RETURN NEW;
END;
' AND prosqlbody IS NULL),
security_objects AS (SELECT CASE WHEN EXISTS(SELECT 1 FROM public_relations WHERE relname='flyway_schema_history' AND relkind='r') THEN
 (CASE WHEN (SELECT count(*) FROM secure_password_function)=1 THEN 0 ELSE 1 END)+
 (CASE WHEN (SELECT count(*) FROM secure_password_column WHERE attnotnull AND atttypid='pg_catalog.varchar'::regtype AND atttypmod=259)=1 THEN 0 ELSE 1 END)+
 (CASE WHEN (SELECT count(*) FROM pg_catalog.pg_trigger t JOIN secure_user_table r ON r.oid=t.tgrelid WHERE NOT t.tgisinternal)=1
 AND (SELECT count(*) FROM pg_catalog.pg_trigger t JOIN secure_user_table r ON r.oid=t.tgrelid JOIN secure_password_column a ON a.attrelid=t.tgrelid
 WHERE t.tgname='trg_sys_user_secure_password' AND t.tgfoid IN (SELECT oid FROM secure_password_function)
 AND NOT t.tgisinternal AND t.tgenabled='O' AND t.tgtype=23 AND t.tgattr::text=a.attnum::text
 AND t.tgnargs=0 AND t.tgargs=''::bytea AND t.tgqual IS NULL AND t.tgoldtable IS NULL AND t.tgnewtable IS NULL
 AND t.tgconstraint=0 AND t.tgconstrrelid=0 AND t.tgconstrindid=0 AND NOT t.tgdeferrable AND NOT t.tginitdeferred AND t.tgparentid=0)=1 THEN 0 ELSE 1 END)+
 (CASE WHEN (SELECT count(*) FROM pg_catalog.pg_constraint c JOIN secure_user_table r ON r.oid=c.conrelid JOIN secure_password_column a ON a.attrelid=c.conrelid
 WHERE c.conname='ck_sys_user_secure_password' AND c.contype='c' AND c.convalidated AND c.conislocal AND c.coninhcount=0
 AND NOT c.connoinherit AND NOT c.condeferrable AND NOT c.condeferred AND c.conkey=ARRAY[a.attnum]::smallint[]
 AND pg_catalog.pg_get_expr(c.conbin,c.conrelid,false)='(((password_hash)::text = ''{disabled}''::text) OR ((password_hash)::text ~ ''^[{]pbkdf2-sha256-v1[}][0-9a-f]{96}$''::text))')=1 THEN 0 ELSE 1 END)
 ELSE 0 END AS mismatch_count),
metadata AS (SELECT jsonb_build_object(
 'contractVersion',1,
 'databaseMatches',current_database()='jdy_erp',
 'roleMatches',current_user='jdy' AND session_user='jdy',
 'readOnly',current_setting('transaction_read_only')='on',
 'foreignClients',(SELECT count(*) FROM pg_catalog.pg_stat_activity WHERE pid <> pg_catalog.pg_backend_pid() AND (backend_type IN ('client backend','walsender','logical replication worker') OR datid IS NOT NULL AND backend_type NOT IN ('autovacuum worker','parallel worker'))),
 'preparedTransactions',(SELECT count(*) FROM pg_catalog.pg_prepared_xacts),
 'publicSchemaCount',(SELECT count(*) FROM pg_catalog.pg_namespace WHERE nspname='public'),
 'unexpectedSchemas',(SELECT count(*) FROM pg_catalog.pg_namespace WHERE nspname NOT IN ('pg_catalog','information_schema','pg_toast','public') AND nspname !~ '^pg_(toast_)?temp_[0-9]+$'),
 'temporaryObjects',(SELECT count(*) FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname ~ '^pg_(toast_)?temp_[0-9]+$'),
 'plpgsqlExtensionCount',(SELECT count(*) FROM pg_catalog.pg_extension WHERE extname='plpgsql' AND extnamespace=(SELECT oid FROM pg_catalog.pg_namespace WHERE nspname='pg_catalog')),
 'extensionCount',(SELECT count(*) FROM pg_catalog.pg_extension),
 'unexpectedExtensions',(SELECT count(*) FROM pg_catalog.pg_extension WHERE extname NOT IN ('plpgsql','pgcrypto')),
 'cryptoExtensionCount',(SELECT count(*) FROM pg_catalog.pg_extension WHERE extname='pgcrypto' AND extnamespace=(SELECT oid FROM pg_catalog.pg_namespace WHERE nspname='public')),
 'tableCount',(SELECT count(*) FROM public_relations WHERE relkind IN ('r','p','f','v','m')),
 'missingTables',(SELECT count(*) FROM expected_tables e WHERE NOT EXISTS (SELECT 1 FROM public_relations c WHERE c.relname=e.name AND c.relkind='r')),
 'unexpectedTables',(SELECT count(*) FROM public_relations c WHERE c.relkind IN ('r','p','f','v','m') AND NOT EXISTS (SELECT 1 FROM expected_tables e WHERE e.name=c.relname AND c.relkind='r')),
 'unsafeTables',(SELECT count(*) FROM public_relations c WHERE c.relkind='r' AND (c.relrowsecurity OR c.relforcerowsecurity OR c.relispartition OR c.relpersistence<>'p' OR c.relowner<>(SELECT oid FROM pg_catalog.pg_roles WHERE rolname=current_user) OR EXISTS (SELECT 1 FROM pg_catalog.pg_inherits i WHERE i.inhrelid=c.oid OR i.inhparent=c.oid))),
 'sequenceCount',(SELECT count(*) FROM public_relations WHERE relkind='S'),
 'unexpectedSequences',(SELECT count(*) FROM public_relations c WHERE c.relkind='S' AND NOT EXISTS (SELECT 1 FROM expected_sequences e WHERE e.name=c.relname)),
 'functionCount',(SELECT count(*) FROM public_functions),
 'unexpectedFunctions',(SELECT count(*) FROM function_descriptors p WHERE NOT EXISTS (SELECT 1 FROM expected_functions e WHERE e.value=p.value)),
 'securityObjectMismatchCount',(SELECT mismatch_count FROM security_objects),
 'unexpectedTypes',(SELECT count(*) FROM pg_catalog.pg_type t JOIN pg_catalog.pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend d WHERE d.classid='pg_catalog.pg_type'::regclass AND d.objid=t.oid AND d.deptype='e') AND NOT EXISTS (SELECT 1 FROM expected_tables e WHERE t.typname IN (e.name,'_'||e.name))),
 'otherObjects',(SELECT count(*) FROM (SELECT collnamespace ns FROM pg_catalog.pg_collation UNION ALL SELECT connamespace FROM pg_catalog.pg_conversion UNION ALL SELECT oprnamespace FROM pg_catalog.pg_operator UNION ALL SELECT opcnamespace FROM pg_catalog.pg_opclass UNION ALL SELECT opfnamespace FROM pg_catalog.pg_opfamily UNION ALL SELECT cfgnamespace FROM pg_catalog.pg_ts_config UNION ALL SELECT dictnamespace FROM pg_catalog.pg_ts_dict UNION ALL SELECT prsnamespace FROM pg_catalog.pg_ts_parser UNION ALL SELECT tmplnamespace FROM pg_catalog.pg_ts_template) o JOIN pg_catalog.pg_namespace n ON n.oid=o.ns WHERE n.nspname='public'),
 'applicationObjectCount',(SELECT count(*) FROM public_relations)+(SELECT count(*) FROM public_functions)+(SELECT count(*) FROM pg_catalog.pg_type t JOIN pg_catalog.pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public'),
 'flywayPresent',EXISTS(SELECT 1 FROM public_relations WHERE relname='flyway_schema_history' AND relkind='r'),
 'catalogFingerprint',md5((SELECT coalesce(jsonb_agg(jsonb_build_array(relname,relkind,relpersistence,relowner,relrowsecurity,relforcerowsecurity,relispartition) ORDER BY relname),'[]'::jsonb)::text FROM public_relations)||
 (SELECT coalesce(jsonb_agg(jsonb_build_array(c.relname,a.attname,a.atttypid,a.atttypmod,a.attnotnull,a.attidentity,a.attgenerated) ORDER BY c.relname,a.attnum),'[]'::jsonb)::text FROM public_relations c JOIN pg_catalog.pg_attribute a ON a.attrelid=c.oid WHERE a.attnum>0 AND NOT a.attisdropped)||
 (SELECT coalesce(jsonb_agg(jsonb_build_array(c.relname,k.conname,pg_catalog.pg_get_constraintdef(k.oid),k.convalidated) ORDER BY c.relname,k.conname),'[]'::jsonb)::text FROM public_relations c JOIN pg_catalog.pg_constraint k ON k.conrelid=c.oid)||
 (SELECT coalesce(jsonb_agg(to_jsonb(p) ORDER BY p.proname,p.proargtypes::text),'[]'::jsonb)::text FROM public_functions p)||
 (SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY c.relname,t.tgname),'[]'::jsonb)::text FROM public_relations c JOIN pg_catalog.pg_trigger t ON t.tgrelid=c.oid)||
 (SELECT coalesce(jsonb_agg(to_jsonb(k) ORDER BY c.relname,k.conname),'[]'::jsonb)::text FROM public_relations c JOIN pg_catalog.pg_constraint k ON k.conrelid=c.oid))
 ) AS value),
normalized_functions AS (SELECT f.*,f.value || jsonb_build_object(
 'argumentTypeOids',to_jsonb(p.proargtypes::oid[]::bigint[]),'returnTypeOid',p.prorettype::bigint,
 'allArgumentTypes',p.proallargtypes::bigint[],'support',p.prosupport::oid::bigint) AS normalized_value
 FROM function_descriptors f JOIN public_functions p ON p.oid=f.oid),
diagnostic_slots(slot,expected) AS (VALUES ('productSnapshot','{"name":"fill_product_material_snapshot_attrs","argumentTypeOids":[],"returnTypeOid":2279,"language":"plpgsql","owner":"jdy","kind":"f","argumentCount":0,"allArgumentTypes":null,"argumentModes":null,"argumentNames":null,"defaultCount":0,"defaultExpression":null,"returnsSet":false,"securityDefiner":false,"leakproof":false,"strict":false,"volatility":"v","parallel":"u","configuration":null,"binary":null,"acl":null,"support":0}'::jsonb),('tenantSync','{"name":"jdy_sync_tenant_schema","argumentTypeOids":[25,16],"returnTypeOid":23,"language":"plpgsql","owner":"jdy","kind":"f","argumentCount":2,"allArgumentTypes":null,"argumentModes":null,"argumentNames":["requested_schema","create_missing"],"defaultCount":1,"defaultExpression":"false","returnsSet":false,"securityDefiner":false,"leakproof":false,"strict":false,"volatility":"v","parallel":"u","configuration":null,"binary":null,"acl":null,"support":0}'::jsonb),('tenantSyncV98','{"name":"jdy_sync_tenant_schema_v98","argumentTypeOids":[25,16],"returnTypeOid":23,"language":"plpgsql","owner":"jdy","kind":"f","argumentCount":2,"allArgumentTypes":null,"argumentModes":null,"argumentNames":["requested_schema","create_missing"],"defaultCount":1,"defaultExpression":"false","returnsSet":false,"securityDefiner":false,"leakproof":false,"strict":false,"volatility":"v","parallel":"u","configuration":null,"binary":null,"acl":null,"support":0}'::jsonb),('passwordGuard','{"name":"jdy_require_secure_user_password","argumentTypeOids":[],"returnTypeOid":2279,"language":"plpgsql","owner":"jdy","kind":"f","argumentCount":0,"allArgumentTypes":null,"argumentModes":null,"argumentNames":null,"defaultCount":0,"defaultExpression":null,"returnsSet":false,"securityDefiner":false,"leakproof":false,"strict":false,"volatility":"v","parallel":"u","configuration":["search_path=pg_catalog"],"binary":null,"acl":null,"support":0}'::jsonb)),
diagnostic_fields(field) AS (VALUES ('name'),('argumentTypeOids'),('returnTypeOid'),('language'),('owner'),('kind'),('argumentCount'),('allArgumentTypes'),('argumentModes'),('argumentNames'),('defaultCount'),('defaultExpression'),('returnsSet'),('securityDefiner'),('leakproof'),('strict'),('volatility'),('parallel'),('configuration'),('binary'),('acl'),('support')),
diagnostic_function_fields AS (SELECT s.slot,k.field,jsonb_build_object(
 'rawMatches',count(p.oid)=1 AND count(p.oid) FILTER (WHERE p.value->k.field=s.expected->k.field)=1,
 'actualJsonType',CASE WHEN count(p.oid)=0 THEN 'missing' WHEN count(DISTINCT jsonb_typeof(p.value->k.field))=1 THEN min(jsonb_typeof(p.value->k.field)) ELSE 'mixed' END,
 'expectedJsonType',jsonb_typeof(s.expected->k.field),
 'normalizedMatches',count(p.oid)=1 AND count(p.oid) FILTER (WHERE p.normalized_value->k.field=s.expected->k.field)=1,
 'normalizedJsonType',CASE WHEN count(p.oid)=0 THEN 'missing' WHEN count(DISTINCT jsonb_typeof(p.normalized_value->k.field))=1 THEN min(jsonb_typeof(p.normalized_value->k.field)) ELSE 'mixed' END) AS value
 FROM diagnostic_slots s CROSS JOIN diagnostic_fields k LEFT JOIN normalized_functions p ON p.proname=s.expected->>'name'
 GROUP BY s.slot,k.field,s.expected),
diagnostic_function_summary AS (SELECT s.slot,jsonb_build_object(
 'candidateCount',count(p.oid),'rawExactMatchCount',count(p.oid) FILTER (WHERE p.value=s.expected),
 'normalizedExactMatchCount',count(p.oid) FILTER (WHERE p.normalized_value=s.expected),
 'fields',(SELECT jsonb_object_agg(f.field,f.value ORDER BY f.field) FROM diagnostic_function_fields f WHERE f.slot=s.slot)) AS value
 FROM diagnostic_slots s LEFT JOIN normalized_functions p ON p.proname=s.expected->>'name' GROUP BY s.slot,s.expected),
diagnostic_security AS (
 SELECT 'function'::text AS component,count(*) AS candidate_count,
 count(*) FILTER (WHERE value='{"name":"jdy_require_secure_user_password","argumentTypeOids":[],"returnTypeOid":2279,"language":"plpgsql","owner":"jdy","kind":"f","argumentCount":0,"allArgumentTypes":null,"argumentModes":null,"argumentNames":null,"defaultCount":0,"defaultExpression":null,"returnsSet":false,"securityDefiner":false,"leakproof":false,"strict":false,"volatility":"v","parallel":"u","configuration":["search_path=pg_catalog"],"binary":null,"acl":null,"support":0}'::jsonb AND prosrc='
BEGIN
    IF NEW.password_hash IS NULL OR NOT (
        NEW.password_hash = ''{disabled}'' OR
        NEW.password_hash ~ ''^[{]pbkdf2-sha256-v1[}][0-9a-f]{96}$''
    ) THEN
        RAISE EXCEPTION USING ERRCODE = ''23514'', MESSAGE = ''Invalid credential storage format'';
    END IF;
    RETURN NEW;
END;
' AND prosqlbody IS NULL) AS raw_match_count,
 count(*) FILTER (WHERE normalized_value='{"name":"jdy_require_secure_user_password","argumentTypeOids":[],"returnTypeOid":2279,"language":"plpgsql","owner":"jdy","kind":"f","argumentCount":0,"allArgumentTypes":null,"argumentModes":null,"argumentNames":null,"defaultCount":0,"defaultExpression":null,"returnsSet":false,"securityDefiner":false,"leakproof":false,"strict":false,"volatility":"v","parallel":"u","configuration":["search_path=pg_catalog"],"binary":null,"acl":null,"support":0}'::jsonb AND prosrc='
BEGIN
    IF NEW.password_hash IS NULL OR NOT (
        NEW.password_hash = ''{disabled}'' OR
        NEW.password_hash ~ ''^[{]pbkdf2-sha256-v1[}][0-9a-f]{96}$''
    ) THEN
        RAISE EXCEPTION USING ERRCODE = ''23514'', MESSAGE = ''Invalid credential storage format'';
    END IF;
    RETURN NEW;
END;
' AND prosqlbody IS NULL) AS normalized_match_count
 FROM normalized_functions WHERE proname='jdy_require_secure_user_password'
 UNION ALL
 SELECT 'column',count(*),count(*) FILTER (WHERE attnotnull AND atttypid='pg_catalog.varchar'::regtype AND atttypmod=259),count(*) FILTER (WHERE attnotnull AND atttypid='pg_catalog.varchar'::regtype AND atttypmod=259) FROM secure_password_column
 UNION ALL
 SELECT 'trigger',count(*),count(*) FILTER (WHERE t.tgname='trg_sys_user_secure_password'
 AND t.tgfoid IN (SELECT oid FROM function_descriptors WHERE proname='jdy_require_secure_user_password' AND value->'argumentCount'='0'::jsonb)
 AND NOT t.tgisinternal AND t.tgenabled='O' AND t.tgtype=23 AND t.tgattr::text=a.attnum::text
 AND t.tgnargs=0 AND t.tgargs=''::bytea AND t.tgqual IS NULL AND t.tgoldtable IS NULL AND t.tgnewtable IS NULL
 AND t.tgconstraint=0 AND t.tgconstrrelid=0 AND t.tgconstrindid=0 AND NOT t.tgdeferrable AND NOT t.tginitdeferred AND t.tgparentid=0
 AND (SELECT count(*) FROM pg_catalog.pg_trigger x JOIN secure_user_table r2 ON r2.oid=x.tgrelid WHERE NOT x.tgisinternal)=1),count(*) FILTER (WHERE t.tgname='trg_sys_user_secure_password'
 AND t.tgfoid IN (SELECT oid FROM function_descriptors WHERE proname='jdy_require_secure_user_password' AND value->'argumentCount'='0'::jsonb)
 AND NOT t.tgisinternal AND t.tgenabled='O' AND t.tgtype=23 AND t.tgattr::text=a.attnum::text
 AND t.tgnargs=0 AND t.tgargs=''::bytea AND t.tgqual IS NULL AND t.tgoldtable IS NULL AND t.tgnewtable IS NULL
 AND t.tgconstraint=0 AND t.tgconstrrelid=0 AND t.tgconstrindid=0 AND NOT t.tgdeferrable AND NOT t.tginitdeferred AND t.tgparentid=0
 AND (SELECT count(*) FROM pg_catalog.pg_trigger x JOIN secure_user_table r2 ON r2.oid=x.tgrelid WHERE NOT x.tgisinternal)=1)
 FROM pg_catalog.pg_trigger t JOIN secure_user_table r ON r.oid=t.tgrelid JOIN secure_password_column a ON a.attrelid=t.tgrelid WHERE t.tgname='trg_sys_user_secure_password'
 UNION ALL
 SELECT 'check',count(*),count(*) FILTER (WHERE c.contype='c' AND c.convalidated AND c.conislocal AND c.coninhcount=0
 AND NOT c.connoinherit AND NOT c.condeferrable AND NOT c.condeferred AND c.conkey=ARRAY[a.attnum]::smallint[]
 AND pg_catalog.pg_get_expr(c.conbin,c.conrelid,false)='(((password_hash)::text = ''{disabled}''::text) OR ((password_hash)::text ~ ''^[{]pbkdf2-sha256-v1[}][0-9a-f]{96}$''::text))'),count(*) FILTER (WHERE c.contype='c' AND c.convalidated AND c.conislocal AND c.coninhcount=0
 AND NOT c.connoinherit AND NOT c.condeferrable AND NOT c.condeferred AND c.conkey=ARRAY[a.attnum]::smallint[]
 AND pg_catalog.pg_get_expr(c.conbin,c.conrelid,false)='(((password_hash)::text = ''{disabled}''::text) OR ((password_hash)::text ~ ''^[{]pbkdf2-sha256-v1[}][0-9a-f]{96}$''::text))')
 FROM pg_catalog.pg_constraint c JOIN secure_user_table r ON r.oid=c.conrelid JOIN secure_password_column a ON a.attrelid=c.conrelid WHERE c.conname='ck_sys_user_secure_password'
)
SELECT jsonb_build_object(
 'contractVersion',1,'serverVersionNumber',current_setting('server_version_num')::int,
 'types',jsonb_build_object(
 'oidScalar',jsonb_build_object(
 'rawJsonType',coalesce(jsonb_typeof(to_jsonb(23::oid)),'sql-null'),
 'rawElementJsonType','missing',
 'normalizedJsonType',coalesce(jsonb_typeof(to_jsonb(23::oid::bigint)),'sql-null'),
 'normalizedElementJsonType','missing',
 'normalizedValueMatches',(to_jsonb(23::oid::bigint)) IS NOT DISTINCT FROM ('23'::jsonb)),
 'oidArray',jsonb_build_object(
 'rawJsonType',coalesce(jsonb_typeof(to_jsonb(ARRAY[25,16]::oid[])),'sql-null'),
 'rawElementJsonType',coalesce(jsonb_typeof((to_jsonb(ARRAY[25,16]::oid[]))->0),'missing'),
 'normalizedJsonType',coalesce(jsonb_typeof(to_jsonb(ARRAY[25,16]::oid[]::bigint[])),'sql-null'),
 'normalizedElementJsonType',coalesce(jsonb_typeof((to_jsonb(ARRAY[25,16]::oid[]::bigint[]))->0),'missing'),
 'normalizedValueMatches',(to_jsonb(ARRAY[25,16]::oid[]::bigint[])) IS NOT DISTINCT FROM ('[25,16]'::jsonb)),
 'oidEmptyArray',jsonb_build_object(
 'rawJsonType',coalesce(jsonb_typeof(to_jsonb(ARRAY[]::oid[])),'sql-null'),
 'rawElementJsonType',coalesce(jsonb_typeof((to_jsonb(ARRAY[]::oid[]))->0),'missing'),
 'normalizedJsonType',coalesce(jsonb_typeof(to_jsonb(ARRAY[]::oid[]::bigint[])),'sql-null'),
 'normalizedElementJsonType',coalesce(jsonb_typeof((to_jsonb(ARRAY[]::oid[]::bigint[]))->0),'missing'),
 'normalizedValueMatches',(to_jsonb(ARRAY[]::oid[]::bigint[])) IS NOT DISTINCT FROM ('[]'::jsonb)),
 'oidNullArray',jsonb_build_object(
 'rawJsonType',coalesce(jsonb_typeof(to_jsonb(NULL::oid[])),'sql-null'),
 'rawElementJsonType',coalesce(jsonb_typeof((to_jsonb(NULL::oid[]))->0),'missing'),
 'normalizedJsonType',coalesce(jsonb_typeof(to_jsonb(NULL::oid[]::bigint[])),'sql-null'),
 'normalizedElementJsonType',coalesce(jsonb_typeof((to_jsonb(NULL::oid[]::bigint[]))->0),'missing'),
 'normalizedValueMatches',(to_jsonb(NULL::oid[]::bigint[])) IS NOT DISTINCT FROM (NULL::jsonb)),
 'regprocScalar',jsonb_build_object(
 'rawJsonType',coalesce(jsonb_typeof(to_jsonb(0::regproc)),'sql-null'),
 'rawElementJsonType','missing',
 'normalizedJsonType',coalesce(jsonb_typeof(to_jsonb(0::regproc::oid::bigint)),'sql-null'),
 'normalizedElementJsonType','missing',
 'normalizedValueMatches',(to_jsonb(0::regproc::oid::bigint)) IS NOT DISTINCT FROM ('0'::jsonb)),
 'maximumOid',jsonb_build_object(
 'rawJsonType',coalesce(jsonb_typeof(to_jsonb(4294967295::oid)),'sql-null'),
 'rawElementJsonType','missing',
 'normalizedJsonType',coalesce(jsonb_typeof(to_jsonb(4294967295::oid::bigint)),'sql-null'),
 'normalizedElementJsonType','missing',
 'normalizedValueMatches',(to_jsonb(4294967295::oid::bigint)) IS NOT DISTINCT FROM ('4294967295'::jsonb))),
 'functions',(SELECT jsonb_object_agg(slot,value ORDER BY slot) FROM diagnostic_function_summary),
 'security',(SELECT jsonb_object_agg(component,jsonb_build_object('candidateCount',candidate_count,'rawExactMatchCount',raw_match_count,'normalizedExactMatchCount',normalized_match_count) ORDER BY component) FROM diagnostic_security)
);
COMMIT;

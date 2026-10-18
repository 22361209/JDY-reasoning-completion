BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL search_path = pg_catalog;
SET LOCAL statement_timeout = '15s';
SET LOCAL lock_timeout = '5s';
WITH expected(slot,id,username,display_name) AS (VALUES ('normal','11111111-1111-4111-8111-111111111111'::uuid,'r_a119_normal_f1454aea9d484aeea2479ac98adc1052','A224 normal'),('fault','22222222-2222-4222-8222-222222222222'::uuid,'r_a119_fault_f1454aea9d484aeea2479ac98adc1052','A224 fault'))
SELECT jsonb_build_object('contractVersion',1,'databaseMatches',current_database()='jdy_erp','roleMatches',current_user='jdy' AND session_user='jdy','readOnly',current_setting('transaction_read_only')='on',
 'totalUsers',(SELECT count(*) FROM public.sys_user),'originalSeedUsers',(SELECT count(*) FROM public.sys_user WHERE username IN ('admin','finance','warehouse')),
 'expectedUsers',(SELECT count(*) FROM public.sys_user u JOIN expected e ON u.id=e.id AND u.username=e.username),
 'fixtureUsers',(SELECT count(*) FROM public.sys_user WHERE username LIKE 'r_a119_%'),
 'unrecognizedUsers',(SELECT count(*) FROM public.sys_user u WHERE u.username NOT IN ('admin','finance','warehouse') AND NOT EXISTS(SELECT 1 FROM expected e WHERE u.id=e.id AND u.username=e.username)),
 'accountSets',(SELECT count(*) FROM public.sys_account_set),
 'expectedBaseAccountSets',(SELECT count(*) FROM public.sys_account_set WHERE id='00000000-0000-0000-0000-000000000001'::uuid AND code='BLD-TEST' AND schema_name='public' AND database_name=current_database() AND enabled),
 'actors',jsonb_build_object('normal',(SELECT jsonb_build_object(
 'candidateCount',(SELECT count(*) FROM public.sys_user u WHERE u.id=e.id OR u.username=e.username),
 'identityCount',(SELECT count(*) FROM public.sys_user u WHERE u.id=e.id AND u.username=e.username),
 'rowShapeCount',(SELECT count(*) FROM public.sys_user u WHERE u.id=e.id AND u.username=e.username
 AND u.created_at IS NOT NULL AND u.updated_at=u.created_at
 AND u.password_hash ~ '^[{]pbkdf2-sha256-v1[}][0-9a-f]{96}$'
 AND to_jsonb(u)-ARRAY['password_hash','created_at','updated_at']::text[]=jsonb_build_object(
 'id',e.id,'username',e.username,'display_name',e.display_name,'enabled',true,'created_by',e.id,'updated_by',e.id,'version',0,
 'failed_login_count',0,'locked_until',NULL,'last_login_at',NULL,'active_session_token',NULL,'active_session_started_at',NULL,
 'last_session_replaced_at',NULL,'session_generation',0,'default_account_set_id','00000000-0000-0000-0000-000000000001'::uuid)),
 'roleCount',(SELECT count(*) FROM public.sys_user_role ur WHERE ur.user_id=e.id),
 'adminRoleCount',(SELECT count(*) FROM public.sys_user_role ur JOIN public.sys_role r ON r.id=ur.role_id WHERE ur.user_id=e.id AND r.code='ADMIN' AND r.enabled),
 'grantCount',(SELECT count(*) FROM public.sys_user_account_set g WHERE g.user_id=e.id),
 'grantShapeCount',(SELECT count(*) FROM public.sys_user_account_set g WHERE g.user_id=e.id AND g.created_at IS NOT NULL AND g.updated_at=g.created_at
 AND to_jsonb(g)-ARRAY['id','created_at','updated_at']::text[]=jsonb_build_object('user_id',e.id,'account_set_id','00000000-0000-0000-0000-000000000001'::uuid,'role_code','ADMIN','is_default',true,'enabled',true,'version',0,'employee_code',NULL))
 ) FROM expected e WHERE e.slot='normal'),'fault',(SELECT jsonb_build_object(
 'candidateCount',(SELECT count(*) FROM public.sys_user u WHERE u.id=e.id OR u.username=e.username),
 'identityCount',(SELECT count(*) FROM public.sys_user u WHERE u.id=e.id AND u.username=e.username),
 'rowShapeCount',(SELECT count(*) FROM public.sys_user u WHERE u.id=e.id AND u.username=e.username
 AND u.created_at IS NOT NULL AND u.updated_at=u.created_at
 AND u.password_hash ~ '^[{]pbkdf2-sha256-v1[}][0-9a-f]{96}$'
 AND to_jsonb(u)-ARRAY['password_hash','created_at','updated_at']::text[]=jsonb_build_object(
 'id',e.id,'username',e.username,'display_name',e.display_name,'enabled',true,'created_by',e.id,'updated_by',e.id,'version',0,
 'failed_login_count',0,'locked_until',NULL,'last_login_at',NULL,'active_session_token',NULL,'active_session_started_at',NULL,
 'last_session_replaced_at',NULL,'session_generation',0,'default_account_set_id','00000000-0000-0000-0000-000000000001'::uuid)),
 'roleCount',(SELECT count(*) FROM public.sys_user_role ur WHERE ur.user_id=e.id),
 'adminRoleCount',(SELECT count(*) FROM public.sys_user_role ur JOIN public.sys_role r ON r.id=ur.role_id WHERE ur.user_id=e.id AND r.code='ADMIN' AND r.enabled),
 'grantCount',(SELECT count(*) FROM public.sys_user_account_set g WHERE g.user_id=e.id),
 'grantShapeCount',(SELECT count(*) FROM public.sys_user_account_set g WHERE g.user_id=e.id AND g.created_at IS NOT NULL AND g.updated_at=g.created_at
 AND to_jsonb(g)-ARRAY['id','created_at','updated_at']::text[]=jsonb_build_object('user_id',e.id,'account_set_id','00000000-0000-0000-0000-000000000001'::uuid,'role_code','ADMIN','is_default',true,'enabled',true,'version',0,'employee_code',NULL))
 ) FROM expected e WHERE e.slot='fault')));
COMMIT;

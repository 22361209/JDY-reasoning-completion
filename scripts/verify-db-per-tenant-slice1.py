"""Run with Java 21, Maven wrapper cache, Python 3.10+, local Docker and postgres:16."""
import hashlib
from collections import Counter
import json
import os
from pathlib import Path
import re
import secrets
import signal
import subprocess

import dbpt_runtime

ROOT = Path(__file__).resolve().parents[1]
OPS = ROOT / 'scripts/dbpt'
DB = ROOT / 'backend/src/main/resources/db'
PLATFORM = set("""employee_creation_pending sys_department sys_username_reservation sys_user sys_role sys_user_role sys_permission sys_permission_catalog
sys_password_reset_request sys_setting sys_notification_outbox sys_account_set
sys_user_account_set sys_account_set_backup sys_session_account_scope sys_account_set_db_credential
sys_api_token sys_account_set_job sys_platform_operation_log retired_route employee_audit_pending""".split())
RETIRED = set("""ar_receivable ar_receipt ar_receipt_fund_line ar_receipt_allocation
ap_payable ap_payment ap_payment_fund_line ap_payment_allocation sales_return_finance_allocation
outsourcing_surface_process sys_tenant_managed_table sys_outbox_event""".split())
MAINT = 'erp_maintenance'
ADMIN = 'postgres'
KEYS = {ADMIN: secrets.token_hex(32), MAINT: secrets.token_hex(32)}
HISTORY = 'flyway_schema_history'
# PG16 catalog.sql records and normalized seed rows, platform V15 / V16 and tenant V35.
EXPECTED = {
    ('platform', 'catalog'): '1c29d9c364a15ef13d8ca3691f867afd1b254cf123440ec755fb711e18e668b4',
    ('platform', 'seeds'): '05e35bf4a7444d3243fec1754c77529c612713c95f981679a5c2697ce631197f',
    ('platform', 'v15_catalog'): 'd5a450de712a3244901e2160f667ac56b57e228e4308f68141b1218b5b783cd7',
    ('platform', 'v15_seeds'): '05e35bf4a7444d3243fec1754c77529c612713c95f981679a5c2697ce631197f',
    ('platform', 'v14_seeds'): '0d40d26160283961a789cbb64a013b55c645a64ee8d47968fb76b42d063e774e',
    ('tenant','v14'): '0bf9a56609c090442d8f5a213ffb29fd22687eef5f448453a4c535e7f6936e49',
    ('tenant', 'v29'): '32e461d83b7afba6261c00da9c1aff241e81057c81ed5b36b86bdd631b7d3d86',
    ('tenant', 'v30'): 'a19299fc22d348ee407888b0a9764fe33198933f80b0f87a543765c05c3d7b7c',
    # Retain V34 as the upgrade baseline. PG16 V35 digests include the report number sequence.
    ('tenant', 'catalog'): 'a178fa3a98bff4be8e104293bf81b2cd363517a03225064b12f398fb52020721',
    ('tenant', 'seeds'): '8e9de6c3a0a8ac04a324dbdc5e646182420f1ff0d02a26d5fb5e0215213913b4',
    ('tenant', 'v34'): '952cebc2d0ebc51abd12dc9717ba9015a01c119b1e21f8552c0705afcbd6371b',
    ('tenant', 'v34_seeds'): '1bde6020d2efdcfc187db1341e41871fb73a5d5068279790f16117449e2f3545',
    ('tenant', 'v33'): '38005eb31aaa6a234c36de4b2892bb6f395eb884022f100449cced6f9c00b87b',
    ('tenant', 'v32'): 'dbf6e64f38f9019acef35ea1cf54d4b2efd5b54b2a1c2c5f6f21bc5718d1bbbe',
    ('tenant', 'v31'): '366d80613cc809969cfa3fbe8b8db17d7dc00b9b3518fb2c20c93b4043f0e289',
    ('tenant', 'v13'): '920ef7ea3188474b8b4d8d753b9a22e4df22b100c8adf7ee9619b6f103879aff',
    ('tenant', 'v12'): '960554791ad3b8b8585746b323d7209f207c4288317d363a29291db9f289e4ff',
    ('tenant', 'v10'): '4845e3d3f595cd376144baa786e5fc4b4a279e7d42bb2165aa3860d2ce78c02c',
    ('tenant', 'v7'): 'db5a8766ba5a549724414ff0da6cfd3b02918c2f8d1e4f776e59c7907887e9d8',
    ('tenant', 'v6'): 'b6e71856da96cf2d019abcbc677292b08aad4ca074a877fd3cdbfd2b97456ddd',
    ('tenant', 'v33_seeds'): '344f6f5d50379e001bf7165e7139f168897129d271af02b3421960df516fd798',
}


def run(*args, sql='', denied=None, **env):
    result = subprocess.run(args, input=sql, text=True, capture_output=True,
                            env={**os.environ, **env})
    if denied:
        if result.returncode == 0 or denied not in result.stderr:
            raise RuntimeError(f'Expected {denied}: {result.stderr}')
    elif result.returncode:
        raise RuntimeError(result.stderr[-1600:] or result.stdout[-1000:])
    return result.stdout.strip()


def query(db, sql, user=ADMIN, denied=None, **env):
    return run('docker', 'exec', '-i', '-e', 'PGPASSWORD',
               *[arg for key in env for arg in ('-e', key)], cid,
               'psql', '-XqAt', '-v', 'ON_ERROR_STOP=1', '-h', '127.0.0.1',
               '-U', user, db, sql=sql, denied=denied, PGPASSWORD=KEYS[user], **env)


def tables(db):
    return set(query(db, "SELECT tablename FROM pg_tables WHERE schemaname='public'").split()) - {HISTORY}


def seeds(db):
    # Compare every row, resolving generated UUID references by stable master codes.
    rows = query(db, ' UNION ALL '.join(
        f"SELECT json_build_array('{t}',row_to_json(s)) FROM {t} s" for t in sorted(tables(db))))
    records = list(map(json.loads, rows.splitlines()))
    refs = {r['id']: [t, r['code']] for t, r in records if 'code' in r and 'id' in r}
    for table, row in records:
        if table == 'sys_print_template':
            assert row.pop('archived_at') is None
        if (table.startswith('md_') and table != 'md_product_name_category') or table in {
            'sys_role', 'sys_permission', 'sys_list_filter_preset', 'sys_print_template',
            'inv_safety_stock_setting', 'inv_stock_balance', 'document_number_sequence', 'export_template'
        }:
            assert row.pop('id')
        for key, value in row.items():
            if key in ('created_at', 'updated_at') and value:
                row[key] = '<migration time>'
            elif isinstance(value, str) and value in refs:
                row[key] = refs[value]
        yield json.dumps([table, row], sort_keys=True, ensure_ascii=False)
    yield from query(db, "SELECT sequencename,last_value FROM pg_sequences WHERE schemaname='public'").splitlines()


def check(kind, db):
    platform = kind == 'platform'
    if platform:
        assert query(db, """SELECT r.code,count(*) FROM sys_permission p JOIN sys_role r ON r.id=p.role_id
            WHERE p.enabled AND permission_code LIKE 'system.businessParams.%' GROUP BY r.code""") == 'ADMIN|2'
        assert query(db, """SELECT r.code,count(*) FROM sys_permission p JOIN sys_role r ON r.id=p.role_id
            JOIN sys_permission_catalog c USING(permission_code)
            WHERE p.enabled AND c.enabled AND permission_code IN ('inventory.transfer.receive',
              'inventory.transfer.variance.manage','production.relayKanban.read') GROUP BY r.code""") == 'ADMIN|3'
        assert query(db, """SELECT r.builtin_kind,count(*) FROM sys_permission p JOIN sys_role r ON r.id=p.role_id
            WHERE p.enabled AND permission_code LIKE 'sales.kit.%' GROUP BY r.builtin_kind""") == 'ADMIN|3'
        assert query(db, """SELECT r.builtin_kind,count(*) FROM sys_permission p JOIN sys_role r ON r.id=p.role_id
            WHERE p.enabled AND permission_code LIKE 'sales.export_doc.%' GROUP BY r.builtin_kind""") == 'ADMIN|3'
        assert query(db, """SELECT r.builtin_kind,count(*) FROM sys_permission p JOIN sys_role r ON r.id=p.role_id
            WHERE p.enabled AND permission_code LIKE 'sales.shipment_photo.%' GROUP BY r.builtin_kind""") == 'ADMIN|4'
        assert query(db, """SELECT r.builtin_kind,count(*) FROM sys_permission p JOIN sys_role r ON r.id=p.role_id
            WHERE p.enabled AND permission_code LIKE 'master.product.%' GROUP BY r.builtin_kind""") == 'ADMIN|4'
        assert query(db, "SELECT count(*) FROM sys_permission_catalog") == "120"
        assert query(db, """SELECT r.builtin_kind FROM sys_permission p JOIN sys_role r ON r.id=p.role_id
            WHERE p.enabled AND permission_code='document.date.backdate'""") == 'ADMIN'
    names = tables(db)
    assert len(names) == (21 if platform else 157)
    if not platform:
        assert query(db, "SELECT count(*) FROM pg_tables WHERE schemaname='public'") == '158'
    assert names == PLATFORM if platform else names.isdisjoint(PLATFORM)
    assert names.isdisjoint(RETIRED)
    assert query(db, "SELECT version,type,script,success FROM flyway_schema_history ORDER BY installed_rank") == (
        f'1|SQL|V1__{kind}_baseline.sql|t' + ('\n2|SQL|V2__fitment_permission.sql|t\n3|SQL|V3__partner_material_permission.sql|t\n4|SQL|V4__org_departments_and_username_registry.sql|t\n5|SQL|V5__quality_permissions.sql|t\n6|SQL|V6__sales_catalog_and_inquiry_permissions.sql|t\n7|SQL|V7__system_business_params_permissions.sql|t\n8|SQL|V8__multi_plant_transfer_and_relay_permissions.sql|t\n9|SQL|V9__welding_sop_permissions.sql|t\n10|SQL|V10__control_arm_kit_permissions.sql|t\n11|SQL|V11__export_doc_permissions.sql|t\n12|SQL|V12__shipment_photo_permissions.sql|t\n13|SQL|V13__material_granular_permissions.sql|t\n14|SQL|V14__document_backdate_permission.sql|t\n15|SQL|V15__production_routing_permissions.sql|t\n16|SQL|V16__api_tokens.sql|t' if platform else '\n2|SQL|V2__bom_import.sql|t\n3|SQL|V3__product_vehicle_oe.sql|t\n4|SQL|V4__product_fitment_import.sql|t\n5|SQL|V5__partner_material_price.sql|t\n6|SQL|V6__partner_material_import.sql|t\n7|SQL|V7__purchase_modernization.sql|t\n8|SQL|V8__production_modernization.sql|t\n9|SQL|V9__print_template_governance.sql|t\n10|SQL|V10__workspace_product_code_prefix_index.sql|t\n11|SQL|V11__print_layout_v2.sql|t\n12|SQL|V12__tube_sheet_costing.sql|t\n13|SQL|V13__collaboration_tasks_and_urgent_watch.sql|t\n14|SQL|V14__filter_preset_owner_uuid.sql|t\n15|SQL|V15__quality_drawing_balloon_and_daily_inspection.sql|t\n16|SQL|V16__sales_lean_three_doc_and_hardening.sql|t\n17|SQL|V17__sales_catalog_prospect_and_inquiry.sql|t\n18|SQL|V18__system_business_params_and_warehouse_cleanup.sql|t\n19|SQL|V19__multi_plant_in_transit_transfer_and_relay.sql|t\n20|SQL|V20__production_task_multi_parent_lines.sql|t\n21|SQL|V21__welding_visual_sop.sql|t\n22|SQL|V22__control_arm_kits.sql|t\n23|SQL|V23__export_documents.sql|t\n24|SQL|V24__shipment_photos.sql|t\n25|SQL|V25__product_category_defaults_and_name_scope.sql|t\n26|SQL|V26__business_params_default_timezone.sql|t\n27|SQL|V27__sales_order_customer_po_no.sql|t\n28|SQL|V28__sales_order_line_customer_po_no.sql|t\n29|SQL|V29__doc_print_count_and_sales_attachments.sql|t\n30|SQL|V30__workbench_user_layout.sql|t\n31|SQL|V31__catalog_visibility_and_export_templates.sql|t\n32|SQL|V32__two_step_transfer_out_in.sql|t\n33|SQL|V33__production_routing_guidance.sql|t\n34|SQL|V34__product_category_numeric_codes.sql|t\n35|SQL|V35__inspection_report_lifecycle.sql|t'))
    sequences = {f'md_{name}_system_no_seq' for name in
                 'customer employee financial_account product production_department supplier warehouse'.split()}
    if not platform:
        sequences.update(("collab_event_seq_seq","sales_prospect_no","inv_transfer_no","quality_inspection_report_no_seq"))
    assert set(query(db, "SELECT sequencename FROM pg_sequences WHERE schemaname='public'").split()) == sequences
    triggers = query(db, """SELECT tgname FROM pg_trigger WHERE NOT tgisinternal
        AND tgrelid IN (SELECT oid FROM pg_class WHERE relnamespace='public'::regnamespace)
        AND tgenabled='O'""").split()
    assert Counter(triggers) == (Counter(immutable_database_identity=1, check_new_route=1,
                                         reserve_username=1, trg_sys_user_secure_password=1) if platform else
                                 Counter(shipment_photo_guard=2, shipment_photo_insert_guard=3, export_doc_guard=1, export_doc_line_guard=1, trg_fill_product_material_snapshot_attrs=18, vendor_pool_append_only=1, partner_audit_append_only=1, legacy_fx_guard=6, purchase_txn_guard=1, production_txn_guard=1, production_history_guard=11, print_revision_guard=1, cost_audit_append_only=1, cost_audit_no_truncate=1, collab_change=20, quality_transition=2, sales_txn_guard=1, protect_legacy_direct=1, md_product_weight_order=1, task_parent_identity=1, check_task_parent=1, guard_task_header_delete=1))
    catalog = (OPS / 'catalog.sql').read_text()
    actual = query(db, catalog)
    assert not re.search(r'jdy_sync_tenant_schema|jdy_v102_migrate_settlement_schema', actual)
    assert ('trg_sys_user_secure_password' in actual) == (kind == 'platform')
    assert ('jdy_require_secure_user_password' in actual) == (kind == 'platform')
    # Keep the previously frozen base and verify the V15 delta exactly, including role identity.
    seed_rows = list(seeds(db))
    catalog_rows = actual.splitlines()
    if platform:
        delta = []
        for action, title, order in [('read','查看工艺路线',561),('write','维护工艺路线',562)]:
            code = 'production.routing.' + action
            delta.extend([['sys_permission_catalog', dict(permission_code=code, module_name='生产管理',
                         permission_name=title, sort_no=order, enabled=True)],
                          ['sys_permission', dict(role_id=['sys_role','ADMIN'], permission_code=code, enabled=True)]])
        previous = seed_rows.copy()
        for row in delta:
            previous.remove(json.dumps(row, sort_keys=True, ensure_ascii=False))
        assert hashlib.sha256('\n'.join(sorted(previous)).encode()).hexdigest() == EXPECTED['platform','v14_seeds']
    else:
        previous = seed_rows.copy()
        previous.remove('quality_inspection_report_no_seq|')
        assert hashlib.sha256('\n'.join(sorted(previous)).encode()).hexdigest() == EXPECTED['tenant','v34_seeds']
        assert {'prod_routing','prod_routing_step','prod_product_routing'} <= names
        assert query(db, """SELECT string_agg(code,',' ORDER BY sort_no), bool_and(default_catalog_visible=(code='001'))
            FROM md_product_category""") == ','.join(f'{i:03d}' for i in range(1,16))+'|t'
    observed = {}
    for label, values in [('catalog', catalog_rows), ('seeds', seed_rows)]:
        digest = hashlib.sha256('\n'.join(sorted(values)).encode()).hexdigest()
        print(kind, label, digest, flush=True)
        observed[label] = digest
    for label, digest in observed.items():
        assert digest == EXPECTED[kind, label], (kind, label, digest)
    print(kind, 'catalog and seeds OK', len(actual.splitlines()), 'objects')


def verify_workbench_grants(db, role):
    for table, columns, writable in (
        ('sys_user_workbench_pref', 5, ['pinned_entries', 'updated_at', 'version', 'visible_sections']),
        ('sys_user_workbench_pref_request', 6, [])
    ):
        assert query(db, f"""SELECT has_table_privilege('{table}','SELECT')
            AND has_table_privilege('{table}','INSERT')
            AND has_table_privilege('{table}','TRUNCATE')
            AND NOT has_table_privilege('{table}','UPDATE,DELETE,REFERENCES,TRIGGER')
            AND NOT has_any_column_privilege('{table}','REFERENCES')
            AND count(*)={columns}
            AND bool_and(has_column_privilege(attrelid,attname,'SELECT')
                         AND has_column_privilege(attrelid,attname,'INSERT'))
            FROM pg_attribute WHERE attrelid='{table}'::regclass AND attnum>0 AND NOT attisdropped""",role)=='t', table
        assert query(db, f"""SELECT attname FROM pg_attribute
            WHERE attrelid='{table}'::regclass AND attnum>0 AND NOT attisdropped
              AND has_column_privilege(attrelid,attname,'UPDATE') ORDER BY attname""",role).splitlines()==writable, table
    assert query(db, """BEGIN;
        INSERT INTO sys_user_workbench_pref(user_id,pinned_entries,visible_sections)
            VALUES ('00000000-0000-4000-8000-000000000438','[]','{}') RETURNING version;
        UPDATE sys_user_workbench_pref SET version=version+1, updated_at=now(),
            pinned_entries='["sales-order-form"]', visible_sections='{"stock":false}'
            WHERE user_id='00000000-0000-4000-8000-000000000438' AND version=0;
        INSERT INTO sys_user_workbench_pref_request(user_id,request_id,request_digest,version,pinned_entries,visible_sections)
            SELECT user_id,'00000000-0000-4000-8000-000000000001',decode(repeat('ab',32),'hex'),
                version,pinned_entries,visible_sections FROM sys_user_workbench_pref
            WHERE user_id='00000000-0000-4000-8000-000000000438'
            ON CONFLICT (user_id,request_id) DO NOTHING
            RETURNING version,pinned_entries->>0,visible_sections->>'stock',octet_length(request_digest);
        ROLLBACK;""",role).splitlines() == ['0','1|sales-order-form|false|32']
    for table in ('sys_user_workbench_pref','sys_user_workbench_pref_request'):
        assert query(db, f"SELECT count(*) FROM {table}",role)=='0'


def ops(action, db, user=MAINT, secret=''):
    sql = (OPS / f'{action}.sql').read_text().replace(
        r'\ir identity.sql', (OPS / 'identity.sql').read_text())
    return query(db if action == 'grant' else ADMIN, f'\\set db {db}\n' + sql,
                 user, DBPT_SECRET=secret)


def migrate(db, user, location):
    result = run('java', '-cp', classpath, OPS / 'DbptFlyway.java', db,
                 user, location, PGPASSWORD=KEYS[user])
    print(result.splitlines()[-1])


def cost_fixture(db, role):
    query(db, """INSERT INTO md_cost_grade(code,name,density,updated_by) VALUES ('Q235','钢',7.85,gen_random_uuid());
        INSERT INTO md_cost_rule(grade_id,shape,state_code,axis,extra_kg,updated_by)
          SELECT id,'ROUND_TUBE','黑管','STATE',0,updated_by FROM md_cost_grade;
        INSERT INTO md_cost_card(product_id,grade_id,shape,locked_kg,basis,target_tax,updated_by)
          SELECT p.id,g.id,'MANUAL_FALLBACK',1.234567891,'NOMINAL',13,g.updated_by FROM md_product p CROSS JOIN md_cost_grade g LIMIT 1;
        INSERT INTO md_cost_operation(card_id,line_no,name,mode,rate) SELECT id,1,'切','KG',1 FROM md_cost_card;
        UPDATE md_cost_revision SET version=1;
        INSERT INTO md_cost_audit(request_id,revision,action,payload,subject_id,after_data,impact,reason,operator_id,operator_name)
          VALUES(gen_random_uuid(),1,'GRADE','{}',gen_random_uuid(),'{}','[]','fixture',gen_random_uuid(),'fixture')""",role)


def check_cost_fixture(db):
    assert query(db,"""SELECT count(*) FROM md_cost_card c JOIN md_cost_grade g ON g.id=c.grade_id
        JOIN md_cost_rule r ON r.grade_id=g.id JOIN md_cost_operation o ON o.card_id=c.id
        CROSS JOIN md_cost_revision v JOIN md_cost_audit a ON a.revision=v.version
        WHERE c.locked_kg=1.234567891 AND g.density=7.85 AND o.rate=1 AND a.reason='fixture'""")=='1'


def verify_quality_grants(db, role):
    for table in ('quality_drawing','quality_inspection','quality_spec','quality_file','quality_measurement','quality_receipt'):
        expected = {'quality_drawing':['status'], 'quality_inspection':['report','revision','status']}.get(table, [])
        assert query(db,f"""SELECT has_table_privilege('{table}','SELECT') AND has_table_privilege('{table}','INSERT')
            AND NOT has_table_privilege('{table}','UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
            AND NOT has_any_column_privilege('{table}','REFERENCES')""",role)=='t', table
        assert query(db,f"""SELECT attname FROM pg_attribute WHERE attrelid='{table}'::regclass
            AND attnum>0 AND NOT attisdropped AND has_column_privilege('{table}',attname,'UPDATE')
            ORDER BY attname""",role).splitlines()==expected, table


def verify_catalog_grants(db,role):
    assert query(db, """SELECT count(DISTINCT t)=3 AND bool_and(has_table_privilege(t,'SELECT')
        AND has_table_privilege(t,'INSERT') AND has_table_privilege(t,'DELETE')
        AND NOT has_table_privilege(t,'UPDATE,TRUNCATE,REFERENCES,TRIGGER')
        AND NOT has_column_privilege(t,attname,'REFERENCES')
        AND has_column_privilege(t,attname,'UPDATE')=(t='prod_routing' AND attname IN
            ('code','name','is_template','status','version','remark','updated_at','updated_by')))
        FROM unnest(array['prod_routing','prod_routing_step','prod_product_routing']) t
        JOIN pg_attribute ON attrelid=t::regclass AND attnum>0 AND NOT attisdropped""",role)=="t"
    assert query(db, """SELECT bool_and(has_table_privilege(t, 'SELECT') AND
            has_table_privilege(t, 'INSERT') = (t NOT IN ('md_cost_revision','sys_business_params')) AND
            has_table_privilege(t, 'UPDATE') = (t NOT IN ('md_cost_audit','catalog_write_receipt')) AND
            has_table_privilege(t, 'DELETE') = (t = 'md_cost_operation') AND
            NOT has_table_privilege(t, 'TRUNCATE,REFERENCES,TRIGGER'))
            AND NOT has_any_column_privilege('catalog_write_receipt','UPDATE,REFERENCES')
            AND NOT has_any_column_privilege('export_template','REFERENCES')
        FROM unnest(array['sys_business_params','sales_catalog_profile','sales_prospect','export_template','catalog_write_receipt','collab_task','urgent_watch','collab_event','md_cost_grade','md_cost_rule','md_cost_card','md_cost_operation','md_cost_revision','md_cost_audit']) t""", role)=='t'


def verify_transfer_grants(db,role):
    assert query(db, """SELECT count(DISTINCT t)=2 AND bool_and(has_table_privilege(t,'SELECT')
        AND has_table_privilege(t,'INSERT') AND NOT has_table_privilege(t,'UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
        AND NOT has_column_privilege(t,attname,'REFERENCES')
        AND has_column_privilege(t,attname,'UPDATE')=(t='inv_transfer_bill' AND attname IN
            ('bill_date','source_id','target_id','remark','status','version','revision','editor','lease','expires_at')))
        FROM unnest(array['inv_transfer_bill','inv_transfer_item']) t
        JOIN pg_attribute ON attrelid=t::regclass AND attnum>0 AND NOT attisdropped""",role)=='t'
    assert query(db, """SELECT has_table_privilege('sales_order_attachment_request','SELECT')
        AND has_table_privilege('sales_order_attachment_request','INSERT')
        AND has_table_privilege('sales_order_attachment_request','TRUNCATE')
        AND has_column_privilege('sales_order_attachment_request','status','UPDATE')
        AND NOT has_column_privilege('sales_order_attachment_request','payload_sha256','UPDATE')
        AND NOT has_table_privilege('sales_order_attachment_request','DELETE,REFERENCES,TRIGGER')""",role) == 't'

    assert query(db, """SELECT bool_and(has_table_privilege('production_task_parent_line',p)=(p<>'DELETE'))
        AND has_table_privilege('production_task_parent_balance','SELECT')
        AND NOT has_table_privilege('production_task_parent_balance','INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
        FROM unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE']) p""",role)=='t'
    assert query(db, """SELECT has_sequence_privilege('inv_transfer_no','USAGE') AND has_sequence_privilege('inv_transfer_no','SELECT')
            AND bool_and(has_table_privilege(t,'SELECT') AND has_table_privilege(t,'INSERT')
              AND has_table_privilege(t,'UPDATE')=(t IN ('inv_transfer_dispatch_line','inv_transfer_scan_ticket','inv_transfer_variance_case','production_relay_station'))
              AND NOT has_table_privilege(t,'DELETE,TRUNCATE,TRIGGER,REFERENCES'))
            FROM unnest(array['inv_transfer_dispatch_line','inv_transfer_scan_ticket','inv_transfer_variance_case','production_relay_station','inv_transfer_dispatch','inv_transfer_variance_action','inv_transfer_journal','production_relay_alert_edge']) t""",role)=="t"


def provision(db, upgrade=False, reset_fixture=False):
    platform = db == 'erp_platform'
    role = 'erp_platform_runtime' if platform else db + '_rt'
    KEYS[role] = secrets.token_hex(32)
    ops('create', db, secret=KEYS[role])
    assert query(db, f"""
        SELECT admin_option AND NOT inherit_option AND NOT set_option
        FROM pg_auth_members WHERE member='erp_maintenance'::regrole AND roleid='{role}'::regrole;
        SELECT nspowner::regrole FROM pg_namespace WHERE nspname='public';
        SELECT NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit) AND rolcanlogin
        FROM pg_roles WHERE rolname='{role}';
    """, MAINT) == 't\npg_database_owner\nt'
    if reset_fixture:
        run('java','-cp',classpath,OPS / 'DbptFlyway.java',db,MAINT,'tenant/migration','6',PGPASSWORD=KEYS[MAINT])
        query(db,"""
            INSERT INTO tenant_runtime_state(account_set_id,database_id,account_set_code)
                VALUES(gen_random_uuid(),gen_random_uuid(),'RESET');
            INSERT INTO inv_stock_txn(txn_type,product_id,warehouse_id,qty_delta,source_bill_type,source_bill_id,trace_quality,amount)
                SELECT 'S1',p.id,w.id,1,kind,gen_random_uuid(),'TEST',0
                FROM (SELECT id FROM md_product LIMIT 1) p,(SELECT id FROM md_warehouse LIMIT 1) w,
                    unnest(array['PURCHASE_IN','PRODUCTION_COMPLETION']) kind
            """,MAINT)
    if upgrade:
        run('java', '-cp', classpath, OPS / 'DbptFlyway.java', db, MAINT,
            'tenant/migration', '6', PGPASSWORD=KEYS[MAINT])
        catalog = (OPS / 'catalog.sql').read_text()
        before = set(query(db, catalog).splitlines())
        assert hashlib.sha256('\n'.join(sorted(before)).encode()).hexdigest() == EXPECTED['tenant', 'v6']
        query(db, """
            INSERT INTO purchase_requisition(bill_no,supplier_id)
            SELECT n,id FROM md_supplier CROSS JOIN unnest(array['RETIRED','ACTIVE']) n WHERE code='GYS-001';
            INSERT INTO purchase_requisition_line(requisition_id,line_no,product_id,qty,planned_qty)
            SELECT r.id,1,p.id,5,1 FROM purchase_requisition r,md_product p WHERE p.code='CP-001';
            INSERT INTO purchase_plan(bill_no,source_requisition_id,source_requisition_no,supplier_id,
                supplier_code_snapshot,supplier_name_snapshot,status)
            SELECT 'P-'||bill_no,id,bill_no,supplier_id,'S','Historical','AUDITED' FROM purchase_requisition;
            INSERT INTO purchase_plan_line(plan_id,line_no,source_requisition_line_id,source_requisition_no,
                source_requisition_line_no,product_id,product_code_snapshot,product_name_snapshot,qty)
            SELECT p.id,1,l.id,p.source_requisition_no,1,l.product_id,'CP','Historical',3
            FROM purchase_plan p JOIN purchase_requisition_line l ON l.requisition_id=p.source_requisition_id;
            """, MAINT)
        run('java', '-cp', classpath, OPS / 'DbptFlyway.java', db, MAINT,
            'tenant/migration', '7', PGPASSWORD=KEYS[MAINT])
        after = set(query(db, catalog).splitlines())
        assert before <= after
        assert Counter(json.loads(x)[0] for x in after - before) == Counter(
            column=33, constraint=13, function=1, index=5, trigger=1)
        assert hashlib.sha256('\n'.join(sorted(after)).encode()).hexdigest() == EXPECTED['tenant', 'v7']
        print('V6 to V7 catalog verified')
        query(db, """
            INSERT INTO prod_bom(code,product_id) SELECT 'UPGRADE',id FROM md_product LIMIT 1;
            INSERT INTO production_task(bill_no,bom_id,product_id,warehouse_id,qty)
                SELECT 'UPGRADE',b.id,b.product_id,w.id,1 FROM prod_bom b,md_warehouse w LIMIT 1;
            INSERT INTO production_completion(bill_no,task_id,qty)
                SELECT 'BLUE',id,1 FROM production_task LIMIT 1;
            INSERT INTO production_completion(bill_no,task_id,qty,red_source_bill_id)
                SELECT 'RED',task_id,-1,id FROM production_completion WHERE bill_no='BLUE';
            INSERT INTO production_completion_line(completion_id,line_no,product_id,warehouse_id,qty)
                SELECT c.id,1,t.product_id,t.warehouse_id,-1 FROM production_completion c
                JOIN production_task t ON t.id=c.task_id WHERE c.bill_no='RED';
            """, MAINT)
        query(db, """
            INSERT INTO inv_stock_txn(txn_type,product_id,warehouse_id,qty_delta,source_bill_type,
                source_bill_id,source_bill_no,source_bill_date,posting_action,trace_quality,amount)
            SELECT 'PRODUCTION_COMPLETE_RED',product_id,warehouse_id,-1,'PRODUCTION_COMPLETION_RED:RED',
                   completion_id,'RED',current_date-n,'RED_AUDIT','HEADER_ONLY',0
            FROM production_completion_line CROSS JOIN (VALUES (0),(1),(1)) dates(n)
            """, MAINT)
        kinds = ('PRODUCTION_MATERIAL_ISSUE', 'PRODUCTION_MATERIAL_RETURN',
                 'PRODUCTION_MATERIAL_SCRAP', 'PRODUCTION_COMPLETION', 'PURCHASE_IN', 'PURCHASE_RETURN')
        insert = """INSERT INTO inv_stock_txn(txn_type,product_id,warehouse_id,qty_delta,source_bill_type,
            source_bill_id,trace_quality,amount,unit_cost)
            SELECT 'S1',p.id,w.id,1,'{}',gen_random_uuid(),'HEADER_ONLY',{},{}
            FROM md_product p CROSS JOIN md_warehouse w LIMIT 1"""
        for kind in (*kinds, 'NEUTRAL'):
            query(db, insert.format(' '+kind.lower()+':legacy', 0, 'NULL'), MAINT)
        for kind in ('PURCHASE_IN','PRODUCTION_COMPLETION'):
            query(db, insert.replace("'HEADER_ONLY'", "'TEST'").format(kind,0,'NULL'), MAINT)
        snapshot = "SELECT to_jsonb(t) FROM inv_stock_txn t WHERE txn_type='S1' ORDER BY id"
        original = query(db, snapshot)
        assert len(original.splitlines()) == 9
        # V16 and V32 extend the ledger. Old rows must have no new values.
        additions = ['reservation_delta', 'transfer_reserved_at_receipt', 'transfer_known_amount',
                     'transfer_unknown_qty', 'transfer_prior_amount', 'transfer_prior_unknown_qty', 'transfer_prior_unit']
        snapshot = snapshot.replace("to_jsonb(t)", f"(to_jsonb(t) - ARRAY{additions})").replace(
            "WHERE txn_type", "WHERE " + " AND ".join(field + " IS NULL" for field in additions) + " AND txn_type")
        run('java','-cp',classpath,OPS/'DbptFlyway.java',db,MAINT,'tenant/migration','8',PGPASSWORD=KEYS[MAINT])
        v8 = sorted(query(db,catalog).splitlines())
        assert hashlib.sha256('\n'.join(v8).encode()).hexdigest() == '386914c28f51e734410f729ba5dbd072bdabe40c24ccaee4b16774bf76845686'
        query(db,"""UPDATE sys_print_template SET company_name='Existing',margin_left_mm=19
                    WHERE document_type='sales-order' AND template_code='STANDARD';
                    INSERT INTO sys_print_template(document_type,template_code,template_name,company_name,role_code)
                    VALUES ('sales-order','ROLE_CUSTOM','Existing','Existing','WAREHOUSE')""",MAINT)
        run('java','-cp',classpath,OPS/'DbptFlyway.java',db,MAINT,'tenant/migration','10',PGPASSWORD=KEYS[MAINT])
        assert hashlib.sha256('\n'.join(sorted(query(db,catalog).splitlines())).encode()).hexdigest() == EXPECTED['tenant','v10']
        assert query(db, "SELECT conname FROM pg_constraint WHERE conrelid='sys_print_template_revision'::regclass AND conname='sys_print_template_revision_schema_version_check'")
        # Existing V10 publication and draft must survive the constraint replacement byte for byte.
        query(db, """INSERT INTO sys_print_template_revision
            (template_id,revision_no,schema_version,status,layout_json,published_by,published_at)
            SELECT id,n,1,CASE n WHEN 1 THEN 'PUBLISHED' ELSE 'DRAFT' END,
                jsonb_build_object('schemaVersion',1,'documentType',document_type,'footer',
                    jsonb_build_object('footerNote',CASE n WHEN 1 THEN '已发布原文' ELSE '待发布原文' END)),
                CASE WHEN n=1 THEN 'fixture' END, CASE WHEN n=1 THEN now() END
            FROM sys_print_template CROSS JOIN generate_series(1,2) n
            WHERE document_type='purchase-order' AND template_code='STANDARD';
            UPDATE sys_print_template SET published_revision_no=1,draft_revision_no=2
            WHERE document_type='purchase-order' AND template_code='STANDARD'""", MAINT)
        revisions = """SELECT t.id,t.is_default,t.published_revision_no,t.draft_revision_no,to_jsonb(r)
            FROM sys_print_template t JOIN sys_print_template_revision r ON r.template_id=t.id
            WHERE document_type='purchase-order' AND template_code='STANDARD' ORDER BY r.revision_no"""
        saved = query(db,revisions,MAINT)
        assert len(saved.splitlines())==2 and all('|t|1|2|' in row for row in saved.splitlines())
        run('java','-cp',classpath,OPS/'DbptFlyway.java',db,MAINT,'tenant/migration','11',PGPASSWORD=KEYS[MAINT])
        assert query(db,revisions,MAINT)==saved
        assert query(db,"SELECT to_regclass('md_cost_card') IS NULL")=='t'
        run('java','-cp',classpath,OPS/'DbptFlyway.java',db,MAINT,'tenant/migration','12',PGPASSWORD=KEYS[MAINT])
        assert len(tables(db)) == 100 and query(db,"SELECT to_regclass('collab_task') IS NULL")=='t'
        assert hashlib.sha256('\n'.join(sorted(query(db,catalog).splitlines())).encode()).hexdigest() == EXPECTED['tenant','v12']
        run('java','-cp',classpath,OPS/'DbptFlyway.java',db,MAINT,'tenant/migration','13',PGPASSWORD=KEYS[MAINT])
        digest13=hashlib.sha256('\n'.join(sorted(query(db,catalog).splitlines())).encode()).hexdigest()
        assert digest13==EXPECTED['tenant','v13'], digest13
        query(db,"""INSERT INTO sys_list_filter_preset(list_key,name,user_name,created_by,shared) VALUES
            ('upgrade14','owned','old',gen_random_uuid(),false),
            ('upgrade14','unknown','old',NULL,false),
            ('upgrade14','shared',NULL,gen_random_uuid(),true)""",MAINT)
        run('java','-cp',classpath,OPS/'DbptFlyway.java',db,MAINT,'tenant/migration','14',PGPASSWORD=KEYS[MAINT])
        assert hashlib.sha256('\n'.join(sorted(query(db,catalog).splitlines())).encode()).hexdigest() == EXPECTED['tenant','v14']
        run('java','-cp',classpath,OPS/'DbptFlyway.java',db,MAINT,'tenant/migration','19',PGPASSWORD=KEYS[MAINT])
        query(db, """INSERT INTO production_task_material_snapshot(task_id,line_no,product_id,unit_qty,required_qty,issued_qty)
            SELECT id,7,product_id,1.25,1.25,0.75 FROM production_task WHERE bill_no='UPGRADE'""",MAINT)
        history = query(db, """SELECT to_jsonb(t),to_jsonb(s) FROM production_task t
            JOIN production_task_material_snapshot s ON s.task_id=t.id WHERE t.bill_no='UPGRADE'""",MAINT)
        assert history
        run('java','-cp',classpath,OPS/'DbptFlyway.java',db,MAINT,'tenant/migration','25',PGPASSWORD=KEYS[MAINT])
        params = query(db, "SELECT to_jsonb(p) FROM sys_business_params p WHERE id=1", MAINT)
        assert params
        run('java','-cp',classpath,OPS/'DbptFlyway.java',db,MAINT,'tenant/migration','26',PGPASSWORD=KEYS[MAINT])
        assert not query(db, "SELECT 1 FROM information_schema.columns WHERE table_name='sales_order' AND column_name='customer_po_no'", MAINT)
        query(db, """INSERT INTO sales_order(bill_no,customer_id,bill_date)
            SELECT 'UPGRADE-26', id, current_date FROM md_customer LIMIT 1""", MAINT)
        orders = query(db, "SELECT to_jsonb(o) FROM sales_order o ORDER BY id", MAINT)
        assert "UPGRADE-26" in orders
        run('java','-cp',classpath,OPS/'DbptFlyway.java',db,MAINT,'tenant/migration','27',PGPASSWORD=KEYS[MAINT])
        assert query(db, "SELECT count(*) FROM sales_order WHERE customer_po_no IS NOT NULL", MAINT) == "0"
        query(db, """UPDATE sales_order SET customer_po_no='PO-28' WHERE bill_no='UPGRADE-26';
            INSERT INTO sales_order_line(order_id,line_no,product_id,qty,unit_price,amount)
            SELECT id,n,(SELECT id FROM md_product LIMIT 1),1,1,1 FROM sales_order CROSS JOIN generate_series(1,2) n
            WHERE bill_no='UPGRADE-26'""", MAINT)
        run('java','-cp',classpath,OPS/'DbptFlyway.java',db,MAINT,'tenant/migration','28',PGPASSWORD=KEYS[MAINT])
        run('java','-cp',classpath,OPS/'DbptFlyway.java',db,MAINT,'tenant/migration','29',PGPASSWORD=KEYS[MAINT])
        assert hashlib.sha256('\n'.join(sorted(query(db,catalog).splitlines())).encode()).hexdigest() == EXPECTED['tenant','v29']
        run('java','-cp',classpath,OPS/'DbptFlyway.java',db,MAINT,'tenant/migration','30',PGPASSWORD=KEYS[MAINT])
        assert hashlib.sha256('\n'.join(sorted(query(db,catalog).splitlines())).encode()).hexdigest() == EXPECTED['tenant','v30']
        run('java','-cp',classpath,OPS/'DbptFlyway.java',db,MAINT,'tenant/migration','31',PGPASSWORD=KEYS[MAINT])
        assert hashlib.sha256('\n'.join(sorted(query(db,catalog).splitlines())).encode()).hexdigest() == EXPECTED['tenant','v31']
        run('java','-cp',classpath,OPS/'DbptFlyway.java',db,MAINT,'tenant/migration','32',PGPASSWORD=KEYS[MAINT])
        assert hashlib.sha256('\n'.join(sorted(query(db,catalog).splitlines())).encode()).hexdigest() == EXPECTED['tenant','v32']
        run('java','-cp',classpath,OPS/'DbptFlyway.java',db,MAINT,'tenant/migration','33',PGPASSWORD=KEYS[MAINT])
        assert hashlib.sha256('\n'.join(sorted(query(db,catalog).splitlines())).encode()).hexdigest() == EXPECTED['tenant','v33']
        query(db,"""INSERT INTO md_product_category(code,name,parent_code) VALUES
            ('001','已用数字',(SELECT code FROM md_product_category WHERE name='成品总成')),('分支','子级','001'),('叶','孙级','分支')""",MAINT)
        before = query(db,"SELECT id,name FROM md_product_category ORDER BY id",MAINT)
        visibility = query(db,"SELECT id,product_category_id,catalog_visible FROM md_product ORDER BY id",MAINT)
        run('java','-cp',classpath,OPS/'DbptFlyway.java',db,MAINT,'tenant/migration','34',PGPASSWORD=KEYS[MAINT])
        assert hashlib.sha256('\n'.join(sorted(query(db,catalog).splitlines())).encode()).hexdigest() == EXPECTED['tenant','v34']
        query(db,"""INSERT INTO quality_drawing(id,product_id,version,status)
                SELECT gen_random_uuid(),id,1,'PUBLISHED' FROM md_product LIMIT 1;
            INSERT INTO quality_spec(id,product_id,drawing_id,stage,version,definition)
                SELECT gen_random_uuid(),product_id,id,'DAILY',1,'{}' FROM quality_drawing;
            INSERT INTO quality_inspection(id,spec_id,snapshot,status,revision)
                SELECT gen_random_uuid(),id,'{"heat":"historical"}',s,2 FROM quality_spec CROSS JOIN unnest(array['PASSED','FAILED']) s;
            INSERT INTO quality_measurement SELECT id,'X',1,0,'43',status='PASSED' FROM quality_inspection;
            INSERT INTO quality_file(id,inspection_id,version,kind,ordinal,mime,bytes,sha256)
                SELECT gen_random_uuid(),id,1,'PHOTO',1,'image/jpeg',100,repeat('a',64) FROM quality_inspection""", MAINT)
        quality_history = """SELECT h.id,h.spec_id,h.snapshot,h.status,h.revision,m.item_id,m.reading,m.passed,f.id,f.version,f.sha256
            FROM quality_inspection h JOIN quality_measurement m ON h.id=m.inspection_id
            JOIN quality_file f ON h.id=f.inspection_id ORDER BY h.id"""
        legacy = query(db,quality_history,MAINT)
        assert len(legacy.splitlines()) == 2
    if platform:
        run('java', '-cp', classpath, OPS / 'DbptFlyway.java', db, MAINT, 'platform/migration', '15',
            PGPASSWORD=KEYS[MAINT])
        for label, rows in [('v15_catalog', query(db, (OPS / 'catalog.sql').read_text()).splitlines()),
                            ('v15_seeds', seeds(db))]:
            assert hashlib.sha256('\n'.join(sorted(rows)).encode()).hexdigest() == EXPECTED['platform', label]
    migrate(db, MAINT, ('platform' if platform else 'tenant') + '/migration')
    if upgrade and not platform:
        assert query(db,quality_history,MAINT) == legacy
        assert query(db,"""SELECT count(DISTINCT report_no)=2 AND bool_and(report='{}' AND edition=0)
            FROM quality_inspection h JOIN quality_measurement m ON m.inspection_id=h.id""",MAINT) == 't'
        assert query(db,"SELECT id,name FROM md_product_category ORDER BY id",MAINT) == before
        assert query(db,"SELECT id,product_category_id,catalog_visible FROM md_product ORDER BY id",MAINT) == visibility
        assert query(db,"""SELECT count(*) FROM md_product_category leaf
            JOIN md_product_category child ON child.code=leaf.parent_code
            JOIN md_product_category used ON used.code=child.parent_code
            JOIN md_product_category root ON root.code=used.parent_code
            WHERE leaf.name='孙级' AND child.name='子级' AND used.code='001' AND root.code='002'
            AND leaf.default_catalog_visible AND leaf.id IN (SELECT catalog_default_categories())""",MAINT)=='1'

        assert query(db, "SELECT to_jsonb(p)-'default_time_zone' FROM sys_business_params p WHERE id=1 AND default_time_zone='Asia/Shanghai'", MAINT) == params
        assert query(db, "SELECT is_nullable,character_maximum_length FROM information_schema.columns WHERE table_name='sales_order' AND column_name='customer_po_no'", MAINT) == 'YES|100'
        assert query(db, "SELECT to_jsonb(o)-'customer_po_no'-'document_maker' FROM sales_order o ORDER BY id", MAINT) == orders
        assert query(db, "SELECT is_nullable,character_maximum_length FROM information_schema.columns WHERE table_name='sales_order_line' AND column_name='customer_po_no'", MAINT) == 'YES|100'
        assert query(db, """SELECT count(*) FROM sales_order_line l JOIN sales_order o ON l.order_id=o.id
            WHERE o.bill_no='UPGRADE-26' AND l.customer_po_no=o.customer_po_no AND o.customer_po_no='PO-28'""", MAINT) == "2"
        query(db, "DELETE FROM sales_order_line WHERE order_id=(SELECT id FROM sales_order WHERE bill_no='UPGRADE-26')", MAINT)
        assert query(db, "SELECT count(*) FROM sales_order_attachment_request", MAINT) == '0'
        assert query(db, "SELECT count(*) FROM sales_order_attachment", MAINT) == '0'
        assert query(db, "SELECT count(*) FROM document_print_event", MAINT) == '0'
        assert query(db,"SELECT count(*) FROM sys_user_workbench_pref",MAINT) == '0'
        assert query(db,"SELECT count(*) FROM sys_user_workbench_pref_request",MAINT) == '0'
        print("V29 -> V30 workbench preferences and receipts verified")
        assert query(db, """SELECT bool_and(catalog_visible = (product_category_id IN (SELECT catalog_default_categories())))
            FROM md_product""", MAINT) == 't'
        assert query(db, "SELECT count(*) FROM export_template WHERE is_default AND enabled", MAINT) == '2'
        print("V30 -> V31 catalog visibility and defaults verified")
        print("V28 -> V29 print events and sales attachments verified")
        print("V27 -> V28 sales order line PO backfill verified")
        query(db, "DELETE FROM sales_order WHERE bill_no='UPGRADE-26'", MAINT)
        print("V26 -> V27 existing orders preserved and nullable customer PO verified")
        print("V25 -> V26 existing business parameters and default time zone verified")
        assert query(db, """SELECT to_jsonb(t)-'document_maker',to_jsonb(s)-'parent_line_id' FROM production_task t
            JOIN production_task_parent_line l ON l.task_id=t.id AND l.id=t.id AND l.line_no=1
            JOIN production_task_material_snapshot s ON s.parent_line_id=l.id WHERE t.bill_no='UPGRADE'""",MAINT)==history
        print("V19 -> V20 task and frozen material facts preserved")
        assert set(query(db, """SELECT tgrelid::regclass::text FROM pg_trigger
            WHERE tgname='trg_fill_product_material_snapshot_attrs' AND tgenabled='O'
            AND pg_get_triggerdef(oid) LIKE '% BEFORE INSERT OR UPDATE OF product_id ON %'
            AND tgfoid='fill_product_material_snapshot_attrs()'::regprocedure""").splitlines()) == {
                'production_plan', 'production_task', 'production_task_material_snapshot',
                'production_material_issue_line', 'production_completion_line'}
        assert query(db,"""SELECT count(*) FROM sys_list_filter_preset WHERE list_key='upgrade14' AND
            ((name='owned' AND owner_user_id=created_by) OR (name IN ('unknown','shared') AND owner_user_id IS NULL))""",MAINT)=='3'
        query(db,"DELETE FROM sys_list_filter_preset WHERE list_key='upgrade14'",MAINT)
        print('V12 -> V13 -> V14 -> V15 -> V16 -> V17 -> V18 owner snapshots verified')
    if not platform:
        query(db, f"\\set db {db}\n\\set runtime {role}\n" + (DB / "tenant-grants.sql").read_text(), MAINT)
        verify_workbench_grants(db, role)
        assert query(db, """SELECT has_table_privilege('sys_business_params','SELECT')
            AND has_table_privilege('sys_business_params','UPDATE')
            AND NOT has_table_privilege('sys_business_params','INSERT,DELETE,TRUNCATE,REFERENCES,TRIGGER')""",role)=='t'
        assert query(db, """SELECT has_table_privilege('md_product_name_category','SELECT')
            AND has_table_privilege('md_product_name_category','INSERT')
            AND has_table_privilege('md_product_name_category','DELETE')
            AND NOT has_table_privilege('md_product_name_category','UPDATE,TRUNCATE,REFERENCES,TRIGGER')""",role)=='t'
        verify_transfer_grants(db,role)
        verify_catalog_grants(db,role)
        verify_quality_grants(db,role)
    ops('grant', db)
    if not platform:
        verify_workbench_grants(db, role)
        assert query(db, """SELECT has_table_privilege('md_product_name_category','SELECT')
            AND has_table_privilege('md_product_name_category','INSERT')
            AND has_table_privilege('md_product_name_category','DELETE')
            AND NOT has_table_privilege('md_product_name_category','UPDATE,TRUNCATE,REFERENCES,TRIGGER')""",role)=='t'
        verify_transfer_grants(db,role)
        verify_catalog_grants(db,role)
        verify_quality_grants(db,role)
        for table in ('shipment_photo_task','shipment_photo_slot','shipment_photo_file','shipment_photo_receipt','sales_export_consignee','sales_export_terms','sales_export_doc','sales_export_receipt','sales_export_doc_line','sales_kit','sales_kit_revision','sales_kit_part','sales_kit_offer','sales_kit_receipt','sales_kit_dispatch','sales_kit_dispatch_line','welding_sop','welding_sop_revision','welding_sop_version','welding_sop_step','welding_sop_file','sales_packing_report','sales_inquiry_record'):
            assert query(db,f"SELECT has_table_privilege('{table}','SELECT') AND has_table_privilege('{table}','INSERT') AND NOT has_table_privilege('{table}','UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')",role)=='t'
            expected = {'shipment_photo_task':['status','version'],'shipment_photo_slot':['enabled','revision','status'],'sales_export_doc':['status','version'],'sales_export_consignee':['details','version'],'sales_kit':['revision','version'],'welding_sop':['revision'],'welding_sop_version':['revision','status'],'sales_inquiry_record':['customer_id','customer_type','prospect_id']}.get(table, [])
            assert query(db,f"""SELECT attname FROM pg_attribute WHERE attrelid='{table}'::regclass
                    AND attnum>0 AND NOT attisdropped AND has_column_privilege('{table}',attname,'UPDATE')
                    ORDER BY attname""",role).splitlines() == expected
            assert query(db,f"SELECT NOT has_any_column_privilege('{table}','REFERENCES')",role)=='t'
        assert query(db,'SELECT version FROM md_cost_revision',role)=="0"
        query(db,'DELETE FROM md_cost_audit',role,'permission denied')
        query(db,'UPDATE md_cost_audit SET reason=reason',role,'permission denied')
    if upgrade or reset_fixture:
        cost_fixture(db, role)
        query(db,'TRUNCATE md_cost_audit',MAINT,'Cost audit is immutable')
        query(db,'DELETE FROM md_cost_audit',MAINT,'Cost audit is immutable')
        query(db,'UPDATE md_cost_audit SET reason=reason',MAINT,'Cost audit is immutable')
    if reset_fixture:
        assert query(db,'SELECT count(*) FROM inv_stock_txn',role)=='2'
        for table in ('collab_task', 'urgent_watch', 'collab_event'):
            for command in ('DELETE FROM', 'TRUNCATE'):
                query(db, f'{command} {table}', role, 'permission denied')
        query(db,'TRUNCATE inv_stock_txn',role,'permission denied')
        query(db, """INSERT INTO inv_transfer_dispatch(actor) VALUES(gen_random_uuid());
            INSERT INTO inv_transfer_bill(kind,bill_no,bill_date,source_id,target_id,actor,maker)
            SELECT 'OUT','DBCK-RESET',current_date,s.id,t.id,gen_random_uuid(),'仓管'
            FROM md_warehouse s,md_warehouse t WHERE s.code='CK-001' AND t.code='CK-002';
            INSERT INTO inv_transfer_item(bill_id,revision,line_no,product_id,code,name,qty,remark)
            SELECT b.id,b.revision,1,p.id,p.code,p.name,1,'重置验证' FROM inv_transfer_bill b,md_product p LIMIT 1;
            INSERT INTO inv_transfer_journal(request_id,actor,action,subject,payload,result)
            SELECT gen_random_uuid(),actor,'DRAFT',id,'{}','{}' FROM inv_transfer_dispatch;""",role)
        query(db,'BEGIN; SELECT reset_opening_postings(account_set_id,database_id) FROM tenant_runtime_state; ROLLBACK;',role)
        assert query(db,'SELECT count(*) FROM inv_stock_txn',role)=='2'
        counts="""SELECT (SELECT count(*) FROM inv_transfer_dispatch),(SELECT count(*) FROM inv_transfer_journal),
                   (SELECT count(*) FROM inv_transfer_bill),(SELECT count(*) FROM inv_transfer_item)"""
        assert query(db,counts,role)=='1|1|1|1'
        query(db,'SELECT reset_opening_postings(account_set_id,database_id) FROM tenant_runtime_state',role)
        assert query(db,'SELECT count(*) FROM inv_stock_txn',role)=='0'
        assert query(db,counts,role)=='0|0|0|0'
        check_cost_fixture(db)
        print('Guarded TEST reset, rollback and runtime privileges verified')
    if not platform:
        assert query(db,"SELECT indisvalid FROM pg_index WHERE indexrelid='idx_md_product_upper_code_prefix'::regclass") == 't'
        assert query(db,"SELECT count(*) FROM sys_print_template WHERE template_code='STANDARD' AND archived_at IS NULL") == '6'
    if upgrade:
        assert query(db,revisions,role)==saved
        assert query(db,"""SELECT count(*) FROM pg_constraint WHERE conrelid='sys_print_template'::regclass
            AND confrelid='sys_print_template_revision'::regclass AND contype='f' AND convalidated
            AND cardinality(conkey)=2""",role)=='2'
        assert query(db,"""INSERT INTO sys_print_template_revision(template_id,revision_no,schema_version,status,layout_json)
            SELECT id,3,2,'DRAFT','{"schemaVersion":2}' FROM sys_print_template
            WHERE document_type='purchase-order' AND template_code='STANDARD' RETURNING schema_version""",role)=='2'
        print('V10 to V11 snapshots, pointers, defaults, keys, V2 and prefix index verified')
        assert query(db,"""SELECT template_code,margin_left_mm,coalesce(role_code,'')
            FROM sys_print_template WHERE company_name='Existing' AND version=1 AND published_revision_no IS NULL
            AND draft_revision_no IS NULL ORDER BY template_code""",role) == 'ROLE_CUSTOM|12.00|WAREHOUSE\nSTANDARD|19.00|'
        query(db,"""INSERT INTO sys_print_template_revision(template_id,revision_no,schema_version,status,layout_json)
            SELECT id,1,1,'DRAFT','{}' FROM sys_print_template WHERE template_code='ROLE_CUSTOM';
            UPDATE sys_print_template_revision SET status='PUBLISHED',published_by='fixture',published_at=now()
            WHERE template_id=(SELECT id FROM sys_print_template WHERE template_code='ROLE_CUSTOM');""",role)
        query(db,"UPDATE sys_print_template_revision SET layout_json='{}'",role,"Published revision is immutable")
        assert query(db,"""SELECT bool_and(has_table_privilege('sys_print_template_revision',priv))
            FROM unnest(array['SELECT','INSERT','UPDATE','TRUNCATE']) priv""",role)=='t'
        query(db,"DELETE FROM sys_print_template_revision",role,"permission denied")
        query(db,"""INSERT INTO sys_print_template_revision(template_id,revision_no,schema_version,status,layout_json)
            SELECT id,2,1,'PUBLISHED','{}' FROM sys_print_template WHERE template_code='ROLE_CUSTOM'""",role,"check constraint")
        query(db,"UPDATE sys_print_template SET published_revision_no=1 WHERE template_code='ROLE_CUSTOM'",role)
        query(db,"UPDATE sys_print_template SET published_revision_no=1 WHERE company_name='Existing' AND template_code='STANDARD'",
              role,"foreign key")
        query(db,"UPDATE sys_print_template SET draft_revision_no=2 WHERE template_code='ROLE_CUSTOM'",role,"foreign key")
        query(db,"UPDATE sys_print_template SET published_revision_no=0 WHERE template_code='ROLE_CUSTOM'",role,"check constraint")
        query(db,"DELETE FROM sys_print_template_revision",MAINT,"Published revision is immutable")
        query(db,"BEGIN; TRUNCATE sys_print_template_revision,sys_print_template; ROLLBACK",role)
        print('V8 to V9 templates, runtime grants, published guards and reset rollback verified')
        assert query(db, "SELECT count(*) FROM production_completion_line WHERE qty=-1 AND scrap_qty=0") == "1"
        assert query(db, snapshot) == original
        query(db, "UPDATE production_completion_line SET rework_pending_qty=1 WHERE qty=-1", role,
              "violates check constraint")
        query(db, "BEGIN; UPDATE production_completion_line SET qty=0,scrap_qty=1; ROLLBACK", role)
        reversal = """INSERT INTO inv_stock_txn(txn_type,product_id,warehouse_id,qty_delta,source_bill_type,
            source_bill_id,source_bill_line_id,source_bill_no,source_bill_date,posting_action,trace_quality,
            amount,reversal_of_txn_id)
            SELECT 'PRODUCTION_COMPLETE_RED_REVERSE',l.product_id,l.warehouse_id,1,'PRODUCTION_COMPLETION',
                   l.completion_id,l.id,'RED',o.source_bill_date,'RED_REVERSE','EXACT',0,o.id
            FROM production_completion_line l JOIN inv_stock_txn o ON o.source_bill_id=l.completion_id
            WHERE o.posting_action='RED_AUDIT' AND o.trace_quality='{}' AND o.source_bill_date=current_date-{} LIMIT 1"""
        query(db, reversal.format('HEADER_ONLY',1), role, 'Invalid production reversal')
        for quality in ('HEADER_ONLY', 'EXACT'):
            if quality == 'EXACT':
                query(db, """INSERT INTO inv_stock_txn(txn_type,product_id,warehouse_id,qty_delta,source_bill_type,
                    source_bill_id,source_bill_line_id,source_bill_no,source_bill_date,posting_action,trace_quality,amount)
                    SELECT 'PRODUCTION_COMPLETE_RED',product_id,warehouse_id,-1,'PRODUCTION_COMPLETION',
                        completion_id,id,'RED',current_date,'RED_AUDIT','EXACT',0 FROM production_completion_line""", role)
            query(db, reversal.format(quality,0).replace('COMPLETE_RED_REVERSE','OTHER_REVERSE'),
                  role, 'Invalid production reversal')
            query(db, reversal.format(quality,0), role)
        print('Unique legacy and exact reversals, ambiguity, transaction types and red/pure scrap quantities verified')
        for kind in kinds:
            guard = 'production_txn_guard' if kind.startswith('PRODUCTION') else 'purchase_txn_guard'
            where = f" WHERE source_bill_type=' {kind.lower()}:legacy'"
            for statement in ("DELETE FROM inv_stock_txn", "UPDATE inv_stock_txn SET amount=0",
                              "UPDATE inv_stock_txn SET source_bill_type='NEUTRAL'"):
                query(db, statement + where, role, guard)
            query(db, f"UPDATE inv_stock_txn SET source_bill_type=' {kind.lower()}:x' "
                      "WHERE source_bill_type=' neutral:legacy'", role, guard)
            for amount, cost in ((1, 'NULL'), (0, 1)):
                query(db, insert.format(kind, amount, cost), role, guard)
        assert query(db, "SELECT count(*) FROM production_completion_line WHERE qty=-1 AND scrap_qty=0") == "1"
        assert query(db, snapshot) == original
        reset = """BEGIN;
            INSERT INTO tenant_runtime_state(account_set_id,database_id,account_set_code)
            VALUES(gen_random_uuid(),gen_random_uuid(),'RESET');
            """
        invoke = "SELECT reset_opening_postings(account_set_id,database_id) FROM tenant_runtime_state;"
        query(db,reset+invoke,role,'Formal postings exist')
        query(db,reset+"UPDATE tenant_runtime_state SET inventory_opening_locked=true,inventory_opening_locked_at=now(),inventory_opening_lock_reason='MANUAL';"+invoke,role,'Opening locked')
        assert query(db,snapshot)==original
        print('V7 to V8 production and purchase immutable history verified')
        assert query(db, "SELECT count(*) FROM purchase_requisition WHERE source_type='LEGACY_UNKNOWN'", role) == '2'
        query(db, """UPDATE purchase_plan SET retired_at=now(),retired_by=gen_random_uuid(),
              retire_reason='Fixture' WHERE bill_no='P-RETIRED'""", role)
        restored = 'purchase_restore_verification'
        query(ADMIN, f'CREATE DATABASE {restored} OWNER {MAINT}')
        try:
            dump = run('docker', 'exec', cid, 'pg_dump', '-U', ADMIN, db)
            query(restored, dump)
            check_cost_fixture(restored)
            assert query(restored, snapshot) == original
            run('java', '-cp', classpath, OPS / 'VerifyPurchaseRestore.java', restored, role,
                PGPASSWORD=KEYS[role])
            print('V9 restored retired=0 and active=3 verified')
        finally:
            query(ADMIN, f'DROP DATABASE {restored}')
    return role


def smoke(db, role):
    query(db, 'CREATE TABLE future(id int); CREATE SEQUENCE future_seq;', MAINT)
    query(db, """INSERT INTO future VALUES(nextval('future_seq'));
        UPDATE future SET id=2; SELECT * FROM future; DELETE FROM future;""", role)
    if db == 'erp_platform':
        assert query(db,"""SELECT bool_and(NOT has_table_privilege('sys_username_reservation',p)
            AND has_table_privilege('employee_creation_pending',p)=(p IN ('SELECT','INSERT','DELETE')))
            FROM unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p""",role)=='t'
        query(db, 'DELETE FROM sys_username_reservation',role,'permission denied')
        query(db, 'BEGIN; UPDATE sys_role SET enabled=false; ROLLBACK;', role)
        query(db, (ROOT / 'scripts/check-default-accounts.sql').read_text(), role)
    else:
        assert query(db, """
            SELECT bool_and(has_table_privilege(t, p))
               AND NOT bool_or(has_table_privilege(t, 'REFERENCES,TRIGGER'))
               AND NOT has_table_privilege('sys_operation_log','TRUNCATE')
               AND NOT has_table_privilege('inv_stock_txn','TRUNCATE')
               AND NOT has_schema_privilege('public','CREATE')
            FROM unnest(array['purchase_requisition','purchase_requisition_line','purchase_plan',
                'purchase_plan_line','purchase_order','purchase_order_line','purchase_in',
                'purchase_in_line','purchase_return','purchase_return_line','inv_stock_txn','sys_operation_log']) t
            CROSS JOIN unnest(array['SELECT','INSERT','UPDATE','DELETE']) p
            """, role) == 't'
        query(db, """BEGIN; UPDATE document_number_sequence SET last_number=1;
            SELECT nextval('md_product_system_no_seq'); ROLLBACK;""", role)
    for sql, reason in [('CREATE TABLE forbidden(i int)', 'permission denied'),
                        ('CREATE TEMP TABLE forbidden(i int)', 'permission denied'),
                        ('DROP TABLE future', 'must be owner'),
                        ('DELETE FROM flyway_schema_history', 'permission denied')]:
        query(db, sql, role, reason)
    query(db, 'DROP TABLE future; DROP SEQUENCE future_seq;', MAINT)


def platform_guards(db, role, name):
    # A transaction per negative test so the protected identity never persists.
    setup = f"""BEGIN;
        INSERT INTO sys_account_set(code,name,database_name,database_id,attachment_prefix,redis_key_prefix)
        VALUES ('probe','probe','{name}',gen_random_uuid(),'probe','probe');
    """
    query(db, setup + 'DELETE FROM sys_account_set;', role, 'Retain identity')
    query(db, setup + 'UPDATE sys_account_set SET database_id=gen_random_uuid();',
          role, 'Invalid route change')
    for operation in ('DELETE FROM', 'UPDATE', 'TRUNCATE'):
        suffix = ' SET database_id=gen_random_uuid()' if operation == 'UPDATE' else ''
        query(db, operation + ' retired_route' + suffix, role, 'permission denied')
    job = """INSERT INTO sys_account_set_job(account_set_id,request_id,job_type,phase)
             SELECT id,gen_random_uuid()::text,'BACKUP','START' FROM sys_account_set;"""
    query(db, setup + job + job, role, 'uq_active_job')
    query(db, setup + job + "UPDATE sys_account_set_job SET status='SUCCEEDED';" +
          job + 'ROLLBACK;', role)


def platform_upgrade():
    # Separate from the empty-database path, so the V2 state is observable.
    db = 'platform_upgrade'
    query(ADMIN, f'CREATE DATABASE {db} OWNER {MAINT}')
    run('java', '-cp', classpath, OPS / 'DbptFlyway.java', db, MAINT, 'platform/migration', '2',
        PGPASSWORD=KEYS[MAINT])
    assert query(db, "SELECT max(version) FROM flyway_schema_history", MAINT) == "2"
    query(db, """INSERT INTO sys_role(id,code,name) VALUES(gen_random_uuid(),'MEMBER','旧自建组');
        INSERT INTO sys_user(username,display_name,password_hash) VALUES ('Case268','甲','{disabled}'),('case268','乙','{disabled}')""", MAINT)
    migration=(DB/'platform/migration/V4__org_departments_and_username_registry.sql').read_text()
    query(db,'BEGIN;'+migration+'COMMIT;',MAINT,'V4 登录名忽略大小写后重复')
    query(db,"UPDATE sys_user SET username='other268' WHERE username='case268'",MAINT)
    # The legacy custom group happens to own the code MEMBER. Only the built-in
    # identity is excluded from V13, even when the generated code is different.
    run('java', '-cp', classpath, OPS / 'DbptFlyway.java', db, MAINT, 'platform/migration', '12',
        PGPASSWORD=KEYS[MAINT])
    query(db, """INSERT INTO sys_permission(id,role_id,permission_code,enabled)
        SELECT gen_random_uuid(),id,'master.data.manage',true FROM sys_role
        WHERE code='MEMBER' OR builtin_kind='MEMBER'""", MAINT)
    query(db, """INSERT INTO sys_permission(id,role_id,permission_code,enabled)
        SELECT gen_random_uuid(),id,'production.bom.read',true FROM sys_role WHERE code='MEMBER'""", MAINT)
    migrate(db, MAINT, 'platform/migration')
    assert query(db, """SELECT r.code,p.permission_code FROM sys_role r JOIN sys_permission p ON p.role_id=r.id
        WHERE p.enabled AND p.permission_code LIKE 'production.routing.%' ORDER BY 1,2""", MAINT).splitlines() == [
        'ADMIN|production.routing.read','ADMIN|production.routing.write','MEMBER|production.routing.read']
    assert query(db, """SELECT r.code,count(*) FROM sys_role r JOIN sys_permission p ON p.role_id=r.id
        WHERE p.enabled AND p.permission_code LIKE 'master.product.%'
        GROUP BY r.code ORDER BY r.code""", MAINT) == 'ADMIN|4\nMEMBER|4'
    assert query(db,"SELECT count(*) FROM sys_role WHERE code='MEMBER' AND builtin_kind IS NULL AND name='旧自建组'",MAINT)=='1'
    assert query(db,"SELECT count(*) FROM sys_role WHERE builtin_kind='MEMBER' AND code<>'MEMBER'",MAINT)=='1'
    assert query(db,"SELECT count(*) FROM sys_username_reservation WHERE is_current",MAINT)=='2'
    assert query(db, """
        SELECT r.code,count(*) FROM sys_permission p JOIN sys_role r ON r.id=p.role_id
        JOIN sys_permission_catalog c USING(permission_code)
        WHERE p.enabled AND c.enabled AND c.permission_code LIKE 'master.%MaterialPrice.%'
        GROUP BY r.code
    """, MAINT) == 'ADMIN|4'
    query(ADMIN, f'DROP DATABASE {db}')


def verify():
    ops('bootstrap', ADMIN, ADMIN, KEYS[MAINT])
    assert query(ADMIN, """SELECT NOT rolsuper AND rolcreatedb AND rolcreaterole
        FROM pg_roles WHERE rolname=current_user""", MAINT) == 't'
    assert set(DB.rglob('migration/*.sql')) == {
        DB / kind / 'migration' / f'V1__{kind}_baseline.sql' for kind in ('platform', 'tenant')} | {DB / 'platform/migration/V16__api_tokens.sql', DB / 'platform/migration/V15__production_routing_permissions.sql', DB / 'tenant/migration/V35__inspection_report_lifecycle.sql', DB / 'tenant/migration/V34__product_category_numeric_codes.sql', DB / 'tenant/migration/V33__production_routing_guidance.sql', DB / 'platform/migration/V14__document_backdate_permission.sql', DB / 'tenant/migration/V30__workbench_user_layout.sql', DB / 'tenant/migration/V32__two_step_transfer_out_in.sql', DB / 'tenant/migration/V31__catalog_visibility_and_export_templates.sql', DB / 'tenant/migration/V29__doc_print_count_and_sales_attachments.sql', DB / 'platform/migration/V13__material_granular_permissions.sql', DB / 'platform/migration/V12__shipment_photo_permissions.sql', DB / 'tenant/migration/V28__sales_order_line_customer_po_no.sql', DB / 'tenant/migration/V27__sales_order_customer_po_no.sql', DB / 'tenant/migration/V26__business_params_default_timezone.sql', DB / 'tenant/migration/V25__product_category_defaults_and_name_scope.sql', DB / 'tenant/migration/V24__shipment_photos.sql', DB / 'platform/migration/V11__export_doc_permissions.sql', DB / 'tenant/migration/V23__export_documents.sql', DB / 'platform/migration/V10__control_arm_kit_permissions.sql', DB / 'platform/migration/V9__welding_sop_permissions.sql', DB / 'tenant/migration/V22__control_arm_kits.sql', DB / 'tenant/migration/V21__welding_visual_sop.sql', DB / 'tenant/migration/V20__production_task_multi_parent_lines.sql', DB / 'platform/migration/V8__multi_plant_transfer_and_relay_permissions.sql', DB / 'tenant/migration/V19__multi_plant_in_transit_transfer_and_relay.sql', DB / 'platform/migration/V7__system_business_params_permissions.sql', DB / 'tenant/migration/V18__system_business_params_and_warehouse_cleanup.sql', DB / 'tenant/migration/V17__sales_catalog_prospect_and_inquiry.sql', DB / 'platform/migration/V6__sales_catalog_and_inquiry_permissions.sql'} | {DB / 'tenant/migration/V16__sales_lean_three_doc_and_hardening.sql'} | {DB / 'platform/migration/V5__quality_permissions.sql'} | {DB / 'tenant/migration/V15__quality_drawing_balloon_and_daily_inspection.sql'} | {DB / 'platform/migration/V4__org_departments_and_username_registry.sql', DB / 'tenant/migration/V14__filter_preset_owner_uuid.sql', DB / 'tenant/migration/V13__collaboration_tasks_and_urgent_watch.sql', DB / 'tenant/migration/V12__tube_sheet_costing.sql', DB / 'tenant/migration/V11__print_layout_v2.sql', DB / 'tenant/migration/V10__workspace_product_code_prefix_index.sql', DB / 'tenant/migration/V9__print_template_governance.sql', DB / 'tenant/migration/V8__production_modernization.sql', DB / 'tenant/migration/V7__purchase_modernization.sql', DB / 'tenant/migration/V2__bom_import.sql', DB / 'tenant/migration/V6__partner_material_import.sql', DB / 'tenant/migration/V5__partner_material_price.sql', DB / 'tenant/migration/V4__product_fitment_import.sql', DB / 'tenant/migration/V3__product_vehicle_oe.sql', DB / 'platform/migration/V3__partner_material_permission.sql', DB / 'platform/migration/V2__fitment_permission.sql'}
    platform = 'erp_platform'
    a, b, temp = ['erp_t_' + c * 32 for c in 'abc']
    roles = {db: provision(db, upgrade=db == b, reset_fixture=db == temp) for db in (platform, a, b, temp)}
    platform_upgrade()
    check('platform', platform)
    check('tenant', a)
    catalog = (OPS / 'catalog.sql').read_text()
    fresh_catalog = sorted(query(a,catalog).splitlines())
    assert fresh_catalog == sorted(query(b,catalog).splitlines())
    print('V35 complete catalog',hashlib.sha256('\n'.join(fresh_catalog).encode()).hexdigest())
    platform_guards(platform, roles[platform], a)
    for db, role in roles.items():
        run('docker', 'exec', '-e', 'PGPASSWORD', cid, 'psql', '-Xw', '-h', '127.0.0.1',
            '-U', role, db, '-c', 'SELECT 1', denied='password authentication failed',
            PGPASSWORD=secrets.token_hex(32))
        smoke(db, role)
        for other in roles.keys() - {db}:
            query(other, 'SELECT 1', role, 'permission denied for database')
    ops('drop', temp)
    assert not query(ADMIN, f"""SELECT datname FROM pg_database WHERE datname='{temp}'
        UNION ALL SELECT rolname FROM pg_roles WHERE rolname='{roles[temp]}'""")
    print('PG16 maintenance, runtime isolation, future grants and teardown OK')


if __name__ == '__main__':
    signal.signal(signal.SIGTERM, signal.default_int_handler)
    import shutil
    import tempfile

    if not __debug__:
        raise RuntimeError('Assertions must be enabled')
    dbpt_runtime.clean_options()
    os.chdir(ROOT)
    parent = ROOT / 'verification/runs/dbpt'
    parent.mkdir(parents=True, exist_ok=True)
    with dbpt_runtime.resource_owner(), tempfile.TemporaryDirectory(dir=parent) as directory:
        work = Path(directory)
        print('Private build and disposable postgres:16 owned by this run', work, flush=True)
        shutil.copytree('backend/src/main', work / 'src/main')
        shutil.copy('backend/pom.xml', work)
        os.chdir(work)
        run(ROOT / 'backend/mvnw', '-o', '-f', work / 'pom.xml', 'compile',
            'dependency:build-classpath', f'-Dmdep.outputFile={work}/cp')
        classpath = str(work / 'target/classes') + os.pathsep + (work / 'cp').read_text()
        try:
            with dbpt_runtime.postgres(KEYS[ADMIN]) as cid:
                verify()
        finally:
            os.chdir(ROOT)

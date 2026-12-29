"""Run only against a fresh disposable cluster, recycling slice one provisioning."""
import base64
import hashlib
import stat
import uuid
import json
import sys
import importlib.util
import os
from pathlib import Path
import secrets
import signal
import subprocess
import tempfile
import time

import dbpt_runtime

spec = importlib.util.spec_from_file_location("dbpt", Path(__file__).with_name("verify-db-per-tenant-slice1.py"))
s = importlib.util.module_from_spec(spec)
spec.loader.exec_module(s)
backend = s.ROOT / "backend"
parent = s.ROOT / "verification/runs/dbpt/s3a"


PRINT_DIGEST = hashlib.sha256(b"PRINT\nBOTH\nSTANDARD").hexdigest()
PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=")


# Tiny JPEG fixture for two immutable private photo editions.
JPEG = base64.b64decode(
    "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////"
    "2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/"
    "8QAFQABAQAAAAAAAAAAAAAAAAAAAAX/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/"
    "2gAMAwEAAhEDEQA/AJYA/9k=")


def photo_bytes(version):
    # Distinguish the two uploads even if their private files are accidentally swapped.
    return JPEG[:2] + b'\xff\xfe\x00\x03' + str(version).encode('ascii') + JPEG[2:]


def inspection_sample(tenant, drawing, directory):
    # A failed edition was reversed, remeasured with a replacement photo and then voided.
    original, replacement, actor = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
    s.query(tenant, f"""
        INSERT INTO quality_spec(id,product_id,drawing_id,stage,version,definition)
        SELECT gen_random_uuid(),product_id,id,'DAILY',1,'{{"items":[{{"id":"X","samples":1}}]}}'
        FROM quality_drawing WHERE id='{drawing}';
        INSERT INTO quality_inspection(id,spec_id,snapshot,status,revision,report)
        SELECT gen_random_uuid(),id,definition,state,CASE WHEN state='VOIDED' THEN 6 ELSE 2 END,
            CASE WHEN state='VOIDED' THEN jsonb_build_object('edition',4,'photos',jsonb_build_array('{replacement}'::text),
                'verdict','PASSED','voidReason','重复送检') ELSE '{{"edition":1}}'::jsonb END
        FROM quality_spec CROSS JOIN unnest(array['PASSED','FAILED','VOIDED']) state;
        INSERT INTO quality_measurement(inspection_id,item_id,sample_no,round_no,reading,passed,edition)
        SELECT id,'X',1,0,CASE WHEN status='PASSED' THEN '42' ELSE '43' END,status='PASSED',1 FROM quality_inspection
        UNION ALL SELECT id,'X',1,0,'42',true,4 FROM quality_inspection WHERE status='VOIDED';
        INSERT INTO quality_file(id,inspection_id,version,kind,ordinal,mime,bytes,sha256,width,height)
        SELECT f.file_id,h.id,f.version,'PHOTO',1,'image/jpeg',{len(photo_bytes(2))},f.digest,1,1
        FROM quality_inspection h CROSS JOIN (VALUES
            ('{original}'::uuid,2,'{hashlib.sha256(photo_bytes(2)).hexdigest()}'),
            ('{replacement}'::uuid,5,'{hashlib.sha256(photo_bytes(5)).hexdigest()}')) f(file_id,version,digest)
        WHERE h.status='VOIDED';
        INSERT INTO quality_receipt(actor,request_id,payload,result)
        SELECT '{actor}',gen_random_uuid(),jsonb_build_object('hash',repeat('a',64)),
            jsonb_build_object('lookup','submit','id',id,'revision',revision,'report',report)
        FROM quality_inspection WHERE status='PASSED';
        INSERT INTO quality_receipt(actor,request_id,payload,result)
        SELECT '{actor}',gen_random_uuid(),jsonb_build_object('hash',repeat('b',64),'discardedDraft',id,
            'originalStatus',status,'revision',revision,'reason','重复送检','deletedAt',clock_timestamp()),
            '{{"deleted":true}}'::jsonb FROM quality_inspection WHERE status='FAILED'
        """,s.MAINT)
    for photo, version in [(original,2),(replacement,5)]:
        path = directory / str(photo) / str(version)
        path.parent.mkdir(mode=0o700)
        path.write_bytes(photo_bytes(version))
        path.chmod(0o600)


def verify_inspection_restore(name, directory):
    photos = s.query(name,"""SELECT f.id,f.version,f.sha256,h.report->'photos'=jsonb_build_array(f.id::text)
        FROM quality_file f JOIN quality_inspection h ON f.inspection_id=h.id
        WHERE h.status='VOIDED' AND f.kind='PHOTO' ORDER BY f.version""").splitlines()
    assert len(photos)==2
    for row, (version, active) in zip(photos,[('2','f'),('5','t')]):
        file, restored_version, digest, linked = row.split('|')
        assert (restored_version,linked)==(version,active)
        path = directory / file / version
        assert path.read_bytes()==photo_bytes(version) and hashlib.sha256(path.read_bytes()).hexdigest()==digest
        assert stat.S_IMODE(path.stat().st_mode)==0o600
    s.query(name,"UPDATE quality_inspection SET status='DRAFT',revision=revision+1 WHERE status='VOIDED'",
            denied="Invalid quality transition")
    assert s.query(name,"""WITH previous AS (SELECT max(report_no) last_no FROM quality_inspection),
        inserted AS (INSERT INTO quality_inspection(id,spec_id,snapshot)
            SELECT gen_random_uuid(),id,definition FROM quality_spec RETURNING report_no)
        SELECT report_no=last_no+1 FROM inserted CROSS JOIN previous""")=='t'
    print("V35 reports, edition history, private photos, numbering and void guard restored")


def transfer_sample(tenant):
    # The first line is partially received from a mixed lot. The second is fully lost.
    s.query(tenant, """
        BEGIN;
        INSERT INTO inv_transfer_dispatch(bill_no,actor) VALUES ('DBCK32',gen_random_uuid());
        INSERT INTO inv_transfer_bill(id,kind,bill_no,bill_date,dispatch_id,source_id,target_id,actor,maker,status,version,remark)
        SELECT CASE WHEN k='OUT' THEN d.id ELSE gen_random_uuid() END,k,
               CASE WHEN k='OUT' THEN 'DBCK32' ELSE 'DBRK32' END,current_date,
               CASE WHEN k='IN' THEN d.id END,a.id,b.id,d.actor,'仓管','AUDITED',1,'V32'
        FROM inv_transfer_dispatch d,md_warehouse a,md_warehouse b,unnest(array['OUT','IN']) k
        WHERE d.bill_no='DBCK32' AND a.code='CK-001' AND b.code='CK-002';
        INSERT INTO inv_transfer_dispatch_line(dispatch_id,product_id,source_id,target_id,qty,unit_cost,received,state,
            version,dispatch_amount,remaining_amount,dispatch_unknown_qty,remaining_unknown_qty,short_confirmed,settled)
        SELECT b.id,p.id,b.source_id,b.target_id,6,NULL,4,'DISPATCHED_IN_TRANSIT',2,10.01,5.00,2,0,false,0
        FROM inv_transfer_bill b,md_product p WHERE b.kind='OUT' AND p.code='CP-001'
        UNION ALL
        SELECT b.id,p.id,b.source_id,b.target_id,3,1.23,0,'RECEIVED_WITH_VARIANCE',3,3.69,0,0,0,true,3
        FROM inv_transfer_bill b,md_product p WHERE b.kind='OUT' AND p.code='PJ-014';
        INSERT INTO inv_transfer_item(bill_id,revision,line_no,dispatch_line_id,product_id,code,name,spec,unit,qty,confirm_shortage,due,remark)
        SELECT b.id,b.revision,CASE WHEN l.short_confirmed THEN 2 ELSE 1 END,CASE WHEN b.kind='IN' THEN l.id END,
            p.id,p.code,p.name,p.spec,p.unit,CASE WHEN b.kind='OUT' THEN l.qty ELSE l.received END,
            b.kind='IN' AND l.short_confirmed,CASE WHEN b.kind='IN' THEN l.qty END,'分批与核损'
        FROM inv_transfer_bill b JOIN inv_transfer_dispatch_line l ON l.dispatch_id=coalesce(b.dispatch_id,b.id)
        JOIN md_product p ON p.id=l.product_id;
        INSERT INTO inv_transfer_variance_case(line_id,shortage,variance_pending,lost,closed_at)
        SELECT id,qty-received,in_transit,settled,CASE WHEN short_confirmed THEN now() END FROM inv_transfer_dispatch_line;
        INSERT INTO inv_transfer_variance_action(id,case_id,kind,qty,reason,actor,loss_amount,loss_known_amount,loss_unknown_qty)
        SELECT gen_random_uuid(),id,'LOSS',lost,'全损',gen_random_uuid(),3.69,3.69,0 FROM inv_transfer_variance_case WHERE lost>0;
        INSERT INTO inv_stock_txn(txn_type,product_id,warehouse_id,qty_delta,source_bill_type,source_bill_id,source_bill_line_id,
            source_bill_no,source_bill_date,posting_action,qty_on_hand_after,trace_quality,unit_cost,amount,
            transfer_known_amount,transfer_unknown_qty,transfer_prior_amount,transfer_prior_unknown_qty,transfer_prior_unit)
        SELECT 'TRANSFER_DISPATCH',l.product_id,l.source_id,-l.qty,'IN_TRANSIT_TRANSFER',b.id,l.id,b.bill_no,b.bill_date,
            'AUDIT',0,'EXACT',l.unit_cost,-l.qty*l.unit_cost,-l.dispatch_amount,-l.dispatch_unknown_qty,
            l.dispatch_amount,l.dispatch_unknown_qty,l.dispatch_amount/(l.qty-l.dispatch_unknown_qty)
        FROM inv_transfer_bill b JOIN inv_transfer_dispatch_line l ON l.dispatch_id=b.id;
        INSERT INTO inv_stock_balance(product_id,warehouse_id,qty_on_hand,qty_available,mixed_known_amount,mixed_known_unit,mixed_unknown_qty)
        SELECT product_id,target_id,received,received,5.01,2.505,2 FROM inv_transfer_dispatch_line WHERE received>0;
        INSERT INTO inv_stock_txn(txn_type,product_id,warehouse_id,qty_delta,source_bill_type,source_bill_id,source_bill_line_id,
            source_bill_no,source_bill_date,posting_action,qty_on_hand_after,trace_quality,transfer_reserved_at_receipt,
            transfer_known_amount,transfer_unknown_qty,transfer_prior_amount,transfer_prior_unknown_qty,transfer_prior_unit)
        SELECT 'TRANSFER_RECEIVE',i.product_id,b.target_id,i.qty,'IN_TRANSIT_TRANSFER',b.id,i.id,b.bill_no,b.bill_date,
            'AUDIT',i.qty,'EXACT',0,5.01,2,0,0,NULL FROM inv_transfer_bill b JOIN inv_transfer_item i ON b.id=i.bill_id
        WHERE b.kind='IN' AND i.qty>0;
        INSERT INTO inv_stock_txn(txn_type,product_id,warehouse_id,qty_delta,source_bill_type,source_bill_id,source_bill_line_id,
            source_bill_no,source_bill_date,posting_action,qty_on_hand_after,trace_quality,amount,
            transfer_known_amount,transfer_unknown_qty,transfer_prior_amount,transfer_prior_unknown_qty,transfer_prior_unit)
        SELECT 'OTHER_STOCK_OUT',product_id,warehouse_id,-3,'OTHER_STOCK_OUT',gen_random_uuid(),gen_random_uuid(),
            'DR-OUT31',current_date,'AUDIT',1,'EXACT',0,-2.51,-2,5.01,2,2.505
        FROM inv_stock_balance WHERE mixed_unknown_qty=2;
        INSERT INTO inv_stock_txn(txn_type,product_id,warehouse_id,qty_delta,source_bill_type,source_bill_id,source_bill_line_id,
            source_bill_no,source_bill_date,posting_action,qty_on_hand_after,trace_quality,amount,reversal_of_txn_id,
            transfer_known_amount,transfer_unknown_qty,transfer_prior_amount,transfer_prior_unknown_qty,transfer_prior_unit)
        SELECT 'OTHER_STOCK_OUT_REVERSE',product_id,warehouse_id,3,source_bill_type,source_bill_id,source_bill_line_id,
            source_bill_no,source_bill_date,'REVERSE',4,'EXACT',0,id,2.51,2,2.50,0,2.50
        FROM inv_stock_txn WHERE source_bill_no='DR-OUT31';
        COMMIT;
        """, s.MAINT)


def transfer_snapshot(name):
    # Exact row JSON checks every column (including NULLs, generated values, IDs and timestamps).
    result = {}
    for table, count in (("quality_drawing",1),("quality_receipt",2),("quality_spec",1),
                         ("quality_inspection",3),("quality_measurement",4),("quality_file",3),
                         ("prod_routing", 1), ("prod_routing_step", 2), ("prod_product_routing", 2),
                         ("inv_transfer_dispatch", 1), ("inv_transfer_bill", 2), ("inv_transfer_item", 4),
                         ("inv_transfer_dispatch_line", 2), ("inv_transfer_variance_case", 2),
                         ("inv_transfer_variance_action", 1), ("inv_stock_balance", 1), ("inv_stock_txn", 5)):
        key = "product_id" if table == "prod_product_routing" else "id"
        if table == "quality_receipt":
            key = "actor,request_id"
        if table == "quality_measurement":
            key = "inspection_id,edition,item_id,sample_no,round_no"
        rows = s.query(name, f"SELECT jsonb_agg(to_jsonb(t) ORDER BY {key})::text FROM {table} t")
        assert len(json.loads(rows)) == count, table
        result[table] = rows
    return result


def token_snapshot(db):
    rows = s.query(db, "SELECT row_to_json(t) FROM sys_api_token t ORDER BY id")
    assert rows
    return rows


def drill(work):
    backups = []
    for name in ["erp_platform","erp_t_"+"a"*32]:
        cli = [sys.executable,"-B",s.ROOT/"scripts/erp-backup.py"]
        result = json.loads(s.run(*cli,"backup","--directory",work,"--database",name,
                                  "--container",s.cid[:32],"--user",s.MAINT,BLD_PRIVATE_ROOT=str(work/"quality-images")))
        print(name,result["tables"],"tables",flush=True)
        folder = result["directory"]
        print(s.run(*cli,"verify","--directory",folder))
        backups.append((name, folder, token_snapshot(name) if name == "erp_platform" else transfer_snapshot(name)))
    return backups


def restore(backups):
    cli = [sys.executable,"-B",s.ROOT/"scripts/erp-backup.py"]
    with dbpt_runtime.service("pg", secrets.token_hex(16), s.KEYS[s.ADMIN]) as (target, _, _):
        s.cid = target
        for name, folder, expected in backups:
            root = Path(folder).parent / "restored-images"
            print(s.run(*cli,"restore","--directory",folder,"--container",target[:32],
                        "--user","postgres","--database","postgres","--target-database",name,
                        "--target-private-root",root,"--private-uid",str(os.getuid())))

            assert len(s.tables(name)) == (21 if name == "erp_platform" else 157)
            if name != "erp_platform":
                assert s.query(name, "SELECT count(*) FROM pg_tables WHERE schemaname='public'") == "158"
            if name == "erp_platform":
                assert s.query(name, """SELECT count(*) FROM sys_role r JOIN sys_permission p ON p.role_id=r.id
                    JOIN sys_permission_catalog c USING(permission_code)
                    WHERE r.builtin_kind='ADMIN' AND p.enabled AND c.enabled
                      AND p.permission_code LIKE 'master.product.%'""") == "4"
                assert s.query(name, """SELECT r.builtin_kind FROM sys_role r JOIN sys_permission p ON p.role_id=r.id
                    WHERE permission_code='document.date.backdate' AND p.enabled""") == "ADMIN"
                assert s.query(name, """SELECT count(*) FROM sys_role r JOIN sys_permission p ON p.role_id=r.id
                    JOIN sys_permission_catalog c USING(permission_code) WHERE r.builtin_kind='ADMIN'
                    AND p.enabled AND c.enabled AND p.permission_code LIKE 'production.routing.%'""") == "2"
                assert token_snapshot(name) == expected
                print("Platform V16 API token restored")
                print("Platform V13 material grants, V14 backdate and V15 routing restored")
            else:
                assert s.query(name, """SELECT p.pinned_entries->>0,p.visible_sections->>'stock',p.version,
                        r.request_id,encode(r.request_digest,'hex') FROM sys_user_workbench_pref p
                    JOIN sys_user_workbench_pref_request r USING(user_id,version,pinned_entries,visible_sections)
                    WHERE p.user_id='00000000-0000-0000-0000-000000000438'""") == 'sales-order-form|false|2|00000000-0000-4000-8000-000000000438|' + 'ab'*32
                assert s.query(name, "SELECT catalog_visible FROM md_product WHERE code='CP-001'")=="f"
                assert s.query(name, """SELECT count(*) FROM export_template WHERE name='DRILL31' AND language='en'
                    AND heading='BLD 30' AND contact='Contact 30' AND columns_json='["name","price","bld"]'::jsonb
                    AND include_price AND version=3 AND enabled AND NOT is_default AND NOT include_packaging""")=="1"
                assert s.query(name, """SELECT count(*) FROM catalog_write_receipt WHERE operation='DRILL31'
                    AND actor_id='00000000-0000-0000-0000-000000000030' AND request_id='00000000-0000-0000-0000-000000000031'
                    AND payload_hash=decode(repeat('ab',32),'hex') AND result='{"saved":3}'::jsonb""")=="1"
                restored = transfer_snapshot(name)
                for table, rows in expected.items():
                    assert restored[table] == rows, f"Backup restore mismatch in {table}"
                assert s.query(name, """SELECT p.code,string_agg(concat_ws('/',seq,step_name,exec_mode,
                    coalesce(v.code,nullif(workshop,'')),next_destination,work_instruction),',' ORDER BY seq)
                    FROM prod_product_routing b JOIN prod_routing r ON b.routing_id=r.id JOIN md_product p ON p.id=b.product_id
                    JOIN prod_routing_step s ON s.routing_id=r.id LEFT JOIN md_supplier v ON v.id=s.vendor_id
                    WHERE r.code='GY-033' AND r.name='焊接路线' AND r.is_template AND r.status='ENABLED' AND r.version=0
                      AND b.updated_by=r.updated_by GROUP BY p.code ORDER BY p.code""") == "\n".join(
                    code+"|10/焊接/IN_HOUSE/西厂/送电泳厂/检焊点,20/电泳/OUTSOURCE/"+supplier+"/入库/"
                    for code in ("CP-001","PJ-014") for supplier in [s.query(name,"SELECT code FROM md_supplier ORDER BY code LIMIT 1")])
                print("V32 transfer bills, shortages, cost components, postings and V33 routing bindings restored")
                assert s.query(name, "SELECT default_time_zone FROM sys_business_params WHERE id=1") == "America/New_York"
                assert s.query(name, "SELECT customer_po_no FROM sales_order WHERE bill_no='DRILL27'") == "PO-27-001"
                assert s.query(name, """SELECT l.customer_po_no FROM sales_order_line l JOIN sales_order o ON o.id=l.order_id
                    WHERE o.bill_no='DRILL27' ORDER BY l.line_no""").splitlines() == ["PO-A","PO-B"]
                assert s.query(name,"""SELECT count(*) FROM md_product_name_category x
                    JOIN md_product_name n ON n.id=x.name_id JOIN md_product_category c ON c.id=x.category_id
                    WHERE n.code='V25-ROUNDTRIP' AND NOT n.is_universal AND c.code='002'
                    AND c.default_is_inventory IS FALSE AND c.default_is_sale IS NULL
                    AND c.default_unit_code='PCS' AND c.default_warehouse_code='CK-001'""") == "1"
                assert s.query(name, """SELECT c.code,c.default_catalog_visible,c.id IN (SELECT catalog_default_categories())
                    FROM md_product_category c WHERE c.code='001'""") == "001|t|t"
                print("V34 numeric codes and catalog defaults restored")
                print("V25 nonempty scope and false/null defaults restored")
                assert s.query(name,"""SELECT NOT EXISTS(SELECT FROM production_task t
                    LEFT JOIN production_task_parent_line l ON l.id=t.id WHERE l.id IS NULL)
                    AND NOT EXISTS(SELECT FROM production_task_material_snapshot WHERE parent_line_id IS DISTINCT FROM task_id)
                    AND (SELECT count(*)=2 AND sum(v.planned_qty)=3 AND array_agg(v.line_no ORDER BY v.line_no)=ARRAY[1,2]
                        FROM production_task_parent_balance v JOIN production_task h ON h.id=v.task_id
                        JOIN production_task_material_snapshot m ON m.parent_line_id=v.id
                        WHERE h.bill_no='R296-1' AND v.managed AND v.planned_qty=m.required_qty)""") == "t"
                row = s.query(name, """SELECT r.account_set_id,r.database_id,f.id,f.version,f.sha256,f.bytes
                    FROM tenant_runtime_state r CROSS JOIN quality_file f JOIN quality_drawing d ON f.drawing_id=d.id
                    WHERE d.status='PUBLISHED' AND f.kind='PAGE' AND f.mime='image/png'""")
                account, database, file, version, digest, size = row.split('|')
                verify_inspection_restore(name, root / account / database)
                key = s.query(name, f"""SELECT storage_key FROM sales_order_attachment a JOIN sales_order o ON a.order_id=o.id
                    JOIN sales_order_attachment_request r ON r.order_id=o.id AND r.request_id=a.request_id
                      AND r.attachment_id=a.id AND r.payload_sha256=a.sha256 AND r.status='ACTIVE'
                    JOIN document_print_event e ON e.document_id=o.id AND e.document_type='sales-order'
                    WHERE o.bill_no='DRILL27' AND e.request_digest='{PRINT_DIGEST}'""")
                order_file = root / account / 'sales-order-attachments' / key
                assert order_file.read_bytes() == PNG and stat.S_IMODE(order_file.stat().st_mode) == 0o600
                print("V29 print event and private sales attachment restored")
                path = root / account / database / file / version
                assert path.read_bytes() == PNG and len(PNG) == int(size)
                assert hashlib.sha256(PNG).hexdigest() == digest
                for entry in [root, root / account, root / account / database, path.parent, path]:
                    assert not entry.is_symlink() and entry.stat().st_uid == os.getuid()
                    assert stat.S_IMODE(entry.stat().st_mode) == (0o600 if entry == path else 0o700)
                print("V15 private image row, SHA-256, bytes, UID and 0700/0600 restored")
                assert s.query(name, """SELECT code,name,customer_code,published,count(*),sum(per_kit),max(price),bool_or(preferred)
                    FROM sales_kit k JOIN sales_kit_revision r ON (k.id,k.revision)=(r.kit_id,r.revision)
                    JOIN sales_kit_part p ON (k.id,k.revision)=(p.kit_id,p.revision)
                    LEFT JOIN sales_kit_offer o ON (p.kit_id,p.revision,p.product_id)=(o.kit_id,o.revision,o.product_id)
                    GROUP BY code,name,customer_code,published""") == 'RESTORE330|Control arm|C330|t|2|3.0000|3.12500000|t'
                print("V22 kit recipe, packaging and preferred offer restored")
                assert s.query(name, """SELECT d.bill_no,d.status,t.owner_code,d.bank->>'number',c.details->>'name',
                      l.qty,r.result->>'boxes' FROM sales_export_doc d JOIN sales_export_consignee c ON c.id=d.consignee_id
                      JOIN sales_export_terms t ON t.bank=d.bank JOIN sales_export_receipt r ON r.doc_id=d.id AND r.version=d.version
                      JOIN sales_export_doc_line l ON l.doc_id=d.id AND l.version=d.version""") == 'CI331|LOCKED|SELF_USD|00123|West|4|2'
                print("V23 locked CI, bank, consignee, quantity and carton receipt restored")
                restored_id, digest = s.query(name, """SELECT f.file_id,f.sha256 FROM shipment_photo_task t
                    JOIN shipment_photo_slot l ON l.task_id=t.id JOIN shipment_photo_file f USING(task_id,ordinal,revision)
                    JOIN shipment_photo_receipt r ON r.task_id=t.id AND r.version=t.version
                    WHERE t.bill_no='CH342' AND t.status='RELEASED' AND l.status='APPROVED' AND r.action='RELEASE'""").split('|')
                path = root / account / database / restored_id / '1'
                assert not path.is_symlink() and path.stat().st_uid == os.getuid()
                assert stat.S_IMODE(path.stat().st_mode) == 0o600
                assert path.read_bytes() == PNG and hashlib.sha256(PNG).hexdigest() == digest
                print("V24 shipment task, slot, file, release receipt and private bytes restored")
                sop = s.query(name, """SELECT f.id,f.sha256 FROM welding_sop_version v
                    JOIN welding_sop_revision r USING(product_id,revision,edition)
                    JOIN welding_sop_step l USING(product_id,revision)
                    JOIN welding_sop_file f USING(product_id,revision,photo_id)
                    WHERE v.status='PUBLISHED' AND r.published AND l.line_no=1 AND l.title='W318'
                      AND r.content->>'fixtureCode'='F318' AND r.edition=1 AND f.mime='image/png'""")
                photo, checksum = sop.split('|')
                restored = root / account / database / photo / '1'
                assert restored.read_bytes() == PNG and checksum == hashlib.sha256(PNG).hexdigest()
                assert stat.S_IMODE(restored.stat().st_mode) == 0o600
                print("V21 SOP publication, revision, step and private photo restored")
                s.check_cost_fixture(name)
                assert s.query(name,"""SELECT count(*) FROM urgent_watch w JOIN collab_task t ON w.id=t.watch_id
                    JOIN collab_event e ON e.event_key=t.dedup_key
                    WHERE w.epoch=2 AND w.active AND w.watch_state='READY' AND w.watcher_user_id=t.assignee_user_id
                    AND t.status='OPEN' AND e.processed_at IS NULL AND e.attempts=0""") == "1"
                print("V13 watch, task and pending event restored")
                s.query(name,"UPDATE md_cost_audit SET reason=reason",s.ADMIN,"Cost audit is immutable")
                s.query(name,"TRUNCATE md_cost_audit",s.ADMIN,"Cost audit is immutable")
                s.query(name,"DELETE FROM md_cost_audit",s.ADMIN,"Cost audit is immutable")
                assert s.query(name,"SELECT count(*) FROM sys_print_template_revision WHERE status='PUBLISHED'") == "1"
                s.query(name,"DELETE FROM sys_print_template_revision",s.ADMIN,"Published revision is immutable")
                assert s.query(name,"""SELECT count(*) FROM pg_constraint WHERE contype='f'
                    AND conrelid='sys_print_template'::regclass AND confrelid='sys_print_template_revision'::regclass
                    AND cardinality(conkey)=2 AND convalidated""") == "2"
                assert s.query(name,"""SELECT indisunique AND indisvalid AND indpred IS NOT NULL FROM pg_index
                    WHERE indexrelid='uq_sys_print_template_builtin_pointer'::regclass""") == "t"
                assert s.query(name, "SELECT indisvalid FROM pg_index WHERE indexrelid='idx_md_product_upper_code_prefix'::regclass") == "t"
                print("V10 prefix index verified")
                print("V9 restored published revision guard, both composite keys and pointer index verified")


stop_group = dbpt_runtime.stop_group


def wait_backend(child=None, *, command=None, env=None, timeout=900):
    try:
        if command is not None:
            with dbpt_runtime.deferred_signals():
                fds = dbpt_runtime.inherit_owner(env)
                child = subprocess.Popen(command, env=env, cwd=s.ROOT, start_new_session=True, pass_fds=fds)
                dbpt_runtime.event("group", child.pid)
        status = child.wait(timeout=timeout)
        dbpt_runtime.require(status == 0, f"Backend verification failed ({status})")
    finally:
        primary = sys.exc_info()[1]
        if child is not None:
            try:
                with dbpt_runtime.deferred_signals():
                    stop_group(child)
                    dbpt_runtime.event("gone", child.pid)
            except BaseException as error:
                if primary is None:
                    raise
                primary.add_note("Backend cleanup: " + type(error).__name__)


def execution_options(argv, env):
    # The slow paths are only for local A/B comparisons. Never accept an
    # arbitrary class list, shard index or template name from the caller.
    args = list(argv)
    template = "--no-template" not in args
    parallel = "--serial" not in args
    if not template or not parallel:
        import test_filter
        dbpt_runtime.require(not any(k in env for k in test_filter.CI) and "--drill" not in args,
                             "Local suite comparison only")
        for flag in ("--no-template", "--serial"):
            if flag in args:
                args.remove(flag)
    return args, template and args != ["--drill"], parallel and args != ["--drill"]


def prepare_template():
    digest = hashlib.sha256()
    for path in sorted((s.DB / "tenant/migration").glob("*.sql")):
        digest.update(path.name.encode() + b"\0" + hashlib.sha256(path.read_bytes()).digest())
    name = "bld_tenant_template_" + digest.hexdigest()[:32]
    s.query("postgres", f"CREATE DATABASE {name} TEMPLATE template0 ALLOW_CONNECTIONS false", s.MAINT)
    s.query("postgres", f"REVOKE ALL ON DATABASE {name} FROM PUBLIC; ALTER DATABASE {name} ALLOW_CONNECTIONS true", s.MAINT)
    s.migrate(name, s.MAINT, "tenant/migration")
    s.query(name, "REVOKE ALL ON SCHEMA public FROM PUBLIC", s.MAINT)
    s.check("tenant", name)
    dbpt_runtime.require(s.query(name, """SELECT NOT EXISTS (SELECT FROM tenant_runtime_state)
        AND NOT EXISTS (SELECT FROM pg_shdepend d JOIN pg_roles r ON d.refobjid=r.oid
          WHERE d.dbid=(SELECT oid FROM pg_database WHERE datname=current_database())
          AND d.refclassid='pg_authid'::regclass AND r.rolname NOT IN ('postgres','erp_maintenance'))""") == "t",
        "Dirty tenant template")
    s.query(name, "VACUUM (FREEZE, ANALYZE)", s.MAINT)
    # Only its owner can copy it. IS_TEMPLATE would permit unrelated CREATEDB users.
    s.query("postgres", f"ALTER DATABASE {name} ALLOW_CONNECTIONS false", s.MAINT)
    deadline = time.monotonic() + 3
    while s.query("postgres", f"""SELECT NOT datallowconn AND NOT datistemplate
        AND datdba='erp_maintenance'::regrole AND NOT EXISTS
        (SELECT FROM pg_stat_activity WHERE datname='{name}') FROM pg_database WHERE datname='{name}'""") != "t":
        remaining = deadline - time.monotonic()
        dbpt_runtime.require(remaining > 0, "Template still active")
        time.sleep(min(.05, remaining))
    print("Sealed tenant template", name, flush=True)
    return name


def shard_names(run):
    dbpt_runtime.require(run == uuid.UUID(hex=run).hex, "Invalid run")
    return [f"bld_platform_{run}_{index}" for index in (1, 2, 3)]


def audit_platforms(run, parallel):
    audit = (s.ROOT / "scripts/check-default-accounts.sql").read_text(encoding="utf-8")
    guard = "current_database()='erp_platform'"
    dbpt_runtime.require(audit.count(guard) == 1, "Platform audit guard drift")
    for name in ["erp_platform"] + (shard_names(run) if parallel else []):
        # Preserve the exact database identity assertion for each generated name.
        sql = audit.replace(guard, f"current_database()='{name}'")
        s.query(name, sql, "erp_platform_runtime")
        dbpt_runtime.require(s.query(name, "SELECT count(*) FROM sys_account_set "
                                    "WHERE code='FIRST' AND status='READY'") == "1",
                             "FIRST not READY in " + name)
        print("Platform bootstrap and default accounts checked", name, flush=True)


def prepare_shards(run):
    # Clone before any Spring startup. Each platform independently migrates,
    # bootstraps FIRST and recovers jobs. Database-level ACLs are not cloned.
    for name in shard_names(run):
        s.query("postgres", f"CREATE DATABASE {name} TEMPLATE erp_platform ALLOW_CONNECTIONS false", s.MAINT)
        s.query("postgres", f"REVOKE ALL ON DATABASE {name} FROM PUBLIC; "
                f"GRANT CONNECT ON DATABASE {name} TO erp_platform_runtime; "
                f"ALTER DATABASE {name} ALLOW_CONNECTIONS true", s.MAINT)


def verify(work, args, template, parallel):
    cp = work / "classpath"
    target = work / "drill-target" if args == ["--drill"] else backend / "target"
    subprocess.run(["./mvnw", "-o", "-q", "compile", "dependency:build-classpath",
                    f"-Dbld.build.directory={target}", f"-Dmdep.outputFile={cp}"], cwd=backend, check=True)
    s.classpath = str(target / "classes") + os.pathsep + cp.read_text()
    java = s.OPS / "DbptFlyway.java"

    def migrate(db, user, location):
        s.run("java", "-cp", s.classpath, java, db, user, location, PGPASSWORD=s.KEYS[user])

    s.migrate = migrate
    env = dict(os.environ, BLD_DB_URL=os.environ["BLD_DB_URL"],
               BLD_DB_USERNAME="erp_platform_runtime",
               BLD_TENANT_CREDENTIAL_KEY=base64.b64encode(secrets.token_bytes(32)).decode())
    # Always keep test media inside this disposable workspace.
    private = work / 'quality-images'
    private.mkdir(mode=0o700)
    env['BLD_PRIVATE_ROOT'] = str(private)
    env["BLD_DB_PASSWORD"] = s.KEYS["erp_platform_runtime"]
    for letter in "ab":
        env["DBPT_" + letter.upper()] = s.KEYS[s.provision("erp_t_" + letter * 32)]
    if args == ["--drill"]:
        s.run("java","-cp",s.classpath,java,"erp_platform",s.MAINT,"platform/migration",
              PGPASSWORD=s.KEYS[s.MAINT])
        assert s.query("erp_platform", "SELECT count(*) FROM sys_permission_catalog WHERE permission_code LIKE 'master.product.%' AND enabled",s.MAINT)=="4"
        tenant = "erp_t_"+"a"*32
        ids = s.query(tenant,"INSERT INTO tenant_runtime_state(database_id,account_set_id,account_set_code) "
                      "VALUES(gen_random_uuid(),gen_random_uuid(),'A') RETURNING database_id,account_set_id",s.MAINT).split('|')
        s.query("erp_platform",f"INSERT INTO sys_account_set(id,code,name,database_name,database_id,attachment_prefix,"
                               f"redis_key_prefix) VALUES ('{ids[1]}','A','A','{tenant}','{ids[0]}','A','A')",s.MAINT)
        s.query("erp_platform", """INSERT INTO sys_api_token
            (id,name,token_prefix,token_hash,account_set_id,role_code,scopes,created_by,
             last_used_at,last_used_ip,minute_calls,revoked_at,revoked_by,version)
            SELECT gen_random_uuid(),'恢复测试','bld_live_fixture',repeat('a',64),id,'WAREHOUSE',
                '["inventory.stock.view"]',gen_random_uuid(),now(),'127.0.0.1',1,now(),gen_random_uuid(),1
            FROM sys_account_set WHERE code='A'""",s.MAINT)
        assert s.query(tenant,"UPDATE md_product SET catalog_visible=NOT catalog_visible WHERE code='CP-001' RETURNING catalog_visible",s.MAINT)=="f"
        s.query(tenant,"""INSERT INTO prod_routing(code,name,is_template,status,created_by,updated_by)
            VALUES ('GY-033','焊接路线',true,'ENABLED',gen_random_uuid(),gen_random_uuid());
            INSERT INTO prod_routing_step(routing_id,seq,step_name,exec_mode,workshop,next_destination,work_instruction)
            SELECT id,10,'焊接','IN_HOUSE','西厂','送电泳厂','检焊点' FROM prod_routing WHERE code='GY-033';
            INSERT INTO prod_routing_step(routing_id,seq,step_name,exec_mode,vendor_id,next_destination)
            SELECT id,20,'电泳','OUTSOURCE',(SELECT id FROM md_supplier ORDER BY code LIMIT 1),'入库' FROM prod_routing WHERE code='GY-033';
            INSERT INTO prod_product_routing(product_id,routing_id,updated_by)
            SELECT p.id,r.id,r.updated_by FROM md_product p,prod_routing r WHERE p.code IN ('CP-001','PJ-014') AND r.code='GY-033';""",s.MAINT)
        s.query(tenant,"""INSERT INTO export_template(name,language,heading,contact,columns_json,include_price,version)
            VALUES ('DRILL31','en','BLD 30','Contact 30','["name","price","bld"]',true,3);
            INSERT INTO catalog_write_receipt(actor_id,request_id,operation,payload_hash,result)
            VALUES ('00000000-0000-0000-0000-000000000030','00000000-0000-0000-0000-000000000031',
                'DRILL31',decode(repeat('ab',32),'hex'),'{"saved":3}')""",s.MAINT)
        s.query(tenant,"""UPDATE md_product SET drawing_file_name='check.txt',
            drawing_file_data='[{"name":"check.txt","type":"text/plain","size":3,"data":"data:text/plain;base64,YWJj"}]'
            WHERE code='CP-001'""",s.MAINT)
        s.query(tenant,"""INSERT INTO sys_print_template_revision(template_id,revision_no,schema_version,status,published_by,published_at,layout_json)
            SELECT id,1,1,'PUBLISHED','fixture',now(),'{"schemaVersion":1}' FROM sys_print_template LIMIT 1""",s.MAINT)
        s.query(tenant,"""
            INSERT INTO sys_user_workbench_pref(user_id,pinned_entries,visible_sections,version)
                VALUES ('00000000-0000-0000-0000-000000000438','["sales-order-form"]','{"stock":false}',2);
            INSERT INTO sys_user_workbench_pref_request(user_id,request_id,request_digest,version,pinned_entries,visible_sections)
                SELECT user_id,'00000000-0000-4000-8000-000000000438',decode(repeat('ab',32),'hex'),version,
                    pinned_entries,visible_sections FROM sys_user_workbench_pref;
            UPDATE sys_business_params SET default_time_zone='America/New_York' WHERE id=1;
            INSERT INTO sales_order(bill_no,customer_id,bill_date,customer_po_no)
                SELECT 'DRILL27',id,current_date,'PO-27-001' FROM md_customer LIMIT 1;
            INSERT INTO sales_order_line(order_id,line_no,product_id,qty,unit_price,amount,customer_po_no)
                SELECT id,n,(SELECT id FROM md_product LIMIT 1),1,1,1,CASE WHEN n=1 THEN 'PO-A' ELSE 'PO-B' END
                FROM sales_order CROSS JOIN generate_series(1,2) n WHERE bill_no='DRILL27';
            UPDATE md_product_category SET default_is_inventory=false,default_unit_code='PCS',
                default_warehouse_code='CK-001' WHERE code='002';
            INSERT INTO md_product_name(code,name,is_universal) VALUES ('V25-ROUNDTRIP','还原演练专用',false);
            INSERT INTO md_product_name_category SELECT n.id,c.id FROM md_product_name n,md_product_category c
                WHERE n.code='V25-ROUNDTRIP' AND c.code='002';
            """,s.MAINT)
        s.cost_fixture(tenant,s.MAINT)
        s.query(tenant,"""
            INSERT INTO prod_bom(code,product_id) SELECT 'RESTORE296',id FROM md_product LIMIT 1;
            INSERT INTO production_task(bill_no,bom_id,product_id,warehouse_id,qty)
              SELECT 'R296-'||n,b.id,b.product_id,(SELECT id FROM md_warehouse LIMIT 1),n
              FROM prod_bom b CROSS JOIN generate_series(1,2) n WHERE b.code='RESTORE296';
            UPDATE production_task_parent_line SET managed=true WHERE id IN
              (SELECT id FROM production_task WHERE bill_no IN ('R296-1','R296-2'));
            UPDATE production_task_parent_line SET task_id=(SELECT id FROM production_task WHERE bill_no='R296-1'),
              line_no=2 WHERE id=(SELECT id FROM production_task WHERE bill_no='R296-2');
            INSERT INTO production_task_material_snapshot(task_id,line_no,product_id,unit_qty,required_qty,issued_qty)
              SELECT id,1,product_id,1,qty,0 FROM production_task WHERE bill_no IN ('R296-1','R296-2')
            """,s.MAINT)
        s.query(tenant,"""
            INSERT INTO urgent_watch(plan_id,plan_line_id,watcher_user_id,watcher_display_name,watch_state,epoch)
                VALUES(gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),'fixture','READY',2);
            INSERT INTO collab_task(assignee_user_id,assignee_display_name,task_type,intent,summary_code,watch_id,dedup_key)
                SELECT watcher_user_id,'fixture','TODO','READY','READY',id,'fixture' FROM urgent_watch;
            INSERT INTO collab_event(kind,source_type,event_key) VALUES ('WATCH','production_plan_line','fixture')
            """,s.MAINT)
        drawing, file = uuid.uuid4(), uuid.uuid4()
        s.query(tenant, f"""
            INSERT INTO quality_drawing(id,product_id,version) SELECT '{drawing}',id,1 FROM md_product WHERE code='CP-001';
            UPDATE quality_drawing SET status='RENDERING' WHERE id='{drawing}';
            INSERT INTO quality_file(id,drawing_id,version,kind,ordinal,bytes,mime,sha256,width,height)
                VALUES('{file}','{drawing}',1,'PAGE',1,{len(PNG)},'image/png','{hashlib.sha256(PNG).hexdigest()}',1,1);
            UPDATE quality_drawing SET status='PUBLISHED' WHERE id='{drawing}'
            """,s.MAINT)
        for key in (ids[1], ids[0], str(file)):
            private = private / key
            private.mkdir(mode=0o700)
        (private / '1').write_bytes(PNG)
        (private / '1').chmod(0o600)
        attachment = uuid.uuid4()
        s.query(tenant, f"""
            INSERT INTO sales_order_attachment(id,order_id,request_id,file_name,content_type,file_size,storage_key,sha256)
              SELECT '{attachment}',id,gen_random_uuid(),'order.png','image/png',{len(PNG)},'{attachment}.png','{hashlib.sha256(PNG).hexdigest()}'
              FROM sales_order WHERE bill_no='DRILL27';
            INSERT INTO sales_order_attachment_request(order_id,request_id,payload_sha256,file_name,attachment_id,status)
              SELECT order_id,request_id,sha256,file_name,id,'ACTIVE' FROM sales_order_attachment WHERE id='{attachment}';
            INSERT INTO document_print_event(document_type,document_id,request_id,request_digest)
              SELECT 'sales-order',id,gen_random_uuid(),'{PRINT_DIGEST}' FROM sales_order WHERE bill_no='DRILL27'
            """,s.MAINT)
        target = private.parent.parent / 'sales-order-attachments' / f'{attachment}.png'
        target.parent.mkdir(mode=0o700)
        target.write_bytes(PNG)
        target.chmod(0o600)
        shipment = uuid.uuid4()
        shipment_file = uuid.uuid4()
        photo = uuid.uuid4()
        s.query(tenant, f"""
            INSERT INTO shipment_photo_task(id,bill_no,customer_id,is_new_customer,specification)
                SELECT '{shipment}','CH342',id,false,jsonb_build_object('customer',name) FROM md_customer LIMIT 1;
            INSERT INTO shipment_photo_slot(task_id,ordinal,status,revision) VALUES('{shipment}',1,'APPROVED',1);
            INSERT INTO shipment_photo_file(task_id,ordinal,revision,file_id,mime,bytes,sha256,photographer)
                VALUES('{shipment}',1,1,'{shipment_file}','image/png',{len(PNG)},'{hashlib.sha256(PNG).hexdigest()}','capture');
            UPDATE shipment_photo_task SET status='RELEASED',version=2 WHERE id='{shipment}';
            INSERT INTO shipment_photo_receipt(request_id,task_id,version,action,stage,actor,operator_name,reason,fingerprint,result)
                VALUES(gen_random_uuid(),'{shipment}',2,'RELEASE','BEFORE_SHIPMENT',gen_random_uuid(),'reviewer','',repeat('f',64),jsonb_build_object('status','RELEASED'));
            INSERT INTO sales_export_consignee SELECT gen_random_uuid(),id,'NY',jsonb_build_object('name','West'),1 FROM md_customer LIMIT 1;
            INSERT INTO sales_export_doc(id,bill_no,consignee_id,owner_code,bank,status,version)
              SELECT gen_random_uuid(),'CI331',id,'SELF_USD',jsonb_build_object('number','00123'),'LOCKED',1 FROM sales_export_consignee;
            INSERT INTO sales_export_terms(order_id,owner_code,bank,actor) SELECT gen_random_uuid(),owner_code,bank,gen_random_uuid() FROM sales_export_doc;
            BEGIN;
            INSERT INTO sales_export_doc_line SELECT id,1,1,gen_random_uuid(),4 FROM sales_export_doc;
            INSERT INTO sales_export_receipt(request_id,actor,action,payload,result,doc_id,version)
              SELECT gen_random_uuid(),gen_random_uuid(),'lock',jsonb_build_object('qty',4),jsonb_build_object('boxes',2),id,1 FROM sales_export_doc;
            COMMIT;
            INSERT INTO sales_kit VALUES(gen_random_uuid(),'RESTORE330',1,1);
            INSERT INTO sales_kit_revision SELECT id,1,'Control arm','C330',true FROM sales_kit;
            INSERT INTO sales_kit_part SELECT k.id,1,p.id,p.n,CASE WHEN p.n=1 THEN 'purchased' ELSE 'carton' END,
                CASE WHEN p.n=1 THEN 2 ELSE 1 END,'L' FROM sales_kit k
                CROSS JOIN (SELECT id,row_number() OVER(ORDER BY code) n FROM md_product ORDER BY code LIMIT 2) p;
            INSERT INTO sales_kit_offer SELECT kit_id,revision,product_id,(SELECT id FROM md_supplier LIMIT 1),1,3.125,4,true
                FROM sales_kit_part WHERE line_no=1;
            INSERT INTO welding_sop SELECT product_id,1 FROM prod_bom WHERE code='RESTORE296';
            INSERT INTO welding_sop_revision
              SELECT product_id,1,1,gen_random_uuid(),gen_random_uuid(),repeat('a',64),true,id,'restore',
                jsonb_build_object('fixtureCode','F318'),now() FROM prod_bom WHERE code='RESTORE296';
            INSERT INTO welding_sop_version SELECT product_id,1,1,'PUBLISHED' FROM welding_sop;
            INSERT INTO welding_sop_file SELECT '{photo}',product_id,1,'{photo}','image/png',
                {len(PNG)},'{hashlib.sha256(PNG).hexdigest()}' FROM welding_sop;
            INSERT INTO welding_sop_step SELECT product_id,1,1,'W318','check',null,'{photo}' FROM welding_sop
            """,s.MAINT)
        directory = private.parent / str(shipment_file)
        directory.mkdir(mode=0o700)
        (directory / '1').write_bytes(PNG)
        (directory / '1').chmod(0o600)
        directory = private.parent / str(photo)
        directory.mkdir(mode=0o700)
        (directory / '1').write_bytes(PNG)
        (directory / '1').chmod(0o600)
        inspection_sample(tenant, drawing, private.parent)
        transfer_sample(tenant)
        return drill(work)
    for key in ("DBPT_TENANT_TEMPLATE", "DBPT_SHARD_PLATFORM", "DBPT_SHARD_INDEX", "DBPT_CLONE_SUITES", "DBPT_SHARDS"):
        env.pop(key, None)
    if template:
        env["DBPT_TENANT_TEMPLATE"] = prepare_template()
    if parallel:
        prepare_shards(env["DBPT_RUN_ID"])
        env["DBPT_SHARDS"] = str(len(shard_names(env["DBPT_RUN_ID"])) + 1)
    s.query("postgres","CREATE DATABASE outsourcing_baseline OWNER erp_maintenance")
    env.update(BLD_MAINTENANCE_DB_USERNAME=s.MAINT, BLD_MAINTENANCE_DB_PASSWORD=s.KEYS[s.MAINT],
               DBPT_OUTSOURCING_URL=env["BLD_DB_URL"].replace("/erp_platform", "/outsourcing_baseline"),
               BLD_BOOTSTRAP_ADMIN="owner_"+secrets.token_hex(6), BLD_BOOTSTRAP_PASSWORD=secrets.token_urlsafe(32), DBPT_WORK=str(work))
    for name in ("pg_dump", "pg_restore"):
        wrapper = work / name
        wrapper.write_text("#!/bin/sh\nshift 5\nexec docker exec -i -e PGPASSWORD " + s.cid +
                           " " + name + ' -w -h 127.0.0.1 "$@"\n')
        wrapper.chmod(0o700)
    env["PATH"] = str(work) + os.pathsep + env["PATH"]
    with dbpt_runtime.service("redis", env["DBPT_RUN_ID"]) as (redis, port, volume):
        env.update(BLD_REDIS_HOST="127.0.0.1", BLD_REDIS_PORT=port,
                   DBPT_REDIS_ID=redis, DBPT_REDIS_PORT=port, DBPT_REDIS_VOLUME=volume)
        # Stop the whole private Maven process group before dropping its databases.
        # Popen.__exit__ would wait without a bound after a cleanup timeout.
        wait_backend(command=[s.ROOT / "scripts/backend-test.sh", *args], env=env,
                     timeout=900 if parallel else 2400)
        audit_platforms(env["DBPT_RUN_ID"], parallel)


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, signal.default_int_handler)
    with dbpt_runtime.resource_owner():
        import test_filter
        args, template, parallel = execution_options(sys.argv[1:], os.environ)
        selected, _ = test_filter.guard(args, os.environ, drill=True)
        import test_catalog
        parallel = parallel and test_catalog.shardable(selected)
        template = template and (selected is None or bool(test_catalog.CLONABLE.intersection(selected)))
        if not __debug__:
            raise RuntimeError("Assertions required")
        parent.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=parent) as path:
            s.KEYS["erp_platform_runtime"] = secrets.token_hex(32)
            bootstrap = {"BLD_DB_PASSWORD": s.KEYS["erp_platform_runtime"],
                         "BLD_MAINTENANCE_DB_PASSWORD": s.KEYS[s.MAINT]}
            with dbpt_runtime.postgres(s.KEYS[s.ADMIN], bootstrap) as s.cid:
                backups = verify(Path(path), args, template, parallel)
            if args == ["--drill"]:
                restore(backups)

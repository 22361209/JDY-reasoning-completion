"""A199: real PostgreSQL restore, concurrent posting and hostile/corrupt input boundaries.
Requires explicit JDY_BACKUP_TEST_CONTAINER / JDY_BACKUP_TEST_DATABASE / JDY_BACKUP_TEST_USER.
Only reads the supplied database. Creates and removes unique fixture DB/container/volume.
"""
import base64
from contextlib import contextmanager
import importlib.util
import json
import os
from pathlib import Path
import secrets
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from unittest.mock import patch
import uuid

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location('erp_backup', ROOT / 'scripts/erp-backup.py')
backup = importlib.util.module_from_spec(spec)
spec.loader.exec_module(backup)


class BackupRestoreTest(unittest.TestCase):
    def test_complete_restore_and_failure_boundaries(self):
        os.umask(0o077)
        source = backup.Postgres(os.environ['JDY_BACKUP_TEST_CONTAINER'], os.environ['JDY_BACKUP_TEST_DATABASE'],
                                 os.environ['JDY_BACKUP_TEST_USER'])
        source_id = source.identity()
        run = uuid.uuid4().hex[:12]
        database = 'a199_source_' + run
        container = 'jdy-a199-restore-' + run
        volume = 'jdy_a199_restore_' + run
        directory = ROOT / 'verification/a199' / run
        directory.mkdir(parents=True, mode=0o700)
        result = {'ok': False, 'run': run, 'assertions': [], 'cleanup': False}
        source_created = volume_created = container_created = False
        clone = source.other(database)
        pg = backup.Postgres(container, 'postgres', 'a199_operator')

        def check(value, label):
            self.assertTrue(value, label)
            result['assertions'].append(label)

        def docker(*args):
            value = subprocess.run(['docker', *args], stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=120)
            self.assertEqual(value.returncode, 0, 'Docker fixture command failed')
            return value.stdout

        def reseal(path):
            manifest = json.loads((path / 'manifest.json').read_bytes())
            for name in manifest['files']:
                if (path / name).exists():
                    manifest['files'][name] = {'size': (path / name).stat().st_size, 'sha256': backup.file_sha(path / name)}
            (path / 'manifest.json').write_bytes(backup.canonical(manifest))
            (path / 'COMPLETE').write_text(backup.file_sha(path / 'manifest.json') + '\n')

        try:
            source.sql('CREATE DATABASE ' + database + ' TEMPLATE template0;')
            source_created = True
            # Clone only into the unique owned database; original source is read-only throughout.
            with tempfile.TemporaryFile() as stream:
                source.run('pg_dump', '--format=custom', '--no-owner', '--no-acl', stdout=stream)
                stream.seek(0)
                p = subprocess.run(clone.command('pg_restore', '--no-owner', '--no-acl', '--single-transaction'),
                                   stdin=stream, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
                self.assertEqual(p.returncode, 0, 'Fixture source clone failed')
            clone.sql('UPDATE public.sys_account_set SET database_name=' + backup.literal(database) + ';')
            product, bill, line, account = (str(uuid.uuid4()) for _ in range(4))
            tenant = 'tenant_a199_' + run
            drawing = b'%PDF-1.4\nA199 restore proof\n%%EOF\n'
            png = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jV7sAAAAASUVORK5CYII=')
            def file_payload(name, mime, content):
                return backup.literal(json.dumps([{'name': name, 'type': mime, 'size': len(content),
                    'data': 'data:' + mime + ';base64,' + base64.b64encode(content).decode()}]))
            clone.sql(f"""BEGIN;
                INSERT INTO public.sys_account_set(id,code,name,database_name,schema_name)
                  VALUES ('{account}','A199-{run}','A199 独立恢复账套','{database}','{tenant}');
                SELECT public.jdy_sync_tenant_schema('{tenant}',true);
                INSERT INTO public.md_product(id,code,name,unit,unit_id,product_category_id,audit_status,
                    drawing_file_name,drawing_file_data,image_file_names,image_file_data)
                  SELECT '{product}','A199-{run}','A199 备份物料','PCS',u.id,c.id,'AUDITED',
                    '../../drawing.pdf',{file_payload('../../drawing.pdf','application/pdf',drawing)},
                    'image.png',{file_payload('image.png','image/png',png)}
                  FROM public.md_unit u CROSS JOIN public.md_product_category c ORDER BY u.code,c.code LIMIT 1;
                INSERT INTO {tenant}.md_unit SELECT * FROM public.md_unit;
                INSERT INTO {tenant}.md_product_category SELECT * FROM public.md_product_category;
                INSERT INTO {tenant}.md_product SELECT * FROM public.md_product WHERE id='{product}';
                COMMIT;""")
            warehouse = clone.sql('SELECT id FROM public.md_warehouse ORDER BY code LIMIT 1;')
            clone.sql(f"""BEGIN;
                INSERT INTO public.other_stock_in(id,bill_no,bill_date,status) VALUES ('{bill}','A199-{run}-1',current_date,'AUDITED');
                INSERT INTO public.other_stock_in_line(id,bill_id,line_no,product_id,warehouse_id,qty)
                  VALUES ('{line}','{bill}',1,'{product}','{warehouse}',10);
                INSERT INTO public.inv_stock_balance(product_id,warehouse_id,qty_on_hand,qty_available) VALUES ('{product}','{warehouse}',10,10);
                INSERT INTO public.inv_stock_txn(txn_type,product_id,warehouse_id,qty_delta,source_bill_type,source_bill_id,source_bill_line_id)
                  VALUES ('OTHER_STOCK_IN','{product}','{warehouse}',10,'OTHER_STOCK_IN','{bill}','{line}'); COMMIT;""")
            # Capture a snapshot, then commit a real linked document/line/balance/ledger transaction while it remains open.
            ordinary_snapshot = clone.snapshot
            committed = []
            @contextmanager
            def concurrent_snapshot():
                with ordinary_snapshot() as (token, query):
                    def wrapped(statement):
                        value = query(statement)
                        if 'FROM "public"."inv_stock_balance" t' in statement and not committed:
                            failures = []
                            def writer():
                                try:
                                    second_bill, second_line = str(uuid.uuid4()), str(uuid.uuid4())
                                    clone.sql(f"""BEGIN;
                                      INSERT INTO public.other_stock_in(id,bill_no,bill_date,status) VALUES ('{second_bill}','A199-{run}-2',current_date,'AUDITED');
                                      INSERT INTO public.other_stock_in_line(id,bill_id,line_no,product_id,warehouse_id,qty)
                                        VALUES ('{second_line}','{second_bill}',1,'{product}','{warehouse}',3);
                                      UPDATE public.inv_stock_balance SET qty_on_hand=13,qty_available=13,version=version+1 WHERE product_id='{product}';
                                      INSERT INTO public.inv_stock_txn(txn_type,product_id,warehouse_id,qty_delta,source_bill_type,source_bill_id,source_bill_line_id)
                                        VALUES ('OTHER_STOCK_IN','{product}','{warehouse}',3,'OTHER_STOCK_IN','{second_bill}','{second_line}'); COMMIT;""")
                                    committed.append(True)
                                except Exception as error:
                                    failures.append(error)
                            thread = threading.Thread(target=writer)
                            thread.start()
                            thread.join(timeout=30)
                            self.assertFalse(thread.is_alive(), 'Writer must finish during the backup snapshot')
                            if failures:
                                raise failures[0]
                        return value
                    yield token, wrapped
            with patch.object(clone, 'snapshot', concurrent_snapshot):
                value = backup.backup(clone, directory)
            result['backup'] = value
            completed = Path(value['directory'])
            check(committed == [True], 'concurrent linked posting committed during the exported snapshot')
            check(clone.sql(f"SELECT qty_on_hand=13 FROM public.inv_stock_balance WHERE product_id='{product}'") == 't', 'source includes post-snapshot quantity 13')
            manifest = backup.verify(completed)
            check(len(manifest['inventory']['accountSets']) >= 2, 'manifest records platform and multiple tenant account sets')
            check(value['attachments'] >= 4, 'PDF and PNG attachments archived in both public and tenant schemas')
            check(not (directory / 'drawing.pdf').exists(), 'untrusted attachment filename never becomes a filesystem path')
            check((completed / ('attachments/' + backup.sha(drawing))).read_bytes() == drawing, 'archived PDF bytes match original')
            check((completed / ('attachments/' + backup.sha(png))).read_bytes() == png, 'archived PNG bytes match original')
            with self.assertRaisesRegex(backup.BackupError, 'different PostgreSQL'):
                backup.restore(source, completed, database)
            check(True, 'restore to source instance refused before writes')
            with self.assertRaisesRegex(backup.BackupError, 'preserve the source database name'):
                backup.restore(source, completed, 'wrong_route')
            check(True, 'changed database name rejected to preserve tenant routing')
            docker('volume', 'create', volume)
            volume_created = True
            env_file = directory / 'target.env'
            backup.write_private(env_file, ('POSTGRES_USER=a199_operator\nPOSTGRES_DB=postgres\nPOSTGRES_PASSWORD=' + secrets.token_urlsafe(32) + '\n').encode())
            docker('run', '-d', '--name', container, '--env-file', str(env_file), '--mount',
                   f'type=volume,source={volume},target=/var/lib/postgresql/data', 'postgres:16')
            container_created = True
            for _ in range(60):
                probe = subprocess.run(['docker','exec',container,'pg_isready','-U','a199_operator','-d','postgres'],
                                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                if probe.returncode == 0:
                    break
                time.sleep(.5)
            check(pg.identity()['systemIdentifier'] != source_id['systemIdentifier'], 'target PostgreSQL has an independent system identifier and new volume')
            value = backup.restore(pg, completed, database)
            result['restore'] = value
            restored = pg.other(database)
            check(value['tables'] == len(manifest['inventory']['tables']), 'every table digest and migration entry matches after fresh database restore')
            check(restored.sql(f"SELECT (SELECT qty_on_hand FROM public.inv_stock_balance WHERE product_id='{product}')=10 AND "
                    f"(SELECT sum(qty) FROM public.other_stock_in_line WHERE product_id='{product}')=10 AND "
                    f"(SELECT sum(qty_delta) FROM public.inv_stock_txn WHERE product_id='{product}')=10;") == 't',
                  'restored document, balance and ledger all reflect snapshot quantity 10')
            check(restored.sql(f"SELECT count(*) FROM public.inv_stock_txn t JOIN public.other_stock_in h ON h.id=t.source_bill_id "
                  f"JOIN public.other_stock_in_line l ON l.id=t.source_bill_line_id AND l.bill_id=h.id WHERE t.product_id='{product}';") == '1',
                  'restored ledger retains exact header and source-line links')
            check(restored.sql(f"SELECT p.drawing_file_data=t.drawing_file_data AND p.image_file_data=t.image_file_data "
                  f"FROM public.md_product p JOIN {tenant}.md_product t ON t.id=p.id WHERE p.id='{product}';") == 't',
                  'restored attachment fields and tenant product association remain intact')
            check(restored.sql("SELECT count(*) FROM public.sys_user WHERE password_hash LIKE '{pbkdf2-sha256-v1}%'") != '0',
                  'platform password hashes remain available without saving Redis sessions')
            with self.assertRaisesRegex(backup.BackupError, 'already exists'):
                backup.restore(pg, completed, database)
            check(True, 'existing target database is never overwritten')
            pg.sql('DROP DATABASE ' + database + ';')  # Own fixture target, to exercise failed restore cleanup below.
            for scenario in ['missing', 'corrupt', 'manifest', 'format', 'application', 'migration', 'symlink', 'failed_restore', 'mismatched_rows']:
                faulty = directory / ('fault-' + scenario)
                shutil.copytree(completed, faulty)
                if scenario == 'missing':
                    (faulty / ('attachments/' + backup.sha(png))).unlink()
                elif scenario == 'corrupt':
                    with (faulty / 'database.dump').open('ab') as output: output.write(b'broken')
                elif scenario == 'manifest':
                    with (faulty / 'manifest.json').open('ab') as output: output.write(b'broken')
                elif scenario in ('format','application','migration','mismatched_rows'):
                    data = json.loads((faulty / 'manifest.json').read_bytes())
                    if scenario == 'format': data['format'] = 'future'
                    elif scenario == 'application': data['applicationFingerprint'] = 'wrong'
                    elif scenario == 'migration': data['inventory']['migrations'].pop()
                    else: data['inventory']['tables'][0]['rows'] += 1
                    (faulty / 'manifest.json').write_bytes(backup.canonical(data))
                    reseal(faulty)
                elif scenario == 'symlink':
                    item = faulty / ('attachments/' + backup.sha(png))
                    item.unlink()
                    item.symlink_to(completed / ('attachments/' + backup.sha(png)))
                elif scenario == 'failed_restore':
                    (faulty / 'database.dump').write_bytes(b'PGDMPbroken')
                    reseal(faulty)
                with self.assertRaises(backup.BackupError):
                    backup.restore(pg, faulty, database)
                check(pg.sql("SELECT count(*) FROM pg_database WHERE datname LIKE 'jdy_restore_%' OR datname=" + backup.literal(database)) == '0',
                      scenario + ': refused without leaving an accepted or partial target')
                shutil.rmtree(faulty)
            # Malformed source attachments must fail atomically before publishing any new backup directory.
            clone.sql(f"UPDATE public.md_product SET image_file_data='broken' WHERE id='{product}';")
            before = {p.name for p in directory.iterdir()}
            with self.assertRaises(backup.BackupError):
                backup.backup(clone, directory)
            check({p.name for p in directory.iterdir()} == before, 'malformed source attachment leaves no completed or partial backup')
            result['ok'] = True
        finally:
            if source_created:
                source.sql('DROP DATABASE ' + database + ' WITH (FORCE);')
            if container_created:
                docker('rm', '-f', container)
            if volume_created:
                docker('volume', 'rm', volume)
            result['cleanup'] = source.sql('SELECT count(*) FROM pg_database WHERE datname=' + backup.literal(database)) == '0'
            (directory / 'result.json').write_bytes(backup.canonical(result))
            (ROOT / 'verification/a199/restore-latest.json').write_bytes(backup.canonical(result))
            print(json.dumps({'ok': result['ok'], 'assertions': len(result['assertions']), 'cleanup': result['cleanup'], 'run': run}))


if __name__ == '__main__':
    unittest.main()

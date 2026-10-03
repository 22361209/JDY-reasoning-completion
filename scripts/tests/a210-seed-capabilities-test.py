"""A210-R1 safety contracts. Temporary files only; real SQL is exercised separately."""
import copy
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import stat
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.dont_write_bytecode = True
SOURCE = Path(__file__).resolve().parents[1] / 'prepare-isolated-capability-fixtures.py'
SPEC = importlib.util.spec_from_file_location('a210_seed', SOURCE)
m = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(m)
RUN_ID = 'a' * 32
OP_ID = 'b' * 32


def binding():
    return {'workspace': str(m.WORKSPACE), 'runId': RUN_ID,
            'docker': {'daemonId': '11111111-1111-4111-8111-111111111111', 'socket': [1, 2],
                       'executable': [1, 3, 40, 'c' * 64]},
            'postgres': {'id': 'd' * 64, 'imageId': 'sha256:' + 'e' * 64, 'startedAt': '2026-10-03T00:00:00Z',
                         'volumeName': 'jdy-a207-' + RUN_ID + '-postgres', 'volumeSha256': 'f' * 64},
            'runtimeChecksum': '0' * 64}


def snapshot():
    rows = []
    for code, name, spec, ident in [('CP-001', '控制臂总成', '左前 / 黑色', '1'), ('PJ-014', '衬套', '65mm / 加强', '2')]:
        rows.append({'id': ident * 8 + '-1111-4111-8111-' + ident * 12, 'code': code, 'name': name, 'spec': spec,
                     'enabled': True, 'audit_status': 'AUDITED', 'is_sale': False, 'is_purchase': False,
                     'is_inventory': True, 'is_produce': False, 'is_subcontract': False,
                     'version': '7', 'updated_at': '2026-10-02T08:00:00+00:00',
                     'default_sale_price': '999999999999.123456', 'remark': "seed ' $() \\ literal"})
    return {'database': {'name': 'jdy_erp', 'user': 'jdy', 'schema': 'public'},
            'account': {'id': '00000000-0000-0000-0000-000000000001', 'code': 'BLD-TEST', 'database_name': 'jdy_erp',
                        'schema_name': 'public', 'enabled': True, 'initialized': True},
            'rows': rows, 'protected': {k: {'rowCount': 1, 'sha256': 'a' * 64} for k in
                                      ['otherProducts', 'inv_stock_balance', 'inv_stock_txn', 'flyway_schema_history', 'catalog']},
            'productSafety': {'relkind': 'r', 'rls': False, 'forceRls': False, 'userTriggers': 0, 'rules': 0, 'parents': 0, 'children': 0}}


def plan():
    return m.build_plan(binding(), snapshot(), OP_ID)


class SeedIdentityContracts(unittest.TestCase):
    def test_only_five_authorized_bits_change_and_input_is_not_mutated(self):
        before = snapshot(); original = copy.deepcopy(before)
        after = m.expected_after(before['rows'])
        changes = [(a['code'], key) for a, b in zip(after, before['rows']) for key in a if a[key] != b[key]]
        self.assertEqual(set(changes), {('CP-001', 'is_sale'), ('CP-001', 'is_purchase'), ('CP-001', 'is_produce'),
                                       ('PJ-014', 'is_sale'), ('PJ-014', 'is_purchase')})
        self.assertEqual(before, original)
        self.assertEqual(after[0]['default_sale_price'], '999999999999.123456')
        self.assertEqual(after[0]['version'], '7')
        self.assertFalse(after[1]['is_produce'])

    def test_wrong_database_tenant_seed_identity_and_safety_are_rejected(self):
        changes = [('database', 'name', 'production'), ('database', 'user', 'postgres'),
                   ('database', 'schema', 'tenant_foreign'), ('account', 'code', 'OTHER'),
                   ('account', 'initialized', False), ('account', 'schema_name', 'tenant_foreign'),
                   ('productSafety', 'rls', True), ('productSafety', 'userTriggers', 1),
                   ('productSafety', 'rules', 1), ('productSafety', 'children', 1)]
        for section, key, value in changes:
            with self.subTest(section=section, key=key):
                s = snapshot(); s[section][key] = value
                with self.assertRaises(m.Refused): m.validate_snapshot(s)
        for key, value in [('name', 'other'), ('spec', 'other'), ('is_inventory', False), ('audit_status', 'DRAFT'),
                           ('is_subcontract', True), ('id', 'not-a-uuid')]:
            with self.subTest(rowKey=key):
                s = snapshot(); s['rows'][0][key] = value
                with self.assertRaises(m.Refused): m.validate_snapshot(s)

    def test_missing_duplicate_and_reordered_rows_are_rejected(self):
        for transform in [lambda r: r[:1], lambda r: [r[0], r[0]], lambda r: list(reversed(r))]:
            with self.subTest(transform=transform):
                s = snapshot(); s['rows'] = transform(s['rows'])
                with self.assertRaises(m.Refused): m.validate_snapshot(s)

    def test_classification_requires_whole_before_or_whole_after(self):
        p = plan()
        self.assertEqual(m.classify_snapshot(p, p['before']), 'before')
        self.assertEqual(m.classify_snapshot(p, p['expectedAfter']), 'after')
        for mutate in [lambda s: s['rows'][0].update(is_sale=True), lambda s: s['rows'][0].update(version='8'),
                       lambda s: s['protected']['inv_stock_balance'].update(sha256='b'*64),
                       lambda s: s['rows'].pop()]:
            s = copy.deepcopy(p['before']); mutate(s)
            with self.assertRaises(m.Refused): m.classify_snapshot(p, s)

    def test_expected_after_cannot_be_rewritten_even_with_recomputed_checksum(self):
        p = plan(); p['expectedAfter']['rows'][0]['remark'] = 'unauthorized'
        unsigned = {k:v for k,v in p.items() if k != 'planSha256'}
        p['planSha256'] = hashlib.sha256(json.dumps(unsigned,sort_keys=True,separators=(',',':'),ensure_ascii=False).encode()).hexdigest()
        with self.assertRaises(m.Refused): m.validate_plan(p, RUN_ID)

    def test_wrong_run_and_tampered_binding_are_rejected(self):
        with self.assertRaises(m.Refused): m.validate_plan(plan(), 'f' * 32)
        for field in ['runId', 'workspace', 'runtimeChecksum']:
            p = plan(); p['binding'][field] = 'wrong'
            with self.subTest(field=field), self.assertRaises(m.Refused): m.validate_plan(p, RUN_ID)

    def test_plan_is_deterministic_and_snapshot_valid(self):
        p = plan(); m.validate_snapshot(snapshot()); m.validate_plan(p, RUN_ID)
        self.assertEqual(p, plan())


class PrivateJournalContracts(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(); self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name).resolve(); self.root.chmod(0o700)
        self.path = self.root / 'plan.json'

    def test_exclusive_private_journal_never_overwrites_before(self):
        m.write_private_json_exclusive(self.path, {'before': 1})
        self.assertEqual(stat.S_IMODE(self.path.stat().st_mode), 0o600)
        self.assertEqual(m.read_private_json(self.path), {'before': 1})
        with self.assertRaises((m.Refused, FileExistsError)): m.write_private_json_exclusive(self.path, {'before': 2})
        self.assertEqual(m.read_private_json(self.path), {'before': 1})

    def test_symlink_hardlink_and_public_file_rejected(self):
        actual = self.root / 'actual.json'; m.write_private_json_exclusive(actual, {'value': 1})
        self.path.symlink_to(actual)
        with self.assertRaises((m.Refused, OSError)): m.read_private_json(self.path)
        self.path.unlink(); os.link(actual, self.path)
        with self.assertRaises(m.Refused): m.read_private_json(self.path)
        self.path.unlink(); actual.chmod(0o644)
        with self.assertRaises(m.Refused): m.read_private_json(actual)

    def test_unsafe_parent_and_symlink_parent_rejected(self):
        nested = self.root / 'nested'; nested.mkdir(mode=0o777); nested.chmod(0o777)
        with self.assertRaises((m.Refused, OSError)): m.write_private_json_exclusive(nested/'plan.json', {})
        nested.chmod(0o700)
        link = self.root / 'link'; link.symlink_to(nested, target_is_directory=True)
        with self.assertRaises((m.Refused, OSError)): m.write_private_json_exclusive(link/'plan.json', {})

    def test_unknown_owner_uid_rejected(self):
        m.write_private_json_exclusive(self.path, {})
        with patch.object(m.os, 'getuid', return_value=os.getuid()+1):
            with self.assertRaises(m.Refused): m.read_private_json(self.path)


class AtomicSuiteClaimContracts(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(); self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name).resolve(); self.root.chmod(0o700)
        self.target = self.root / 'jdy-erp-regression-suite.lock'

    def claim(self, ident=OP_ID):
        return m.SuiteClaim(ident, tmp_root=self.root)

    def test_real_exclusive_rename_rejects_existing_empty_directory(self):
        self.target.mkdir(mode=0o700); before = self.target.stat().st_ino
        with self.assertRaises((m.Refused, FileExistsError)): self.claim().acquire()
        self.assertEqual(self.target.stat().st_ino, before)
        self.assertEqual(list(self.target.iterdir()), [])

    def test_existing_nonempty_and_symlink_targets_are_not_replaced(self):
        self.target.mkdir(mode=0o700); owner = self.target / 'owner.json'; owner.write_text('unknown owner')
        with self.assertRaises((m.Refused, OSError)): self.claim().acquire()
        self.assertEqual(owner.read_text(), 'unknown owner')
        owner.unlink(); self.target.rmdir()
        other = self.root / 'other'; other.mkdir(mode=0o700); self.target.symlink_to(other, target_is_directory=True)
        with self.assertRaises((m.Refused, OSError)): self.claim().acquire()
        self.assertTrue(self.target.is_symlink()); self.assertTrue(other.is_dir())

    def test_release_removes_only_owned_nonempty_claim(self):
        c = self.claim(); c.acquire()
        self.assertTrue((self.target / 'owner.json').is_file())
        self.assertEqual(stat.S_IMODE(self.target.stat().st_mode), 0o700)
        owner = m.read_private_json(self.target / 'owner.json')
        self.assertNotIn('parentProcessFingerprint', owner)
        with self.assertRaises((m.Refused, FileExistsError)): self.claim('c' * 32).acquire()
        c.release(); self.assertFalse(self.target.exists())

    def test_modified_owner_cannot_release_or_remove_claim(self):
        c = self.claim(); c.acquire()
        p = self.target / 'owner.json'; owner = m.read_private_json(p)
        owner['nonce'] = 'foreign-owner'; p.write_text(json.dumps(owner))
        with self.assertRaises(m.Refused): c.release()
        self.assertTrue(self.target.is_dir()); self.assertEqual(json.loads(p.read_text())['nonce'], 'foreign-owner')

    def test_replaced_inode_cannot_release_foreign_claim(self):
        c = self.claim(); c.acquire(); moved = self.root / 'original-claim'
        self.target.rename(moved); self.target.mkdir(mode=0o700)
        m.write_private_json_exclusive(self.target / 'owner.json', m.read_private_json(moved / 'owner.json'))
        with self.assertRaises(m.Refused): c.release()
        self.assertTrue(moved.exists()); self.assertTrue(self.target.exists())

    def test_two_simultaneous_claims_have_exactly_one_owner(self):
        from concurrent.futures import ThreadPoolExecutor
        from threading import Barrier
        barrier = Barrier(2); candidates = [self.claim('c' * 32), self.claim('d' * 32)]
        def attempt(c):
            barrier.wait()
            try: c.acquire(); return True
            except (m.Refused, FileExistsError): return False
        with ThreadPoolExecutor(max_workers=2) as pool:
            winners = list(pool.map(attempt, candidates))
        self.assertEqual(sum(winners), 1)
        candidates[winners.index(True)].release(); self.assertFalse(self.target.exists())


class CliStateMachineContracts(unittest.TestCase):
    def setUp(self):
        import types
        from contextlib import ExitStack
        self.temp = tempfile.TemporaryDirectory(); self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name).resolve(); self.root.chmod(0o700)
        for relative in ['scripts', 'verification', 'verification/a207', 'verification/a210-r1', 'tmp']:
            (self.root / relative).mkdir(mode=0o700)
        stack = ExitStack(); self.addCleanup(stack.close)
        for key, value in [('WORKSPACE', self.root), ('PRIVATE_ROOT', self.root/'verification/a210-r1'),
                           ('__file__', str(self.root/'scripts/prepare-isolated-capability-fixtures.py'))]:
            stack.enter_context(patch.object(m, key, value))
        b = binding(); volume_snapshot = {'name': b['postgres']['volumeName'], 'labels': {'owner': 'test'}}
        self.runtime_state = {'workspace': str(self.root), 'runId': RUN_ID, 'docker': b['docker'],
                              'checksum': b['runtimeChecksum'], 'containers': {'postgres': {
                                  k:v for k,v in b['postgres'].items() if k in ['id', 'imageId', 'startedAt']}},
                              'volumes': {'postgres': {'name': b['postgres']['volumeName'], 'snapshot': volume_snapshot}}}
        state = self.runtime_state
        class FakeRuntime:
            def __init__(self, root, docker):
                self.directory = root / 'verification/a207'; self.state = state
            def verify(self): return {'verified': True}
        self.module = types.SimpleNamespace(Runtime=FakeRuntime, Docker=lambda: object())
        self.calls = []; self.current = snapshot(); self.claims = []
        self.target = self.root / 'tmp/jdy-erp-regression-suite.lock'

    def claim(self, operation):
        c = m.SuiteClaim(operation, tmp_root=self.root/'tmp'); self.claims.append(c); return c

    def call(self, action='plan', journal=None, fault=None, executor=None, expected=RUN_ID):
        return m.run(action, expected, journal, fault, runtime_module=self.module,
                     sql_runner=executor or self.execute, suite_factory=self.claim)

    def execute(self, bind, sql):
        self.calls.append(sql)
        if 'DO $a210_seed$' not in sql: return json.dumps(self.current)
        p = m.read_private_json(self.plan_path)
        rollback = 'ROLLBACK;' in sql
        changed = 0 if self.current == p['expectedAfter'] or rollback else 2
        self.current = copy.deepcopy(p['before'] if rollback else p['expectedAfter'])
        return json.dumps({'kind': 'A210-R1-receipt', 'operationId': p['operationId'],
                           'planSha256': p['planSha256'], 'status': 'rolled-back' if rollback else 'committed',
                           'rowsWritten': changed, 'snapshot': self.current})

    def make_plan(self):
        result = self.call(); self.plan_path = Path(result['journal']); return result

    def test_plan_only_reads_then_apply_repeats_with_zero_changes(self):
        p = self.make_plan(); self.assertEqual(p['wouldChangeRows'], 2)
        self.assertFalse(any('DO $a210_seed$' in sql for sql in self.calls)); self.assertFalse(self.target.exists())
        first = self.call('apply', self.plan_path); second = self.call('apply', self.plan_path)
        self.assertEqual((first['rowsWritten'], second['rowsWritten']), (2, 0))
        self.assertEqual(self.call('verify', self.plan_path)['state'], 'after')
        self.assertFalse(self.target.exists())

    def test_controlled_before_commit_rolls_back_and_after_commit_can_verify(self):
        self.make_plan(); before = copy.deepcopy(self.current)
        result = self.call('apply', self.plan_path, 'before-commit')
        self.assertEqual(result['status'], 'rolled-back'); self.assertEqual(self.current, before)
        self.assertEqual(self.call('verify', self.plan_path)['state'], 'before')
        with self.assertRaises(m.SyntheticFailure): self.call('apply', self.plan_path, 'after-commit')
        self.assertFalse(self.target.exists())
        self.assertEqual(self.call('verify', self.plan_path)['state'], 'after')

    def test_unknown_dispatch_retains_claim_and_prevents_any_followup_sql(self):
        self.make_plan()
        def interrupted(bind, sql):
            self.calls.append(sql)
            raise KeyboardInterrupt('simulated unknown Docker terminal state')
        with self.assertRaises(m.CommitUnknown): self.call('apply', self.plan_path, executor=interrupted)
        self.assertTrue(self.target.exists()); self.assertTrue(self.claims[-1].keep)
        before_calls = len(self.calls)
        with self.assertRaises((m.Refused, OSError)): self.call('verify', self.plan_path)
        self.assertEqual(len(self.calls), before_calls)
        self.assertTrue(list(self.plan_path.parent.glob('unknown-*.json')))

    def test_missing_receipt_keeps_claim_even_if_database_looks_unchanged(self):
        self.make_plan()
        with self.assertRaises(m.CommitUnknown): self.call('apply', self.plan_path, executor=lambda bind,sql: '{}')
        self.assertTrue(self.target.exists()); self.assertEqual(self.current, snapshot())

    def test_wrong_expected_run_and_changed_runtime_do_not_dispatch(self):
        self.make_plan(); before_calls = len(self.calls)
        with self.assertRaises(m.Refused): self.call('apply', self.plan_path, expected='f'*32)
        self.assertEqual(len(self.calls), before_calls)
        self.runtime_state['containers']['postgres']['id'] = 'e'*64
        with self.assertRaises(m.Refused): self.call('apply', self.plan_path)
        self.assertEqual(len(self.calls), before_calls); self.assertFalse(self.target.exists())

    def test_receipt_for_other_operation_retains_claim(self):
        self.make_plan()
        def forged(bind, sql):
            r = json.loads(self.execute(bind,sql)); r['operationId'] = 'f'*32; return json.dumps(r)
        with self.assertRaises(m.CommitUnknown): self.call('apply', self.plan_path, executor=forged)
        self.assertTrue(self.target.exists())

    def test_postcommit_drift_stays_blocked_even_if_claim_was_manually_moved(self):
        self.make_plan(); committed = False
        def drifting(bind, sql):
            nonlocal committed
            result = self.execute(bind, sql)
            if 'DO $a210_seed$' in sql:
                committed = True; self.current['rows'][0]['version'] = '99'
            return result
        with self.assertRaises(m.CommitUnknown): self.call('apply', self.plan_path, executor=drifting)
        self.assertTrue(committed); self.assertTrue(list(self.plan_path.parent.glob('receipt-*.json')))
        self.target.rename(self.root/'held-unknown-claim')
        count = len(self.calls)
        with self.assertRaises(m.Refused): self.call('verify', self.plan_path)
        self.assertEqual(len(self.calls), count)

    def test_pure_observation_failure_releases_claim_without_dispatching_writes(self):
        def timeout(bind, sql):
            self.assertNotIn('DO $a210_seed$', sql)
            raise m.CommitUnknown('simulated readonly transport timeout')
        with self.assertRaises(m.Refused) as failure: self.call(executor=timeout)
        self.assertNotIsInstance(failure.exception, m.CommitUnknown)
        self.assertFalse(self.target.exists())
        self.make_plan()
        with self.assertRaises(m.Refused): self.call('verify', self.plan_path, executor=lambda bind, sql: 'invalid json')
        self.assertFalse(self.target.exists()); self.assertEqual(self.current, snapshot())

    def test_normal_sql_error_keeps_private_diagnostic_and_unknown_claim(self):
        self.make_plan()
        def failed(bind, sql):
            raise m.SqlExecutionFailure(3, '', 'ERROR: synthetic SQL error\n')
        with self.assertRaises(m.CommitUnknown): self.call('apply', self.plan_path, executor=failed)
        diagnostic = list(self.plan_path.parent.glob('diagnostic-*.json'))
        self.assertEqual(len(diagnostic), 1)
        self.assertEqual(m.read_private_json(diagnostic[0])['dockerExitCode'], 3)
        self.assertTrue(self.target.exists()); self.assertTrue(list(self.plan_path.parent.glob('unknown-*.json')))


if __name__ == '__main__': unittest.main(verbosity=2)

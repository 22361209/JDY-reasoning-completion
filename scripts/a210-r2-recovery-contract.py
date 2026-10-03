#!/usr/bin/env python3
"""Offline contracts for the single A119 incident; temporary journals only."""
import base64
import copy
import importlib.util
import json
from pathlib import Path
import re
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

sys.dont_write_bytecode = True
SOURCE = Path(__file__).resolve().with_name('recover-a119-1fcde682395db2d2.py')
SPEC = importlib.util.spec_from_file_location('a210_r2_recovery', SOURCE)
m = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(m)
OPERATION = 'b' * 32
ATTEMPT = 'c' * 32
DEPENDENCIES = {
    'deleteSideEffects', 'unsafeRegistryForeignKeys', 'defaults', 'scopes', 'backups',
    'audit', 'actorUser', 'actorRoles', 'actorGrants', 'actorScopes', 'suiteUnsafe',
    'tenantAudit', 'externalFK', 'externalView'
}
PROTECTED = {'otherAccounts', 'otherGrants', 'admin', 'actorRows'}


def binding():
    return {'workspace': str(m.WORKSPACE), 'runId': m.RUN,
            'docker': {'daemonId': '11111111-1111-4111-8111-111111111111',
                       'socket': [1, 2], 'executable': [1, 3, 40, 'c' * 64]},
            'postgres': {'id': 'd' * 64, 'imageId': 'sha256:' + 'e' * 64,
                         'startedAt': '2026-10-03T00:00:00Z',
                         'volumeName': 'jdy-a207-' + m.RUN + '-postgres',
                         'volumeSha256': 'f' * 64}, 'runtimeChecksum': '0' * 64}


def snapshot():
    before, _, _ = m.evidence()
    state = copy.deepcopy(before['state'])
    state['grants'] = [grant for grant in state['grants'] if grant['id'] == m.ADMIN_GRANT]
    return {'account': copy.deepcopy(before['account']), 'schemaCount': 1,
            'accountAliasCount': 1, 'grantCount': 1, 'state': state,
            'protected': {name: 'a' * 64 for name in PROTECTED},
            'dependencies': {name: 0 for name in DEPENDENCIES}}


def plan():
    return m.build_plan(binding(), snapshot(), OPERATION)


def admin_proof():
    return {'ok': True, 'actorRedisCount': 0,
            'normalizedDatabase': copy.deepcopy(m.evidence()[2]['preflight']['sharedAdminSessionInvariant']['database'])}


def receipt(p, rollback=False):
    return {'kind': 'A210-R2-receipt', 'operationId': p['operationId'],
            'planSha256': p['planSha256'], 'status': 'rolled-back' if rollback else 'committed',
            'snapshot': copy.deepcopy(p['before'] if rollback else p['expectedAfter'])}


class OfflineContract(unittest.TestCase):
    def setUp(self):
        # Any missing mock must stop the contract before process/runtime access.
        for target, name in [(m.subprocess, 'run'), (m.subprocess, 'Popen'),
                             (m.safety, 'sql_execute'), (m.safety, 'load_runtime_module'),
                             (m, 'admin_observer'), (m, 'SuiteClaim')]:
            blocker = patch.object(target, name, side_effect=AssertionError('Offline contract attempted external access'))
            blocker.start()
            self.addCleanup(blocker.stop)


class IncidentAndSnapshotContracts(OfflineContract):
    def test_fixed_incident_checksums_and_ownership_are_bound(self):
        before, ownership, full = m.evidence()
        self.assertEqual(m.ACCOUNT_ID, '80b88213-5830-4ca5-9cd9-65fbc6d369dc')
        self.assertEqual(m.SCHEMA, 'tenant_a119_1fcde682395db2d2_fault')
        self.assertEqual(before['runId'], '1fcde682395db2d2')
        self.assertEqual(ownership['actorId'], before['actorId'])
        self.assertEqual(full['runId'], 'bbe71e3f28c54eb0869dcddf0d788f63')
        self.assertEqual(len(before['state']['tables']), 92)
        self.assertEqual(len(before['state']['data']), 91)
        self.assertEqual(set(m.EVIDENCE), {
            'verification/a119-1fcde682395db2d2_fault-before-cleanup.json',
            'verification/a119-1fcde682395db2d2_fault-ownership.json',
            'docs/验收报告/assets/A210-full-checkpoint/full-01-runner.json'})
        changed = dict(m.EVIDENCE)
        changed[next(iter(changed))] = '0' * 64
        with patch.object(m, 'EVIDENCE', changed), self.assertRaises(m.Refused):
            m.evidence()

    def test_only_exact_remaining_admin_grant_is_accepted(self):
        current = snapshot()
        self.assertEqual([g['id'] for g in current['state']['grants']], [m.ADMIN_GRANT])
        m.validate_before(current)
        original = copy.deepcopy(current)
        p = m.build_plan(binding(), current, OPERATION)
        self.assertEqual(current, original)
        self.assertEqual(p['expectedAfter']['protected'], current['protected'])
        self.assertIsNone(p['expectedAfter']['account'])
        self.assertIsNone(p['expectedAfter']['state'])
        self.assertEqual(p['expectedAfter']['grantCount'], 0)
        self.assertEqual(set(p['expectedAfter']['dependencies']), DEPENDENCIES - {'tenantAudit', 'externalFK', 'externalView'})

    def test_every_table_digest_and_count_drift_is_rejected(self):
        original = snapshot()
        for table in original['state']['data']:
            for field in ('sha256', 'count'):
                with self.subTest(table=table, field=field):
                    observed = copy.deepcopy(original)
                    observed['state']['data'][table][field] = ('0' * 64 if field == 'sha256'
                                                            else observed['state']['data'][table][field] + 1)
                    with self.assertRaises(m.Refused):
                        m.validate_before(observed)

    def test_missing_unknown_reordered_table_oid_and_account_drift_are_rejected(self):
        mutations = [
            lambda s: s['state']['tables'].pop(),
            lambda s: s['state']['tables'].append('unknown_table'),
            lambda s: s['state']['tables'].__setitem__(0, 'unknown_table'),
            lambda s: s['state']['tables'].reverse(),
            lambda s: s['state']['data'].pop('md_unit'),
            lambda s: s['state'].update(namespaceOid='622646'),
            lambda s: s['account'].update(version=s['account']['version'] + 1),
            lambda s: s.update(schemaCount=0),
            lambda s: s.update(accountAliasCount=2),
            lambda s: s.update(grantCount=0)
        ]
        for index, mutate in enumerate(mutations):
            with self.subTest(case=index):
                observed = snapshot(); mutate(observed)
                with self.assertRaises(m.Refused):
                    m.validate_before(observed)

    def test_every_complete_grant_field_and_removed_actor_grant_drift_are_rejected(self):
        original = snapshot()
        for field, value in original['state']['grants'][0].items():
            observed = copy.deepcopy(original)
            observed['state']['grants'][0][field] = (not value if type(value) is bool
                else value + 1 if type(value) is int else 'changed' if value is None else str(value) + '-changed')
            with self.subTest(field=field), self.assertRaises(m.Refused):
                m.validate_before(observed)
        for grants in ([], m.evidence()[0]['state']['grants']):
            observed = snapshot(); observed['state']['grants'] = copy.deepcopy(grants)
            with self.subTest(grant_count=len(grants)), self.assertRaises(m.Refused):
                m.validate_before(observed)

    def test_all_dependency_and_actor_proofs_are_required_and_strict_zero(self):
        for name in DEPENDENCIES:
            for mode in ('missing', 'nonzero', 'boolean', 'string'):
                observed = snapshot()
                if mode == 'missing':
                    del observed['dependencies'][name]
                else:
                    observed['dependencies'][name] = {'nonzero': 1, 'boolean': False, 'string': '0'}[mode]
                with self.subTest(name=name, mode=mode), self.assertRaises(m.Refused):
                    m.validate_before(observed)

    def test_incomplete_snapshot_protection_and_json_type_drift_are_rejected(self):
        changes = [lambda s: s.pop('protected'), lambda s: s.update(dependencies={}),
                   lambda s: s['protected'].pop('admin'), lambda s: s['protected'].update(admin='bad'),
                   lambda s: s.update(extra=True), lambda s: s.update(schemaCount=True),
                   lambda s: s['state']['data']['ap_payable'].update(count=False),
                   lambda s: s['state']['grants'][0].update(enabled=1)]
        for index, mutate in enumerate(changes):
            observed = snapshot(); mutate(observed)
            with self.subTest(case=index), self.assertRaises(m.Refused):
                m.validate_before(observed)


class PlanReceiptAndSqlContracts(OfflineContract):
    def test_plan_tampering_and_foreign_binding_are_rejected(self):
        for mutate in [lambda p: p.update(planSha256='0' * 64),
                       lambda p: p['evidence'].update({'foreign': 'f' * 64}),
                       lambda p: p['binding'].update(runId='f' * 32),
                       lambda p: p['binding'].update(workspace='/foreign'),
                       lambda p: p['expectedAfter']['protected'].update(admin='f' * 64)]:
            p = copy.deepcopy(plan()); mutate(p)
            with self.assertRaises(m.Refused): m.validate_plan(p)
        p = plan(); p['expectedAfter']['protected']['otherAccounts'] = 'f' * 64
        p['planSha256'] = m.digest({k: v for k, v in p.items() if k != 'planSha256'})
        with self.assertRaises(m.Refused): m.validate_plan(p)

    def test_only_complete_matching_terminal_receipts_are_accepted(self):
        p = plan()
        for rollback in (False, True):
            r = receipt(p, rollback)
            self.assertEqual(m.parse_receipt(m.canonical(r), p), r)
        variants = []
        for field, value in [('kind', 'other'), ('operationId', 'f' * 32),
                             ('planSha256', 'f' * 64), ('status', 'rolled-back')]:
            r = receipt(p); r[field] = value; variants.append(r)
        r = receipt(p, True); r['status'] = 'committed'; variants.append(r)
        r = receipt(p); r['snapshot']['protected']['admin'] = 'f' * 64; variants.append(r)
        r = receipt(p); r['extra'] = True; variants.append(r)
        r = receipt(p); del r['snapshot']; variants.append(r)
        for index, raw in enumerate([b'', b'COMMIT\n{}', b'{}\n{}', b'{', b'null']
                                    + [m.canonical(r) for r in variants]):
            with self.subTest(case=index), self.assertRaises(m.CommitUnknown):
                m.parse_receipt(raw, p)

    def test_sql_has_full_locked_cas_exact_deletes_and_receipt_after_terminal(self):
        p = plan(); before = m.evidence()[0]
        for rollback in (False, True):
            sql = m.apply_sql(p, rollback)
            terminal = 'ROLLBACK' if rollback else 'COMMIT'
            self.assertIn(f'END $recovery$;\n{terminal};\nSELECT jsonb_build_object', sql)
            self.assertEqual(sql.count(f'\n{terminal};\n'), 1)
            self.assertIn("'rolled-back'" if rollback else "'committed'", sql)
            self.assertNotIn('CASCADE', sql)
            self.assertIn('IN SHARE ROW EXCLUSIVE MODE;', sql)
            self.assertIn('IN ACCESS EXCLUSIVE MODE;', sql)
            self.assertIn("IS DISTINCT FROM p->'before'", sql)
            self.assertIn("IS DISTINCT FROM p->'expectedAfter'", sql)
            exact_grant = f"DELETE FROM public.sys_user_account_set WHERE id='{m.ADMIN_GRANT}'::uuid AND account_set_id='{m.ACCOUNT_ID}'::uuid;"
            self.assertEqual(sql.count(exact_grant), 1)
            self.assertEqual(len(re.findall(r'DELETE FROM public\.sys_user_account_set', sql)), 1)
            self.assertEqual(sql.count('GET DIAGNOSTICS affected=ROW_COUNT;'), 2)
            self.assertIn(f'DROP SCHEMA "{m.SCHEMA}" RESTRICT;', sql)
            table_list = ', '.join(f'"{m.SCHEMA}"."{name}"' for name in before['state']['tables'])
            self.assertIn(f'DROP TABLE {table_list} RESTRICT;', sql)
            for name in before['state']['data']:
                self.assertIn(m.summary_sql(name), sql)
            encoded = re.search(r"decode\('([A-Za-z0-9+/=]+)','base64'\)", sql).group(1)
            self.assertEqual(json.loads(base64.b64decode(encoded)), p)


class JournalAndDispatchContracts(OfflineContract):
    def setUp(self):
        super().setUp()
        temp = tempfile.TemporaryDirectory(); self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve(); self.root.chmod(0o700)
        self.directory = self.root / OPERATION; self.directory.mkdir(mode=0o700)
        self.plan = plan()
        self.path = self.directory / 'plan.json'
        m.write_private_json_exclusive(self.path, self.plan)
        root_patch = patch.object(m, 'PRIVATE_ROOT', self.root)
        root_patch.start(); self.addCleanup(root_patch.stop)

    def write(self, name, value):
        m.write_private_json_exclusive(self.directory / name, value)

    def terminal(self, rollback=False, suffix=ATTEMPT, mutate=None):
        r = receipt(self.plan, rollback)
        records = {
            'attempt': {'planSha256': self.plan['planSha256'], 'rollback': rollback},
            'receipt': r,
            'completed': {'receiptSha256': m.digest(r), 'snapshotSha256': m.digest(r['snapshot']), 'admin': admin_proof()}
        }
        if mutate: mutate(records)
        for name, value in records.items(): self.write(f'{name}-{suffix}.json', value)

    def test_committed_journal_refuses_apply_before_any_claim_or_runtime(self):
        self.terminal()
        self.assertTrue(m.validate_attempts(self.directory, self.plan))
        with self.assertRaisesRegex(m.Refused, 'cannot be replayed'):
            m.run('apply', str(self.path), expected_plan_sha=self.plan['planSha256'])
        m.SuiteClaim.assert_not_called(); m.safety.load_runtime_module.assert_not_called()

    def test_unknown_marker_refuses_apply_and_verify_even_with_terminal_records(self):
        self.terminal(True)
        self.write(f'unknown-{ATTEMPT}.json', {'phase': 'unknown'})
        for action in ('apply', 'verify'):
            with self.subTest(action=action), self.assertRaises(m.Refused):
                m.run(action, str(self.path), expected_plan_sha=self.plan['planSha256'])
        m.SuiteClaim.assert_not_called()

    def test_incomplete_or_orphan_terminal_evidence_is_refused(self):
        for kinds in [('attempt',), ('receipt',), ('completed',), ('attempt', 'receipt')]:
            with self.subTest(kinds=kinds):
                for kind in kinds: self.write(f'{kind}-{ATTEMPT}.json', {})
                with self.assertRaises(m.Refused): m.validate_attempts(self.directory, self.plan)
                for kind in kinds: (self.directory / f'{kind}-{ATTEMPT}.json').unlink()

    def test_receipt_intent_mismatch_and_invalid_attempt_names_are_refused(self):
        self.terminal(True, mutate=lambda rows: rows['attempt'].update(rollback=False))
        with self.assertRaises(m.Refused): m.validate_attempts(self.directory, self.plan)
        for file in self.directory.glob(f'*-{ATTEMPT}.json'): file.unlink()
        self.terminal(True, suffix='not-a-uuid')
        with self.assertRaises(m.Refused): m.validate_attempts(self.directory, self.plan)

    def test_changed_completion_hash_or_admin_proof_is_refused(self):
        mutations = [lambda rows: rows['completed'].update(receiptSha256='f' * 64),
                     lambda rows: rows['completed'].update(snapshotSha256='f' * 64),
                     lambda rows: rows['completed']['admin'].update(ok=False),
                     lambda rows: rows['completed']['admin'].update(actorRedisCount=1),
                     lambda rows: rows['completed']['admin']['normalizedDatabase'].update(grantCount=999)]
        for index, mutate in enumerate(mutations):
            with self.subTest(case=index):
                self.terminal(True, mutate=mutate)
                with self.assertRaises(m.Refused): m.validate_attempts(self.directory, self.plan)
                for file in self.directory.glob(f'*-{ATTEMPT}.json'): file.unlink()

    def test_missing_wrong_or_recomputed_plan_checksum_is_rejected_before_claim(self):
        for action in ('apply', 'verify'):
            for checksum in (None, '', 'f' * 64):
                with self.subTest(action=action, checksum=checksum), self.assertRaises(m.Refused):
                    m.run(action, str(self.path), expected_plan_sha=checksum)
        changed = copy.deepcopy(self.plan)
        changed['binding']['postgres']['startedAt'] = '2026-10-03T00:00:01Z'
        changed['planSha256'] = m.digest({k: v for k, v in changed.items() if k != 'planSha256'})
        self.path.unlink(); m.write_private_json_exclusive(self.path, changed)
        with self.assertRaises(m.Refused):
            m.run('apply', str(self.path), expected_plan_sha=self.plan['planSha256'])
        m.SuiteClaim.assert_not_called()

    def simulate_apply(self, rollback, fail_at=None):
        claim = SimpleNamespace(keep=False, release=Mock())
        claim.acquire = Mock(return_value=claim)
        runtime_dir = self.root / 'runtime'; runtime_dir.mkdir(mode=0o700)
        runtime = SimpleNamespace(directory=runtime_dir, verify=Mock())
        module = SimpleNamespace(Runtime=lambda *_: runtime, Docker=lambda: None)
        calls = []
        r = receipt(self.plan, rollback)

        def execute(_binding, sql):
            calls.append(sql)
            if len(calls) == 2:
                self.assertTrue(claim.keep)
                self.assertEqual(len(list(self.directory.glob('attempt-*.json'))), 1)
            if len(calls) == fail_at:
                raise m.CommitUnknown('Offline injected dispatch or observation interruption')
            return json.dumps([self.plan['before'], r, r['snapshot']][len(calls) - 1])

        with patch.object(m, 'SuiteClaim', return_value=claim), \
             patch.object(m.safety, 'load_runtime_module', return_value=module), \
             patch.object(m.safety, 'runtime_binding', return_value=binding()), \
             patch.object(m.safety, 'sql_execute', side_effect=execute), \
             patch.object(m, 'admin_observer', return_value=admin_proof()):
            if fail_at:
                with self.assertRaises(m.CommitUnknown):
                    m.run('apply', str(self.path), rollback=rollback, expected_plan_sha=self.plan['planSha256'])
                self.assertTrue(claim.keep)
                claim.release.assert_not_called()
                self.assertEqual(len(list(self.directory.glob('unknown-*.json'))), 1)
                self.assertEqual(len(list(self.directory.glob('completed-*.json'))), 0)
            else:
                result = m.run('apply', str(self.path), rollback=rollback, expected_plan_sha=self.plan['planSha256'])
                self.assertEqual(result['status'], r['status'])
                self.assertFalse(claim.keep)
                claim.release.assert_called_once()
                self.assertEqual(len(list(self.directory.glob('completed-*.json'))), 1)
        return calls

    def test_mock_rollback_requires_receipt_and_independent_observation_before_release(self):
        self.assertEqual(len(self.simulate_apply(True)), 3)
        self.assertFalse(m.validate_attempts(self.directory, self.plan))

    def test_mock_commit_persists_completion_and_blocks_replay(self):
        self.assertEqual(len(self.simulate_apply(False)), 3)
        self.assertTrue(m.validate_attempts(self.directory, self.plan))
        with self.assertRaises(m.Refused):
            m.run('apply', str(self.path), expected_plan_sha=self.plan['planSha256'])

    def test_unknown_dispatch_retains_intent_journal_and_claim(self):
        self.assertEqual(len(self.simulate_apply(False, fail_at=2)), 2)
        with self.assertRaises(m.Refused): m.validate_attempts(self.directory, self.plan)

    def test_post_commit_read_failure_also_retains_claim_and_unknown_marker(self):
        self.assertEqual(len(self.simulate_apply(False, fail_at=3)), 3)
        self.assertEqual(len(list(self.directory.glob('receipt-*.json'))), 1)
        with self.assertRaises(m.Refused): m.validate_attempts(self.directory, self.plan)


if __name__ == '__main__':
    unittest.main(verbosity=2)

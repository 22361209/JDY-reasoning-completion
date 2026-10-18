import importlib.util
import json
import pathlib
import sys
import tempfile
import types
import unittest
from unittest import mock

SCRIPT = pathlib.Path(__file__).resolve().parents[1] / 'scripts/java106-recovery.py'
spec = importlib.util.spec_from_file_location('recovery_launcher_contract', SCRIPT)
launcher = importlib.util.module_from_spec(spec)
spec.loader.exec_module(launcher)


class RecoveryLauncherContracts(unittest.TestCase):
    def exercise(self, fail=None):
        events = []
        temp = tempfile.TemporaryDirectory(prefix='java106-launcher-fake-')
        self.addCleanup(temp.cleanup)
        root = pathlib.Path(temp.name).resolve()
        owned = root / 'owned'
        public = root / 'public'
        template = root / 'runtime-template'
        template.write_text('fake runtime only\n')
        plan = {'inputs': {}, 'budget': {'mavenWallSeconds': 1800}}
        approval = {'approvalId': 'FAKE_ONLY', 'proposalSha256': 'a' * 64}
        closure = {'backend': [], 'repository': [], 'backendRoot': str(root),
                   'repositoryRoot': str(root), 'runtimeTemplate': {'path': str(template)}}
        source = {'methods': {'FakeClass': ['fakeMethod']}}

        class Native:
            def __init__(self, external):
                self.public_takeover = {'fakeOnly': True}
                self.relay_targets = {'fakeOnly': True}
                self.cleanup_authorized = False
                self.relay_closed = False

            def takeover(self):
                events.append('takeover')
                if fail == 'takeover':
                    raise RuntimeError('PRIVATE_SENTINEL')
                return {'fakeOnly': True}

            def cleanup(self):
                events.append('cleanup')
                assert self.cleanup_authorized and self.relay_closed
                assert events.index('strict') < events.index('cleanup')
                assert events.index('relay-close') < events.index('strict')
                return dict(exactOwnerVerified=True, resourcesRemaining=0,
                            privateCredentialsRemoved=True, preexistingResourcesPreserved=True,
                            portsClosed=True)

        class Relay:
            def __init__(self, native, targets, directory):
                events.append('relay-created')

            def start(self):
                events.append('relay-start')
                if fail == 'start':
                    raise RuntimeError('PRIVATE_SENTINEL')

            def probe(self):
                events.append('probe')
                if fail == 'probe':
                    raise RuntimeError('PRIVATE_SENTINEL')
                return {'fakeOnly': True}

            def assert_healthy(self):
                events.append('healthy')

            def close(self):
                events.append('relay-close')
                if fail == 'close':
                    raise RuntimeError('PRIVATE_SENTINEL')
                return self.close_outcome()

            def close_outcome(self):
                return {'closed': fail != 'close', 'unknown': fail == 'close'}

        def maven(*args):
            events.append('maven')
            if fail == 'maven':
                raise RuntimeError('PRIVATE_SENTINEL')
            launcher.write_new(owned / 'exit.json', dict(exitCode=0, signal=None,
                startedNs=1, endedNs=2, childWaitCompleted=True, processGroupEmpty=True,
                outputDescriptorsClosed=True, originalBatchInvoked=True, cancelledOrTimedOut=False))
            return 1

        def project(reports, *args):
            events.append('strict')
            assert reports == owned / 'backend/target/surefire-reports'
            if fail == 'strict':
                raise ValueError('PRIVATE_SENTINEL')
            return {'counts': dict(launcher.COUNTS)}

        relay_module = types.ModuleType('docker_exec_relay')
        relay_module.RelayGroup = Relay
        projection_module = types.ModuleType('public_projection')
        projection_module.validated_projection = project
        with mock.patch.multiple(launcher, OWNED=owned, PUBLIC=public, Native=Native), \
             mock.patch.object(launcher, 'admit', return_value=(plan, approval, closure, source, {})), \
             mock.patch.object(launcher, 'copy_pinned', return_value={}), \
             mock.patch.object(launcher, 'verify_launch_inputs'), \
             mock.patch.object(launcher, 'run_maven', side_effect=maven), \
             mock.patch.dict(sys.modules, {'docker_exec_relay': relay_module,
                                           'public_projection': projection_module}):
            if fail:
                with self.assertRaises((RuntimeError, ValueError)):
                    launcher.main('FAKE_PLAN', 'FAKE_APPROVAL')
            else:
                launcher.main('FAKE_PLAN', 'FAKE_APPROVAL')
        return events, owned, public

    def test_strict_success_closes_relay_then_accepts_cleanup(self):
        events, owned, public = self.exercise()
        self.assertEqual(events.count('maven'), 1)
        self.assertEqual(events.count('cleanup'), 1)
        result = json.loads((public / 'result.json').read_text())
        self.assertFalse(result['originalWholeAccepted'])
        self.assertFalse(result['privateArtifacts']['allPrivateSecretsErased'])

    def test_unknown_takeover_does_not_start_transport_or_maven(self):
        events, _, _ = self.exercise('takeover')
        self.assertEqual(events, ['takeover'])

    def test_partial_relay_start_still_attempts_exact_close(self):
        events, _, public = self.exercise('start')
        self.assertIn('relay-close', events)
        self.assertNotIn('maven', events)
        self.assertNotIn('cleanup', events)
        self.assertTrue((public / 'relay-close.json').is_file())

    def test_failed_protocol_preflight_never_starts_original_batch(self):
        events, _, _ = self.exercise('probe')
        self.assertIn('relay-close', events)
        self.assertNotIn('maven', events)
        self.assertNotIn('cleanup', events)

    def test_failed_maven_drains_relay_and_retains_substrate(self):
        events, _, _ = self.exercise('maven')
        self.assertIn('relay-close', events)
        self.assertNotIn('strict', events)
        self.assertNotIn('cleanup', events)

    def test_unknown_remote_close_blocks_validation_and_cleanup(self):
        events, _, public = self.exercise('close')
        self.assertNotIn('strict', events)
        self.assertNotIn('cleanup', events)
        self.assertTrue(json.loads((public / 'relay-close.json').read_text())['unknown'])

    def test_report_validation_failure_retains_after_transport_closed(self):
        events, _, _ = self.exercise('strict')
        self.assertIn('relay-close', events)
        self.assertNotIn('cleanup', events)

    def test_only_unsupported_report_argument_removed(self):
        old_path = SCRIPT.parents[2] / 'a224-real-a119-java106/scripts/java106-human.py'
        old_spec = importlib.util.spec_from_file_location('old_java106_no_execution', old_path)
        old = importlib.util.module_from_spec(old_spec)
        old_spec.loader.exec_module(old)
        methods = {'KnownOne': [], 'KnownTwo': []}
        with mock.patch.object(old, 'OWNED', launcher.OWNED):
            expected = [arg for arg in old.maven_args(methods)
                        if not arg.startswith('-Dsurefire.reportsDirectory=')]
        self.assertEqual(launcher.maven_args(methods), expected)

    def test_proposal_limits_match_transport_admission(self):
        relay_path = SCRIPT.with_name('docker_exec_relay.py')
        relay_spec = importlib.util.spec_from_file_location('relay_budget_no_execution', relay_path)
        relay = importlib.util.module_from_spec(relay_spec)
        relay_spec.loader.exec_module(relay)
        with mock.patch.object(launcher, 'pin', return_value={'sha256': 'a' * 64}):
            budget = launcher.proposal()['budget']
        mapping = {'relayMaximumConcurrentConnections': 'concurrent',
                   'relayMaximumCumulativeConnections': 'connections',
                   'relayMaximumBytesPerConnection': 'connectionBytes',
                   'relayMaximumTotalBytes': 'totalBytes',
                   'relayIdleSeconds': 'idleSeconds', 'relayExecWallSeconds': 'connectionSeconds'}
        for declared, implemented in mapping.items():
            self.assertEqual(budget[declared], relay.LIMITS[implemented])
        self.assertGreaterEqual(budget['relayIdleSeconds'], budget['mavenWallSeconds'])
        self.assertEqual([budget[k] for k in ('newContainers', 'newNetworks', 'newVolumes',
                                            'newDatabaseCredentials')], [0, 0, 0, 0])


if __name__ == '__main__':
    unittest.main(verbosity=2)

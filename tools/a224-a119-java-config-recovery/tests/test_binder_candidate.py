"""One affected admission contract; old lifecycle/protocol suites are not run."""
import ast
import hashlib
import importlib.util
import json
from pathlib import Path
import unittest
from unittest.mock import patch

ROOT = Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/tools/a224-a119-java-config-recovery')
OLD_SOURCE = ROOT / 'scripts/binder_execution.py'
SOURCE = ROOT / 'scripts/binder_candidate_execution.py'
FIXTURE = ROOT / 'tests/test_binder_execution.py'
OLD_SHA = '1ba4f873556594bdc6fd62e5df8091b7a8c996d2725e7ad051caebe58a806ec3'
FIXTURE_SHA = '409f76f66ab9994ab35f03ff5e960aa0b46baefe8ec6bc0afd09a57b6dded8f9'
MANIFEST_SHA = '7356c9f8e6cc33de92d26c457cadc77b31835fc9a00970746a9d705e37b62cf9'


def load(name, path, expected=None):
    data = path.read_bytes()
    if expected is not None:
        assert hashlib.sha256(data).hexdigest() == expected
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    # Run only public module declarations, never its test/CLI entry.
    exec(compile(data, str(path), 'exec'), module.__dict__)
    return module


C = load('candidate_controller', SOURCE)
D = load('frozen_binder_memory_fixture', FIXTURE, FIXTURE_SHA)


class NoJvmProcess:
    def __init__(self):
        self.spawned = 0

    def now(self):
        return 0.0

    def assert_active(self):
        pass

    def popen(self, argv, env):
        self.spawned += 1
        raise AssertionError('JVM_BOUNDARY_MUST_NOT_BE_REACHED')


class BinderCandidateAdmissionContract(unittest.TestCase):
    def test_01_only_candidate_public_paths_change_and_admission_remains_fail_closed(self):
        old = OLD_SOURCE.read_bytes()
        new = SOURCE.read_bytes()
        self.assertEqual(hashlib.sha256(old).hexdigest(), OLD_SHA)
        replacements = [
            (b"SOURCE = ROOT / 'scripts/binder_execution.py'", b"SOURCE = ROOT / 'scripts/binder_candidate_execution.py'"),
            (b"E / 'CONFIG-PROJECTION.json'", b"E / 'CONFIG-CANDIDATE-PROJECTION.json'"),
            (b"E / 'CONFIG-EXECUTION.json'", b"E / 'CONFIG-CANDIDATE-EXECUTION.json'"),
            (b"E / 'ROOT-CONFIG-EXIT-ATTESTATION.json'", b"E / 'ROOT-CONFIG-CANDIDATE-EXIT-ATTESTATION.json'"),
        ]
        reversed_source = new
        for previous, candidate in replacements:
            self.assertEqual(old.count(previous), 1)
            self.assertEqual(reversed_source.count(candidate), 1)
            reversed_source = reversed_source.replace(candidate, previous)
        self.assertEqual(reversed_source, old)
        self.assertEqual(ast.dump(ast.parse(reversed_source)), ast.dump(ast.parse(old)))
        manifest = C.MANIFEST.read_bytes()
        self.assertEqual(hashlib.sha256(manifest).hexdigest(), MANIFEST_SHA)
        self.assertEqual(len(json.loads(manifest)['pins']), 20)
        self.assertEqual(C.SOURCE, SOURCE)
        self.assertEqual(C.PUBLIC['projection'], C.E / 'CONFIG-CANDIDATE-PROJECTION.json')
        self.assertEqual(C.PUBLIC['execution'], C.E / 'CONFIG-CANDIDATE-EXECUTION.json')
        self.assertEqual(C.PUBLIC['attestation'], C.E / 'ROOT-CONFIG-CANDIDATE-EXIT-ATTESTATION.json')
        fixed = {**D.FIXED, 'source': new}
        # Reuse the original memory fixture, changing its controller/global source
        # binding only. patch restores every changed global even on assertion failure.
        with patch.multiple(D, C=C, FIXED=fixed):
            io = D.MemoryIO()
            records, mapping_pin = C.admission(io)
            self.assertEqual(mapping_pin, io.projection['candidateFiles']['binder-values.json'])
            self.assertEqual(set(records), set(C.PUBLIC))
            self.assertNotIn(C.MAPPING, io.reads)
            self.assertEqual(set(io.reads), set(C.PUBLIC.values()))
            cases = []
            for old_prefix in ('CONFIG', 'CONFIG-COMPAT'):
                for key in ('projection', 'execution', 'attestation'):
                    cases.append(('old-path', old_prefix, key))
            cases += [('drift', None, key) for key in ('projection', 'execution', 'attestation')]
            cases += [('closed', None, key) for key in ('execution', 'attestation')]
            cases += [('candidate-false', None, None), ('old-review-source', None, None)]
            self.assertEqual(len(cases), 13)
            fields = {'projection': 'configProjectionPin', 'execution': 'configExecutionPin',
                      'attestation': 'configOuterAttestationPin'}
            for kind, prefix, key in cases:
                with self.subTest(kind=kind, prefix=prefix, key=key):
                    io = D.MemoryIO()
                    if kind == 'closed':
                        getattr(io, key)['closed'] = False
                    elif kind == 'candidate-false':
                        io.projection['projection']['candidateEligible'] = False
                    elif kind == 'old-review-source':
                        io.review['sourcePin']['path'] = str(OLD_SOURCE)
                    io.relink()
                    if kind == 'old-path':
                        filename = ('ROOT-' + prefix + '-EXIT-ATTESTATION.json') if key == 'attestation' else prefix + '-' + key.upper() + '.json'
                        io.approval[fields[key]]['path'] = str(C.E / filename)
                        io.docs[C.PUBLIC['approval']] = (D.encoded(io.approval), ('stable', 'approval'))
                    elif kind == 'drift':
                        raw, identity = io.docs[C.PUBLIC[key]]
                        io.docs[C.PUBLIC[key]] = (raw + b' ', identity)
                    process = NoJvmProcess()
                    result = C.run_controller(io, process)
                    self.assertEqual(result['status'], 'REFUSED')
                    self.assertTrue(result['unknown'])
                    self.assertEqual(result['binderJvmDispatchAttempts'], 0)
                    self.assertEqual(process.spawned, 0)
                    self.assertNotIn(C.MAPPING, io.reads)
                    self.assertFalse(io.events)
                    self.assertIsNone(result['childResult'])
        self.assertEqual(hashlib.sha256(OLD_SOURCE.read_bytes()).hexdigest(), OLD_SHA)
        self.assertEqual(hashlib.sha256(FIXTURE.read_bytes()).hexdigest(), FIXTURE_SHA)
        self.assertEqual(hashlib.sha256(C.MANIFEST.read_bytes()).hexdigest(), MANIFEST_SHA)


if __name__ == '__main__':
    unittest.main(verbosity=2)

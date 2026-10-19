"""Four production-path contracts with synthetic config and isolated temp outputs."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import stat
import tempfile
import unittest
from unittest import mock

SOURCE = Path(__file__).resolve().parents[1] / 'scripts/config_projection.py'
SPEC = importlib.util.spec_from_file_location('config_projection_contract', SOURCE)
P = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(P)
SECRET = 'SYNTHETIC_PRIVATE_VALUE_DO_NOT_EXPORT_74a9'


def encoded(value):
    return (json.dumps(value, sort_keys=True) + '\n').encode()


def base(extra=b''):
    return (''.join(key + '=' + value + '\n' for key, value in P.PLACEHOLDERS.items())
            + '# ' + SECRET + '\n'
            + 'spring.profiles.active=prod\n'
            + 'jdy.security.dev-open-api=false\n').encode() + extra


def fixed482(data):
    assert len(data) <= 480 and data.endswith(b'\n')
    value = data + b'#' + b'x' * (480 - len(data)) + b'\n'
    assert len(value) == 482
    return value


class MemoryIO:
    def __init__(self, data=None):
        self.template = fixed482(base() if data is None else data)
        self.template_path = '/synthetic/public/original-template'
        self.private_path = '/synthetic/retained/private-copy'
        self.public = {str(P.SOURCE): b'# synthetic source pin only; actual code is imported above\n'}
        self.public_inputs = {}
        previous = {
            'priorOuter': {'childClosed': True, 'runId': P.OWNER},
            'priorPostflight': {'oldResourcesPreserved': True},
            'priorDiagnostic': {'counts': {'errors': 34}},
            'priorDiagnosticReview': {'accepted': True, 'wholeOrdinalAccepted': False},
            'priorDelivery': {'commit': 'synthetic-closed-commit'},
        }
        for name, value in previous.items():
            path = '/synthetic/public/' + name
            self.public[path] = encoded(value)
            self.public_inputs[name] = path
        self.task = {'task': 'A119_JAVA_CONFIG_RECOVERY', 'diagnosticRunId': P.RUN,
                     'plannedBusinessRuns': 0, 'baseCommit': 'synthetic-closed-commit'}
        self.auth = {'diagnosticRunId': P.RUN, 'retainedOwnerRunId': P.OWNER,
                     'newResources': 0, 'businessRuns': 0, 'cleanup': False}
        self.review = {'accepted': True, 'openP1': 0, 'openP2': 0,
                       'sourcePin': {'sha256': P.sha(self.public[str(P.SOURCE)])}}
        self.approval_updates = {}
        self.reads, self.writes = [], []
        self.drift = None
        self.private_changed = False
        self.raise_at = None
        self.refresh()

    def refresh(self):
        inputs = {'originalTemplate': {'path': self.template_path, 'sha256': P.sha(self.template)},
                  'privateCopy': {'path': self.private_path, 'expectedSha256': P.sha(self.template)},
                  'publicInputs': {key: {'path': path, 'sha256': P.sha(self.public[path]),
                                        'bytes': len(self.public[path])}
                                   for key, path in self.public_inputs.items()}}
        self.public[str(P.INPUTS)] = encoded(inputs)
        self.input_sha = P.sha(self.public[str(P.INPUTS)])
        self.public[str(P.OUT / 'TASK.json')] = encoded(self.task)
        self.public[str(P.OUT / 'CONTINUATION-AUTHORIZATION.json')] = encoded(self.auth)
        self.public[str(P.E / 'CONFIG-PREFLIGHT-REVIEW.json')] = encoded(self.review)
        approval = {'status': 'APPROVED', 'diagnosticRunId': P.RUN,
                    'sourceSha256': P.sha(self.public[str(P.SOURCE)]), 'inputSha256': self.input_sha,
                    'taskSha256': P.sha(self.public[str(P.OUT / 'TASK.json')]),
                    'authorizationSha256': P.sha(self.public[str(P.OUT / 'CONTINUATION-AUTHORIZATION.json')]),
                    'reviewSha256': P.sha(self.public[str(P.E / 'CONFIG-PREFLIGHT-REVIEW.json')]),
                    'oneUse': True, 'privateCandidateApproved': True}
        approval.update(self.approval_updates)
        self.public[str(P.E / 'CONFIG-APPROVAL.json')] = encoded(approval)

    def read(self, path, private=False, maximum=262144):
        path = str(path)
        assert path in self.public or path in (self.template_path, self.private_path)
        assert private == (path == self.private_path)
        if self.raise_at == path: raise ValueError(SECRET)
        self.reads.append((path, private, maximum))
        data = self.template if path in (self.template_path, self.private_path) else self.public[path]
        if self.private_changed and path == self.private_path: data = b'#' + data[1:]
        if self.drift == path and sum(item[0] == path for item in self.reads) > 1: data += b'changed'
        assert len(data) <= maximum
        return data, (path, 1, len(data), P.sha(data))

    def write_candidate(self, candidate, mapping):
        if self.raise_at == 'write': raise OSError(SECRET)
        self.writes.append((candidate, mapping))
        return {name: {'path': str(P.CANDIDATE_DIR / name), 'sha256': P.sha(value), 'bytes': len(value)}
                for name, value in [('runtime.properties', candidate), ('binder-values.json', encoded(mapping))]}

    def run(self):
        with mock.patch.object(P, 'INPUT_SHA', self.input_sha): return P.safe_project(self)


class ConfigContracts(unittest.TestCase):
    def safe(self, result):
        text = json.dumps(result)
        self.assertNotIn(SECRET, text)
        self.assertNotIn('${JDY_DB_PASSWORD}', text)
        self.assertFalse(result['privateRawContentExported'])
        self.assertEqual(result['privateInputWrites'], 0)
        self.assertEqual(result['businessRuns'], 0)
        self.assertFalse(result['wholeOrdinalAccepted'])
        return result

    def test_01_admission_and_public_closure_precede_private_reads(self):
        for variant in ('approval', 'one-use', 'source-pin', 'input-pin', 'task-run', 'auth-resources', 'review', 'closed'):
            with self.subTest(variant=variant):
                io = MemoryIO()
                if variant == 'approval': io.approval_updates['privateCandidateApproved'] = False
                if variant == 'one-use': io.approval_updates['oneUse'] = False
                if variant == 'source-pin': io.approval_updates['sourceSha256'] = '0' * 64
                if variant == 'task-run': io.task['diagnosticRunId'] = 'wrong-run'
                if variant == 'auth-resources': io.auth['newResources'] = 1
                if variant == 'review': io.review['accepted'] = False
                if variant == 'closed':
                    io.public[io.public_inputs['priorOuter']] = encoded({'childClosed': False, 'runId': P.OWNER})
                io.refresh()
                if variant == 'input-pin': io.public[str(P.INPUTS)] += b' '
                result = self.safe(io.run())
                self.assertEqual(result['status'], 'REFUSED')
                self.assertFalse(any(private for _, private, _ in io.reads))
                self.assertEqual(io.writes, [])
        io = MemoryIO(); result = self.safe(io.run())
        self.assertEqual(result['status'], 'PROJECTED')
        self.assertEqual(len(io.writes), 1)
        first_private = next(i for i, row in enumerate(io.reads) if row[1])
        self.assertTrue(all(any(r[0] == path for r in io.reads[:first_private]) for path in io.public_inputs.values()))

    def test_02_java_properties_syntax_missing_keys_and_contract_preservation(self):
        values, _ = P.parse_properties(b' \tkey \t= \tvalue \n!comment\n')
        self.assertEqual(values['key'], 'value ')
        for data in (b'a=1\na=2\n', b'a=one\\\ntwo\n', b'a=\\u0061\n', b'a=1\x00\n',
                     b'\xef\xbb\xbfa=1\n', b'a=1', b'x=' + b'x' * 4096 + b'\n', b'a:1\n',
                     b'a=1\vother=2\n', b'a=1\fother=2\n', 'a=1\u2028other=2\n'.encode(),
                     '\u00a0a=1\n'.encode(), b'#x\n' * 65):
            with self.subTest(data_sha=P.sha(data)):
                with self.assertRaises((P.Refused, UnicodeError)): P.parse_properties(data)
        report, candidate, mapping = P.analyze(base())
        self.assertTrue(report['candidateEligible'])
        self.assertEqual(report['missingKeyIds'], sorted(P.EXPECTED))
        self.assertEqual(report['candidateRequiredKeysVerified'], 17)
        self.assertEqual(mapping, P.EXPECTED)
        mapped, _ = P.parse_properties(candidate)
        self.assertEqual(mapped['spring.profiles.active'], 'prod')
        self.assertEqual(mapped['jdy.security.dev-open-api'], 'false')
        for key, value in P.PLACEHOLDERS.items(): self.assertEqual(mapped[key], value)
        cases = [base().replace(b'${JDY_DB_URL}', b'${JDY_DB_URL} '),
                 base(b'spring.datasource.hikari.jdbc-url=synthetic\n'),
                 base(b'spring.flyway.url=synthetic\n'), base(b'spring.data.redis.url=synthetic\n'),
                 base().replace(b'dev-open-api=false', b'dev-open-api=true'),
                 base().replace(b'active=prod', b'active=unrecognized'),
                 base(b'unknown.key=' + SECRET.encode() + b'\n'),
                 base(b'jdy.security.password-reset.unknown=' + SECRET.encode() + b'\n')]
        for data in cases:
            report, candidate, mapping = P.analyze(data)
            self.assertFalse(report['candidateEligible']); self.assertIsNone(candidate); self.assertIsNone(mapping)
            self.assertNotIn(SECRET, json.dumps(report))
        report, _, _ = P.analyze(base(b'spring.datasource.hikari.maximum-pool-size=5\n'))
        self.assertTrue(report['candidateEligible'])
        io = MemoryIO(base(b'unknown.key=not-publishable\n')); result = self.safe(io.run())
        self.assertEqual(result['status'], 'PROJECTED'); self.assertFalse(result['projection']['candidateEligible'])
        self.assertIsNone(result['candidateFiles']); self.assertEqual(io.writes, [])

    def test_03_private_candidate_preserves_other_bytes_and_durable_exact_output(self):
        declarations = b'class FixedIO:\n    def __init__(self): self.verified_bytes_loaded = True\n'
        with mock.patch.object(P, 'READER_SHA', P.sha(declarations)), \
             mock.patch.object(Path, 'read_bytes', side_effect=[declarations, b'raise AssertionError("reopened")']) as read:
            loaded = P.ActualIO()
            self.assertTrue(loaded.reader.verified_bytes_loaded)
            self.assertEqual(read.call_count, 1)
        with mock.patch.object(P, 'READER_SHA', P.sha(declarations)), \
             mock.patch.object(Path, 'read_bytes', return_value=b'raise AssertionError("unverified bytes executed")') as read:
            with self.assertRaises(P.Refused): P.ActualIO()
            self.assertEqual(read.call_count, 1)
        for key in P.DEFAULTS:
            report, candidate, mapping = P.analyze(base((P.PREFIX + key + '=conflict\n').encode()))
            self.assertFalse(report['candidateEligible'])
            self.assertEqual(report['conflictingConservativeKeyIds'], [P.PREFIX + key])
            self.assertIsNone(candidate); self.assertIsNone(mapping)
        original = base((''.join(P.PREFIX + key + '=old-binding\r\n' for key in P.BINDINGS)).encode())
        report, candidate, mapping = P.analyze(original)
        self.assertEqual(report['reboundOperationalKeyIds'], sorted(P.PREFIX + key for key in P.BINDINGS))
        self.assertTrue(report['nonTargetBytesPreserved'])
        before = b''.join(line.encode() for key, line in P.parse_properties(original)[1] if key not in P.EXPECTED)
        after = b''.join(line.encode() for key, line in P.parse_properties(candidate)[1] if key not in P.EXPECTED)
        self.assertEqual(before, after); self.assertIn(SECRET.encode(), candidate)
        with tempfile.TemporaryDirectory(prefix='a119-config-contract-') as temp:
            target = Path(temp) / 'new-private'
            events = []; real_fsync = os.fsync
            class Reader:
                corrupt = False
                def _read(self, path, private, maximum):
                    p = Path(path); assert p.parent == target and p.name in ('runtime.properties', 'binder-values.json')
                    assert private is True and maximum == 4096
                    value = p.read_bytes(); assert len(value) <= maximum
                    return value + (b'corrupt' if self.corrupt else b''), ('synthetic',)
            def sync(fd):
                events.append('dir' if stat.S_ISDIR(os.fstat(fd).st_mode) else 'file')
                real_fsync(fd)
            io = P.ActualIO.__new__(P.ActualIO); io.reader = Reader()
            with mock.patch.object(P, 'CANDIDATE_DIR', target), mock.patch.object(P.os, 'fsync', sync):
                files = io.write_candidate(candidate, mapping)
                self.assertEqual(events, ['dir', 'file', 'file', 'dir'])
                self.assertEqual(stat.S_IMODE(target.stat().st_mode), 0o700)
                self.assertEqual(set(files), {'runtime.properties', 'binder-values.json'})
                for name, data in [('runtime.properties', candidate), ('binder-values.json', (json.dumps(mapping, sort_keys=True) + '\n').encode())]:
                    p = target / name; self.assertEqual(p.read_bytes(), data)
                    self.assertEqual(stat.S_IMODE(p.stat().st_mode), 0o600)
                    self.assertEqual(files[name]['sha256'], P.sha(data))
                with self.assertRaises(P.Refused): io.write_candidate(candidate, mapping)
                self.assertEqual((target / 'runtime.properties').read_bytes(), candidate)
            target = Path(temp) / 'corrupt-readback'; io.reader.corrupt = True
            with mock.patch.object(P, 'CANDIDATE_DIR', target):
                with self.assertRaises(P.Refused): io.write_candidate(candidate, mapping)
                self.assertTrue(target.exists())

    def test_04_two_cut_drift_and_exceptions_never_export_private_content(self):
        for changed in ('template', 'private', 'source', 'public'):
            with self.subTest(changed=changed):
                io = MemoryIO()
                io.drift = {'template': io.template_path, 'private': io.private_path,
                            'source': str(P.SOURCE), 'public': io.public_inputs['priorOuter']}[changed]
                result = self.safe(io.run())
                self.assertEqual(result['code'], 'INPUT_CHANGED'); self.assertEqual(io.writes, [])
        io = MemoryIO(); io.private_changed = True
        self.assertEqual(self.safe(io.run())['code'], 'CONFIG_IDENTITY_MISMATCH')
        for stage in ('private', 'write'):
            io = MemoryIO(); io.raise_at = io.private_path if stage == 'private' else 'write'
            result = self.safe(io.run()); self.assertEqual(result['code'], 'GENERIC_UNKNOWN')
            self.assertNotIn('projection', result); self.assertNotIn('candidateFiles', result)
        for raw in (b'{"x":1,"x":2}', b'{"x":NaN}', b'[]'):
            with self.assertRaises(P.Refused): P.obj(raw)


if __name__ == '__main__': unittest.main(verbosity=2)

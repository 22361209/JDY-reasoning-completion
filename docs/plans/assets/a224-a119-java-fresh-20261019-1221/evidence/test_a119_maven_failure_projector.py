"""New deterministic memory-only contracts. Never accesses a real private path."""
import copy
import importlib.util
import json
import os
from pathlib import Path
import stat
import types
import unittest
from unittest import mock
import xml.etree.ElementTree as ET

HERE = Path(__file__).resolve().parent
SPEC = importlib.util.spec_from_file_location('failure_projector', HERE / 'a119-maven-failure-projector.py')
P = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(P)
SECRET = 'SYNTHETIC_PRIVATE_PASSWORD_PROPERTY_ROW_49d8d8d6'


def encoded(value):
    return json.dumps(value, sort_keys=True).encode()


class MemoryIO:
    def __init__(self):
        # These are explicit public frozen files, not private runtime inputs.
        self.public = {key: Path(path).read_bytes() for key, (path, _) in P.PUBLIC.items()}
        self.public['source'] = Path(P.SOURCE).read_bytes()
        self.public['approval'] = encoded({'status': 'APPROVED', 'runId': P.RUN_ID,
            'projectorSha256': P.digest(self.public['source']),
            'publicPins': {key: value[1] for key, value in P.PUBLIC.items()},
            'actualProjectionApproved': True, 'maximumActualRuns': 1})
        self.methods = json.loads(self.public['manifest'])['methods']
        self.private = {'exit.json': encoded({'exitCode': 1, 'signal': None, 'startedNs': 100,
            'endedNs': 200, 'childWaitCompleted': True, 'processGroupEmpty': True,
            'outputDescriptorsClosed': True, 'originalBatchInvoked': True, 'all34Executed': False,
            'cancelledOrTimedOut': False}), 'maven.stdout.log': b'', 'maven.stderr.log': b''}
        self.reads = []
        self.changed = None
        self.inventory_calls = 0

    def read_public(self, name):
        assert name in self.public
        self.reads.append(('public', name))
        data = self.public[name]
        return data, (name, len(data), P.digest(data))

    def read_private(self, name, started=None):
        assert name in P.PRIVATE
        self.reads.append(('private', name))
        data = self.private[name]
        if self.changed == name and self.reads.count(('private', name)) > 1:
            data += b'changed'
        return data, (name, len(data), P.digest(data))

    def report_inventory(self):
        self.inventory_calls += 1
        names = tuple(sorted(name for name in self.private if name in P.REPORT_NAMES))
        return names, ('synthetic-directory', 2 if self.changed == 'inventory' and self.inventory_calls > 1 else 1)

    def report(self, class_name, statuses=None, count=None):
        methods = self.methods[class_name][:count]
        statuses = statuses or {}
        counts = {key: sum(statuses.get(method) == key for method in methods)
                  for key in ('failure', 'error', 'skipped')}
        root = ET.Element('testsuite', {'name': class_name, 'tests': str(len(methods)),
            'failures': str(counts['failure']), 'errors': str(counts['error']), 'skipped': str(counts['skipped']),
            'hostname': SECRET, 'time': SECRET})
        prop = ET.SubElement(root, 'properties')
        ET.SubElement(prop, 'property', {'name': SECRET, 'value': SECRET + ' SQLState: 28P01'})
        for method in methods:
            case = ET.SubElement(root, 'testcase', {'classname': class_name, 'name': method, 'time': SECRET})
            if method in statuses:
                terminal = ET.SubElement(case, statuses[method], {'type': 'org.postgresql.util.PSQLException',
                    'message': SECRET})
                terminal.text = SECRET + '\nSQL State : 42P01\nMigration V123__synthetic failed\n'
            ET.SubElement(case, 'system-out').text = SECRET + ' SQLState: 28P01'
        ET.SubElement(root, 'system-err').text = SECRET
        name = 'TEST-' + class_name + '.xml'
        self.private[name] = ET.tostring(root, encoding='utf-8')
        return name


class FakeOS:
    """Only in-memory nodes; an unexpected path is immediately rejected."""
    def __init__(self):
        self.nodes = {}
        self.fds = {}
        self.nextfd = 100
        self.read_count = 0
        self.open_flags = []
        self.mutate_read = None
        self.nextino = 1
        self.add('/', directory=True)

    def add(self, path, data=b'', directory=False, **changes):
        path = str(path)
        if path != '/' and str(Path(path).parent) not in self.nodes:
            self.add(str(Path(path).parent), directory=True)
        private = path == P.OWNED or path.startswith(P.OWNED + '/')
        mode = (stat.S_IFDIR | (0o700 if private else 0o755)) if directory else stat.S_IFREG | 0o600
        self.nodes[path] = dict(st_dev=1, st_ino=self.nextino, st_uid=1000, st_gid=1000,
            st_mode=mode, st_nlink=1, st_size=len(data), st_mtime_ns=150, st_ctime_ns=150, data=data)
        self.nextino += 1
        self.nodes[path].update(changes)

    def getuid(self):
        return 1000

    def _path(self, path, dir_fd=None):
        if dir_fd is not None:
            assert dir_fd in self.fds
            path = str(Path(self.fds[dir_fd]['path']) / path)
        assert str(path).startswith('/')
        if path not in self.nodes:
            # Known fixed missing paths are ordinary absence; anything else is a test failure.
            assert path == P.REPORTS or path in P.PRIVATE.values() or P.REPORTS.startswith(path + '/')
            raise FileNotFoundError()
        return path

    def stat(self, path, dir_fd=None, follow_symlinks=False):
        assert follow_symlinks is False
        node = self.nodes[self._path(path, dir_fd)]
        return types.SimpleNamespace(**{key: value for key, value in node.items() if key != 'data'})

    def open(self, path, flags, dir_fd=None):
        path = self._path(path, dir_fd)
        assert flags & os.O_NOFOLLOW
        assert not flags & (os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_TRUNC)
        if flags & os.O_DIRECTORY:
            assert stat.S_ISDIR(self.nodes[path]['st_mode'])
        self.nextfd += 1
        self.fds[self.nextfd] = {'path': path, 'offset': 0, 'node': self.nodes[path]}
        self.open_flags.append(flags)
        return self.nextfd

    def fstat(self, fd):
        node = self.fds[fd]['node']
        return types.SimpleNamespace(**{key: value for key, value in node.items() if key != 'data'})

    def read(self, fd, count):
        row = self.fds[fd]
        value = row['node']['data'][row['offset']:row['offset'] + count]
        row['offset'] += len(value)
        self.read_count += 1
        if self.mutate_read:
            action, self.mutate_read = self.mutate_read, None
            action(self, row)
        return value

    def close(self, fd):
        assert fd in self.fds
        del self.fds[fd]

    def scandir(self, fd):
        directory = self.fds[fd]['path']
        assert directory == P.REPORTS
        names = [Path(name).name for name in self.nodes if name != '/' and str(Path(name).parent) == directory]
        class Rows:
            def __enter__(self):
                return iter(types.SimpleNamespace(name=name) for name in names)
            def __exit__(self, *args):
                return False
        return Rows()


class ProjectorContracts(unittest.TestCase):
    def safe(self, result):
        value = json.dumps(result)
        self.assertNotIn(SECRET, value)
        self.assertNotIn(P.OWNED, value)
        self.assertFalse(result['originalWholeAccepted'])
        self.assertFalse(result['rawContentExported'])
        self.assertFalse(result['automaticRerun'])
        return result

    def test_01_admission_public_pins_and_private_closure_fail_closed(self):
        for update in ({'actualProjectionApproved': False}, {'maximumActualRuns': True},
                       {'extra': SECRET}, {'projectorSha256': '0' * 64}):
            with self.subTest(update=list(update)):
                io = MemoryIO()
                approval = json.loads(io.public['approval']); approval.update(update)
                io.public['approval'] = encoded(approval)
                result = self.safe(P.project_failure(io))
                self.assertEqual(result['code'], 'ADMISSION_REFUSED')
                self.assertFalse(any(kind == 'private' for kind, _ in io.reads))
        io = MemoryIO(); io.public['outer'] += b' '
        self.assertEqual(P.project_failure(io)['code'], 'PUBLIC_PIN_CHANGED')
        self.assertFalse(any(kind == 'private' for kind, _ in io.reads))
        for key, value in [('processGroupEmpty', False), ('outputDescriptorsClosed', False),
                           ('exitCode', True), ('exitCode', 0), ('exitCode', -1), ('exitCode', 256),
                           ('cancelledOrTimedOut', True), ('all34Executed', True)]:
            io = MemoryIO(); closed = json.loads(io.private['exit.json']); closed[key] = value
            io.private['exit.json'] = encoded(closed)
            result = self.safe(P.project_failure(io))
            self.assertEqual(result['code'], 'CLOSURE_UNPROVEN')
            self.assertEqual([name for kind, name in io.reads if kind == 'private'], ['exit.json'])
        for actual_code in (2, 255):
            io = MemoryIO(); closed = json.loads(io.private['exit.json']); closed['exitCode'] = actual_code
            io.private['exit.json'] = encoded(closed)
            result = self.safe(P.project_failure(io))
            self.assertEqual(result['status'], 'PROJECTED')
            self.assertEqual(result['mavenExitCode'], actual_code)

    def test_02_actual_fixed_reader_guards_and_closes_all_memory_fds(self):
        variants = ({'st_mode': stat.S_IFLNK | 0o600}, {'st_uid': 999}, {'st_nlink': 2},
                    {'st_mode': stat.S_IFREG | 0o644}, {'st_size': P.MAX_LOG + 1}, {'st_mtime_ns': 99})
        for changes in variants:
            with self.subTest(changes=changes):
                fs = FakeOS(); fs.add(P.PRIVATE['maven.stdout.log'], b'abc', **changes)
                with self.assertRaises(P.Refused):
                    P.FixedIO(fs).read_private('maven.stdout.log', 100)
                self.assertEqual(fs.fds, {})
                self.assertEqual(fs.read_count, 0)
        fs = FakeOS(); fs.add(P.PRIVATE['maven.stdout.log'], b'abc')
        data, _ = P.FixedIO(fs).read_private('maven.stdout.log', 100)
        self.assertEqual(data, b'abc'); self.assertEqual(fs.fds, {})
        with self.assertRaises(P.Refused):
            P.FixedIO(fs).read_private('database.password')
        fs.nodes[P.OWNED]['st_mode'] = stat.S_IFLNK | 0o700
        with self.assertRaises(P.Refused):
            P.FixedIO(fs).read_private('maven.stdout.log')
        self.assertEqual(fs.fds, {})
        for drift in ('file', 'parent'):
            fs = FakeOS(); fs.add(P.PRIVATE['maven.stdout.log'], b'abc')
            def mutate(fs, row):
                if drift == 'file':
                    row['node']['st_ctime_ns'] += 1
                else:
                    replacement = dict(fs.nodes[P.OWNED]); replacement['st_ino'] += 999
                    fs.nodes[P.OWNED] = replacement
            fs.mutate_read = mutate
            with self.assertRaises(P.Refused):
                P.FixedIO(fs).read_private('maven.stdout.log')
            self.assertEqual(fs.fds, {})
        fs = FakeOS(); fs.add(P.REPORTS, directory=True)
        for index in range(33): fs.add(P.REPORTS + '/ignored-' + str(index))
        with self.assertRaises(P.Refused): P.FixedIO(fs).report_inventory()
        self.assertEqual(fs.fds, {})
        fs = FakeOS(); fs.add(P.REPORTS + '/TEST-unexpected.xml', b'x')
        with self.assertRaises(P.Refused): P.FixedIO(fs).report_inventory()
        self.assertEqual(fs.fds, {})

    def test_03_exact_original_34_counts_with_error_failure_skip_and_missing(self):
        io = MemoryIO()
        for name in P.EXPECTED: io.report(name)
        first = next(iter(P.EXPECTED)); methods = io.methods[first]
        io.report(first, {methods[0]: 'error', methods[1]: 'failure', methods[2]: 'skipped'})
        result = self.safe(P.project_failure(io))
        self.assertEqual(result['status'], 'PROJECTED')
        self.assertEqual(result['reportCount'], 8)
        self.assertEqual(result['counts'], {'passed': 31, 'failed': 1, 'errors': 1, 'skipped': 1, 'notReported': 0})
        self.assertEqual(result['classification'], 'JUNIT_FAILURE')
        self.assertFalse(result['firstCauseProven'])
        self.assertEqual(result['sqlStates'], ['42P01'])
        self.assertEqual(result['migrationVersions'], ['V123'])
        self.assertEqual(result['exceptionCategories'], ['org.postgresql.util.PSQLException'])
        self.assertEqual(result['failureMarkers'], {key: False for key in P.FIXED_MARKERS})
        report_name = 'TEST-' + first + '.xml'
        report_root = ET.fromstring(io.private[report_name])
        report_root.find('testcase/error').text += '\n' + '\n'.join(
            values[0] for values in P.FIXED_MARKERS.values())
        io.private[report_name] = ET.tostring(report_root)
        marked = self.safe(P.project_failure(io))
        self.assertEqual(marked['failureMarkers'], {key: True for key in P.FIXED_MARKERS})
        self.assertFalse(marked['firstCauseProven'])
        io = MemoryIO(); io.report(first, count=2)
        result = self.safe(P.project_failure(io))
        self.assertEqual(result['counts']['notReported'], 32)
        self.assertEqual(result['notReportedMeaning'], 'EXECUTION_UNESTABLISHED')
        self.assertEqual(len(result['classes']), 8)

    def test_04_unsafe_or_inconsistent_xml_never_partial_projection(self):
        for mutate in ('doctype', 'entity', 'duplicate', 'wrong-method', 'wrong-class', 'counts', 'two-results', 'malformed'):
            with self.subTest(mutate=mutate):
                io = MemoryIO(); first = next(iter(P.EXPECTED)); filename = io.report(first)
                root = ET.fromstring(io.private[filename])
                if mutate == 'duplicate': root.append(copy.deepcopy(root.find('testcase')))
                if mutate == 'wrong-method': root.find('testcase').set('name', SECRET)
                if mutate == 'wrong-class': root.find('testcase').set('classname', SECRET)
                if mutate == 'counts': root.set('errors', '1')
                if mutate == 'two-results':
                    ET.SubElement(root.find('testcase'), 'error'); ET.SubElement(root.find('testcase'), 'failure')
                data = ET.tostring(root)
                if mutate == 'doctype': data = b'<!DOCTYPE testsuite>' + data
                if mutate == 'entity': data = b'<!ENTITY x "secret">' + data
                if mutate == 'malformed': data = b'<testsuite ' + SECRET.encode()
                io.private[filename] = data
                result = self.safe(P.project_failure(io))
                self.assertEqual(result['status'], 'REFUSED')
                self.assertNotIn('counts', result)

    def test_05_build_markers_unknown_categories_and_no_first_cause_claim(self):
        for log, expected in ((b'[ERROR] COMPILATION ERROR :', 'BUILD_FAILURE'),
                (b'Cannot access synthetic in offline mode artifact has not been downloaded', 'BUILD_FAILURE'),
                (SECRET.encode(), 'NO_REPORTS')):
            io = MemoryIO(); io.private['maven.stderr.log'] = log
            result = self.safe(P.project_failure(io))
            self.assertEqual(result['classification'], expected)
            self.assertEqual(result['counts']['notReported'], 34)
            self.assertFalse(result['firstCauseProven'])
        io = MemoryIO(); io.private['maven.stderr.log'] = (
            SECRET + '\nprivate.company.SecretException\nSQLSTATE: 12345\nSQL State: 28P01\n'
            'Migration V0123__' + SECRET + ' failed\n').encode()
        result = self.safe(P.project_failure(io))
        self.assertEqual(result['exceptionCategories'], ['GENERIC_UNKNOWN'])
        self.assertEqual(result['sqlStates'], ['28P01', 'GENERIC_UNKNOWN'])
        self.assertEqual(result['migrationVersions'], ['V123'])
        self.assertEqual(result['reportCount'], 0)
        for marker, literals in P.FIXED_MARKERS.items():
            for literal in literals:
                io = MemoryIO(); io.private['maven.stderr.log'] = (SECRET + '\n' + literal).encode()
                marked = self.safe(P.project_failure(io))
                self.assertEqual(marked['failureMarkers'], {key: key == marker for key in P.FIXED_MARKERS})
                self.assertFalse(marked['firstCauseProven'])
        io = MemoryIO(); name = io.report(next(iter(P.EXPECTED)))
        report_root = ET.fromstring(io.private[name])
        report_root.find('properties/property').set('value', '\n'.join(v[0] for v in P.FIXED_MARKERS.values()))
        io.private[name] = ET.tostring(report_root)
        self.assertEqual(P.project_failure(io)['failureMarkers'], {key: False for key in P.FIXED_MARKERS})

    def test_06_second_cut_drift_and_unexpected_private_exception_are_sanitized(self):
        for changed in ('exit.json', 'maven.stdout.log', 'inventory'):
            io = MemoryIO(); io.changed = changed
            result = self.safe(P.project_failure(io))
            self.assertEqual(result['code'], 'INPUT_CHANGED')
        io = MemoryIO(); original = io.read_public
        def changed_public(name):
            value = original(name)
            return (value[0] + b'x', value[1]) if io.inventory_calls > 1 and name == 'source' else value
        io.read_public = changed_public
        self.assertEqual(self.safe(P.project_failure(io))['code'], 'INPUT_CHANGED')
        io = MemoryIO()
        with mock.patch.object(io, 'report_inventory', side_effect=ValueError(SECRET)):
            result = self.safe(P.project_failure(io))
            self.assertEqual(result['code'], 'GENERIC_UNKNOWN')


if __name__ == '__main__':
    unittest.main(verbosity=2)

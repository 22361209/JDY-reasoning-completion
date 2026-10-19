"""One fixed-run, read-only diagnostic. No acceptance claim or automatic rerun.

Only root's separate public approval enables the CLI. All private I/O is confined
to exit.json, the two Maven streams, and the eight original Surefire XML paths.
No exception text, XML attributes beyond fixed identities, messages, properties,
SQL, stack traces, log lines, or private paths are emitted. Missing methods mean
not reported / execution unestablished, not proof that they never started.
"""
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import sys
import xml.etree.ElementTree as ET

RUN_ID = "1e70b110ef0647d08584a0a24a46facd"
OWNED = "/private/tmp/a119-fresh." + RUN_ID
ROOT = "/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/tools/a224-a119-java-fresh"
OUTPUT = "/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-java-fresh-20261019-1221"
EVIDENCE = OUTPUT + "/evidence"
REPORTS = OWNED + "/backend/target/surefire-reports"
SOURCE = EVIDENCE + "/a119-maven-failure-projector.py"
APPROVAL = EVIDENCE + "/A119-MAVEN-PROJECTION-APPROVAL.json"
MAX_REPORT = 8 * 1024 * 1024
MAX_LOG = 8 * 1024 * 1024
MAX_PUBLIC = 256 * 1024
MAX_ENTRIES = 32
EXPECTED = {
    'com.jdy.erp.system.application.AccountSetManagementServiceTest': 6,
    **{'com.jdy.erp.system.tenant.' + name: count for name, count in (
        ('TenantMasterDataBomNumberingIsolationTest', 4), ('TenantInventoryIsolationTest', 3),
        ('TenantSalesChainIsolationTest', 2), ('TenantPurchaseChainIsolationTest', 3),
        ('TenantProductionChainIsolationTest', 10), ('TenantOutsourcingChainIsolationTest', 5),
        ('TenantReportingIsolationTest', 1))}}
PUBLIC = {
    'manifest': (ROOT + '/inputs/ORIGINAL-SOURCES.json', '3ad36c0c7242c6afd26925d0c7142e086995b8d919df5c0e9ab6e15d8a85f029'),
    'originalProjection': (ROOT + '/scripts/public_projection.py', '88271fd6d539482da85b0e9f7e57f8cfec99f94be4a2b189d91765b5f726d924'),
    'originalValidator': (ROOT + '/scripts/surefire_reports.py', 'e67fb72953fb1060596dc0043ebba8c01d9e1f0851701a84212b627a5db6ca4c'),
    'failure': (OUTPUT + '/actual/failure-1792386515338678000-74565.json', '36f55451cbd0bde3a2ca9ec272abb7be3609dff69d6e79aca75948448a2deb20'),
    'outer': (EVIDENCE + '/JAVA-OUTER-EXECUTION.json', '38b3ef50a1591635c98791dca8742e110f660501d7897aa6140e77f7c6b924c0'),
    'outerAttestation': (EVIDENCE + '/ROOT-OUTER-EXIT-ATTESTATION.json', '59928d67edd0bafa733f82ead5418b370d120da30008ce97bea9fb1d0bddaf10'),
    'postflight': (EVIDENCE + '/INDEPENDENT-POSTFLIGHT.json', '4ed20dbdb316710782b428b7b4e54c734ff970170cfd47f3d6370f69b51c12c5'),
    'postflightAttestation': (EVIDENCE + '/ROOT-POSTFLIGHT-EXIT-ATTESTATION.json', '2ee26e6d66e6a0e8fcaf22b30b50fd3228e74b97c9fc52d4fa17da739affc834'),
}
REPORT_NAMES = {'TEST-' + name + '.xml': name for name in EXPECTED}
PRIVATE = {'exit.json': OWNED + '/exit.json',
           'maven.stdout.log': OWNED + '/maven.stdout.log',
           'maven.stderr.log': OWNED + '/maven.stderr.log',
           **{name: REPORTS + '/' + name for name in REPORT_NAMES}}
EXCEPTIONS = frozenset((
    'java.lang.AssertionError', 'java.lang.IllegalStateException',
    'java.lang.IllegalArgumentException', 'java.lang.ExceptionInInitializerError',
    'org.opentest4j.AssertionFailedError',
    'org.springframework.beans.factory.BeanCreationException',
    'org.springframework.beans.factory.UnsatisfiedDependencyException',
    'org.springframework.jdbc.BadSqlGrammarException',
    'org.springframework.dao.DataIntegrityViolationException',
    'org.postgresql.util.PSQLException', 'org.flywaydb.core.api.FlywayException',
    'org.flywaydb.core.internal.command.DbMigrate$FlywayMigrateException',
    'org.flywaydb.core.internal.sqlscript.FlywaySqlScriptException'))
SQLSTATES = frozenset(('28P01', '42501', '42P01', '42703', '23505', '23503',
                      '08001', '08006', '3F000', '55000', 'XX000'))
FIXED_MARKERS = {
    'passwordResetPropertiesMentioned': ('com.jdy.erp.system.security.PasswordResetRequestProperties',),
    'configurationBindingFailure': ('org.springframework.boot.context.properties.bind.BindException',
                                    'org.springframework.boot.context.properties.ConfigurationPropertiesBindException'),
    'applicationContextFailure': ('Failed to load ApplicationContext',),
    'connectionRefused': ('Connection refused',),
}
CODES = frozenset(('ADMISSION_REFUSED', 'PUBLIC_PIN_CHANGED', 'CLOSURE_UNPROVEN',
                   'PATH_REFUSED', 'INPUT_UNSAFE', 'INPUT_CHANGED', 'INPUT_BOUND_EXCEEDED',
                   'REPORT_SCHEMA_REFUSED', 'GENERIC_UNKNOWN'))


class Refused(Exception):
    pass


def require(condition, code):
    if not condition:
        raise Refused(code)


def _identity(info):
    return tuple(getattr(info, name) for name in (
        "st_dev", "st_ino", "st_uid", "st_gid", "st_mode", "st_nlink",
        "st_size", "st_mtime_ns", "st_ctime_ns"))


def digest(data):
    return hashlib.sha256(data).hexdigest()


def object_json(data):
    def unique(pairs):
        value = {}
        for key, item in pairs:
            require(key not in value, 'INPUT_UNSAFE')
            value[key] = item
        return value
    value = json.loads(data.decode('utf-8'), object_pairs_hook=unique,
                       parse_constant=lambda _: (_ for _ in ()).throw(Refused('INPUT_UNSAFE')))
    require(type(value) is dict, 'INPUT_UNSAFE')
    return value


class FixedIO:
    """Strict fixed path reader. os_api exists solely for in-memory boundary tests.

    Every path component is opened relative to a held directory fd with NOFOLLOW.
    Parent replacement is checked against the still-held parent fd before return.
    Only the exact report directory can be enumerated; enumeration stops at 33.
    """
    def __init__(self, os_api=os):
        self.os = os_api

    def _directories(self, path):
        require(type(path) is str and str(Path(path)) == path and path.startswith('/')
                and '..' not in Path(path).parts, 'PATH_REFUSED')
        opened = []
        try:
            fd = self.os.open('/', os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
            opened.append((fd, None, '/', self.os.fstat(fd)))
            current = ''
            for part in Path(path).parts[1:]:
                current += '/' + part
                before = self.os.stat(part, dir_fd=fd, follow_symlinks=False)
                require(stat.S_ISDIR(before.st_mode), 'PATH_REFUSED')
                if current == OWNED or current.startswith(OWNED + '/'):
                    require(before.st_uid == self.os.getuid()
                            and stat.S_IMODE(before.st_mode) == 0o700, 'INPUT_UNSAFE')
                child = self.os.open(part, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=fd)
                opened.append((child, fd, part, before))
                require(_identity(before) == _identity(self.os.fstat(child)), 'INPUT_CHANGED')
                fd = child
            return opened
        except BaseException:
            for item in reversed(opened):
                self.os.close(item[0])
            raise

    def _close_directories(self, opened, verify):
        try:
            if verify:
                for fd, parent, part, before in opened:
                    after = (self.os.stat(part, dir_fd=parent, follow_symlinks=False)
                             if parent is not None else self.os.stat('/', follow_symlinks=False))
                    # Ancestor contents can change independently; their inode,
                    # ownership and permissions must still name the held fd.
                    for item in (self.os.fstat(fd), after):
                        require((item.st_dev, item.st_ino, item.st_uid, item.st_gid, item.st_mode)
                                == (before.st_dev, before.st_ino, before.st_uid,
                                    before.st_gid, before.st_mode), 'INPUT_CHANGED')
        finally:
            for item in reversed(opened):
                self.os.close(item[0])

    def _read(self, path, private, maximum, started=None, empty=False):
        opened = self._directories(str(Path(path).parent))
        fd = None
        try:
            parent = opened[-1][0]
            name = Path(path).name
            before = self.os.stat(name, dir_fd=parent, follow_symlinks=False)
            mode = stat.S_IMODE(before.st_mode)
            require(stat.S_ISREG(before.st_mode) and before.st_uid == self.os.getuid()
                    and before.st_nlink == 1 and (mode == 0o600 if private else mode & 0o022 == 0)
                    and (0 if empty else 1) <= before.st_size <= maximum
                    and (started is None or before.st_mtime_ns >= started), 'INPUT_UNSAFE')
            fd = self.os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=parent)
            require(_identity(before) == _identity(self.os.fstat(fd)), 'INPUT_CHANGED')
            data = bytearray()
            while len(data) <= maximum:
                block = self.os.read(fd, min(65536, maximum + 1 - len(data)))
                if not block:
                    break
                data.extend(block)
            require(len(data) == before.st_size and len(data) <= maximum, 'INPUT_BOUND_EXCEEDED')
            require(_identity(before) == _identity(self.os.fstat(fd))
                    == _identity(self.os.stat(name, dir_fd=parent, follow_symlinks=False)), 'INPUT_CHANGED')
            return bytes(data), (_identity(before), digest(data))
        finally:
            try:
                if fd is not None:
                    self.os.close(fd)
            finally:
                self._close_directories(opened, True)

    def read_public(self, name):
        require(name in PUBLIC or name in ('approval', 'source'), 'PATH_REFUSED')
        path = APPROVAL if name == 'approval' else SOURCE if name == 'source' else PUBLIC[name][0]
        return self._read(path, False, MAX_PUBLIC)

    def read_private(self, name, started=None):
        require(name in PRIVATE, 'PATH_REFUSED')
        maximum = 16384 if name == 'exit.json' else MAX_LOG if name.endswith('.log') else MAX_REPORT
        return self._read(PRIVATE[name], True, maximum, started, name.endswith('.log'))

    def report_inventory(self):
        # Absence is checked again at the end, and never establishes execution.
        try:
            opened = self._directories(REPORTS)
        except FileNotFoundError:
            return (), ('ABSENT',)
        try:
            before = _identity(self.os.fstat(opened[-1][0]))
            names = []
            with self.os.scandir(opened[-1][0]) as rows:
                for index, row in enumerate(rows):
                    require(index < MAX_ENTRIES, 'INPUT_BOUND_EXCEEDED')
                    name = row.name
                    if name.startswith('TEST-') or name.lower().endswith('.xml'):
                        require(name in REPORT_NAMES, 'REPORT_SCHEMA_REFUSED')
                        names.append(name)
            require(len(names) == len(set(names)) and len(names) <= 8, 'REPORT_SCHEMA_REFUSED')
            require(before == _identity(self.os.fstat(opened[-1][0])), 'INPUT_CHANGED')
            return tuple(sorted(names)), before
        finally:
            self._close_directories(opened, True)


def admission(io):
    # Nothing private is accessed until all public pins and explicit approval pass.
    records = {name: io.read_public(name) for name in ('approval', 'source', *PUBLIC)}
    approval = object_json(records['approval'][0])
    require(set(approval) == {'status', 'runId', 'projectorSha256', 'publicPins',
                             'actualProjectionApproved', 'maximumActualRuns'}
            and approval['status'] == 'APPROVED' and approval['runId'] == RUN_ID
            and approval['actualProjectionApproved'] is True
            and type(approval['maximumActualRuns']) is int and approval['maximumActualRuns'] == 1
            and approval['projectorSha256'] == digest(records['source'][0])
            and approval['publicPins'] == {key: value[1] for key, value in PUBLIC.items()}, 'ADMISSION_REFUSED')
    for name, (_, sha) in PUBLIC.items():
        require(digest(records[name][0]) == sha, 'PUBLIC_PIN_CHANGED')
    # Hash-bound historical public closure records; exact finite predicates are
    # repeated so a later rebind cannot accidentally weaken the admission rule.
    outer, att, post, postatt, failure = [object_json(records[name][0]) for name in
                                         ('outer', 'outerAttestation', 'postflight', 'postflightAttestation', 'failure')]
    require(all(value['runId'] == RUN_ID for value in (outer, att, post, postatt, failure))
            and outer['childStarted'] is True and outer['childClosed'] is True
            and type(outer['childExitCode']) is int and outer['childExitCode'] == 1
            and outer['watchdogTimedOut'] is False and outer['waitError'] is False
            and outer['outerCancelled'] is False
            and att['closed'] is True and att['actualOuterExitCode'] == 1
            and att['source']['sha256'] == PUBLIC['outer'][1]
            and post['childClosed'] is True and post['childExitCode'] == 1
            and post['oldResourcesPreserved'] is True and post['cleanupAttempted'] is False
            and postatt['closed'] is True and postatt['actualOuterExitCode'] == 0
            and postatt['readOnly'] is True and postatt['source']['sha256'] == PUBLIC['postflight'][1]
            and failure['phase'] == 'maven_execution'
            and failure['code'] == 'ORIGINAL_METHODS_FAILED_RETAIN'
            and failure['automaticRerun'] is False, 'CLOSURE_UNPROVEN')
    methods = object_json(records['manifest'][0])['methods']
    require(type(methods) is dict and set(methods) == set(EXPECTED), 'PUBLIC_PIN_CHANGED')
    for name, count in EXPECTED.items():
        require(type(methods[name]) is list and len(methods[name]) == count
                and len(set(methods[name])) == count
                and all(type(item) is str and re.fullmatch(r'[A-Za-z_$][A-Za-z0-9_$]*', item)
                        for item in methods[name]), 'PUBLIC_PIN_CHANGED')
    return records, methods


def exit_record(data):
    value = object_json(data)
    require(set(value) == {'exitCode', 'signal', 'startedNs', 'endedNs', 'childWaitCompleted',
                          'processGroupEmpty', 'outputDescriptorsClosed', 'originalBatchInvoked',
                          'all34Executed', 'cancelledOrTimedOut'}
            and type(value['exitCode']) is int and 1 <= value['exitCode'] <= 255
            and value['signal'] is None and type(value['startedNs']) is int
            and type(value['endedNs']) is int and 0 < value['startedNs'] <= value['endedNs']
            and all(value[name] is True for name in ('childWaitCompleted', 'processGroupEmpty',
                                                    'outputDescriptorsClosed', 'originalBatchInvoked'))
            and value['all34Executed'] is False and value['cancelledOrTimedOut'] is False,
            'CLOSURE_UNPROVEN')
    return value


def categories(text, exceptions, sqlstates, versions):
    # Only fixed literals can be projected. Unknown captured categories collapse
    # to one enum; migration identifiers are numeric V1..V9999, never filenames.
    for name in re.findall(r'(?<![\w.$])(?:[a-zA-Z_$][\w$]*\.)+[A-Za-z_$][\w$]*(?:Exception|Error)(?![\w.$])', text):
        exceptions.add(name if name in EXCEPTIONS else 'GENERIC_UNKNOWN')
    for code in re.findall(r'\bSQL(?:\s*State|STATE|State)\s*[:=]\s*([A-Z0-9]{5})(?![A-Z0-9])', text):
        sqlstates.add(code if code in SQLSTATES else 'GENERIC_UNKNOWN')
    for version in re.findall(r'\bMigration V([0-9]{1,4})__[A-Za-z0-9_]+[^\r\n]{0,256}\bfailed\b', text):
        number = int(version)
        if 1 <= number <= 9999:
            versions.add('V' + str(number))


def fixed_markers(text, markers):
    for key, literals in FIXED_MARKERS.items():
        markers[key] |= any(literal in text for literal in literals)


def parse_report(name, data, methods, exceptions, sqlstates, versions, markers):
    text = data.decode('utf-8-sig', errors='strict')
    require('\x00' not in text and '<!DOCTYPE' not in text and '<!ENTITY' not in text,
            'REPORT_SCHEMA_REFUSED')
    root = ET.fromstring(text)
    class_name = REPORT_NAMES[name]
    require(root.tag == 'testsuite' and root.get('name') == class_name, 'REPORT_SCHEMA_REFUSED')
    # Accept only one flat Surefire suite, with its normal non-result sections.
    require(all(child.tag in ('testcase', 'properties', 'system-out', 'system-err') for child in root),
            'REPORT_SCHEMA_REFUSED')
    counts = dict(passed=0, failed=0, errors=0, skipped=0, notReported=EXPECTED[class_name])
    seen = set()
    for case in root.findall('testcase'):
        method = case.get('name')
        require(case.get('classname') == class_name and method in methods[class_name]
                and method not in seen and all(child.tag in ('failure', 'error', 'skipped', 'system-out', 'system-err')
                                              for child in case), 'REPORT_SCHEMA_REFUSED')
        seen.add(method)
        terminals = [child for child in case if child.tag in ('failure', 'error', 'skipped')]
        require(len(terminals) <= 1, 'REPORT_SCHEMA_REFUSED')
        result = {'failure': 'failed', 'error': 'errors', 'skipped': 'skipped'}[terminals[0].tag] if terminals else 'passed'
        counts[result] += 1
        counts['notReported'] -= 1
        for terminal in terminals:
            if terminal.tag != 'skipped':
                error_type = terminal.get('type', '')
                exceptions.add(error_type if error_type in EXCEPTIONS else 'GENERIC_UNKNOWN')
                failure_text = terminal.get('message', '') + '\n' + ''.join(terminal.itertext())
                categories(failure_text, exceptions, sqlstates, versions)
                fixed_markers(error_type + '\n' + failure_text, markers)
    for key, expected in (('tests', len(seen)), ('failures', counts['failed']),
                          ('errors', counts['errors']), ('skipped', counts['skipped'])):
        raw = root.get(key, '')
        require(re.fullmatch(r'0|[1-9][0-9]{0,2}', raw) is not None and int(raw) == expected,
                'REPORT_SCHEMA_REFUSED')
    return {'className': class_name, **counts}


def _project(io):
    public, methods = admission(io)
    inputs = {'exit.json': io.read_private('exit.json')}
    closed = exit_record(inputs['exit.json'][0])
    inventory = io.report_inventory()
    names = inventory[0]
    exceptions, sqlstates, versions = set(), set(), set()
    markers = {key: False for key in FIXED_MARKERS}
    build = dict(compilationFailure=False, offlineArtifactFailure=False)
    for name in ('maven.stdout.log', 'maven.stderr.log'):
        inputs[name] = io.read_private(name, closed['startedNs'])
        text = inputs[name][0].decode('utf-8', errors='replace')
        build['compilationFailure'] |= '[ERROR] COMPILATION ERROR' in text
        build['offlineArtifactFailure'] |= ('Cannot access ' in text and 'in offline mode' in text
                                            and 'has not been downloaded' in text)
        categories(text, exceptions, sqlstates, versions)
        fixed_markers(text, markers)
    rows = {}
    for name in names:
        inputs[name] = io.read_private(name, closed['startedNs'])
        rows[REPORT_NAMES[name]] = parse_report(name, inputs[name][0], methods, exceptions, sqlstates, versions, markers)
    classes = [rows.get(name, {'className': name, 'passed': 0, 'failed': 0, 'errors': 0,
                              'skipped': 0, 'notReported': count}) for name, count in EXPECTED.items()]
    counts = {name: sum(row[name] for row in classes) for name in
              ('passed', 'failed', 'errors', 'skipped', 'notReported')}
    require(sum(counts.values()) == 34, 'REPORT_SCHEMA_REFUSED')
    for name, original in inputs.items():
        require(io.read_private(name, None if name == 'exit.json' else closed['startedNs']) == original,
                'INPUT_CHANGED')
    require(io.report_inventory() == inventory, 'INPUT_CHANGED')
    for name, original in public.items():
        require(io.read_public(name) == original, 'INPUT_CHANGED')
    classification = ('JUNIT_FAILURE' if counts['failed'] + counts['errors'] else
                      'BUILD_FAILURE' if not names and any(build.values()) else
                      'NO_REPORTS' if not names else 'INCOMPLETE_OR_OTHER_MAVEN_FAILURE')
    return {'status': 'PROJECTED', 'runId': RUN_ID, 'mavenExitCode': closed['exitCode'],
            'closure': {'outerClosed': True, 'rootPostflightClosed': True,
                        'childWaitCompleted': True, 'processGroupEmpty': True, 'outputDescriptorsClosed': True},
            'reportCount': len(names), 'expectedClasses': 8, 'expectedMethods': 34,
            'counts': counts, 'classes': classes, 'classification': classification,
            'notReportedMeaning': 'EXECUTION_UNESTABLISHED',
            'exceptionCategories': sorted(exceptions), 'sqlStates': sorted(sqlstates),
            'migrationVersions': sorted(versions, key=lambda item: int(item[1:])),
            'buildMarkers': build, 'failureMarkers': markers, 'firstCauseProven': False,
            'firstCauseStatus': 'NOT_ESTABLISHED_BY_FINITE_REPORTS',
            'originalWholeAccepted': False, 'rawContentExported': False,
            'automaticRerun': False, 'publicPins': {name: value[1] for name, value in PUBLIC.items()}}


def project_failure(io):
    """Never return or chain an input-derived exception, even on malformed XML."""
    try:
        return _project(io)
    except Refused as error:
        code = error.args[0] if error.args and error.args[0] in CODES else 'GENERIC_UNKNOWN'
    except Exception:
        code = 'GENERIC_UNKNOWN'
    return {'status': 'REFUSED', 'runId': RUN_ID, 'code': code,
            'originalWholeAccepted': False, 'rawContentExported': False, 'automaticRerun': False}


if __name__ == '__main__':
    result = (project_failure(FixedIO()) if sys.argv[1:] == ['--approved-once'] else
              {'status': 'REFUSED', 'runId': RUN_ID, 'code': 'ADMISSION_REFUSED',
               'originalWholeAccepted': False, 'rawContentExported': False, 'automaticRerun': False})
    print(json.dumps(result, sort_keys=True, separators=(',', ':')))
    raise SystemExit(0 if result['status'] == 'PROJECTED' else 1)

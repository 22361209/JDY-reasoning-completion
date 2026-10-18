"""Read-only strict validation of the original eight Surefire reports."""
import json, os, stat, sys, xml.etree.ElementTree as ET
from pathlib import Path

EXPECTED = {
    'com.jdy.erp.system.application.AccountSetManagementServiceTest': 6,
    **{'com.jdy.erp.system.tenant.' + name: count for name, count in (
        ('TenantMasterDataBomNumberingIsolationTest', 4), ('TenantInventoryIsolationTest', 3),
        ('TenantSalesChainIsolationTest', 2), ('TenantPurchaseChainIsolationTest', 3),
        ('TenantProductionChainIsolationTest', 10), ('TenantOutsourcingChainIsolationTest', 5),
        ('TenantReportingIsolationTest', 1))}}

def validate(directory, started_ns, original_methods):
    if set(original_methods) != set(EXPECTED) or any(len(set(original_methods[n])) != c for n, c in EXPECTED.items()):
        raise ValueError('A119_ORIGINAL_METHOD_MANIFEST_REQUIRED')
    directory = Path(directory)
    if any(p.is_symlink() for p in (directory, *directory.parents)) or not directory.is_dir():
        raise ValueError('A119_REPORT_DIRECTORY_INVALID')
    reports = list(directory.glob('TEST-*.xml'))
    if len(reports) != 8:
        raise ValueError('A119_EXACT_EIGHT_REPORTS_REQUIRED')
    seen = set()
    for report in reports:
        if report.is_symlink() or not report.is_file() or report.stat().st_mtime_ns < started_ns:
            raise ValueError('A119_STALE_OR_NONREGULAR_REPORT')
        fd = os.open(report, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        with os.fdopen(fd, 'rb') as handle:
            info = os.fstat(handle.fileno())
            if not stat.S_ISREG(info.st_mode):
                raise ValueError('A119_NONREGULAR_OPEN_REPORT')
            if info.st_mtime_ns < started_ns or info.st_size > 8 * 1024 * 1024:
                raise ValueError('A119_STALE_OR_OVERSIZE_REPORT')
            data = handle.read(8 * 1024 * 1024 + 1)
            if len(data) > 8 * 1024 * 1024:
                raise ValueError('A119_OVERSIZE_READ_REPORT')
            text = data.decode('utf-8-sig', errors='strict')
        if '\x00' in text or '<!DOCTYPE' in text or '<!ENTITY' in text:
            raise ValueError('A119_UNSAFE_XML')
        suite = ET.fromstring(text)
        name = suite.get('name')
        if suite.tag != 'testsuite' or name not in EXPECTED or name in seen:
            raise ValueError('A119_SUITE_IDENTITY_INVALID')
        seen.add(name)
        if report.name != 'TEST-' + name + '.xml':
            raise ValueError('A119_REPORT_NAME_INVALID')
        if int(suite.get('tests', '-1')) != EXPECTED[name]:
            raise ValueError('A119_TEST_COUNT_INVALID')
        if any(int(suite.get(k, '-1')) != 0 for k in ('failures', 'errors', 'skipped')):
            raise ValueError('A119_TESTS_NOT_ALL_PASSED')
        cases = suite.findall('testcase')
        names = [case.get('name') for case in cases]
        if len(cases) != EXPECTED[name] or len(set(names)) != len(names) or any(not n for n in names):
            raise ValueError('A119_TESTCASE_COUNT_OR_DUPLICATE')
        if any(case.get('classname') != name or any(case.find(k) is not None for k in ('failure','error','skipped')) for case in cases):
            raise ValueError('A119_TESTCASE_IDENTITY_OR_RESULT')
        if set(names) != set(original_methods[name]):
            raise ValueError('A119_ORIGINAL_METHODS_NOT_PRESERVED')
    if seen != set(EXPECTED):
        raise ValueError('A119_SUITE_SET_INVALID')
    return dict(suites=8, tests=34, failures=0, errors=0, skipped=0)

if __name__ == '__main__':
    if len(sys.argv) != 4:
        raise SystemExit('Usage: a119-surefire-reports.py OWNED_REPORT_DIRECTORY STARTED_NS ORIGINAL_MANIFEST')
    methods = json.loads(Path(sys.argv[3]).read_text())['methods']
    print(json.dumps(validate(sys.argv[1], int(sys.argv[2]), methods)))

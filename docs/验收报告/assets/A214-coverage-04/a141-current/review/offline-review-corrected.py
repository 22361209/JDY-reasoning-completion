"""Root-only single A141 system run with bounded private evidence preservation.

Ready: verification/a214/a141-ready.json, with ok, independentReviewPassed,
sourcePins=[{path: repository-relative path, sha256: exact SHA-256}].
This file is a candidate; only the root executor may run it after review.
"""
import datetime
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import tempfile
import time

ROOT = Path('/Users/linzhenyue/Projects/JDY 推理补完')
BASE = ROOT / 'verification/a214/a141-01'
READY = ROOT / 'verification/a214/a141-ready.json'
SCRIPT = 'scripts/a141-formal-settlement-regression.mjs'
LATEST = ROOT / 'verification/regression-tier-area-system-only-a141-formal-settlement-regression-latest.json'
RUNTIME = ROOT / 'verification/a207/isolated-runtime-state.json'
APP = ROOT / 'verification/a207/application-state.json'
RUNTIME_SHA = '38e9612503d5141378f4864e18819d5d246ec62621ef80a80704c15ef0ed0d3d'
APP_SHA = 'aa969a7fcf4cbd5768cce45a2d409933d3555ad08a0d07e5816412224cecf832'
RUN = re.compile(r'[0-9]{14}-[0-9a-f]{8}\Z')
UUID = re.compile(r'[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\Z')
CONTROL = re.compile(r'verification/a209-r6/(a141_main|a141_fault)-([0-9a-f]{16})-([0-9]{3})-([a-z0-9-]+)\.json\Z')
COVERAGE = frozenset(('permissions', 'retiredRoutes', 'zeroDraftNegativeCas',
    'exactMoneyAndWideVersion', 'cnyUsdReceiptPayment', 'multiSourceMultiAccount',
    'validationBoundaries', 'concurrentAudit', 'reverseAtomicity', 'legacy',
    'listsAndSelectors', 'tenantIsolation', 'purchaseCurrencyChain',
    'purchaseReturnGuards', 'salesCurrencyChains', 'browser', 'operationLogs'))
CLOSED_FLAGS = ('attempted', 'ownershipVerified', 'ownershipRecheckPassed',
    'clientsClosed', 'requestsDrained', 'identitiesClosed', 'removed',
    'otherAccountsUnchanged', 'sharedAdminUnchanged', 'ok')
RESIDUE_KEYS = frozenset(('customers', 'suppliers', 'accounts', 'receivables',
    'payables', 'receipts', 'payments', 'logs', 'chainBusiness', 'chainFinance',
    'chainTransactions', 'chainStockBalance'))


def need(condition, category):
    if not condition:
        raise ValueError(category)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def now():
    return datetime.datetime.now(datetime.timezone.utc).isoformat()


def stable(path):
    before = path.lstat()
    key = lambda s: (s.st_dev, s.st_ino, s.st_mode, s.st_uid, s.st_nlink,
                     s.st_size, s.st_mtime_ns, s.st_ctime_ns)
    need(stat.S_ISREG(before.st_mode) and before.st_nlink == 1
         and before.st_uid == os.getuid() and before.st_size <= 64 * 1024 * 1024,
         'UNSAFE_OR_OVERSIZED_FILE')
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW), 'rb') as stream:
        need(key(os.fstat(stream.fileno())) == key(before), 'FILE_OPEN_RACE')
        raw = stream.read()
        need(key(os.fstat(stream.fileno())) == key(before), 'FILE_READ_RACE')
    need(key(path.lstat()) == key(before), 'FILE_PATH_RACE')
    return raw, list(key(before))


def save(path, raw):
    with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600), 'wb') as stream:
        stream.write(raw)
        stream.flush()
        os.fsync(stream.fileno())


def write(path, value):
    save(path, (json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False) + '\n').encode())


def append(path, value):
    descriptor = os.open(path, os.O_WRONLY | os.O_APPEND | os.O_CREAT | os.O_NOFOLLOW, 0o600)
    with os.fdopen(descriptor, 'ab') as stream:
        stream.write((json.dumps(value, ensure_ascii=False, allow_nan=False) + '\n').encode())
        stream.flush()
        os.fsync(stream.fileno())


def candidates():
    result = []
    for directory in (ROOT / 'verification/a141-formal-settlement').glob('*'):
        if directory.is_symlink() or not directory.is_dir() or not RUN.fullmatch(directory.name):
            continue
        result += [p for p in (directory / 'result.json', directory / 'business-recovery.json') if p.exists()]
        screenshots = directory / 'screenshots'
        if not screenshots.is_symlink():
            result += list(screenshots.glob('*.png'))
    for label in ('a141_main', 'a141_fault'):
        result += list((ROOT / 'verification/a209-r6').glob(label + '-*.json'))
    return sorted(result)


def nested(value, *keys):
    for key in keys:
        if not isinstance(value, dict):
            return None
        value = value.get(key)
    return value


def instant(value):
    need(isinstance(value, str), 'TIMESTAMP_MISSING')
    parsed = datetime.datetime.fromisoformat(value.replace('Z', '+00:00'))
    need(parsed.tzinfo is not None, 'TIMESTAMP_NOT_QUALIFIED')
    return parsed


def relative(value):
    need(isinstance(value, str), 'ARTIFACT_PATH_MISSING')
    path = Path(value)
    was_absolute = path.is_absolute()
    if was_absolute:
        path = path.relative_to(ROOT)
    need(not path.is_absolute() and '..' not in path.parts and (was_absolute or str(path) == value),
         'ARTIFACT_PATH_INVALID')
    return str(path)



private=Path('/var/folders/97/7tqts6sx2hl16hrmyjjzmy6m0000gn/T/a214-a141-preserved-v9b5nlhn')
journal=json.loads((private/'capture-journal.json').read_text())
intent=json.loads((private/'intent.json').read_text())
result=json.loads((private/'completion.json').read_text())
for k in ['captureValidationFailed','validationPhase']: result.pop(k,None)
runtime=stable(RUNTIME)[0]; application=stable(APP)[0]
old=stable(private/'previous-latest.json')[0]
limit_hit=result['captureLimitHit']
def save(path,raw): pass
phase = 'runtime'
try:
    result['runtimeUnchanged'] = stable(RUNTIME)[0] == runtime and stable(APP)[0] == application
    phase = 'parent-publication'
    parent_raw = stable(LATEST)[0]
    # Preserve raw publication before parsing, even if malformed or preflight-only.
    save(private / 'observed-parent-summary.json', parent_raw)
    result['parentRawSha256'] = sha(parent_raw)
    need(parent_raw != old, 'PREVIOUS_LATEST_UNCHANGED')
    parent = json.loads(parent_raw)
    rows = parent['results']
    need(parent['tier'] == 'area:system' and parent['expectedTotal'] == 1 and parent['total'] == 1
         and len(rows) == 1 and rows[0]['script'] == SCRIPT, 'PARENT_SELECTION_MISMATCH')
    baseline_doc = json.loads(stable(private / 'execution-baseline.json')[0])
    need(baseline_doc['runId'] == parent['runId']
         and baseline_doc['baseline']['rootDigest'] == parent['executionIntegrity']['rootDigest'], 'EXECUTION_BASELINE_MISMATCH')
    save(BASE / 'parent-summary.json', parent_raw)
    result.update({key: parent.get(key) for key in ('runId', 'ok', 'total', 'expectedTotal', 'badCount')})
    phase = 'child-result'
    run_sources = {e['source'] for e in journal if re.fullmatch(r'verification/a141-formal-settlement/[0-9]{14}-[0-9a-f]{8}/result\.json', e['source'])}
    need(len(run_sources) == 1, 'CHILD_RESULT_AMBIGUOUS')
    source = next(iter(run_sources))
    rid = source.split('/')[2]
    need({e['childRunId'] for e in journal} == {rid}, 'CAPTURED_CHILD_RUN_MISMATCH')
    latest = {}
    for entry in journal:
        latest[entry['source']] = entry

    def document(source):
        entry = latest[source]
        raw = stable(Path(entry['privateObject']))[0]
        need(sha(raw) == entry['sha256'] and len(raw) == entry['bytes'], 'PRIVATE_OBJECT_CHANGED')
        value = json.loads(raw)
        need(value['runId'] == rid, 'ARTIFACT_RUN_MISMATCH')
        return value

    child = document(source)
    need(child['runId'] == rid and relative(child['runResultPath']) == source, 'RESULT_PATH_MISMATCH')
    need(instant(intent['startedAt']) <= instant(parent['startedAt']) <= instant(rows[0]['startedAt']) <= instant(child['generatedAt'])
         <= instant(child['completedAt']) <= instant(rows[0]['finishedAt']) <= instant(parent['finishedAt'])
         <= instant(result['finishedAt']), 'CHILD_TIME_WINDOW')
    phase = 'business-recovery'
    recovery_source = relative(child['cleanup']['recoveryPath'])
    need(recovery_source == f'verification/a141-formal-settlement/{rid}/business-recovery.json', 'RECOVERY_PATH_MISMATCH')
    recovery = document(recovery_source)
    need(recovery['ownedAccount'] == child['ownedAccount'], 'FINAL_RECOVERY_NOT_CAPTURED')
    main_owned = child['ownedAccount']
    need(recovery['replayTenant'] == child['environment']['replayTenant']
         and recovery['replayTenant']['id'] == main_owned['accountId']
         and recovery['replayTenant']['schemaName'] == main_owned['plan']['schemaName'], 'RECOVERY_ACCOUNT_MISMATCH')
    phase = 'owned-controllers'

    def controller(summary, label):
        source = relative(summary['lastRecoveryPath'])
        match = CONTROL.fullmatch(source)
        need(match and match[1] == label and match[4] == 'closed' and summary['label'] == label, 'CONTROLLER_TERMINAL_PATH')
        need(UUID.fullmatch(str(summary['accountId'])) and re.fullmatch(r'[1-9][0-9]*', str(summary['schemaOid'])), 'CONTROLLER_UUID_OID')
        need(summary['plan']['schemaName'] == f'tenant_r6_{label}_{match[2]}'
             and summary['plan']['environment'] == f'R6 owned {rid}', 'CONTROLLER_SCHEMA_BINDING')
        records = sorted((s for s in latest if (m := CONTROL.fullmatch(s)) and m[1] == label and m[2] == match[2]),
                         key=lambda s: int(CONTROL.fullmatch(s)[3]))
        need([int(CONTROL.fullmatch(s)[3]) for s in records] == list(range(int(match[3]) + 1)), 'CONTROLLER_SEQUENCE_INCOMPLETE')
        owner = document(records[0])['owner']
        need(UUID.fullmatch(str(owner['userId']))
             and any(identity['userId'] == owner['userId'] and identity['username'] == owner['username']
                     for identity in recovery['identities']), 'CONTROLLER_OWNER_BINDING')
        for record in records:
            recorded = document(record)
            need(recorded['plan'] == summary['plan'] and recorded['owner'] == owner, 'CONTROLLER_PLAN_OR_OWNER_CHANGED')
        owned_sources = [s for s in records if CONTROL.fullmatch(s)[4] == 'owned']
        need(len(owned_sources) == 1, 'CONTROLLER_CREATION_MISSING')
        created = document(owned_sources[0])
        need(created['account']['id'] == summary['accountId']
             and all(created['account'][key] == summary['plan'][key] for key in ('code', 'name'))
             and created['account']['schema_name'] == summary['plan']['schemaName']
             and str(created['initial']['metadata']['oid']) == str(summary['schemaOid']), 'CONTROLLER_CREATION_BINDING')
        closed = document(source)['facts']
        need(closed['label'] == label and closed['plan'] == summary['plan'], 'CONTROLLER_FINAL_PLAN')
        for key in ('accountId', 'schemaOid'):
            need(closed[key] == summary[key], 'CONTROLLER_FINAL_IDENTITY')
        need(all(summary.get(k) is True and closed.get(k) is True for k in CLOSED_FLAGS), 'CONTROLLER_NOT_CLOSED')
        count = summary['registeredActors']
        need(type(count) is int and count > 0 and summary['drainedActors'] == count
             and summary['closedActors'] == count, 'CONTROLLER_ACTOR_CLOSURE')
        return {'label': label, 'accountId': summary['accountId'], 'schemaOid': summary['schemaOid'],
                'lastRecoveryPath': source, 'records': len(records), 'closed': True}

    controllers = [controller(main_owned, 'a141_main'), controller(child['accountCreationFault']['ownedAccount'], 'a141_fault')]
    need(controllers[0]['accountId'] != controllers[1]['accountId'], 'FAULT_MAIN_ACCOUNT_COLLISION')
    expected_controllers = {(m[1], m[2]) for c in controllers if (m := CONTROL.fullmatch(c['lastRecoveryPath']))}
    need({(m[1], m[2]) for s in latest if (m := CONTROL.fullmatch(s))} == expected_controllers, 'CONTROLLER_SET_MISMATCH')
    phase = 'screenshots'
    screenshots = child['screenshots']
    expected_shots = {f'verification/a141-formal-settlement/{rid}/screenshots/a141-{kind}-{width}x{height}-{rid}.png'
                      for kind, width, height in (('receipt', 1366, 768), ('payment', 1920, 1080))}
    need(isinstance(screenshots, list) and len(screenshots) == 2 and set(screenshots) == expected_shots, 'SCREENSHOT_SET')
    browser = child['browser']
    need(isinstance(browser, list) and len(browser) == 2
         and {b['screenshot'] for b in browser} == expected_shots
         and {(b['kind'], b['viewport']['width'], b['viewport']['height']) for b in browser}
             == {('receipt', 1366, 768), ('payment', 1920, 1080)}, 'BROWSER_SCREENSHOT_BINDING')
    for screenshot in screenshots:
        screenshot = relative(screenshot)
        need(screenshot.startswith(f'verification/a141-formal-settlement/{rid}/screenshots/'), 'SCREENSHOT_RUN')
        entry = latest[screenshot]
        raw = stable(Path(entry['privateObject']))[0]
        need(sha(raw) == entry['sha256'] and raw.startswith(b'\x89PNG\r\n\x1a\n') and raw.endswith(b'IEND\xaeB`\x82'), 'SCREENSHOT_OBJECT')
    phase = 'business-contract'
    coverage = child['coverage']
    need(set(coverage) == COVERAGE and all(v is True for v in coverage.values()), 'COVERAGE_INCOMPLETE')
    c, fault = child['cleanup'], child['accountCreationFault']
    need(child['ok'] is True and child['failure'] is None and not child.get('interruption')
         and child['environment'].get('faultInjection') is None, 'CHILD_NOT_SUCCESSFUL')
    need(all(c.get(k) is True for k in ('attempted', 'businessRestored', 'clientsClosed', 'requestsDrained', 'identitiesClosed', 'accountRemoved'))
         and c.get('requestStateUnknown') is False and not c.get('error') and not c.get('persistenceError')
         and c['recovery']['attempted'] is True and c['recovery']['errors'] == [], 'MAIN_CLEANUP_INCOMPLETE')
    stock = c['recovery']['stock']
    need(stock['final'] == stock['baseline'] == recovery['chainStockBaseline']['state']
         and stock['afterApiRecovery'] == stock['expectedAfterApiRecovery']
         and stock['exactRestore']['balanceRestored'] is True
         and stock['exactRestore']['transactionsRestored'] is True, 'STOCK_RECOVERY_INCOMPLETE')
    remaining = c['remaining']
    need(set(remaining) == {'public', 'replay', 'users', 'roles', 'grants'}
         and all(type(remaining[k]) is int and remaining[k] == 0 for k in ('users', 'roles', 'grants'))
         and all(isinstance(remaining[k], dict) and set(remaining[k]) == RESIDUE_KEYS
                 and all(type(v) is int and v == 0 for v in remaining[k].values()) for k in ('public', 'replay')), 'NONZERO_OR_MISSING_RESIDUE')
    need(fault['label'] == 'after-create' and fault['ok'] is True and fault['expectedFailureObserved'] is True
         and not fault.get('failure') and not fault['cleanup'].get('errors')
         and all(fault['cleanup'].get(k) is True for k in ('drained', 'identitiesClosed', 'accountRemoved')), 'CONTROLLED_FAULT_NOT_SUCCESSFUL')
    result.update(childRunId=rid, childOk=True, assertions=len(child['assertions']), coverage=coverage,
                  businessPassed=True, ownedControllers=controllers, screenshotCount=len(screenshots),
                  resultVersions=sum(e['source'] == source for e in journal),
                  recoveryVersions=sum(e['source'] == recovery_source for e in journal))
    phase = 'invocation-evidence'
    invocation = rows[0]['invocationEvidence']
    docker, spawn = invocation['docker'], invocation['spawn']
    need(invocation['runId'] == parent['runId'] and invocation['childScript'] == SCRIPT
         and invocation['available'] is True and invocation['sealed'] is True and invocation['partial'] is False
         and docker['pending'] == spawn['pending'] == 0
         and 0 <= docker['intent'] <= 1024 and docker['intent'] == docker['completed'] + docker['aborted']
         and docker['active'] == docker['intent'] - docker['aborted']
         and sum(docker['tools'].values()) == docker['intent']
         and spawn['intent'] == spawn['spawned'] + spawn['failed'], 'INVOCATION_INCOMPLETE')
    result['invocationEvidence'] = invocation
    result['invocationPassed'] = True
    result['closures'] = {'postflight': nested(parent, 'postflight', 'ok') is True,
        'source': nested(parent, 'executionIntegrity', 'complete') is True,
        'process': nested(parent, 'processOwnership', 'complete') is True,
        'docker': nested(parent, 'dockerLeaseClosure', 'complete') is True,
        'auxiliary': nested(parent, 'auxiliaryFixtures', 'closed') is True,
        'identity': nested(parent, 'suiteIdentity', 'cleanup', 'closed') is True,
        'secret': nested(parent, 'secretScan', 'ok') is True and nested(parent, 'secretScan', 'residueFree') is True,
        'lock': nested(parent, 'suiteLock', 'releaseCommitted') is True}
    need(rows[0]['ok'] is True and rows[0]['status'] == 0 and parent['ok'] is True
         and parent['badCount'] == 0 and parent['skipped'] == 0
         and all(result['closures'].values()), 'PARENT_NOT_CLOSED_SUCCESSFULLY')
    result['captureComplete'] = not limit_hit and result['runtimeUnchanged']
except (OSError, ValueError, TypeError, KeyError, IndexError) as exc:
    # Failure diagnostics identify the validation phase, never raw artifact values.
    result['captureValidationFailed'] = True
    result['safeException'] = str(exc) if isinstance(exc, (ValueError,KeyError)) else type(exc).__name__
    result['validationPhase'] = phase

print(json.dumps({k:v for k,v in result.items() if k not in ['coverage','invocationEvidence']},ensure_ascii=False,indent=2))
Path('/tmp/a214-a141-offline-review-result.json').write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n')

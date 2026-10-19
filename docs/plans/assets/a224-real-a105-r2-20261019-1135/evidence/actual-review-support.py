"""Read-only PUBLIC result helper. Run only after root reports child closed + postflight.
No subprocess, network, private metadata/content, DB, browser, resource or source writes.
Emits a review matrix; never writes ACTUAL-REVIEW or decides whole acceptance itself.
"""
import hashlib
import json
import os
import pathlib
import re
import stat
import sys

RUN = '6519b8f9fd63488f9e07fd360b8e9aff'
O = pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-real-a105-r2-20261019-1135')
E = O / 'evidence'
T = pathlib.Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/tools/a224-real-a105-r2')
OLD = pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-real-a105-20261019-0945/evidence')
PROJECT = pathlib.Path('/private/tmp/a224-a105-' + RUN + '/project')
ALLOWED_CURRENT = {'ROOT-OUTER-EXIT-ATTESTATION.json', 'INDEPENDENT-POSTFLIGHT.json',
    'A105-OUTER-ATTEMPT.json', 'A105-OUTER-EXECUTION.json', 'A105-EXECUTION-RESULT.json',
    'READONLY-PREFLIGHT.json', 'FINAL-PREFLIGHT-REVIEW.json', 'A105-PRECLOSE-PROOF.json',
    'ROOT-PREFLIGHT-CRITERIA.json', 'OFFLINE-VALIDATION-SUMMARY.json'}
PINS = []


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def read_public(path, expected=None, runtime_artifact=False):
    path = pathlib.Path(path)
    public = path.parent == E and path.name in ALLOWED_CURRENT
    public |= path == O / 'SOURCE-FREEZE.json'
    public |= path == OLD / 'ACTUAL-REVIEW.json' or path == OLD / 'A105-EXECUTION-RESULT.json'
    public |= path.is_relative_to(T) and path.suffix in {'.mjs', '.json', '.py', '.java', '.class'}
    if runtime_artifact:
        rel = str(path.relative_to(PROJECT)) if path.is_relative_to(PROJECT) else ''
        public |= rel == 'verification/a105-bill-lifecycle-regression.json' or bool(
            re.fullmatch(r'verification/playwright/a105-[A-Za-z0-9_.-]+\.png', rel))
    if not public or str(path.resolve(strict=True)) != str(path):
        raise ValueError('PUBLIC_PATH_REFUSED')
    before = path.lstat()
    if not stat.S_ISREG(before.st_mode) or before.st_size > 32 * 1024 * 1024:
        raise ValueError('PUBLIC_FILE_REFUSED')
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
    try:
        with os.fdopen(fd, 'rb') as stream:
            opened = os.fstat(stream.fileno())
            if (opened.st_dev, opened.st_ino) != (before.st_dev, before.st_ino):
                raise ValueError('PUBLIC_IDENTITY_CHANGED')
            raw = stream.read(before.st_size + 1)
    finally:
        pass
    after = path.lstat()
    keys = ('st_dev', 'st_ino', 'st_size', 'st_mtime_ns', 'st_ctime_ns')
    if any(getattr(before, k) != getattr(after, k) for k in keys) or len(raw) != before.st_size:
        raise ValueError('PUBLIC_FILE_CHANGED')
    pin = {'path': str(path), 'realpath': str(path), 'sha256': digest(raw), 'bytes': len(raw)}
    if expected is not None and pin['sha256'] != expected:
        raise ValueError('PUBLIC_PIN_MISMATCH')
    PINS.append(pin)
    return raw


def read_json(path, expected=None):
    return json.loads(read_public(path, expected))


def quiet(state):
    counters = ('active', 'queued', 'completing', 'unresolved', 'completed', 'consumed')
    return isinstance(state, dict) and state.get('unknown') is False and all(
        type(state.get(k)) is int and state[k] >= 0 for k in counters) and all(
        state[k] == 0 for k in counters[:4]) and state.get('sealed') is True and state.get(
        'admissionSealed') is True and state['completed'] == state['consumed']


def main():
    if sys.argv[1:] != ['--after-root-closed-postflight']:
        raise ValueError('EXPLICIT_CLOSED_REVIEW_FLAG_REQUIRED')
    # Closed process attestation and completed public postflight are read first.
    attest = read_json(E / 'ROOT-OUTER-EXIT-ATTESTATION.json')
    post = read_json(E / 'INDEPENDENT-POSTFLIGHT.json')
    if attest.get('runId') != RUN or attest.get('outerObservedClosed') is not True or attest.get(
            'childClosed') is not True or post.get('runId') != RUN or post.get('childClosed') is not True:
        raise ValueError('ROOT_CLOSED_AND_POSTFLIGHT_REQUIRED')
    outer = read_json(E / 'A105-OUTER-EXECUTION.json')
    raw = read_public(E / 'A105-EXECUTION-RESULT.json')
    result = json.loads(raw)
    if result.get('runId') != RUN or outer.get('runId') != RUN or outer.get('childClosed') is not True:
        raise ValueError('RESULT_IDENTITY_REQUIRED')
    if outer.get('executionResult', {}).get('sha256') != digest(raw) or attest.get(
            'outerReceiptSha256') != digest(read_public(E / 'A105-OUTER-EXECUTION.json')):
        raise ValueError('CLOSED_RESULT_HASH_BINDING_REQUIRED')
    pre = read_json(E / 'READONLY-PREFLIGHT.json')
    admission = read_json(E / 'FINAL-PREFLIGHT-REVIEW.json',
        '28715c03366c29b2c1953e3e74c115c2a8e4bea3a7d9d6f10c41682207845006')
    freeze = read_json(O / 'SOURCE-FREEZE.json',
        'e8553b6e4a9514da31a4327ab2cdbf49b0ecd8e8173523299a10391e555f7998')
    for pin in freeze['files']:
        read_public(pin['path'], pin['sha256'])
    old = read_json(OLD / 'A105-EXECUTION-RESULT.json',
        '28494a7250e053b2de3c911a68cfd33e8e599ec1920313aa46bed17d5782fbcd')
    read_json(OLD / 'ACTUAL-REVIEW.json',
        'dcacea606a05593e631b78032777197b955b84ccf4365af9346a74501a32e6e5')
    body, ev = result.get('body') or {}, result.get('evidence') or {}
    receipts = ev.get('publicReceipts') or []
    coverage, owner = ev.get('operator') or {}, ev.get('restoration') or {}
    pg, fixture = ev.get('pgCredentialProof') or {}, ev.get('fixture') or {}
    restore, native = body.get('businessRestore') or {}, ev.get('native') or {}
    cleanup = result.get('cleanup') or ev.get('cleanupReport') or {}
    secret_cleanup = result.get('privateCleanup') or {}
    leaf = read_public(T / 'stage/project/scripts/a105-bill-lifecycle-regression.mjs').decode()
    assertion_match = re.search(r'assertions:\s*(\[.*?\]),\s*codeContracts', leaf, re.S)
    expected_assertions = json.loads(assertion_match.group(1)) if assertion_match else []
    login = [r for r in receipts if r.get('kind') == 'AGENT_UI_LOGIN']
    logout = [r for r in receipts if r.get('kind') in {'API_LOGOUT', 'UI_LOGOUT'}]
    closes = [r for r in receipts if r.get('kind') == 'BROWSER_CLEANUP']
    wrong = [r for r in receipts if r.get('kind') == 'AGENT_ORIGINAL_REQUEST' and r.get('status') == 401 and r.get('bodyFinished') is True]
    downstream = [r for r in receipts if r.get('kind') == 'AGENT_ORIGINAL_REQUEST' and r.get('status') == 409 and r.get('bodyFinished') is True]
    leaf_complete = body.get('ok') is True and len(expected_assertions) == 13 and body.get('assertions') == expected_assertions and all(
        isinstance(body.get(k), dict) and body[k] for k in ['codeContracts', 'lifecycle', 'ui', 'batchAuditUi', 'batchDeleteUi'])
    preclose = ev.get('precloseProof') or {}
    durable = False
    screenshots = []
    if preclose.get('durable') is True:
        pp = preclose.get('pin') or {}
        if pp.get('path') != str(E / 'A105-PRECLOSE-PROOF.json'):
            raise ValueError('PRECLOSE_PATH_REFUSED')
        saved = read_json(pp['path'], pp['sha256'])
        durable = saved.get('runId') == RUN and saved.get('body') == body and saved.get('substrateDeletionNotYetAttempted') is True and quiet(saved.get('evidence', {}).get('requests')) and saved.get('files') == preclose.get('files')
        for pin in saved.get('files', []):
            data = read_public(pin['path'], pin['sha256'], runtime_artifact=True)
            if str(pin['path']).endswith('.png'):
                png = data[:8] == b'\x89PNG\r\n\x1a\n' and len(data) >= 24
                width = int.from_bytes(data[16:20], 'big') if png else 0
                height = int.from_bytes(data[20:24], 'big') if png else 0
                screenshots.append({'pin': pin, 'signatureValid': png, 'width': width, 'height': height,
                    'dimensionsMatch': width == pin.get('width') and height == pin.get('height'),
                    'visualAcceptanceRequiresRootReceipt': True})
            else:
                durable &= json.loads(data) == body
    checks = {
        'raw_pass_closed_exit0': result.get('status') == 'A105_PASS' and result.get('retainData') is False and outer.get('childExitCode') == 0 and attest.get('outerObservedExitCode') == 0 and all(outer.get(k) is False for k in ['watchdogTimedOut', 'outerCancelled', 'waitError']),
        'original_13_assertions_and_all_business_summaries': leaf_complete,
        'original_manual_coverage_complete': body.get('coverage', {}).get('notExecuted') == [],
        'one_normal_ui_login': len(login) == 1 and login[0].get('status') == 200 and login[0].get('bodyFinished') is True and coverage.get('agentLoginAttempts') == coverage.get('agentLoginSubmissions') == 1 and coverage.get('humanLoginCount') == 0,
        'three_exact_sensitive_form_submissions': coverage.get('sensitiveVoidAttempts') == coverage.get('sensitiveVoidSubmissions') == 3 and coverage.get('lanes') == ['ADMIN_UI', 'VOID_401', 'VOID_200', 'VOID_409'] and coverage.get('failed') is False,
        'wrong401_and_downstream409_direct_receipts': len(wrong) == len(downstream) == 1,
        'correct200_and_persisted_void_original_leaf_assertions': leaf_complete,
        'pg_one_positive_one_negative': pg.get('state') == 'A105_DATABASE_CREDENTIALS_VERIFIED' and pg.get('positiveCount') == pg.get('negativeCount') == 1 and pg.get('wrongPasswordRejected') is True and pg.get('identityStable') is True,
        'owned_fixture_verified_and_zero_baseline': fixture.get('verified') is True and fixture.get('unknown') is False and fixture.get('receipt', {}).get('quantities') == {'onHand': 0, 'reserved': 0, 'available': 0} and fixture.get('receipt', {}).get('stockPostings') == 0,
        'normal_logout200_complete_and_anonymous': len(logout) == 1 and logout[0].get('status') == 200 and logout[0].get('bodyFinished') is True and logout[0].get('authenticated') is False,
        'one_context_physically_closed': bool(closes) and closes[-1].get('contextsStarted') == closes[-1].get('peakContexts') == 1 and closes[-1].get('resourcesRemaining') == 0 and closes[-1].get('errors') == [],
        'requests_known_quiet_sealed_all_consumed': quiet(ev.get('requests')),
        'original105_restore_one_commit_postverified': restore.get('ok') is True and restore.get('originalRowsProtected') is True and restore.get('numberingPreserved') is True and restore.get('commitAttempts') == 1 and owner.get('commitAttempted') is True and owner.get('commitSucceeded') is True and owner.get('postVerified') is True and owner.get('unknown') is False,
        'durable_preclose_proof_matches_public_body': durable,
        'one_original_png_hash_and_dimensions': len(screenshots) == 1 and screenshots[0]['signatureValid'] and screenshots[0]['dimensionsMatch'] and screenshots[0]['width'] > 0 and screenshots[0]['height'] > 0,
        'native_exact_cleanup_complete': cleanup.get('closed') is True and cleanup.get('retainData') is False and cleanup.get('failures') == [] and set(cleanup.get('completed', [])) == {'clients', 'gate', 'backend', 'frontend', 'substrate'} and native.get('unknown') is False and native.get('pending') == 0 and native.get('cleanupComplete') is True,
        'four_secret_files_removed_audit_retained': secret_cleanup.get('closed') is True and secret_cleanup.get('filesRemoved') == 4 and all(secret_cleanup.get(k) is True for k in ['credentialDirectoryRemoved', 'configurationDirectoryRemoved', 'privateSnapshotsRetained', 'journalsRetained', 'claimRetained']),
        'postflight_original6343_and_freeze27_preserved': post.get('sourceFilesVerified') == 6343 and post.get('frozenProductionFilesUnchanged') == 27 and all(post.get(k) is True for k in ['originalHeadPreserved', 'originalStatusPreserved', 'daemonPreserved']) and post.get('originalWritten') is False,
        'postflight_new_resources_and_ports_closed': post.get('priorInventoryUnchanged') is True and post.get('counts') == {'containers': 16, 'volumes': 19, 'networks': 10} and not any(post.get('remainingNewOwnedResources', {}).values()) and len(post.get('ports', [])) == 4 and all(x.get('closed') is True for x in post.get('ports', [])),
        'postflight_secret_absence_and_audit_preservation': len(post.get('privateFileMetadata', [])) == 5 and all(x.get('exists') is False for x in post.get('privateFileMetadata', [])) and len(post.get('retainedAuditMetadata', [])) == 4 and all(x.get('exists') is True and x.get('symlink') is False and x.get('uid') == 501 for x in post.get('retainedAuditMetadata', [])),
        'old_unknown_identity_and_42_receipts_preserved': post.get('oldRetainedStateUnchanged') is True and post.get('oldBusinessState') == 'UNKNOWN' and post.get('oldReusable') is False and post.get('retainedState') == pre.get('retainedState') and old['evidence']['requests']['unknown'] is True and old['evidence']['requests']['completed'] == old['evidence']['requests']['consumed'] == 42,
    }
    print(json.dumps({'kind': 'PUBLIC_ONLY_ACTUAL_REVIEW_SUPPORT', 'runId': RUN,
        'checks': checks, 'failedChecks': [k for k, v in checks.items() if v is not True],
        'rawStatus': result.get('status'), 'retainData': result.get('retainData'),
        'bodyFailure': result.get('bodyFailure'), 'bodyFailureCode': body.get('failure'),
        'cleanupFailure': result.get('cleanupFailure'), 'requestState': ev.get('requests'),
        'screenshots': screenshots, 'evidencePins': list({p['path']: p for p in PINS}.values()),
        'wholeOrdinalAccepted': False, 'rootVisualAcceptanceAndIndependentJudgmentStillRequired': True,
        'privateReads': 0, 'privateStats': 0, 'resourcesChanged': 0, 'filesWritten': 0}, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()

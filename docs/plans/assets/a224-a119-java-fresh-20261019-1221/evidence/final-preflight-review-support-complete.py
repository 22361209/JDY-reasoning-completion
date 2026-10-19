"""Read-only public source/pin verification. Never imports a production module."""
import ast
import hashlib
import json
import os
import pathlib
import stat
import time

R = pathlib.Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository')
T = R / 'tools/a224-a119-java-fresh'
O = pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-java-fresh-20261019-1221')
E = O / 'evidence'
RUN = '1e70b110ef0647d08584a0a24a46facd'
SOURCE = pathlib.Path('/Users/linzhenyue/Projects/JDY 推理补完')
MANIFEST = pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-document-adapter-corrections-20261018-1333/SOURCE-MANIFEST.json')
PINS = {}
COUNTS = {}
ADOPTED_CLOSURE = {}
ADOPTION = {}
UNRESOLVED = {}

def stable_pin(path):
    p = pathlib.Path(path)
    assert p.is_absolute() and str(p.resolve(strict=True)) == str(p)
    assert not any(x.is_symlink() for x in (p, *p.parents))
    before = p.lstat()
    assert stat.S_ISREG(before.st_mode)
    fields = ('st_dev', 'st_ino', 'st_mode', 'st_uid', 'st_nlink', 'st_size', 'st_mtime_ns', 'st_ctime_ns')
    identity = lambda x: tuple(getattr(x, k) for k in fields)
    h = hashlib.sha256()
    with os.fdopen(os.open(p, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), 'rb') as f:
        assert identity(before) == identity(os.fstat(f.fileno()))
        for block in iter(lambda: f.read(1048576), b''):
            h.update(block)
        assert identity(before) == identity(os.fstat(f.fileno()))
    assert identity(before) == identity(p.lstat())
    return dict(path=str(p), realpath=str(p), sha256=h.hexdigest(), bytes=before.st_size)

def add(value):
    expected = value if isinstance(value, dict) else {'path': str(value)}
    if expected['path'] in UNRESOLVED:
        assert expected['sha256'] == UNRESOLVED[expected['path']]['sha256']
        return None
    row = ADOPTED_CLOSURE.get(expected['path']) or stable_pin(expected['path'])
    for key in ('path', 'realpath', 'sha256', 'bytes'):
        if key in expected:
            assert row[key] == expected[key], ('PIN_DRIFT', expected['path'], key)
    assert row['path'] not in PINS or PINS[row['path']] == row
    PINS[row['path']] = row
    return row

def read(path):
    add(path)
    return json.loads(pathlib.Path(path).read_text())

def verify_rows(rows, name, count):
    assert len(rows) == count and len({x['path'] for x in rows}) == count
    for row in rows:
        add(row)
    COUNTS[name] = count

def function(source, name):
    return next(ast.get_source_segment(source, n) for n in ast.parse(source).body
                if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef)) and n.name == name)

def main():
    started = time.monotonic()
    # Adopt actual earlier SHA results, plus the one affected-only stable read.
    # Never re-read the two unavailable artifacts while root handles that dependency.
    prior_scan = read(E / 'final-preflight-closure-scan.raw.json')
    affected = read(E / 'final-preflight-affected-read.json')
    closure_input = read(T / 'inputs/CLOSURE.json')
    assert PINS[str(T / 'inputs/CLOSURE.json')]['sha256'] == '501df01a93ad9ccf6647ad138d9c46f6fd61fe27c20273eb04fbfe49bc5b3744'
    rows = [x for k in ('backend','repository','toolFiles') for x in closure_input[k]]
    assert prior_scan['checked'] == len(rows) == 2217 and len(prior_scan['pinMismatch']) == 2
    changed = {x['path'] for x in prior_scan['metadataDrift']}
    mismatches = {x['path'] for x in prior_scan['pinMismatch']}
    inspected = {x['path']:x for x in affected['results']}
    assert set(inspected) == changed | mismatches
    assert len(changed) == 634 and len(inspected) == 636
    assert set(affected['failedPaths']) == mismatches
    for row in rows:
        if row['path'] in mismatches:
            UNRESOLVED[row['path']] = row
            continue
        if row['path'] in inspected:
            proof = inspected[row['path']]
            assert proof['passed'] and proof['metadataStable'] and proof['hashAndLengthMatch']
            assert proof['actualSha256'] == row['sha256'] and proof['actualReadBytes'] == row['bytes']
        ADOPTED_CLOSURE[row['path']] = {k:row[k] for k in ('path','realpath','sha256','bytes')}
    ADOPTION.update(priorCompleteScan=2217, firstContentMismatches=2,
        metadataChangedInputs=634, affectedStableRechecksPassed=634,
        unchangedMetadataInputsReused=1581, verifiedClosureFiles=2215,
        unresolvedPublicInputs=list(UNRESOLVED.values()), completeClosureHashReruns=0)
    freeze = read(O / 'SOURCE-FREEZE.json')
    assert PINS[str(O / 'SOURCE-FREEZE.json')]['sha256'] == 'b3cc743dab4fbe6492156c7417dcc5229649a068b64723c2c50496df27ad7340'
    assert freeze['runId'] == RUN and freeze['packageRoot'] == str(T)
    verify_rows(freeze['files'], 'frozenProduction', 19)
    assert all(pathlib.Path(x['path']).is_relative_to(T) for x in freeze['files'])
    actual_production = {str(p) for p in T.rglob('*') if p.is_file() and not p.is_relative_to(T / 'tests')}
    assert actual_production == {x['path'] for x in freeze['files']}
    plan = read(E / 'JAVA-PLAN.json')
    assert PINS[str(E / 'JAVA-PLAN.json')]['sha256'] == '2eedcc1229c2a212513e8b34d57e75d805efb7d2059085c1412cce60fffcc79e'
    approval = read(E / 'JAVA-APPROVAL.json')
    assert plan['runId'] == plan['ownerRunId'] == RUN and plan['ordinal'] == 106
    assert plan['ports'] == {'pg': 54273, 'redis': 63273}
    assert plan['owned'] == '/private/tmp/a119-fresh.' + RUN and plan['claimDirectory'] == plan['owned'] + '-approval'
    assert not os.path.lexists(plan['owned']) and not os.path.lexists(plan['claimDirectory'])
    assert not (E / 'JAVA-OUTER-ATTEMPT.json').exists() and not (O / 'actual').exists()
    assert approval['runId'] == approval['ownerRunId'] == RUN and approval['status'] == 'APPROVED'
    assert approval['proposalSha256'] == PINS[str(E / 'JAVA-PLAN.json')]['sha256']
    assert approval['budget'] == plan['budget'] and approval['oneRun'] is True and approval['formalWrites'] is False
    assert approval['executionMode'] == plan['executionMode'] == 'ACTUAL_CODEX_ORIGINAL_JAVA_FRESH_ORDINARY_BRIDGE'
    assert approval['operator'] == plan['operator'] == 'codex' and approval['humanReadyClaim'] is False
    assert approval['freshOrdinaryBridgeApproved'] is True and approval['oldFailureResourcesPreserved'] is True
    assert approval['retainedSubstrateReuseApproved'] is False
    auth_flags = ['originalInternalPasswordCallsApproved', 'originalMockSessionAndTenantContextFixturesApproved', 'originalFixtureAccountCreationApproved']
    assert all(approval[k] is True and plan[k] is False for k in auth_flags)
    assert len(plan['inputs']) == 23
    for row in plan['inputs'].values(): add(row)
    COUNTS['planInputSlots'] = 23
    for key in ('sourceFreeze', 'readOnlyPreflight', 'authorization', 'jdbcProofManifest'): add(plan[key])
    closure = read(T / 'inputs/CLOSURE.json')
    for key, count in [('backend', 406), ('repository', 1392), ('toolFiles', 419)]:
        verify_rows(closure[key], key, count)
    add(closure['runtimeTemplate'])
    original = read(T / 'inputs/ORIGINAL-SOURCES.json')
    assert PINS[str(T / 'inputs/ORIGINAL-SOURCES.json')]['sha256'] == '3ad36c0c7242c6afd26925d0c7142e086995b8d919df5c0e9ab6e15d8a85f029'
    verify_rows(original['files'], 'originalSourceFiles', 13)
    assert set(x['path'] for x in original['files']) <= set(x['path'] for x in closure['backend'])
    assert len(original['methods']) == 8 and sum(len(x) for x in original['methods'].values()) == 34
    assert all(len(v) == len(set(v)) for v in original['methods'].values())
    native = read(T / 'inputs/NATIVE-TOOLS.json')
    verify_rows(native['files'], 'nativeTools', 5)
    add(native['pythonExecutable'])
    assert PINS[native['pythonExecutable']]['sha256'] == '68100c5188b837802c7ae52398389d121b1c063ed244dec11649775b539c3a30'
    jdbc = read(T / 'jdbc/MANIFEST.json')
    assert jdbc['schemaVersion'] == 1 and jdbc['runId'] == RUN and jdbc['className'] == 'A119JdbcProof'
    assert set(jdbc['pins']) == {'source','helper','class','java','javac','jvm','javaLibrary','modules','pgjdbc'}
    assert all(set(v) == {'path','realpath','sha256'} and plan['inputs'][k] == v for k,v in jdbc['pins'].items())
    verify_rows(list(jdbc['pins'].values()), 'jdbcManifestPins', 9)
    assert {p.name for p in (T / 'jdbc/classes').iterdir()} == {'A119JdbcProof.class'}
    class_bytes = (T / 'jdbc/classes/A119JdbcProof.class').read_bytes()
    assert class_bytes[:4] == b'\xca\xfe\xba\xbe' and int.from_bytes(class_bytes[6:8], 'big') == 65
    external = read(T / 'inputs/EXTERNAL.json')
    add(external['sourceAcceptedManifest'])
    assert external['docker'] == {'socket':'unix:///Users/linzhenyue/.docker/run/docker.sock','daemonId':'1bce7378-0b88-44f3-b830-75868814963a'}
    assert external['images']['postgres:16'] == 'sha256:081f1bc7bd5e143dbb6e487b710bbc27712cdcfaced4c071b8e47349aa1b4171'
    assert external['images']['redis:7'] == 'sha256:33d7c9a245edd95e6703a0addbeaa48fe40c3b3b4783627a72085155462ebfdb'
    baseline = read(T / 'inputs/BASELINE.json')
    assert baseline['runId'] == RUN and baseline['counts'] == {'containers':18,'volumes':21,'networks':11}
    assert baseline['oldUnknownCleared'] is False and baseline['businessStateInferred'] is False
    assert baseline['expected_inventory'] == {
        'container': sorted(x.split()[0] for x in baseline['inventory']['containers']),
        'volume': sorted(baseline['inventory']['volumes']),
        'network': sorted(x.split()[0] for x in baseline['inventory']['networks'])}
    add(baseline['sourcePostflight'])
    preflight = read(E / 'READONLY-PREFLIGHT.json')
    assert preflight['runId'] == RUN and preflight['status'] == 'READY'
    assert preflight['inventory'] == baseline['inventory'] and preflight['counts'] == baseline['counts']
    assert preflight['sourceFilesVerified'] == 6343 and preflight['originalHeadPreserved'] is True and preflight['originalStatusPreserved'] is True
    assert preflight['originalWritten'] is False and preflight['oldUnknownCleared'] is False
    assert preflight['oldResourcesPreserved'] is True and preflight['actualRuns'] == 0
    assert preflight['ports'] == [{'port':54273,'closed':True},{'port':63273,'closed':True}]
    root_exit = read(E / 'ROOT-PREFLIGHT-EXIT-ATTESTATION.json')
    assert root_exit['closed'] is True and root_exit['actualOuterExitCode'] == 0 and root_exit['readOnly'] is True
    add(root_exit['source'])
    manifest = read(MANIFEST)
    assert PINS[str(MANIFEST)]['sha256'] == 'd8a861c56f3a38755ed11ce8bc6d49d0f98735d5d45d18ff7c44c2d6ff492991'
    assert manifest['source'] == str(SOURCE) and len(manifest['worktreeFiles']) == 6343
    rows=[]
    for row in manifest['worktreeFiles']:
        p=SOURCE / row['relative']
        assert p.is_relative_to(SOURCE) and '..' not in p.parts
        rows.append(dict(path=str(p),sha256=row['sha256'],bytes=row['bytes']))
    verify_rows(rows,'protectedOriginalFiles',6343)
    donor = R / 'tools/a224-a119-host-transport/scripts/java106-recovery.py'
    add(donor)
    derivation = read(E / 'LAUNCHER-SOURCE-DERIVATION.json')
    old,new=donor.read_text(),(T / 'scripts/java106-fresh.py').read_text()
    for name in derivation['unchangedFunctionBodies']:
        assert function(old,name) == function(new,name), ('FUNCTION_CHANGED',name)
    assert len(derivation['unchangedFunctionBodies'])==7
    COUNTS['unchangedOriginalFunctionBodies']=7
    for name in ['surefire_reports.py','public_projection.py']:
        before=R / 'tools/a224-real-a119-java106/scripts' / name
        add(before)
        assert before.read_bytes() == (T / 'scripts' / name).read_bytes()
    for receipt in ['native-implementation-receipt.json','jdbc-implementation-receipt.json','launcher-integration-receipt.json']:
        d=read(E / receipt)
        for row in d.get('sourcePins',d.get('finalSourcePins',[])):add(row)
    for row in read(E / 'native-first.result.json')['inputPins']:add(row)
    for row in read(E / 'jdbc-affected2.result.json')['sources']:add(row)
    for row in read(E / 'launcher-affected-umask.result.json')['sourcePinsAfter']:add(row)
    first=read(E / 'jdbc-first.result.json')
    for row in first['sources']:add(row['copy'])
    for row in first['outputs']:add(row)
    for item in ['jdbc-affected1.result.json','jdbc-affected2.result.json']:
        d=read(E / item)
        assert d['exitCode']==0
        for row in d['outputs']:add(row)
    old_jdbc=(E/'jdbc-first-source.helper.py').read_text(); new_jdbc=(T/'scripts/jdbc_proof.py').read_text()
    unaffected=['verify_probe_inputs','_active','_exchange','_child_receipt','_identity','_stable_public','_valid_pin']
    assert all(function(old_jdbc,n)==function(new_jdbc,n) for n in unaffected)
    assert function(old_jdbc,'_close_child').replace('def _close_child(', 'def _drain_child(',1)==function(new_jdbc,'_drain_child')
    summary=read(E / 'OFFLINE-VALIDATION-SUMMARY.json')
    assert summary['newDistinctContracts']==20 and summary['groups']=={'native':8,'jdbc':6,'launcher':6}
    assert summary['newBusinessRuns']==0 and summary['wholeOrdinalAccepted'] is False and summary['priorSuitesRerun'] is False
    for row in summary['evidence']:add(row)
    task=read(R/'docs/plans/a224-a119-java-fresh-20261019/TASK.json')
    add(R/'docs/plans/a224-a119-java-fresh-20261019/TASK.md')
    add(R/'docs/plans/a224-a119-java-fresh-20261019/SOURCE-FREEZE.json')
    assert task['runId']==RUN and task['plannedBusinessRuns']==1 and task['automaticReruns']==0 and task['maxFullRuns']==0
    authorization=read(O/'CONTINUATION-AUTHORIZATION.json')
    assert authorization['runId']==RUN and authorization['newResourcesRequireIndependentPreflight'] is True
    assert authorization['oldUnknownPreserved'] is True and authorization['fullPushMergeDeploy'] is False
    docker=read(E/'ROOT-DOCKER-VERSION.json'); contract=read(E/'docker-network-contract.json')
    assert docker['newFixedTwoFieldMetadataExit']==0 and docker['metadata']=={'serverVersion':'29.5.3','serverGitCommit':'285b471'}
    assert contract['status']=='EXACT_UPSTREAM_SOURCE_CONTRACT_CONFIRMED' and contract['upstream']['tagCommit'].startswith('285b471')
    assert contract['resourceCreates']==0 and contract['testsRun']==0
    for row in contract['unchangedPins']:add(row)
    closed_names = {'JAVA-APPROVAL.json','JAVA-PLAN.json','LAUNCHER-SOURCE-DERIVATION.json','OFFLINE-VALIDATION-SUMMARY.json','READONLY-PREFLIGHT.json','ROOT-ACCEPTANCE-CRITERIA.json','ROOT-DOCKER-VERSION.json','ROOT-PREFLIGHT-EXIT-ATTESTATION.json','docker-network-contract.json','PREFLIGHT-DEPENDENCY-AVAILABILITY-BLOCK.json'}
    for p in sorted(E.iterdir()):
        if p.is_file() and (p.name in closed_names or p.name.startswith(('jdbc-','launcher-','native-','final-preflight-'))) and p.name not in ['FINAL-PREFLIGHT-REVIEW.json','final-preflight-review-verification.json','final-preflight-review-complete.stdout','final-preflight-review-complete.stderr']:
            add(p)
    # Recheck production after the large public closure; no source is executed.
    for row in freeze['files']:add(row)
    assert not os.path.lexists(plan['owned']) and not os.path.lexists(plan['claimDirectory'])
    output={'schemaVersion':1,'runId':RUN,'status':'PUBLIC_STATIC_REMAINDER_VERIFIED_DEPENDENCIES_BLOCKED','counts':COUNTS,
        'uniqueInputPins':len(PINS),'inputPins':sorted(PINS.values(),key=lambda x:x['path']),
        'originalHeadAndStatusEvidence':'root one closed read-only preflight; no repeated git/resource operation',
        'resourceCommands':0,'productionImports':0,'testsRun':0,'privateContentReads':0,'actualBusinessRuns':0,
        'actualClaimOrOwnedPresent':False,'closureAdoption':ADOPTION,'elapsedSeconds':time.monotonic()-started,
        'scopeNotes':['Only Java/native closure is executable in this package. Unused EXTERNAL frontend/browser inventories are inherited metadata and are not admitted executable inputs.',
          'Original POM/XML/config/source bytes were streamed only for SHA256; no raw contents were exposed.',
          'Docker state and original git head/status use the already closed root preflight evidence; this verifier does not rerun preflight.']}
    p=E/'final-preflight-review-verification.json'
    fd=os.open(p,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
    with os.fdopen(fd,'w') as f:json.dump(output,f,ensure_ascii=False,indent=2);f.write('\n');f.flush();os.fsync(f.fileno())
    fd=os.open(E,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
    try:os.fsync(fd)
    finally:os.close(fd)
    print(json.dumps({'status':output['status'],'counts':COUNTS,'uniqueInputPins':len(PINS),'elapsedSeconds':output['elapsedSeconds'],'receipt':stable_pin(p)},ensure_ascii=False))

if __name__ == '__main__':
    main()

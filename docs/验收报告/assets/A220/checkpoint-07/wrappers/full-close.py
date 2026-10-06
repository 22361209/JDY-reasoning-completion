from pathlib import Path
import datetime, hashlib, json, os, shutil, subprocess, sys, tempfile

root = Path('/Users/linzhenyue/Projects/JDY 推理补完')
batch_id, expected_run_id = sys.argv[1:]
assert batch_id=='full'
out = root / 'verification/a220/final-full-01'
intent = json.loads((out / 'intent.json').read_text())
completion = json.loads((out / 'runner-completion.json').read_text())
process = json.loads((out / 'process.json').read_text())
assert not (Path(tempfile.gettempdir()) / 'jdy-erp-regression-suite.lock').exists()
try:
    os.kill(process['pid'], 0)
except ProcessLookupError:
    pass
else:
    raise AssertionError('Recorded parent PID still exists; inspect exact identity before closing')
# Same pinned selection suffix contract as the runner, with no subprocess import.
suffix=''
tier = intent['command'][2]
result_path = root / f'verification/regression-tier-{tier.replace(":", "-")}{suffix}-latest.json'
assert intent['latestPath']==str(result_path.relative_to(root))
private=Path(intent['privateEvidenceDirectory'])
raw=(private/'latest-after-private.json').read_bytes()
assert hashlib.sha256(raw).hexdigest()==completion['latestAfter']['sha256']
assert raw==result_path.read_bytes()
result=json.loads(raw)
assert completion['latestAfter']['runId']==expected_run_id
assert not intent['latestBefore']['exists'] or intent['latestBefore']['runId']!=expected_run_id
terminal=json.loads((out/'terminal.json').read_text())
assert all(completion.get(k)==v for k,v in terminal.items())
assert all(terminal.get(k)==v for k,v in intent.items())
assert terminal['parentPid']==process['pid']
assert json.loads((out/'runtime-after-safe.json').read_text())['ok'] is True
assert completion['processMetadataComplete'] is True
assert completion['invalidEvents']==0
assert completion['canonicalPresent'] is False
assert hashlib.sha256((out/'executed-wrapper.py').read_bytes()).hexdigest()==intent['wrapperSha']
assert result['runId'] == expected_run_id
assert result['tier'] == tier
assert result['resultTier']==tier+suffix
assert result['continueOnFailure'] is False
assert result['scriptSelection']['mode']=='tier'
assert tier=='full' and intent['command']==['node','scripts/run-regression-tier.mjs','full']
assert result['scriptSelection']['scripts']==intent['scripts']
assert result['scriptSelection']['requestedScripts']==[]
assert result['resultPath']==str(result_path.relative_to(root))
assert result['manifest']=='config/regression-manifest.json'
assert completion['inputPinsUnchanged'] is True
assert completion['planSha256']==intent['planSha256']
assert completion['baseHead']==intent['baseHead']
assert completion['command']==intent['command']
assert datetime.datetime.fromisoformat(result['startedAt'].replace('Z', '+00:00')) >= datetime.datetime.fromisoformat(intent['startedAt'])
assert datetime.datetime.fromisoformat(result['finishedAt'].replace('Z', '+00:00')) <= datetime.datetime.fromisoformat(completion['endedAt'])
entries = result['results']
assert [x['script'] for x in entries] == intent['scripts'][:len(entries)]
assert result['expectedTotal'] == intent['count'] == 172
assert result['executionIntegrity']['strictClean'] is True
assert process['fullGateRunsUsed']==intent['fullGateRunsAllowed']==intent['fullAttempt']==1 and intent['fullGateRunsUsedBefore']==0
assert hashlib.sha256((root/intent['readinessPath']).read_bytes()).hexdigest()==intent['readinessSha256']
plan_path = out / 'frozen-plan.json'
assert plan_path.is_file()
plan = json.loads(plan_path.read_text())
assert hashlib.sha256(plan_path.read_bytes()).hexdigest() == intent['planSha256']
assert subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=root, text=True).strip() == plan['headAtResume']
assert hashlib.sha256((root / 'docs/12-当前批次验收清单.md').read_bytes()).hexdigest() == plan['currentTaskSHA']
assert hashlib.sha256((root / 'config/regression-manifest.json').read_bytes()).hexdigest() == plan['manifestSHA']
assert hashlib.sha256((root/'verification/a220/resume-area-plan-10.json').read_bytes()).hexdigest()==intent['planSha256']
assert intent['baseHead']==plan['headAtResume']
assert subprocess.check_output(['git','status','--porcelain'],cwd=root,text=True)==''
assert hashlib.sha256((out/'frozen-task.md').read_bytes()).hexdigest()==plan['currentTaskSHA']
for key in ['currentScriptPins','sharedSourcePins','evidencePins']:
    for pin in plan[key]:
        assert hashlib.sha256((root / pin['path']).read_bytes()).hexdigest() == pin['sha256'],pin['path']
assert result['total']==len(entries) and result['skipped']==intent['count']-len(entries)
events=json.loads((private/'diagnostics-private.json').read_text())
assert [e['script'] for e in events]==[e['script'] for e in entries]
assert all(e['runId']==expected_run_id and e['tier']==tier and e['diagnosticOnly'] is True and e['acceptance']=='pending-closure' for e in events)
# The diagnostic precedes cleanup. Later guards may change formal status, and a valid withheld fallback has null status.
diagnostic_observations=[{'script':e['script'],'rawChildStatus':e['childStatus'],'formalStatus':entry['status'],'outputReason':e['outputReason'],'matchesFormalStatus':e['childStatus']==entry['status']} for e,entry in zip(events,entries)]
assert len(events)==completion['diagnosticEvents']
assert all(e['invocationEvidence']['runId']==expected_run_id and e['invocationEvidence']['childScript']==e['script'] for e in entries)
checks = {
    'preflight': result['preflight']['ok'] is True,
    'postflight': result['postflight']['ok'] is True,
    'auxiliaryFixtures': result['auxiliaryFixtures']['closed'] is True,
    'processOwnership': result['processOwnership']['complete'] is True,
    'dockerLeaseClosure': result['dockerLeaseClosure']['complete'] is True,
    'executionIntegrity': result['executionIntegrity']['complete'] is True,
    'suiteLock': result['suiteLock']['releasePrepared'] is True and result['suiteLock']['releaseCommitted'] is True,
    'suiteIdentity': result['suiteIdentity']['cleanup']['ok'] is True and result['suiteIdentity']['cleanup']['runtimeAccessCleaned'] is True and result['suiteIdentity']['cleanup']['closed'] is True,
    'secretScan': result['secretScan']['ok'] is True and result['secretScan']['residueFree'] is True,
    'perEntryOriginalState': all(not x['sharedStateInvariantError'] for x in entries),
}
passed = [x['script'] for x in entries if x['ok'] is True]
failed = [x['script'] for x in entries if x['ok'] is not True]
summary = {
    'taskId': 'A220', 'batchId': batch_id, 'runId': expected_run_id,
    'planSha256': intent['planSha256'], 'baseHead':intent['baseHead'],
    'checkedAt': datetime.datetime.now(datetime.timezone.utc).isoformat(),
    'parentResultPath': str(result_path.relative_to(root)),
    'parentResultSHA': hashlib.sha256(result_path.read_bytes()).hexdigest(),
    'wrapperExitCode': completion['exitCode'], 'elapsedSeconds': completion['elapsedSeconds'],
    'expected': intent['count'], 'passed': passed, 'failed': failed,
    'diagnosticObservations': diagnostic_observations,
    'unexecuted': intent['scripts'][len(entries):], 'closureChecks': checks,
    'safeToContinue': all(checks.values()),
    'allPassed': result['ok'] is True and completion['exitCode'] == 0 and result['badCount']==0 and result['scriptBadCount']==0 and result['skipped']==0 and result['setup']['ok'] is True and not result['setup'].get('error') and not result.get('terminationSignal') and len(passed) == intent['count'] and not failed and all(e['status']==0 for e in entries) and all(checks.values()),
    'unchangedFrozenInputs': True, 'parentPIDAbsent': True, 'canonicalLockAbsent': True,
    'strictCleanOptionEnabled': result['executionIntegrity']['strictClean'], 'actualWorkingTreeCleanVerified': True,
    'fullGateRunsUsed': 1, 'boundary': 'Actual sole A220 full outcome; not automatic package acceptance. Original historical failures unchanged. No automatic full retry.',
}
with (out / 'parent-result.json').open('xb') as stream:
    stream.write(result_path.read_bytes())
with (out / 'closure-review.json').open('x') as stream:
    json.dump(summary, stream, indent=2, ensure_ascii=False)
    stream.write('\n')
print(json.dumps({k: summary[k] for k in ['batchId', 'runId', 'wrapperExitCode', 'elapsedSeconds', 'expected', 'closureChecks', 'safeToContinue', 'allPassed']}, ensure_ascii=False))
print(json.dumps({'passed': len(passed), 'failed': failed, 'unexecuted': summary['unexecuted']}, ensure_ascii=False))
sys.exit(0 if summary['allPassed'] else 1)

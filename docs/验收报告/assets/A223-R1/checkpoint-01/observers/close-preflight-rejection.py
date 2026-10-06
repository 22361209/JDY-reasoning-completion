from pathlib import Path
import hashlib,json,os,subprocess,tempfile,datetime
R=Path('/Users/linzhenyue/Projects/JDY 推理补完');D=R/'verification/a223-r1/targeted-a58-01';P=Path('/tmp/a223-r1-targeted-a58-private-01')
source=(D/'executed-wrapper.py').read_text();prefix=source.split('os.umask(0o077);started=False;',1)[0]
assert len(source.split('os.umask(0o077);started=False;'))==2
ns={};exec(compile(prefix,'<pinned runtime checks only>','exec'),ns);plan=json.loads((D/'frozen-plan.json').read_text());ns['PLAN']=plan
assert ns['verify']();runtime=ns['runtime']()
terminal=json.loads((D/'terminal.json').read_text());process=json.loads((D/'process.json').read_text());assert terminal['exitCode']==1
try:os.kill(process['pid'],0)
except ProcessLookupError:pass
else:raise AssertionError('parent alive')
assert not(Path(tempfile.gettempdir())/'jdy-erp-regression-suite.lock').exists()
assert not (R/'verification/regression-tier-full-only-a58-user-management-regression-latest.json').exists()
assert not (P/'stdout-private.log').read_bytes()
err=(P/'stderr-private.log').read_text().strip();expected='Regression preflight failed: Full regression contains shared-admin usages outside the run-scoped contract: '
assert err.startswith(expected);violations=json.loads(err[len(expected):]);assert len(violations)==2
assert {x['script'] for x in violations}=={'scripts/a58-user-management-regression.mjs'}
assert {x['reason'] for x in violations}=={'auth helper imports must use the reviewed manifest export set','local module dependencies must use the audited static regression module set'}
Q=Path('/tmp/a223-r1-old-recovery-plan-private-01');payload=(Q/'protected.sql').read_text();docker=ns['DOCKER'];cid='fe49138667130d145117696b7c76e5acb52471483e780e8324cd3be8c5a5c805'
private_after=P/'protected-after-preflight-private.json'
# This observer's first read succeeded and was privately persisted before its
# overbroad equality assertion failed. Preserve and reuse that actual read.
assert private_after.is_file();protected_after=json.loads(private_after.read_text());before=json.loads(Path('/tmp/a223-r1-old-recovery-execution-private-01/protected-after-commit-stdout.json').read_text())
changed=[k for k in before if protected_after.get(k)!=before[k]];assert changed==['public.sys_user'] and protected_after['public.sys_user']['count']==before['public.sys_user']['count']
state_sql="SELECT jsonb_build_object('count',count(*),'disabled',bool_and(NOT enabled),'credentialDisabled',bool_and(password_hash='{disabled}'),'ownedSentinel',bool_and(created_by=id AND updated_by=id),'noDbSession',bool_and(active_session_token IS NULL AND active_session_started_at IS NULL),'generation',max(session_generation),'version',max(version),'updatedAt',max(updated_at),'roles',(SELECT count(*) FROM public.sys_user_role WHERE user_id IN (SELECT id FROM public.sys_user WHERE username='r_full_000000000000000000000000')),'grants',(SELECT count(*) FROM public.sys_user_account_set WHERE user_id IN (SELECT id FROM public.sys_user WHERE username='r_full_000000000000000000000000')),'scopes',(SELECT count(*) FROM public.sys_session_account_scope WHERE user_id IN (SELECT id FROM public.sys_user WHERE username='r_full_000000000000000000000000'))) FROM public.sys_user WHERE username='r_full_000000000000000000000000';"
obs=subprocess.run(docker+['exec','-i',cid,'psql','-X','-qAt','-v','ON_ERROR_STOP=1','-U','jdy','-d','jdy_erp','-f','-'],input=state_sql,capture_output=True,text=True,timeout=60);assert obs.returncode==0;tombstone=json.loads(obs.stdout)
assert tombstone['count']==1 and all(tombstone[k] for k in ['disabled','credentialDisabled','ownedSentinel','noDbSession']) and tombstone['roles']==tombstone['grants']==tombstone['scopes']==0
sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
summary={'taskId':'A223-R1','kind':'Actual targeted preflight rejection, no formal child result','ok':False,'safeToContinue':True,'checkedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'baseHead':plan['baseHead'],'parentPID':process['pid'],'parentPIDAbsent':True,'exitCode':terminal['exitCode'],'elapsedSeconds':terminal['elapsedSeconds'],'canonicalLockAbsent':True,'formalResultPublished':False,'actualA58EntriesExecuted':0,'targetedLauncherAttempts':1,'standardFullRunsUsed':0,'parentA220FullRunsUsed':1,'diagnosticEvents':0,'failurePhase':'shared-admin/local-module static preflight','violations':violations,'stdoutBytes':0,'stderrBytes':(P/'stderr-private.log').stat().st_size,'stderrSha256':sha(P/'stderr-private.log'),'sourcePinsUnchanged':True,'workingTreeCleanVerified':True,'protectedTableCount':105,'protectedRowsUnchanged':False,'unchangedTableCount':104,'changedTables':changed,'retainedSuiteTombstone':tombstone,'protectedComparisonBoundary':'sys_user digest changed during approved runner hard-disable/quarantine of the retained suite identity (generation/version/updated_at). No claim all33 full user rows were independently compared, because original protection receipt is table digests. Other104 tables unchanged; static recovery targets only the validated exact suite sentinel.','protectedPrivateSha256':sha(private_after),'runtime':runtime,'boundary':'Preflight rejection retained. No A58 business execution/ordinary identity creation/real A58 PASS; no parent ten-closure result fabricated. Dependency registration requires a separate package.'}
with (D/'preflight-rejection-safe.json').open('x') as f:json.dump(summary,f,ensure_ascii=False,indent=2);f.write('\n')
print(json.dumps({k:summary[k] for k in ['ok','safeToContinue','exitCode','actualA58EntriesExecuted','elapsedSeconds','canonicalLockAbsent','sourcePinsUnchanged','protectedTableCount','protectedRowsUnchanged','unchangedTableCount','changedTables']}))

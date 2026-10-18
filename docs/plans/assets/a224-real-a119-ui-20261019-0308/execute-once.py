import pathlib,json,hashlib,subprocess,datetime,time,os
R=pathlib.Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository')
O=pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-real-a119-ui-20261019-0308')
P=R/'tools/a224-real-a119-ui'
def read(p):return json.loads(p.read_text())
def pin(p):return dict(path=str(p),sha256=hashlib.sha256(p.read_bytes()).hexdigest(),bytes=p.stat().st_size)
freeze=read(O/'SOURCE-FREEZE.json');review=read(O/'evidence/CODE-REVIEW.json');protection=read(O/'evidence/preflight-protection.json')
assert review['openP1']==0 and review['openP2']==0 and review['codeReviewAccepted'] is True
assert review['sourceBinding']['freeze']['sha256']==pin(O/'SOURCE-FREEZE.json')['sha256']
assert subprocess.check_output(['git','rev-parse','HEAD'],cwd=R,text=True).strip()==freeze['baseCommit']
assert protection['originalHeadPreserved'] and protection['originalStatusPreserved'] and protection['originalInventoryPreserved'] and protection['javaRetainedResourcesPreserved']
for x in freeze['files']+freeze['externalFiles']+[freeze['proposal'],freeze['approval']]:assert pin(pathlib.Path(x['path']))['sha256']==x['sha256']
proposal=read(O/'PROPOSAL.json');assert not pathlib.Path(proposal['runDir']).exists() and not pathlib.Path(proposal['claimDirectory']).exists()
private=O/'.private-actual-stdio';private.mkdir(mode=0o700);start=datetime.datetime.now(datetime.timezone.utc);tick=time.monotonic()
with (private/'stdout').open('xb') as stdout,(private/'stderr').open('xb') as stderr:
 os.chmod(private/'stdout',0o600);os.chmod(private/'stderr',0o600)
 process=subprocess.Popen([read(P/'EXTERNAL-INPUTS.json')['tools']['node'],str(P/'stage/scripts/assembled-entry.mjs'),'--execute-approved-once',str(O/'PROPOSAL.json'),str(O/'APPROVAL.json')],cwd=R,stdout=stdout,stderr=stderr,start_new_session=True)
 with (O/'evidence/actual-start.json').open('x') as f:json.dump(dict(startedAt=start.isoformat(),pid=process.pid,runId=proposal['runId'],operator='codex',humanReadyClaim=False,automaticRetry=False),f,indent=2);f.write('\n')
 code=process.wait()
end=datetime.datetime.now(datetime.timezone.utc)
record=dict(startedAt=start.isoformat(),finishedAt=end.isoformat(),elapsedSeconds=time.monotonic()-tick,exitCode=code,runId=proposal['runId'],sourceFreeze=pin(O/'SOURCE-FREEZE.json'),proposal=pin(O/'PROPOSAL.json'),approval=pin(O/'APPROVAL.json'),codeReview=pin(O/'evidence/CODE-REVIEW.json'),launcher=pin(pathlib.Path(__file__)),stdioMetadataOnly=[pin(private/'stdout'),pin(private/'stderr')],stdioContentReadByModel=False,actualRuns=1,fullRuns=0,automaticRetry=False)
with (O/'evidence/actual-execution.json').open('x') as f:json.dump(record,f,indent=2);f.write('\n')
print(json.dumps({k:record[k] for k in ['exitCode','elapsedSeconds','startedAt','finishedAt','actualRuns','fullRuns']}),flush=True)

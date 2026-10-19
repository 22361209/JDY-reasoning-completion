import pathlib,json,hashlib,subprocess,datetime,time,os,signal
R=pathlib.Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository')
O=pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-prelogin-recovery-20261019-0731')
P=R/'tools/a224-a119-prelogin-recovery'
def read(p):return json.loads(p.read_text())
def pin(p):return dict(path=str(p),sha256=hashlib.sha256(p.read_bytes()).hexdigest(),bytes=p.stat().st_size)
def write_once(path,value):
 fd=os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
 with os.fdopen(fd,'w') as f:json.dump(value,f,indent=2);f.write('\n');f.flush();os.fsync(f.fileno())
def node_environment(external):
 # This input is SHA-verified against the freeze before Popen. Never inherit Node preload hooks.
 path=external['toolPath'];assert isinstance(path,str) and path and all(p.startswith('/') for p in path.split(':'))
 return {'PATH':path,'HOME':'/Users/linzhenyue','LANG':'C.UTF-8','TMPDIR':'/private/tmp'}
class DirectChildCancellation:
 def __init__(self,record):
  self.record=record;self.child=None;self.pid=None;self.events=[];self.old_handlers={};self.record_failed=False;self.forward_failed=False
 @property
 def cancelled(self):return bool(self.events)
 def install(self):
  for sig in (signal.SIGINT,signal.SIGTERM,signal.SIGHUP):self.old_handlers[sig]=signal.signal(sig,self.receive)
 def restore(self):
  for sig,handler in self.old_handlers.items():signal.signal(sig,handler)
 def receive(self,number,_frame=None):
  if number not in (signal.SIGINT,signal.SIGTERM,signal.SIGHUP):return
  event={'sequence':len(self.events)+1,'signal':signal.Signals(number).name,'number':int(number),'beforeChild':self.child is None,'forwarded':False}
  self.events.append(event)
  # A signal received during preflight or before attach is durably recorded first.
  try:self.record(dict(event))
  except Exception:self.record_failed=True
  self._forward(event)
 def _forward(self,event):
  if event['forwarded'] or self.child is None:return
  try:
   assert self.child.pid==self.pid
   if self.child.poll() is None:
    # Popen.send_signal polls/reaps its own direct child; never signal a PID/group discovered elsewhere.
    self.child.send_signal(event['number']);event['forwarded']=True
  except ProcessLookupError:pass
  except Exception:self.forward_failed=True
 def attach(self,child):
  assert self.child is None and isinstance(child.pid,int) and child.pid>0
  self.child=child;self.pid=child.pid
  for event in self.events:self._forward(event)
 def public(self):
  return {'cancelled':self.cancelled,'signals':[dict(e) for e in self.events],'signalReceiptsComplete':not self.record_failed,'signalForwardingComplete':not self.forward_failed}
def run_node_once(command,cwd,stdout,stderr,external,cancellation,on_started,popen=subprocess.Popen):
 if cancellation.cancelled:return None,None
 child=popen(command,cwd=cwd,stdout=stdout,stderr=stderr,start_new_session=True,env=node_environment(external))
 cancellation.attach(child)
 started_error=False
 try:on_started(child)
 except Exception:
  started_error=True
  # A missing start receipt cannot leave an unmanaged child. Stop only this direct child and await it.
  cancellation.receive(signal.SIGTERM)
 code=child.wait()
 assert child.returncode is not None
 return child,{'exitCode':code,'childWaitCompleted':True,'startReceiptComplete':not started_error}
def main():
 start=datetime.datetime.now(datetime.timezone.utc);tick=time.monotonic()
 cancellation=DirectChildCancellation(lambda event:write_once(O/'evidence'/('launcher-signal-%04d.json'%event['sequence']),event));cancellation.install()
 process=None;terminal=None;private=None;proposal=None
 try:
  freeze=read(O/'SOURCE-FREEZE.json');review=read(O/'evidence/CODE-REVIEW.json');protection=read(O/'evidence/preflight-protection.json')
  assert review['openP1']==0 and review['openP2']==0 and review['codeReviewAccepted'] is True
  assert review['sourceBinding']['freeze']['sha256']==pin(O/'SOURCE-FREEZE.json')['sha256']
  assert subprocess.check_output(['git','rev-parse','HEAD'],cwd=R,text=True).strip()==freeze['baseCommit']
  assert protection['pass_'] and protection['previousPostflightInventoryUnchanged'] and protection['newPortsFree']
  assert protection['originalHeadPreserved'] and protection['originalStatusPreserved'] and protection['priorFullInventoryPreserved'] and protection['retainedContainerStartsPreserved']
  for x in freeze['files']+freeze['externalFiles']+freeze['auxiliaryFiles']+[freeze['proposal'],freeze['approval']]:assert pin(pathlib.Path(x['path']))['sha256']==x['sha256']
  assert review['sourceBinding']['launcher']['sha256']==pin(pathlib.Path(__file__))['sha256']
  external=read(P/'EXTERNAL-INPUTS.json');proposal=read(O/'PROPOSAL.json');assert not pathlib.Path(proposal['runDir']).exists() and not pathlib.Path(proposal['claimDirectory']).exists()
  if not cancellation.cancelled:
   private=O/'.private-actual-stdio';private.mkdir(mode=0o700)
   with (private/'stdout').open('xb') as stdout,(private/'stderr').open('xb') as stderr:
    os.chmod(private/'stdout',0o600);os.chmod(private/'stderr',0o600)
    def started(child):write_once(O/'evidence/actual-start.json',dict(startedAt=start.isoformat(),pid=child.pid,runId=proposal['runId'],sourceRunId=proposal['sourceRunId'],attemptId=proposal['attemptId'],operator='codex',humanReadyClaim=False,automaticRetry=False))
    process,terminal=run_node_once([external['tools']['node'],str(P/'stage/scripts/assembled-entry.mjs'),'--execute-approved-once',str(O/'PROPOSAL.json'),str(O/'APPROVAL.json')],R,stdout,stderr,external,cancellation,started)
  end=datetime.datetime.now(datetime.timezone.utc)
  record=dict(startedAt=start.isoformat(),finishedAt=end.isoformat(),elapsedSeconds=time.monotonic()-tick,exitCode=terminal['exitCode'] if terminal else None,runId=proposal['runId'],sourceRunId=proposal['sourceRunId'],attemptId=proposal['attemptId'],sourceFreeze=pin(O/'SOURCE-FREEZE.json'),proposal=pin(O/'PROPOSAL.json'),approval=pin(O/'APPROVAL.json'),codeReview=pin(O/'evidence/CODE-REVIEW.json'),launcher=pin(pathlib.Path(__file__)),stdioMetadataOnly=[pin(private/'stdout'),pin(private/'stderr')] if private else [],stdioContentReadByModel=False,actualRuns=1 if process else 0,fullRuns=0,automaticRetry=False,childWaitCompleted=terminal['childWaitCompleted'] if terminal else False,startReceiptComplete=terminal['startReceiptComplete'] if terminal else False,cleanupAttempted=False,**cancellation.public())
  write_once(O/'evidence/actual-execution.json',record)
  print(json.dumps({k:record[k] for k in ['exitCode','elapsedSeconds','startedAt','finishedAt','actualRuns','fullRuns','cancelled','childWaitCompleted']}),flush=True)
 finally:cancellation.restore()
if __name__=='__main__':main()

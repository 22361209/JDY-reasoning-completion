import pathlib,json,os,stat,hashlib,datetime
owned=pathlib.Path('/private/tmp/a119-agent.ce81d7bc90e54ab387bb1dfa79ffeb67')
out=pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-real-a119-java-20261019-0158/evidence')
r={'createdAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'kind':'FIXED_NONSECRET_EXIT_METADATA_ONLY','runId':'ce81d7bc90e54ab387bb1dfa79ffeb67','rawLogsOrCredentialsRead':False}
identity=lambda st:tuple(getattr(st,k) for k in ['st_dev','st_ino','st_mode','st_uid','st_gid','st_nlink','st_size','st_mtime_ns','st_ctime_ns'])
try:
 assert str(owned.resolve())==str(owned) and all(not p.is_symlink() for p in [owned,*owned.parents])
 q=owned/'exit.json';r['exitReceiptPresent']=q.exists()
 if q.exists():
  st=q.lstat();assert stat.S_ISREG(st.st_mode) and stat.S_IMODE(st.st_mode)==0o600 and st.st_uid==os.getuid() and st.st_nlink==1 and st.st_size<4096
  fd=os.open(q,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
  with os.fdopen(fd,'rb') as f:data=f.read(4096);assert f.fileno()>=0;assert identity(os.fstat(f.fileno()))==identity(st)
  assert identity(q.lstat())==identity(st)
  d=json.loads(data);bools=['childWaitCompleted','processGroupEmpty','outputDescriptorsClosed','originalBatchInvoked','all34Executed','cancelledOrTimedOut'];nums=['startedNs','endedNs'];nullable=['exitCode','signal'];assert set(d)==set(bools+nums+nullable)
  assert all(type(d[k]) is bool for k in bools) and all(type(d[k]) is int and d[k]>0 for k in nums)
  assert all(d[k] is None or type(d[k]) is int and 0<=d[k]<256 for k in nullable)
  r['exit']=d;r['exitReceiptPin']={'path':str(q),'sha256':hashlib.sha256(data).hexdigest(),'size':len(data)}
 for name in ['child.json','cleanup.json','validation.json','result-manifest.json']:
  r[name+'Present']=(owned/name).exists()
 r['metadataProjectionComplete']=True
except BaseException:r['metadataProjectionComplete']=False;r['code']='FIXED_EXIT_METADATA_PROJECTION_REFUSED'
p=out/'maven-exit-public-v2.json'
with p.open('x') as f:json.dump(r,f,indent=2);f.write('\n')
print(json.dumps(r))

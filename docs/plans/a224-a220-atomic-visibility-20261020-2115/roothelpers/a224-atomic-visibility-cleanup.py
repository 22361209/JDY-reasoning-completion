"""Finish only the one stopped synthetic container and known public A-only file; no sample rerun."""
from pathlib import Path
import datetime,hashlib,importlib.util,json,os,stat
SOURCE=Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/tools/a224-a119-java-config-recovery/next-a220-atomic-visibility-r5/atomic-visibility.py')
assert hashlib.sha256(SOURCE.read_bytes()).hexdigest()=='6e214cecb9c0ff930c73eaa404f06f5b49504ac551669d9235e2f7d4e8e50324'
s=importlib.util.spec_from_file_location('fixed_visibility_sample',SOURCE);m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
def directory(p):
 a=p.lstat();assert stat.S_ISDIR(a.st_mode) and not p.is_symlink() and a.st_uid==501 and stat.S_IMODE(a.st_mode)==0o700
 return (a.st_dev,a.st_ino)
def main():
 os.umask(0o077);review=m.c.read(m.E/'CLEANUP-SOURCE-REVIEW.json')
 assert review['cleanupRunApproved'] is True and review['openP1']==review['openP2']==0 and review['sourcePin']==m.c.pin(Path(__file__))
 b=m.c.read(m.E/'BASELINE.json');created=m.c.read(m.E/'CREATED.json');prior=m.c.read(m.E/'RESULT.json');fresh=m.c.read(m.E/'POST_SAMPLE_DIAGNOSTIC_CONTAINER.json')
 out={'task':'A220_SYNTHETIC_DIAGNOSTIC_EXACT_CLEANUP','at':datetime.datetime.now(datetime.timezone.utc).isoformat(),'sourcePin':m.c.pin(Path(__file__)),'priorResultPin':m.c.pin(m.E/'RESULT.json'),'freshMetadataPin':m.c.pin(m.E/'POST_SAMPLE_DIAGNOSTIC_CONTAINER.json'),'priorUnknownResultRewritten':False,'sampleRepeated':False,'ERPBusinessRuns':0,'wholeOrdinalAccepted':False,'containerRemoved':False,'publicSyntheticFilesRemoved':False,'oldUnknownScenesChanged':False,'cleanupErrors':[]}
 try:
  assert prior['counts']=={'READ_OK':101} and prior['firstObservedDifference'] is None
  assert m.c.read(m.E/'PROCESS-CLOSURE.json')['closed'] is True
  cid=created['id'];current=m.inspect(cid,b['imageLabels']);assert current['state']=='exited' and current['startedAt']==fresh['fields'][15]
  assert current['id']==fresh['fields'][0] and created['name']==m.NAME and created['image']==m.IMAGE
  assert m.pins()==b['pins']
  r=m.c.docker('rm',cid);assert r.returncode==0
  assert m.c.checked(m.c.docker('ps','--all','--no-trunc','--filter','id='+cid,'--format','{{.ID}}'))==''
  out['containerRemoved']=True
  roots={p:directory(p) for p in [m.ROOT,m.LOCK,m.LOCK/'private']}
  assert set(x.name for x in m.ROOT.iterdir())=={'jdy-erp-regression-suite.lock'}
  assert set(x.name for x in m.LOCK.iterdir())=={'private','owner.json'} and not list((m.LOCK/'private').iterdir())
  before=m.OWNER.lstat();beforeMetadata=m.metadata(m.OWNER);assert stat.S_ISREG(before.st_mode) and not m.OWNER.is_symlink() and before.st_uid==501 and stat.S_IMODE(before.st_mode)==0o600 and before.st_nlink==1 and before.st_size==m.COUNT
  fd=os.open(m.OWNER,os.O_RDONLY|os.O_NOFOLLOW)
  with os.fdopen(fd,'rb') as f:
   opened=os.fstat(f.fileno());assert (opened.st_dev,opened.st_ino)==(before.st_dev,before.st_ino)
   data=f.read(m.COUNT+1);assert len(data)==m.COUNT and hashlib.sha256(data).digest()==hashlib.sha256(b'A'*m.COUNT).digest()
  assert m.metadata(m.OWNER)==beforeMetadata and all(directory(p)==value for p,value in roots.items())
  # This is the public synthetic template, not a real owner or credential file.
  m.OWNER.unlink();assert directory(m.LOCK/'private')==roots[m.LOCK/'private'];(m.LOCK/'private').rmdir()
  assert directory(m.LOCK)==roots[m.LOCK];m.LOCK.rmdir();assert directory(m.ROOT)==roots[m.ROOT];m.ROOT.rmdir();out['publicSyntheticFilesRemoved']=True
  p=m.c.protection();original=p.original();iv=p.inventory();assert iv==b['inventory']
  m.c.put(m.E/'CLEANUP-POSTFLIGHT.json',{'at':datetime.datetime.now(datetime.timezone.utc).isoformat(),'inventory':iv,'counts':{k:len(v) for k,v in iv.items()},'inventoryExactlyBaseline':True,'original':original,'oldUnknownScenesChanged':False})
  out.update(status='EXACT_SYNTHETIC_CLEANUP_PROVEN',inventoryExactlyBaseline=True,postflightPin=m.c.pin(m.E/'CLEANUP-POSTFLIGHT.json'),publicTemplateShaVerified=True,privateOwnerOrCredentialReads=0)
 except BaseException:
  out['status']='UNKNOWN_RETAIN';out['cleanupErrors'].append({'phase':'EXACT_SYNTHETIC_CLEANUP','code':'IDENTITY_OR_CLEANUP_UNPROVEN'})
 m.c.put(m.E/'CLEANUP-RESULT.json',out);print(json.dumps(out,ensure_ascii=False))
if __name__=='__main__':main()

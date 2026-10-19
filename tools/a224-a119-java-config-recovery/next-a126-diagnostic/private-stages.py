"""Fixed A126 owned journal stage presence only; never exports a row or credential."""
from pathlib import Path
import json,os,stat,hashlib
RUN='2aa440484e58f6f93c4b2d8e68c7d3ae'
J=Path('/private/tmp/a126-'+RUN+'/journal')
E=Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-real-a126-20261019-1801/evidence')
STAGES=('database-proof','fixture-before','fixture-intent','fixture-commit','fixture-verified','fixture-unknown','hook-unknown')
def identity(s):return tuple(getattr(s,k) for k in ('st_dev','st_ino','st_mode','st_uid','st_nlink','st_size','st_mtime_ns','st_ctime_ns'))
def read(name,directory,expectedSize):
 s=os.stat(name,dir_fd=directory,follow_symlinks=False);assert stat.S_ISREG(s.st_mode) and s.st_uid==os.getuid() and stat.S_IMODE(s.st_mode)==0o600 and s.st_nlink==1 and s.st_size==expectedSize<=8*1024*1024
 with os.fdopen(os.open(name,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK,dir_fd=directory),'rb') as f:
  assert identity(os.fstat(f.fileno()))==identity(s);b=f.read(s.st_size+1);assert len(b)==s.st_size and identity(os.fstat(f.fileno()))==identity(s)
 assert identity(os.stat(name,dir_fd=directory,follow_symlinks=False))==identity(s)
 return json.loads(b)
def main():
 assert J.resolve()==J and not J.is_symlink();s=J.lstat();assert stat.S_ISDIR(s.st_mode) and s.st_uid==os.getuid() and stat.S_IMODE(s.st_mode)==0o700
 counts={k:0 for k in STAGES}
 directory=os.open(J,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
 try:
  assert identity(os.fstat(directory))==identity(s)
  files=sorted(n for n in os.listdir(directory) if len(n)==13 and n[:8].isdigit() and n.endswith('.json'));assert 0<len(files)<=512
  sizes=[os.stat(n,dir_fd=directory,follow_symlinks=False).st_size for n in files];assert sum(sizes)<=16*1024*1024
  for name,size in zip(files,sizes):
   d=read(name,directory,size)
   if isinstance(d,dict) and d.get('kind')=='A126_FIXTURE_PRIVATE' and d.get('stage') in counts:counts[d['stage']]+=1
  assert identity(os.fstat(directory))==identity(s)==identity(J.lstat())
 finally:os.close(directory)
 value={'task':'A126','ordinal':107,'runId':RUN,'kind':'PRIVATE_STAGE_PRESENCE_ONLY','privateJournalFilesRead':len(files),'stageCounts':counts,'credentialFilesRead':0,'rawRowsExported':False,'privateValuesExported':False,'databaseCommands':0,'nativeMutations':0,'businessRuns':0,'wholeOrdinalAccepted':False,'sourceSha256':hashlib.sha256(Path(__file__).read_bytes()).hexdigest()}
 p=E/'FIXTURE-PRIVATE-STAGES.json'
 fd=os.open(p,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
 with os.fdopen(fd,'w') as f:json.dump(value,f,indent=2);f.write('\n');f.flush();os.fsync(f.fileno())
 print(json.dumps({'stageCounts':counts,'privateJournalFilesRead':len(files),'rawRowsExported':False,'wholeOrdinalAccepted':False}))
if __name__=='__main__':
 try:main()
 except BaseException:
  print(json.dumps({'task':'A126','error':'A126_STAGE_PROJECTION_REFUSED','rawRowsExported':False,'wholeOrdinalAccepted':False}));raise SystemExit(1)

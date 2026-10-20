"""One current retained A220 scene; metadata only, no owner content or business calls."""
from pathlib import Path
import datetime, hashlib, json, os, re, stat, subprocess, time
F=Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a220-owner-read-diagnostic-20261020-1820')
E=F/'original28-execution/full/evidence'
P=Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/tools/a224-a119-java-config-recovery/next-a220-owner-read-r4/prefix/evidence/codex-ui-original28-after-prefix-20261020-1820/A220-PROPOSAL.json')
D='/opt/homebrew/Cellar/docker/29.6.0/bin/docker'
SOCKET='unix:///Users/linzhenyue/.docker/run/docker.sock'
RUN='d6e7178761497d2259ba4f63f7fd7a07'
CID='164883b84b35200ade75b6be2c0afba978edda98bc27ad1a5893c26eb0fa0306'
def read(p): return json.loads(p.read_text())
def pin(p):
 b=p.read_bytes();return {'path':str(p),'sha256':hashlib.sha256(b).hexdigest(),'bytes':len(b)}
def meta(p):
 try:
  s=p.lstat();return {'exists':True,'kind':'DIRECTORY' if stat.S_ISDIR(s.st_mode) else 'REGULAR' if stat.S_ISREG(s.st_mode) else 'OTHER','device':s.st_dev,'inode':s.st_ino,'modifiedNs':s.st_mtime_ns,'changedNs':s.st_ctime_ns}
 except FileNotFoundError:return {'exists':False,'error':'NO_SUCH_FILE'}
 except OSError:return {'exists':None,'error':'METADATA_IO'}
def docker(args):
 r=subprocess.run([D,'--host',SOCKET,*args],env={'PATH':'/usr/bin:/bin:/usr/sbin:/sbin'},capture_output=True,timeout=10)
 assert len(r.stdout)<=65536 and len(r.stderr)<=4096
 assert r.returncode==0
 return r.stdout
def inspect():
 template='{"id":{{json .Id}},"running":{{json .State.Running}},"startedAt":{{json .State.StartedAt}},"restartCount":{{json .RestartCount}},"name":{{json .Name}},"user":{{json .Config.User}},"labels":{{json .Config.Labels}},"mounts":{{json .Mounts}}}'
 return json.loads(docker(['inspect','--type','container','--format',template,CID]))
def main():
 os.umask(0o077);started=time.monotonic();calls=0;out={'task':'A220_CURRENT_OWNER_PATH_VISIBILITY','runId':RUN,'observedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'planPin':pin(E/'CURRENT-OWNER-VISIBILITY-PLAN.json'),'sourcePin':pin(Path(__file__)),'proposalPin':pin(P),'status':'UNKNOWN','contentReads':0,'ownerSizePermissionChecks':0,'databaseCalls':0,'browserStarts':0,'newResources':0,'mutations':0,'sameFailureMomentObserved':False,'businessAccepted':False,'wholeOrdinalAccepted':False}
 try:
  proposal=read(P);outer=read(E/'A220-OUTER-RESULT.json');review=read(E/'ACTUAL-REVIEW.json')
  assert proposal['runId']==outer['runId']==RUN and outer['lifecycle']['closed'] is True and outer['ok'] is False
  assert proposal['runDir']=='/private/tmp/a220-'+RUN
  root=Path(proposal['runDir'])/'backend-tmp';hostPaths=[root.parent,root,root/'jdy-erp-regression-suite.lock',root/'jdy-erp-regression-suite.lock/owner.json']
  h1=[meta(p) for p in hostPaths];a=inspect();calls+=1
  assert a['id']==CID and a['name']=='/a220-'+RUN+'-a220' and a['running'] is True and a['user']=='501' and a['labels'].get('a224.owner')=='a220-'+RUN
  aliases={x['Destination']:x for x in a['mounts'] if x['Destination'] in ('/tmp','/run/a112')}
  assert set(aliases)=={'/tmp','/run/a112'} and all(x['Type']=='bind' and x['Source']==str(root) and x['RW'] is True for x in aliases.values())
  script='for p in /tmp /tmp/jdy-erp-regression-suite.lock /tmp/jdy-erp-regression-suite.lock/owner.json /run/a112 /run/a112/jdy-erp-regression-suite.lock /run/a112/jdy-erp-regression-suite.lock/owner.json; do stat -c "%d|%i|%F" -- "$p" 2>/dev/null || printf "UNRESOLVED\\n"; done'
  rows=docker(['exec',CID,'/bin/sh','-c',script]).decode('ascii').splitlines();calls+=1
  assert len(rows)==6
  values=[]
  for row in rows:
   if row=='UNRESOLVED':values.append(None);continue
   match=re.fullmatch(r'([0-9]+)\|([0-9]+)\|(directory|regular file|regular empty file)',row);assert match
   values.append((int(match[1]),int(match[2]),match[3]))
  b=inspect();calls+=1;h2=[meta(p) for p in hostPaths]
  assert a==b
  stable=h1==h2
  out.update(status='CURRENT_METADATA_OBSERVED',backendIdentityStable=True,mountSourcesBound=True,hostMetadataStable=stable,hostPathPresence=[x.get('exists') for x in h1],hostPathKinds=[x.get('kind') for x in h1],guestPathResolved=[x is not None for x in values],guestPathKinds=[x[2] if x else None for x in values],guestAliasSameIdentity=[values[i] is not None and values[i]==values[i+3] for i in range(3)])
  out['persistentAbsenceExcludedNow']=bool(stable and all(x.get('exists') is True for x in h1) and all(x is not None for x in values) and all(out['guestAliasSameIdentity']))
  out['historicalCause']='NOT_RECONSTRUCTED'
 except BaseException as error:
  out['diagnosticFailureClass']='TIMEOUT' if isinstance(error,subprocess.TimeoutExpired) else 'REFUSED_OR_METADATA_UNPROVEN'
 finally:
  out['dockerCalls']=calls;out['elapsedSeconds']=time.monotonic()-started
  target=E/'CURRENT-OWNER-VISIBILITY-RESULT.json'
  fd=os.open(target,os.O_CREAT|os.O_EXCL|os.O_WRONLY|os.O_NOFOLLOW,0o600)
  with os.fdopen(fd,'w') as f:json.dump(out,f,ensure_ascii=False,indent=2);f.write('\n');f.flush();os.fsync(f.fileno())
  print(json.dumps(out,ensure_ascii=False))
if __name__=='__main__':main()

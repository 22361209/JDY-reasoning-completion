#!/usr/bin/env python3
"""Read-only original source and retained-resource protection check."""
import datetime,hashlib,json,os,pathlib,stat,subprocess
OUT=pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-real-a105-20261019-0945')
ROOT=pathlib.Path(__file__).resolve().parent
DOCKER='/opt/homebrew/Cellar/docker/29.6.0/bin/docker'
SOCKET='unix:///Users/linzhenyue/.docker/run/docker.sock'
DAEMON='1bce7378-0b88-44f3-b830-75868814963a'
OLD=pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-real-a135-20261019-0900/evidence/INDEPENDENT-POSTFLIGHT.json')
MANIFEST=pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-document-adapter-corrections-20261018-1333/SOURCE-MANIFEST.json')
def cmd(args,cwd=None):
 r=subprocess.run(args,cwd=cwd,capture_output=True,timeout=20);assert r.returncode==0 and not r.stderr;return r.stdout.decode()
def docker(args):return cmd([DOCKER,'--host',SOCKET]+args)
def sha(p):
 h=hashlib.sha256()
 with open(p,'rb') as f:
  for b in iter(lambda:f.read(1048576),b''):h.update(b)
 return h.hexdigest()
def main():
 assert len(os.sys.argv)==1
 assert sha(DOCKER)=='7c1371ad997710754e73b97ba7f57c25fd4299eb7a75a8d2e668899cf225b9c0'
 m=json.loads(MANIFEST.read_text());changed=[]
 for pin in m['worktreeFiles']:
  p=pathlib.Path(m['source'])/pin['relative']
  if p.is_symlink() or not p.is_file() or p.stat().st_size!=pin['bytes'] or sha(p)!=pin['sha256']:changed.append(pin['relative'])
 head=cmd(['/usr/bin/git','rev-parse','HEAD'],m['source']).strip();status=cmd(['/usr/bin/git','status','--short'],m['source'])
 assert not changed and head==m['sourceHead'] and status==m['originalStatus']
 assert docker(['info','--format','{{.ID}}']).strip()==DAEMON
 current={'containers':sorted(docker(['ps','-a','--no-trunc','--format','{{.ID}} {{.Names}} {{.State}}']).splitlines()),'volumes':sorted(docker(['volume','ls','-q']).splitlines()),'networks':sorted(docker(['network','ls','--no-trunc','--format','{{.ID}} {{.Name}}']).splitlines())}
 old=json.loads(OLD.read_text())['inventory'];assert all(current[k]==old[k] for k in current)
 ext=json.loads((ROOT/'EXTERNAL-INPUTS.json').read_text())
 for image in ext['images'].values():assert docker(['image','inspect','--format','{{.Id}}',image]).strip()==image
 ports=[]
 for port in [54275,63275,18275,15275]:
  p=subprocess.run(['/usr/sbin/lsof','-nP',f'-iTCP:{port}','-sTCP:LISTEN','-Fp'],capture_output=True,timeout=10);assert p.returncode==1 and not p.stdout and not p.stderr;ports.append(port)
 for p in ['/private/tmp/a224-a105-1faf049c385b40108a643647e7a562a1','/private/tmp/a224-a105-1faf049c385b40108a643647e7a562a1-approval','/private/tmp/a224-a105-1faf049c385b40108a643647e7a562a1-credentials']:assert not os.path.lexists(p)
 assert docker(['info','--format','{{.ID}}']).strip()==DAEMON
 result={'createdAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'sourceFilesVerified':len(m['worktreeFiles']),'originalHeadPreserved':True,'originalStatusPreserved':True,'originalWritten':False,'daemonPreserved':True,'inventory':current,'counts':{k:len(v) for k,v in current.items()},'priorInventoryUnchanged':True,'cachedImagesPresent':True,'portsFree':ports,'freshRunPathsAbsent':True,'databaseContentsRead':False,'privateContentsRead':False,'cleanupAttempted':False,'actualRuns':0}
 with open(OUT/'evidence/READONLY-PREFLIGHT.json','x') as f:json.dump(result,f,indent=2);f.write('\n')
 print(json.dumps({k:result[k] for k in ['sourceFilesVerified','originalHeadPreserved','originalStatusPreserved','counts','portsFree','actualRuns']}))
if __name__=='__main__':main()

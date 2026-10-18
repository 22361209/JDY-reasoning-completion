from pathlib import Path
import json,hashlib,subprocess,datetime,socket,sys
B=Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task');O=B/'a224-a119-postfailure-state-20261019-0636';R=Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository');D='/opt/homebrew/Cellar/docker/29.6.0/bin/docker';S='unix:///Users/linzhenyue/.docker/run/docker.sock'
mode=sys.argv[1];assert len(sys.argv)==2 and mode in ['preflight','postflight']
def read(p):return json.loads(p.read_text())
def digest(p):return hashlib.sha256(p.read_bytes()).hexdigest()
def cmd(a,cwd=None):return subprocess.check_output(a,cwd=cwd,text=True,stderr=subprocess.PIPE,timeout=30)
source=read(B/'a224-document-adapter-corrections-20261018-1333/SOURCE-MANIFEST.json');formal=Path(source['source']);freeze=read(O/'DIAGNOSTIC-FREEZE.json');prior=read(B/'a224-a119-archive-order-20261019-0607/evidence/postflight-protection.json')
changed=[x['relative'] for x in source['worktreeFiles'] if not (formal/x['relative']).is_file() or digest(formal/x['relative'])!=x['sha256']]
pins=freeze['sources']+freeze['tools'];pin_changes=[x['path'] for x in pins if digest(Path(x['path']))!=x['sha256'] or Path(x['path']).stat().st_size!=x['bytes']]
head=cmd(['git','rev-parse','HEAD'],formal).strip()==source['sourceHead'];status=cmd(['git','status','--short'],formal)==source['originalStatus'];base=cmd(['git','rev-parse','HEAD'],R).strip()=='de4b85279d1f23293d2eb24a0f0e755dd1e7916a'
daemon=cmd([D,'--host',S,'info','--format','{{.ID}}']).strip();containers=cmd([D,'--host',S,'ps','-a','--no-trunc','--format','{{.ID}} {{.Names}} {{.State}}']).strip().splitlines();volumes=cmd([D,'--host',S,'volume','ls','--format','{{.Name}}']).strip().splitlines();networks=cmd([D,'--host',S,'network','ls','--no-trunc','--format','{{.ID}} {{.Name}}']).strip().splitlines()
unchanged=all(set(prior[k])==set(v) for k,v in [('containers',containers),('volumes',volumes),('networks',networks)])
ports={}
for port in [54276,63276,18276,15276]:
 with socket.socket() as s:s.settimeout(.5);ports[str(port)]=s.connect_ex(('127.0.0.1',port))==0
passed=not changed and not pin_changes and head and status and base and unchanged and daemon=='1bce7378-0b88-44f3-b830-75868814963a' and ports=={'54276':True,'63276':True,'18276':False,'15276':False}
x={'createdAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'mode':mode,'sourceFilesVerified':len(source['worktreeFiles']),'sourceFilesChanged':changed,'declaredPinsVerified':len(pins),'declaredPinsChanged':pin_changes,'originalHeadPreserved':head,'originalStatusPreserved':status,'assemblyBaseHeadPreserved':base,'daemonId':daemon,'previousPostflightInventoryUnchanged':unchanged,'containers':containers,'volumes':volumes,'networks':networks,'hostTcpListening':ports,'databaseContentsRead':False,'privateContentsRead':False,'pass_':passed}
with (O/'evidence'/f'{mode}-protection.json').open('x') as f:json.dump(x,f,indent=2);f.write('\n')
print(json.dumps({k:x[k] for k in ['mode','sourceFilesVerified','declaredPinsVerified','originalHeadPreserved','originalStatusPreserved','assemblyBaseHeadPreserved','previousPostflightInventoryUnchanged','hostTcpListening','pass_']}))
assert passed,'PROTECTED_STATE_CHANGED'

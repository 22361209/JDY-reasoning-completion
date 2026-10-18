import pathlib,json,hashlib,subprocess,datetime,socket,sys
R=pathlib.Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository')
B=pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task')
O=B/'a224-a119-config-recovery-20261019-0349'
D='/opt/homebrew/Cellar/docker/29.6.0/bin/docker'
S='unix:///Users/linzhenyue/.docker/run/docker.sock'
mode=sys.argv[1];assert mode in ['preflight','postflight'] and len(sys.argv)==2
def read(p):return json.loads(p.read_text())
def cmd(args,cwd=None):return subprocess.check_output(args,cwd=cwd,text=True,stderr=subprocess.PIPE,timeout=30)
def digest(p):return hashlib.sha256(p.read_bytes()).hexdigest()
source=read(B/'a224-document-adapter-corrections-20261018-1333/SOURCE-MANIFEST.json')
formal=pathlib.Path(source['source'])
changed=[x['relative'] for x in source['worktreeFiles'] if not (formal/x['relative']).is_file() or digest(formal/x['relative'])!=x['sha256']]
freeze=read(O/'SOURCE-FREEZE.json')
pins=freeze['files']+freeze['externalFiles']+freeze['auxiliaryFiles']+[freeze['proposal'],freeze['approval']]
pin_changes=[x['path'] for x in pins if digest(pathlib.Path(x['path']))!=x['sha256']]
head_ok=cmd(['git','rev-parse','HEAD'],formal).strip()==source['sourceHead']
status_ok=cmd(['git','status','--short'],formal)==source['originalStatus']
daemon=cmd([D,'--host',S,'info','--format','{{.ID}}']).strip()
containers=cmd([D,'--host',S,'ps','-a','--no-trunc','--format','{{.ID}} {{.Names}} {{.State}}']).strip().splitlines()
volumes=cmd([D,'--host',S,'volume','ls','--format','{{.Name}}']).strip().splitlines()
networks=cmd([D,'--host',S,'network','ls','--no-trunc','--format','{{.ID}} {{.Name}}']).strip().splitlines()
previous=read(B/'a224-real-a119-ui-20261019-0308/evidence/postflight-protection.json')
prior=read(B/'a224-real-a119-ui-20261019-0308/evidence/preflight-protection.json')
prior_ok=all(set(prior[k]).issubset(set(v)) for k,v in [('containers',containers),('volumes',volumes),('networks',networks)])
retained_before=all(set(previous[k])==set(v) for k,v in [('containers',containers),('volumes',volumes),('networks',networks)])
ports={}
for port in [54276,63276,18276,15276]:
 with socket.socket() as probe:probe.settimeout(.5);ports[str(port)]=probe.connect_ex(('127.0.0.1',port))==0
proposal=read(O/'PROPOSAL.json')
new_run_absent=not pathlib.Path(proposal['runDir']).exists();new_claim_absent=not pathlib.Path(proposal['claimDirectory']).exists()
passed=not changed and not pin_changes and head_ok and status_ok and prior_ok and daemon=='1bce7378-0b88-44f3-b830-75868814963a'
if mode=='preflight':passed=passed and retained_before and new_run_absent and new_claim_absent and ports=={'54276':True,'63276':True,'18276':False,'15276':False}
result=dict(createdAt=datetime.datetime.now(datetime.timezone.utc).isoformat(),mode=mode,sourceFilesVerified=len(source['worktreeFiles']),sourceFilesChanged=changed,declaredPinsVerified=len(pins),declaredPinsChanged=pin_changes,originalHeadPreserved=head_ok,originalStatusPreserved=status_ok,daemonId=daemon,originalInventoryPreserved=prior_ok,javaRetainedResourcesPreserved=prior_ok,retainedUiInventoryUnchanged=retained_before,containers=containers,volumes=volumes,networks=networks,hostTcpListening=ports,newPrivateRunAbsent=new_run_absent,newClaimAbsent=new_claim_absent,privateContentRead=False,pass_=passed)
with (O/'evidence'/f'{mode}-protection.json').open('x') as f:json.dump(result,f,indent=2);f.write('\n')
print(json.dumps({k:result[k] for k in ['mode','sourceFilesVerified','declaredPinsVerified','originalHeadPreserved','originalStatusPreserved','originalInventoryPreserved','retainedUiInventoryUnchanged','hostTcpListening','pass_']}))
assert passed,'PROTECTED_STATE_CHANGED'

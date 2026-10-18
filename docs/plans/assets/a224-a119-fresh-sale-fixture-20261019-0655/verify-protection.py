from pathlib import Path
import json,hashlib,subprocess,datetime,socket,sys
B=Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task');O=B/'a224-a119-fresh-sale-fixture-20261019-0655';R=Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository');D='/opt/homebrew/Cellar/docker/29.6.0/bin/docker';S='unix:///Users/linzhenyue/.docker/run/docker.sock'
mode=sys.argv[1];assert len(sys.argv)==2 and mode in ['preflight','postflight']
def read(p):return json.loads(p.read_text())
def digest(p):return hashlib.sha256(p.read_bytes()).hexdigest()
def cmd(a,cwd=None):return subprocess.check_output(a,cwd=cwd,text=True,stderr=subprocess.PIPE,timeout=30)
task=read(O/'TASK.json');owner=task['resourceOwner'];source=read(B/'a224-document-adapter-corrections-20261018-1333/SOURCE-MANIFEST.json');formal=Path(source['source']);freeze=read(O/'SOURCE-FREEZE.json');prior=read(B/'a224-a119-postfailure-state-20261019-0636/evidence/postflight-protection.json')
changed=[x['relative'] for x in source['worktreeFiles'] if not (formal/x['relative']).is_file() or digest(formal/x['relative'])!=x['sha256']]
pins=freeze['files']+freeze['externalFiles']+freeze['auxiliaryFiles']+[freeze['proposal'],freeze['approval']];pin_changes=[x['path'] for x in pins if digest(Path(x['path']))!=x['sha256']]
head=cmd(['git','rev-parse','HEAD'],formal).strip()==source['sourceHead'];status=cmd(['git','status','--short'],formal)==source['originalStatus'];base=cmd(['git','rev-parse','HEAD'],R).strip()==task['baseCommit']
daemon=cmd([D,'--host',S,'info','--format','{{.ID}}']).strip();containers=cmd([D,'--host',S,'ps','-a','--no-trunc','--format','{{.ID}} {{.Names}} {{.State}}']).strip().splitlines();volumes=cmd([D,'--host',S,'volume','ls','--format','{{.Name}}']).strip().splitlines();networks=cmd([D,'--host',S,'network','ls','--no-trunc','--format','{{.ID}} {{.Name}}']).strip().splitlines()
inventories={'containers':containers,'volumes':volumes,'networks':networks};previous_preserved=all(set(prior[k]).issubset(set(v)) for k,v in inventories.items());extras={k:sorted(set(v)-set(prior[k])) for k,v in inventories.items()};extras_owned=all(owner+'-' in row for rows in extras.values() for row in rows)
retained=[('4b58fdb8c8649bbd0f600f37e2aab127b022863b707ae6a186759c0e09d886c1','2026-10-18T19:33:32.265046086Z'),('206db98752433f4e1eacf7b49cd5cfd5acba77157f564ec43a5434412a269ecf','2026-10-18T19:33:32.536354836Z'),('9cbf8797c3a02544f72ebd6bf9a0c2f79d83fd67fafb935fed1d140fbfa9336b','2026-10-18T18:05:36.733057505Z'),('e0368164a4de7c0618bcab6a64cc4b249d83e168baf15fe510db825e6968f9f5','2026-10-18T18:05:40.070965674Z')]
retained_starts=all(cmd([D,'--host',S,'inspect','--format','{{.Id}} {{.State.StartedAt}} {{.State.Running}}',cid]).strip()==cid+' '+started+' true' for cid,started in retained)
ports={}
for port in [54276,63276,18276,15276,54277,63277,18277,15277]:
 with socket.socket() as s:s.settimeout(.5);ports[str(port)]=s.connect_ex(('127.0.0.1',port))==0
old_ports=ports['54276'] and ports['63276'] and not ports['18276'] and not ports['15276'];new_ports_free=not any(ports[str(p)] for p in task['ports'].values())
exact_inventory=all(set(prior[k])==set(v) for k,v in inventories.items());new_private_absent=not (Path('/private/tmp')/owner).exists();new_claim_absent=not (Path('/private/tmp')/(owner+'-approval')).exists()
passed=not changed and not pin_changes and head and status and base and previous_preserved and retained_starts and extras_owned and old_ports and daemon=='1bce7378-0b88-44f3-b830-75868814963a'
if mode=='preflight':passed=passed and exact_inventory and new_ports_free and new_private_absent and new_claim_absent
x={'createdAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'mode':mode,'sourceFilesVerified':len(source['worktreeFiles']),'sourceFilesChanged':changed,'declaredPinsVerified':len(pins),'declaredPinsChanged':pin_changes,'originalHeadPreserved':head,'originalStatusPreserved':status,'assemblyBaseHeadPreserved':base,'daemonId':daemon,'priorFullInventoryPreserved':previous_preserved,'previousPostflightInventoryUnchanged':exact_inventory,'retainedContainerStartsPreserved':retained_starts,'newExtraNamesBelongToThisRun':extras_owned,'newResourcesByInventory':extras,**inventories,'hostTcpListening':ports,'newPortsFree':new_ports_free,'newPrivateRunAbsent':new_private_absent,'newClaimAbsent':new_claim_absent,'cleanupAccepted':False,'databaseContentsRead':False,'privateContentsRead':False,'pass_':passed}
with (O/'evidence'/f'{mode}-protection.json').open('x') as f:json.dump(x,f,indent=2);f.write('\n')
print(json.dumps({k:x[k] for k in ['mode','sourceFilesVerified','declaredPinsVerified','originalHeadPreserved','originalStatusPreserved','assemblyBaseHeadPreserved','priorFullInventoryPreserved','previousPostflightInventoryUnchanged','retainedContainerStartsPreserved','newExtraNamesBelongToThisRun','newPortsFree','pass_']}))
assert passed,'PROTECTED_STATE_CHANGED'

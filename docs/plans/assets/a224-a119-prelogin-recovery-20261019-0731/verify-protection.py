from pathlib import Path
import json,hashlib,subprocess,datetime,socket,sys
B=Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task');O=B/'a224-a119-prelogin-recovery-20261019-0731';R=Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository');D='/opt/homebrew/Cellar/docker/29.6.0/bin/docker';S='unix:///Users/linzhenyue/.docker/run/docker.sock'
mode=sys.argv[1];assert len(sys.argv)==2 and mode in ['preflight','postflight']
def read(p):return json.loads(p.read_text())
def digest(p):return hashlib.sha256(p.read_bytes()).hexdigest()
def cmd(a,cwd=None):return subprocess.check_output(a,cwd=cwd,text=True,stderr=subprocess.PIPE,timeout=30)
task=read(O/'TASK.json');proposal=read(O/'PROPOSAL.json');owner=task['resourceOwner'];source=read(B/'a224-document-adapter-corrections-20261018-1333/SOURCE-MANIFEST.json');formal=Path(source['source']);freeze=read(O/'SOURCE-FREEZE.json')
prior=read(B/'a224-a119-fresh-sale-fixture-20261019-0655/evidence/postflight-protection.json');nontarget=read(B/'a224-a119-postfailure-state-20261019-0636/evidence/postflight-protection.json')
changed=[x['relative'] for x in source['worktreeFiles'] if not (formal/x['relative']).is_file() or digest(formal/x['relative'])!=x['sha256']]
pins=freeze['files']+freeze['externalFiles']+freeze['auxiliaryFiles']+[freeze['proposal'],freeze['approval']];pin_changes=[x['path'] for x in pins if digest(Path(x['path']))!=x['sha256']]
head=cmd(['git','rev-parse','HEAD'],formal).strip()==source['sourceHead'];status=cmd(['git','status','--short'],formal)==source['originalStatus'];base=cmd(['git','rev-parse','HEAD'],R).strip()==task['baseCommit']
daemon=cmd([D,'--host',S,'info','--format','{{.ID}}']).strip();containers=cmd([D,'--host',S,'ps','-a','--no-trunc','--format','{{.ID}} {{.Names}} {{.State}}']).strip().splitlines();volumes=cmd([D,'--host',S,'volume','ls','--format','{{.Name}}']).strip().splitlines();networks=cmd([D,'--host',S,'network','ls','--no-trunc','--format','{{.ID}} {{.Name}}']).strip().splitlines()
inventories={'containers':containers,'volumes':volumes,'networks':networks};previous_preserved=all(set(nontarget[k]).issubset(set(v)) for k,v in inventories.items());exact_inventory=all(set(prior[k])==set(v) for k,v in inventories.items())
target={k:sorted(set(prior[k])-set(nontarget[k])) for k in inventories};assert [len(target[k]) for k in ['containers','volumes','networks']]==[2,2,1];assert all(owner+'-' in row for rows in target.values() for row in rows)
target_present={k:sorted(set(target[k])&set(v)) for k,v in inventories.items()};present=sum(map(len,target_present.values()));target_state='ALL_RETAINED' if present==5 else 'ALL_ABSENT' if present==0 else 'PARTIAL'
extras={k:sorted(set(v)-set(prior[k])) for k,v in inventories.items()};backend_name=owner+'-a119-recovery-'+proposal['attemptId'][:12]
extras_owned=not extras['volumes'] and not extras['networks'] and len(extras['containers'])<=1 and all(len(row.split())==3 and row.split()[1]==backend_name for row in extras['containers'])
retained=[('4b58fdb8c8649bbd0f600f37e2aab127b022863b707ae6a186759c0e09d886c1','2026-10-18T19:33:32.265046086Z'),('206db98752433f4e1eacf7b49cd5cfd5acba77157f564ec43a5434412a269ecf','2026-10-18T19:33:32.536354836Z'),('9cbf8797c3a02544f72ebd6bf9a0c2f79d83fd67fafb935fed1d140fbfa9336b','2026-10-18T18:05:36.733057505Z'),('e0368164a4de7c0618bcab6a64cc4b249d83e168baf15fe510db825e6968f9f5','2026-10-18T18:05:40.070965674Z')]
target_starts=[('de95a662ad2d107f6a2ed36c59fdc559dca6fb3fdc2a37d1dd818b10dc5adb87','2026-10-18T23:23:23.583952595Z'),('0b6ad96bef9605ae8df590a0c442ba7c5a2d815ec0a638d149acb332157c9810','2026-10-18T23:23:23.885934304Z')]
ids={row.split()[0] for row in containers};retained_starts=all(cmd([D,'--host',S,'inspect','--format','{{.Id}} {{.State.StartedAt}} {{.State.Running}}',cid]).strip()==cid+' '+started+' true' for cid,started in retained)
target_starts_preserved=all(cmd([D,'--host',S,'inspect','--format','{{.Id}} {{.State.StartedAt}} {{.State.Running}}',cid]).strip()==cid+' '+started+' true' for cid,started in target_starts if cid in ids)
ports={}
for port in [54276,63276,18276,15276,54277,63277,18277,15277]:
 with socket.socket() as s:s.settimeout(.5);ports[str(port)]=s.connect_ex(('127.0.0.1',port))==0
old_ports=ports['54276'] and ports['63276'] and not ports['18276'] and not ports['15276'];new_ports_free=not ports['18277'] and not ports['15277']
new_private_absent=not Path(proposal['runDir']).exists();new_claim_absent=not Path(proposal['claimDirectory']).exists()
passed=not changed and not pin_changes and head and status and base and previous_preserved and retained_starts and target_starts_preserved and extras_owned and old_ports and daemon=='1bce7378-0b88-44f3-b830-75868814963a'
if mode=='preflight':passed=passed and exact_inventory and new_ports_free and new_private_absent and new_claim_absent and ports['54277'] and ports['63277'] and target_state=='ALL_RETAINED'
x={'createdAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'mode':mode,'sourceRunId':proposal['sourceRunId'],'attemptId':proposal['attemptId'],'sourceFilesVerified':len(source['worktreeFiles']),'sourceFilesChanged':changed,'declaredPinsVerified':len(pins),'declaredPinsChanged':pin_changes,'originalHeadPreserved':head,'originalStatusPreserved':status,'assemblyBaseHeadPreserved':base,'daemonId':daemon,'priorFullInventoryPreserved':previous_preserved,'preservedInventoryScope':'NON_TARGET_12_CONTAINERS_15_VOLUMES_8_NETWORKS','previousPostflightInventoryUnchanged':exact_inventory,'retainedContainerStartsPreserved':retained_starts and target_starts_preserved,'newExtraNamesBelongToThisRun':extras_owned,'newResourcesByInventory':extras,'recoveryTargetResources':target,'recoveryTargetPresent':target_present,'recoveryTargetState':target_state,**inventories,'hostTcpListening':ports,'newPortsFree':new_ports_free,'newPrivateRunAbsent':new_private_absent,'newClaimAbsent':new_claim_absent,'cleanupAccepted':False,'databaseContentsRead':False,'privateContentsRead':False,'pass_':passed}
with (O/'evidence'/f'{mode}-protection.json').open('x') as f:json.dump(x,f,indent=2);f.write('\n')
print(json.dumps({k:x[k] for k in ['mode','sourceFilesVerified','declaredPinsVerified','originalHeadPreserved','originalStatusPreserved','assemblyBaseHeadPreserved','priorFullInventoryPreserved','previousPostflightInventoryUnchanged','retainedContainerStartsPreserved','newExtraNamesBelongToThisRun','recoveryTargetState','newPortsFree','pass_']}))
assert passed,'PROTECTED_STATE_CHANGED'

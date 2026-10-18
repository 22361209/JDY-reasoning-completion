import hashlib,json,subprocess,sys,datetime
from pathlib import Path
B=Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task')
O=B/'a224-a119-host-transport-20261019-0228'
phase=sys.argv[1]; assert phase == 'failed-run'
manifest=json.loads((B/'a224-document-adapter-corrections-20261018-1333/SOURCE-MANIFEST.json').read_text())
baseline=json.loads((B/'a224-takeover-20261018-1424/evidence/ENVIRONMENT-PREFLIGHT.json').read_text())
sha=lambda p:hashlib.sha256(Path(p).read_bytes()).hexdigest()
source=Path(manifest['source'])
changed=[r['relative'] for r in manifest['worktreeFiles'] if not (source/r['relative']).is_file() or sha(source/r['relative'])!=r['sha256']]
def read(args,cwd=None):
 r=subprocess.run(args,cwd=cwd,text=True,capture_output=True,timeout=30)
 assert r.returncode==0,(args[0:2],r.returncode)
 return r.stdout.rstrip()
head=read(['git','rev-parse','HEAD'],source);status=read(['git','status','--short'],source)
report=dict(createdAt=datetime.datetime.now(datetime.timezone.utc).isoformat(),phase=phase,
 sourceFilesVerified=len(manifest['worktreeFiles']),sourceFilesChanged=changed,
 originalHeadPreserved=head==manifest['sourceHead'],originalStatusPreserved=status==manifest['originalStatus'].rstrip())
docker=['/opt/homebrew/Cellar/docker/29.6.0/bin/docker','--host','unix:///Users/linzhenyue/.docker/run/docker.sock']
commands={'containersBefore':['ps','-a','--format','{{.ID}} {{.Names}} {{.State}}'],
 'volumesBefore':['volume','ls','--format','{{.Name}}'],'networksBefore':['network','ls','--format','{{.ID}} {{.Name}}']}
owner='ce81d7bc90e54ab387bb1dfa79ffeb67';prefix='a119-'+owner
retained={'containersBefore':['9cbf8797c3a0 '+prefix+'-pg running','e0368164a4de '+prefix+'-redis running'],
 'volumesBefore':[prefix+'-pg',prefix+'-redis'],'networksBefore':['9f8bd4bdb123 '+prefix+'-net']}
for key,args in commands.items():
 actual=sorted(read(docker+args).splitlines());original=sorted(baseline[key]['output'].splitlines())
 expected=sorted(original+(retained[key] if phase=='failed-run' else []))
 report[key]=dict(count=len(actual),originalPreserved=set(original)<=set(actual),expectedInventoryMatched=actual==expected)
report['fixedPortsFree']={}
for port in (54278,63278):
 q=subprocess.run(['/usr/sbin/lsof','-nP',f'-iTCP:{port}','-sTCP:LISTEN'],capture_output=True,text=True,timeout=10)
 report['fixedPortsFree'][str(port)]=q.returncode==1 and not q.stdout
old=Path('/private/tmp/a119-agent.'+owner);new=Path('/private/tmp/a119-recovery.c2e6cc1037664670baef3e85e4653e5b')
report['oldPrivateArtifactsRetained']=old.exists();report['newPrivateRunAbsent']=not new.exists()
report['credentialFilesPresentMetadataOnly']=all((root/name).is_file() for root in (old,new) for name in ('private.env','postgres.private.env'))
report['oldClaimPreserved']=Path(str(old)+'-approval').is_dir()
report['newClaimAbsent']=not Path(str(new)+'-approval').exists()
freeze=json.loads((O/'SOURCE-FREEZE.json').read_text());pins=freeze['files']+freeze['externalFiles']
bad=[p['path'] for p in pins if sha(p['path'])!=p['sha256']]
report['declaredPinsVerified']=len(pins);report['declaredPinsChanged']=bad
private_ok=report['oldPrivateArtifactsRetained'] and report['oldClaimPreserved'] and (
 (not report['newPrivateRunAbsent'] and not report['newClaimAbsent'] and report['credentialFilesPresentMetadataOnly']))
report['remoteExecClosureNotInferred']=True
report['privateContentRead']=False
report['pass']=not changed and report['originalHeadPreserved'] and report['originalStatusPreserved'] and all(report[k]['expectedInventoryMatched'] for k in commands) and all(report['fixedPortsFree'].values()) and private_ok and not bad
with (O/'evidence'/f'{phase}-protection.json').open('x') as f:json.dump(report,f,indent=2);f.write('\n')
print(json.dumps(report));assert report['pass']

import hashlib,json,subprocess,sys,datetime
from pathlib import Path
base=Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task')
out=base/'a224-real-a119-java-20261019-0158'
phase=sys.argv[1]
assert phase in ['preflight','postflight']
manifest=json.loads((base/'a224-document-adapter-corrections-20261018-1333/SOURCE-MANIFEST.json').read_text())
baseline=json.loads((base/'a224-takeover-20261018-1424/evidence/ENVIRONMENT-PREFLIGHT.json').read_text())
sha=lambda p:hashlib.sha256(Path(p).read_bytes()).hexdigest()
source=Path(manifest['source'])
changed=[r['relative'] for r in manifest['worktreeFiles'] if not (source/r['relative']).is_file() or sha(source/r['relative'])!=r['sha256']]
def read(args,cwd=None):
 r=subprocess.run(args,cwd=cwd,text=True,capture_output=True,timeout=30);assert r.returncode==0,(args[0:2],r.returncode);return r.stdout.rstrip()
head=read(['git','rev-parse','HEAD'],source)
status=read(['git','status','--short'],source)
report={'createdAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'phase':phase,'sourceFilesVerified':len(manifest['worktreeFiles']),'sourceFilesChanged':changed,'originalHeadPreserved':head==manifest['sourceHead'],'originalStatusPreserved':status==manifest['originalStatus'].rstrip()}
docker=['docker','--host','unix:///Users/linzhenyue/.docker/run/docker.sock']
commands={'containersBefore':['ps','-a','--format','{{.ID}} {{.Names}} {{.State}}'],'volumesBefore':['volume','ls','--format','{{.Name}}'],'networksBefore':['network','ls','--format','{{.ID}} {{.Name}}']}
for key,args in commands.items():
 actual=sorted(read(docker+args).splitlines());expected=sorted(baseline[key]['output'].splitlines());report[key]={'count':len(actual),'preserved':actual==expected}
report['fixedPortsFree']={}
for port in [54278,63278]:
 r=subprocess.run(['/usr/sbin/lsof','-nP',f'-iTCP:{port}','-sTCP:LISTEN'],text=True,capture_output=True,timeout=10)
 report['fixedPortsFree'][str(port)]=r.returncode==1 and not r.stdout
owned=Path('/private/tmp/a119-agent.ce81d7bc90e54ab387bb1dfa79ffeb67')
report['privateRunAbsent']=not owned.exists()
report['privateCredentialsAbsent']=all(not (owned/name).exists() for name in ['private.env','postgres.private.env'])
report['privateArtifactDirectoryRetained']=owned.exists()
freeze=json.loads((out/'SOURCE-FREEZE.json').read_text())
pins=freeze['files']+freeze['externalFiles']
bad=[p['path'] for p in pins if sha(p['path'])!=p['sha256']]
report['declaredPinsVerified']=len(pins);report['declaredPinsChanged']=bad
private_ok=report['privateRunAbsent'] if phase=='preflight' else report['privateCredentialsAbsent']
report['pass']=not changed and report['originalHeadPreserved'] and report['originalStatusPreserved'] and all(report[k]['preserved'] for k in commands) and all(report['fixedPortsFree'].values()) and private_ok and not bad
with (out/'evidence'/f'{phase}-protection.json').open('x') as f:json.dump(report,f,indent=2);f.write('\n')
print(json.dumps(report));assert report['pass']

import hashlib,json,subprocess,sys,datetime
from pathlib import Path
base=Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task')
out=base/'a224-a147-index-contract-20261019-0116'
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
for port in [54280,63280,18280,15280]:
 r=subprocess.run(['/usr/sbin/lsof','-nP',f'-iTCP:{port}','-sTCP:LISTEN'],text=True,capture_output=True,timeout=10)
 report['fixedPortsFree'][str(port)]=r.returncode==1 and not r.stdout
report['privateRunAbsent']=not Path('/private/tmp/a147-a14710190116').exists()
proposal=out/'proposal/A147-PROPOSAL.json'
if proposal.exists():
 pins=json.loads(proposal.read_text())['inputPins'];bad=[p['path'] for p in pins if sha(p['path'])!=p['sha256']];report['inputPinsVerified']=len(pins);report['inputPinsChanged']=bad
report['pass']=not changed and report['originalHeadPreserved'] and report['originalStatusPreserved'] and all(report[k]['preserved'] for k in commands) and all(report['fixedPortsFree'].values()) and report['privateRunAbsent'] and not report.get('inputPinsChanged')
with (out/'evidence'/f'{phase}-protection.json').open('x') as f:json.dump(report,f,indent=2);f.write('\n')
print(json.dumps(report));assert report['pass']

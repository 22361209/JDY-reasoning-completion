from pathlib import Path
import datetime,hashlib,json,os,subprocess,tempfile,sys,traceback
ROOT=Path('/Users/linzhenyue/Projects/JDY 推理补完')
OUT=ROOT/'verification/a220/v131-legacy-pg-01'
PRIVATE=Path('/tmp/a220-v131-pg-private-01')
sha=lambda b:hashlib.sha256(b).hexdigest()
now=lambda:datetime.datetime.now(datetime.timezone.utc).isoformat()
def cmd(args):return subprocess.check_output(args,cwd=ROOT,text=True,stderr=subprocess.PIPE,timeout=60).strip()
def save(name,x):
 with (OUT/name).open('x') as f:json.dump(x,f,ensure_ascii=False,indent=2);f.write('\n')
DOCKER=['/Applications/Docker.app/Contents/Resources/bin/docker','--host','unix://'+os.environ['HOME']+'/.docker/run/docker.sock']
# Reuse the already reviewed read-only baseline verification without its runner entry point.
import ast
wrapper=Path('/tmp/a220-run-remaining-batch-v5.py').read_text()
assert sha(wrapper.encode())=='44d82668f38feb17d7ae5a834b582af3db360ff5ed9182b676741f62e6ca3ba6'
module=ast.parse(wrapper)
import urllib.request
for name in ['runtime','current_pins']:
 node=next(n for n in module.body if isinstance(n,ast.FunctionDef) and n.name==name)
 exec(compile(ast.Module(body=[node],type_ignores=[]),str(Path('/tmp/a220-run-remaining-batch-v5.py')),'exec'))
os.umask(0o077)
assert not OUT.exists() and not PRIVATE.exists()
assert not (Path(tempfile.gettempdir())/'jdy-erp-regression-suite.lock').exists()
assert not os.environ.get('NODE_OPTIONS') and not os.environ.get('NODE_PATH')
OUT.mkdir(mode=0o700);PRIVATE.mkdir(mode=0o700)
pins=current_pins();save('input-pins.json',pins)
for p,s in {
 'scripts/helpers/legacy-backup-material-return-compatibility.mjs':'46cb470511ed1366c220fc7e212da0d8687652abe391380ede5a99d9e213dc30',
 'scripts/legacy-backup-material-return-pg-contract.mjs':'b33b8613100f5ddb27da5beaa778bc37601c9b6d501669490cfdf37f4a68e899'}.items():assert pins[p]==s
save('runtime-before-safe.json',runtime())
verification=json.loads(cmd(['python3','scripts/erp-isolated-runtime.py','verify']))
assert verification['verified'] and verification['phase']=='ready' and verification['pending'] is None
# Read only approved identity fields, never credentials or snapshots, from the verified A207 state.
a207=json.loads((ROOT/'verification/a207/isolated-runtime-state.json').read_text())
containers={k:a207['containers'][k]['id'] for k in ['postgres','redis']}
assert containers=={'postgres':'fe49138667130d145117696b7c76e5acb52471483e780e8324cd3be8c5a5c805','redis':'27264ef79529e92116d8b7129f93b9ca8e181433b1ca528ee9556e4d44dc6189'}
base=ROOT/'verification/a209-r5';before={p.name for p in base.glob('contract-*')}
env={k:os.environ[k] for k in ['PATH','HOME','LANG','TMPDIR','JAVA_HOME'] if k in os.environ}
env.update(DOCKER_HOST='unix://'+os.environ['HOME']+'/.docker/run/docker.sock',JDY_POSTGRES_CONTAINER=containers['postgres'],JDY_REDIS_CONTAINER=containers['redis'],JDY_LEGACY_BACKUP_TEST_ISOLATED='true')
argv=['node','scripts/legacy-backup-material-return-pg-contract.mjs']
started=now();save('intent.json',{'taskId':'A220','kind':'standalone-owned-pg-contract','startedAt':started,'argv':argv,'containers':containers,'a207':verification,'wrapperSha256':sha(Path(__file__).read_bytes()),'inputCount':len(pins),'noAutomaticRetry':True})
with (PRIVATE/'stdout.log').open('x') as out,(PRIVATE/'stderr.log').open('x') as err:
 child=subprocess.Popen(argv,cwd=ROOT,env=env,stdout=out,stderr=err)
 save('process.json',{'pid':child.pid,'startedAt':now()})
 print(json.dumps({'started':True,'parentPid':child.pid,'output':str(OUT.relative_to(ROOT))}),flush=True)
 code=child.wait()
ended=now();save('terminal.json',{'parentPid':child.pid,'exitCode':code,'startedAt':started,'endedAt':ended,'elapsedSeconds':(datetime.datetime.fromisoformat(ended)-datetime.datetime.fromisoformat(started)).total_seconds()})
save('runtime-after-safe.json',runtime())
assert current_pins()==pins
new=[p for p in base.glob('contract-*') if p.name not in before]
assert len(new)==1,'expected exactly one new owned contract result'
resultPath=new[0]/'result.json';raw=resultPath.read_bytes();result=json.loads(raw)
assert result['runId']==new[0].name.removeprefix('contract-')
assert started<=result['startedAt']<=result['completedAt']<=ended
cleanup=result['cleanup']
summary={'ok':code==0 and result['ok'] and cleanup['ok'],'exitCode':code,'childRunId':result['runId'],'childResultPath':str(resultPath.relative_to(ROOT)),'childResultSha256':sha(raw),'cases':len(result['cases']),'failedCases':[x for x in result['cases'] if x.get('ok') is not True],'migrationTargets':[x['target'] for x in result['migrations']],'cleanup':cleanup,'unchangedFrozenInputs':True,'canonicalLockAbsent':not(Path(tempfile.gettempdir())/'jdy-erp-regression-suite.lock').exists(),'stdoutSha256':sha((PRIVATE/'stdout.log').read_bytes()),'stderrSha256':sha((PRIVATE/'stderr.log').read_bytes()),'startedAt':started,'endedAt':ended}
save('completion-safe.json',summary)
print(json.dumps({k:summary[k] for k in ['ok','exitCode','childRunId','childResultPath','cases','failedCases','migrationTargets','unchangedFrozenInputs','canonicalLockAbsent']}),flush=True)
sys.exit(0 if summary['ok'] else 1)

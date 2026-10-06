from pathlib import Path
import ast,os,json,hashlib,subprocess,tempfile,importlib.util,time,urllib.request
os.umask(0o077);os.environ.pop('DOCKER_CONTEXT',None)
R=Path('/Users/linzhenyue/Projects/JDY 推理补完');run='1407385bb11742e485766c83f302fe3d';D=R/'verification/a220-r12'/('pg-'+run);planp=D/'failure-closure-plan-safe-03.json';review=Path('/tmp/a220-r12-pg-failure-closure-review.md');sha=lambda p:hashlib.sha256(Path(p).read_bytes()).hexdigest()
def require(v,m):
 if not v:raise RuntimeError(m)
def command(args):return subprocess.check_output(args,cwd=R,text=True,stderr=subprocess.PIPE,timeout=60).strip()
require(sha(planp)=='37fceab3344cd356219d743c23a9be5c27a48b7b7191e016cde87a083f77445f','Exact plan drift');plan=json.loads(planp.read_text());P=Path(plan['privateDir']);require(not(D/'failure-closure-intent.json').exists(),'No replay')
require('A220_R12_PG_FAILURE_CLOSURE_STATIC_ACCEPTED' in review.read_text() and sha(__file__) in review.read_text() and sha(planp) in review.read_text(),'Exact closure review missing')
require(sha('/tmp/a220-r12-prepare-pg-failure-closure-03.py')==plan['builderSha256'],'Exact builder drift')
for n,p in plan['sql'].items():require(sha(P/(n+'.sql'))==p['sha256'] and (P/(n+'.sql')).stat().st_size==p['bytes'],'Exact SQL drift')
result=json.loads((D/'result.json').read_text());J=Path(result['privateDirectory'])
for n,p in plan['originalJournalPins'].items():require(sha(J/n)==p,'Original receipts drift')
require(not result['ok'] and not result['commitAttempted'] and result['created'],'Wrong failed original stage')
source=Path('/tmp/a220-r12-run-pg-contract.py');require(sha(source)=='8bc7bab6546c2880b56033ca22fc0080c6d5e914808f2be5141d7782c052cf0a','Reviewed resource helper drift');tree=ast.parse(source.read_text());allowed={'resources','listeners','health'}
exec(compile(ast.Module(body=[n for n in tree.body if isinstance(n,ast.FunctionDef) and n.name in allowed],type_ignores=[]),str(source),'exec'))
baselinep=Path('/tmp/a220-report-test-runtime-state.json');require(sha(baselinep)=='fcd903261cb63dcaec2dbd31e98e396695ed5b04569d33576ae6bda1edde6adf','Original baseline drift');baseline=json.loads(baselinep.read_text());docker=['/Applications/Docker.app/Contents/Resources/bin/docker','--host','unix://'+str(Path.home()/'.docker/run/docker.sock')]
proof=R/'verification/a220-r12/incident-recovery-01/runtime-after-safe.json';require(sha(proof)=='977c9454064dbf74dda1201e465f5e39683eda325088b6804d1cdd6cc87774b2','Exact runtime proof');expected_listeners=[{k:v[k] for k in ['port','pid','cwd','startedAt']} for v in json.loads(proof.read_text())['listeners']]
apps=R/'verification/a207/application-state.json';runtime=R/'verification/a207/isolated-runtime-state.json';runtimepins={str(apps):'b86fb6ed2df058c212e112d1ead92359722ebab49025194e3efb813699d11d5f',str(runtime):'38e9612503d5141378f4864e18819d5d246ec62621ef80a80704c15ef0ed0d3d'}
require(sha(R/'scripts/helpers/a112-owned-fixture.mjs')=='9a25187b8645dbfc777415ce158bb69c80a174477638ccf0b64b199022efdc52','Frozen helper changed');require(sha(R/'scripts/prepare-isolated-capability-fixtures.py')=='e4f5bcf58db0e5ea93a594ccef59ebd56ff0e109fce3da79c8924a5d8ff00ae8','Claim source drift');require(command(['git','rev-parse','HEAD'])=='827b3235d8694de9f2c020f4945c50ccb2a97858','HEAD drift')
sp=importlib.util.spec_from_file_location('close_claim',R/'scripts/prepare-isolated-capability-fixtures.py');s=importlib.util.module_from_spec(sp);sp.loader.exec_module(s);claim=s.SuiteClaim(run);claim.owner=json.loads((P/'owner-private.json').read_text());claim.identity=tuple(plan['claimIdentity']);held=True
before=json.loads((P/'fresh-private.json').read_text());expected=json.loads((P/'expected-private.json').read_text());started=time.monotonic();commit_attempted=False;sql_terminal=True
def verify():
 info=s.check_directory(claim.path,private=True);require((info.st_dev,info.st_ino)==claim.identity and sha(claim.path/'owner.json')==plan['ownerSha256'] and s.read_private_json(claim.path/'owner.json')==claim.owner and sorted(p.name for p in claim.path.iterdir())==['owner.json'],'Original canonical identity drift')
 for pid in plan['originalPidsAbsent']:
  try:os.kill(pid,0)
  except ProcessLookupError:pass
  else:raise RuntimeError('Original process remains')
 require(listeners()==expected_listeners,'Registered runtime changed');health();resources()
 for p,pin in runtimepins.items():require(sha(p)==pin,'Registered state changed')
 for n,pin in plan['sql'].items():require(sha(P/(n+'.sql'))==pin['sha256'],'SQL drift')
 require(sha(planp)=='37fceab3344cd356219d743c23a9be5c27a48b7b7191e016cde87a083f77445f','Plan drift')
def save(n,v):
 with (D/n).open('x') as f:json.dump(v,f,ensure_ascii=False,indent=2);f.write('\n')
def sql(n):
 global sql_terminal
 sql_terminal=False
 try:p=subprocess.run(docker+['exec','fe49138667130d145117696b7c76e5acb52471483e780e8324cd3be8c5a5c805','psql','-X','-qAt','-v','ON_ERROR_STOP=1','-U','jdy','-d','jdy_erp','-c',(P/(n+'.sql')).read_text()],capture_output=True,text=True,timeout=60)
 except BaseException:raise
 (P/(n+'-stdout.txt')).write_text(p.stdout);(P/(n+'-stderr.txt')).write_text(p.stderr);sql_terminal=True;require(p.returncode==0,'SQL receipt failed');return json.loads(p.stdout)
try:
 verify();require(sql('read')==before,'Complete fresh graph changed');verify()
 save('failure-closure-intent.json',{'run':run,'planSha256':sha(planp),'wrapperSha256':sha(__file__),'reviewSha256':sha(review),'oldPidsAbsent':plan['originalPidsAbsent'],'testTables':12,'originalTables':105,'businessCleanupReplay':False,'canonicalOriginalOwnerUnchanged':True})
 commit_attempted=True;receipt=sql('drop');save('failure-closure-drop-receipt.json',receipt);require(receipt=={'removed':True,'tables':12},'Exact DROP receipt')
 after=sql('after');require(after['context']==expected['context'] and after['public']==expected['public'] and after['schemaCount']==0,'Original/schema closure failed');verify()
 save('failure-closure-terminal.json',{'ok':True,'run':run,'elapsedSeconds':time.monotonic()-started,'newTestSchemaAbsent':True,'testTablesRemoved':12,'all105PublicOriginalRowsAndMetadataUnchanged':True,'originalTargetCleanupCommitAttempted':False,'dropCommitReceiptVerified':True,'remoteSqlTerminal':sql_terminal,'canonicalHeldUntilProof':True,'originalFailurePreserved':True,'resources':resources(),'listeners':listeners(),'noAutomaticReplay':True})
 claim.release();held=False;save('failure-closure-release.json',{'ok':True,'run':run,'released':True,'canonicalAbsent':not claim.path.exists()});print(json.dumps({'ok':True,'testSchemaRemoved':True,'original105Unchanged':True,'claimReleased':True}))
except BaseException:
 claim.keep=held;save('failure-closure-failure-safe.json',{'ok':False,'claimRetained':held,'commitAttempted':commit_attempted,'remoteSqlTerminal':sql_terminal,'noReplay':True});raise RuntimeError('PG failed-test closure failed; retained unknown evidence')

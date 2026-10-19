import hashlib,importlib.util,json,os,pathlib,re,subprocess,sys,time
sys.dont_write_bytecode=True
BASE=pathlib.Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/tools/a224-a119-java-config-recovery/next-a142-void-readonly/probe.py')
assert hashlib.sha256(BASE.read_bytes()).hexdigest()=='7dbd45b75b73567c83d869d10bab37fd02a73696955120ee0d8193b8675c7a40'
s=importlib.util.spec_from_file_location('reviewed_native_readonly_boundary',BASE);m=importlib.util.module_from_spec(s);s.loader.exec_module(m);p=m.p;E=m.E
SQLS=[('ORIGINAL_ALIAS',"BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET LOCAL statement_timeout='10s'; DO $a142_alias_min$ DECLARE h jsonb; a jsonb; BEGIN a := (SELECT to_jsonb(h) FROM (VALUES (1)) AS h(v)); END $a142_alias_min$; ROLLBACK;",'42702'),('CORRECTED_ALIAS',"BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET LOCAL statement_timeout='10s'; DO $a142_alias_min$ DECLARE h jsonb; a jsonb; BEGIN a := (SELECT to_jsonb(header_row) FROM (VALUES (1)) AS header_row(v)); END $a142_alias_min$; ROLLBACK;",None)]
def main():
 p.require(sys.flags.isolated and sys.flags.dont_write_bytecode and sys.flags.no_site and sys.argv[1:]==['--probe-alias'],'FIXED_CLI')
 scope_path=E/'A142-ALIAS-MINIMAL-SCOPE.json';review_path=E/'A142-ALIAS-MINIMAL-REVIEW.json';scope=p.read(scope_path);review=p.read(review_path)
 p.require(scope['task']=='A142_ALIAS_VALUES_ONLY' and scope['approved'] is True and scope['maximumRuns']==1 and scope['maximumReadonlyTransactions']==2 and scope['runId']=='03115cdf5788333cfa9e327bfa9fcafc','SCOPE')
 p.require(review['accepted'] is True and review['openP1']==review['openP2']==0 and review['scopePin']==m.compact_pin(scope_path),'REVIEW')
 for row in [scope['sourcePin'],scope['reusedSourcePin'],scope['postflightPin'],scope['proposalPin']]:m.check_pin(row)
 p.require(scope['sourcePin']['path']==str(pathlib.Path(__file__).resolve()) and scope['reusedSourcePin']['path']==str(BASE),'SOURCE_SCOPE')
 expected_sqls=[{'label':k,'sha256':hashlib.sha256(sql.encode()).hexdigest(),'expectedSqlState':state} for k,sql,state in SQLS];p.require(scope['sqlCases']==expected_sqls,'SQL_SCOPE')
 post=p.read(pathlib.Path(scope['postflightPin']['path']));proposal=p.read(pathlib.Path(scope['proposalPin']['path']));expected={row.split()[1].removeprefix(proposal['owner']+'-'):row.split()[0] for row in post['additions']['containers']};p.require(set(expected)=={'pg','redis','a142'},'EXACT_NATIVE');network=post['additions']['networks'][0].split()[0]
 started=time.monotonic();p.original();baseline=p.inventory();p.require(baseline==post['inventory'],'BASELINE_CHANGED');before={k:m.inspect(v,k,proposal,network) for k,v in expected.items()}
 p.write(E/'A142-ALIAS-MINIMAL-CLAIM.json',{'task':scope['task'],'scopePin':m.compact_pin(scope_path),'reviewPin':m.compact_pin(review_path),'status':'SINGLE_VALUES_ONLY_PAIR_CLAIMED'})
 outcomes=[]
 for label,sql,wanted in SQLS:
  q=subprocess.run([p.DOCKER,'--host',p.SOCKET,'exec','-e','PGOPTIONS=-c default_transaction_read_only=on','-i',expected['pg'],'psql','-X','-U','jdy','-d','jdy_erp','-v','ON_ERROR_STOP=1','-v','VERBOSITY=sqlstate','-tAq'],input=sql,capture_output=True,text=True,env=p.ENV,timeout=18)
  p.require(len(q.stdout)<=1024 and len(q.stderr)<=8192,'OUTPUT_LIMIT');found=re.search(r'(?:ERROR|FATAL):\s+([0-9A-Z]{5})\b',q.stderr);state=found[1] if found else None
  outcomes.append({'case':label,'exitCode':q.returncode,'sqlState':state,'expectedSqlState':wanted,'expectedOutcomeObserved':(q.returncode==0 and state is None) if wanted is None else (q.returncode!=0 and state==wanted),'stdoutEmpty':not q.stdout.strip(),'businessRowsRead':0,'databaseWrites':0})
 after={k:m.inspect(v,k,proposal,network) for k,v in expected.items()};p.require(before==after and p.inventory()==baseline,'ENDING_NATIVE_CHANGED');original=p.original();matched=all(x['expectedOutcomeObserved'] and x['stdoutEmpty'] for x in outcomes)
 out={'task':scope['task'],'runId':scope['runId'],'status':'ALIAS_MINIMAL_REPRODUCED_AND_RENAMED_CASE_PASSED' if matched else 'ALIAS_HYPOTHESIS_NOT_CONFIRMED','cases':outcomes,'aliasAmbiguityReproduced':matched,'originalFullStatementReplayed':False,'originalBeforeImageReconstructed':False,'businessRowsRead':0,'databaseWrites':0,'readonlyTransactions':2,'nativeMutations':0,'privateContentsRead':False,'nativeValuesStable':True,'inventoryPreserved':True,**original,'scopePin':m.compact_pin(scope_path),'sourcePin':scope['sourcePin'],'elapsedSeconds':time.monotonic()-started,'wholeOrdinalAccepted':False,'oldUnknownCleared':False,'reuseApproved':False,'restoreApproved':False,'cleanupApproved':False}
 p.write(E/'A142-ALIAS-MINIMAL-RESULT.json',out);print(json.dumps(out));return 0 if matched else 1
if __name__=='__main__':
 try:sys.exit(main())
 except SystemExit:raise
 except BaseException:print(json.dumps({'task':'A142_ALIAS_VALUES_ONLY','status':'REFUSED_RETAIN','privateRawContentExported':False,'wholeOrdinalAccepted':False}));sys.exit(1)

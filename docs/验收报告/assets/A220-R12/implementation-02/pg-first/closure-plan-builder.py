from pathlib import Path
import os,json,hashlib,subprocess,tempfile,importlib.util,time
os.umask(0o077)
R=Path('/Users/linzhenyue/Projects/JDY 推理补完');run='1407385bb11742e485766c83f302fe3d';D=R/'verification/a220-r12'/('pg-'+run);P=Path('/tmp/a220-r12-pg-failure-closure-private-03')
sha=lambda p:hashlib.sha256(Path(p).read_bytes()).hexdigest()
def req(v,m):
 if not v:raise RuntimeError(m)
def cmd(a):return subprocess.check_output(a,cwd=R,text=True,stderr=subprocess.PIPE,timeout=60).strip()
req(not P.exists(),'No replay');result=json.loads((D/'result.json').read_text());req(not result['ok'] and result['created'] and not result['commitAttempted'] and not result['removed'],'Wrong failed stage')
J=Path(result['privateDirectory']);intent=json.loads((J/'0000-intent.json').read_text());initial=json.loads((J/'0003-initial.json').read_text());error=json.loads((J/'0005-wrong full balance version-error.json').read_text());req(error['status']==1 and error['signal'] is None and error['stderr'].splitlines()[0]=='ERROR:  A112_CONTEXT_CAS_REFUSAL','Wrong original refusal')
proc=json.loads(Path('/tmp/a220-r12-pg-wrapper-private-01/process.json').read_text())
for pid in [proc['pid'],proc['parentPid']]:
 try:os.kill(pid,0)
 except ProcessLookupError:pass
 else:raise RuntimeError('Original writer still alive')
sp=importlib.util.spec_from_file_location('claim_source',R/'scripts/prepare-isolated-capability-fixtures.py');s=importlib.util.module_from_spec(sp);sp.loader.exec_module(s);claim=s.SuiteClaim(run);owner=s.read_private_json(claim.path/'owner.json');info=s.check_directory(claim.path,private=True)
req(owner['operationId']==run and owner['kind']=='A220-R12-PG' and owner['pid']==proc['parentPid'] and owner['workspace']==str(R) and sorted(p.name for p in claim.path.iterdir())==['owner.json'],'Exact original canonical owner required')
P.mkdir(mode=0o700)
schema=intent['schema'];req(__import__('re').fullmatch('a112_contract_[0-9a-f]{16}',schema),'Exact schema name')
lit=lambda v:"'"+str(v).replace("'","''")+"'";quoted='"'+schema+'"';tables=initial['metadata']['tables'];req(len(tables)==12,'Exact12 test tables')
context=cmd(['/opt/homebrew/bin/node','--input-type=module','-e',"const {A112_CONTEXT_SQL}=await import('./scripts/helpers/a112-owned-fixture.mjs');process.stdout.write(A112_CONTEXT_SQL)"])
ownmeta=context.replace("nspname='public'","nspname="+lit(schema))
def digest(t,owner='public'):
 req(__import__('re').fullmatch('[a-z][a-z0-9_]{0,62}',t),'Table identifier');return f"(SELECT jsonb_build_object('count',count(*),'sha256',encode(public.digest(COALESCE(string_agg(to_jsonb(r)::text,E'\\n' ORDER BY to_jsonb(r)::text),''),'sha256'),'hex')) FROM \"{owner}\".\"{t}\" r)"
publictables=list(intent['publicBefore']);req(len(publictables)==105,'Full public baseline')
public_expr='(SELECT jsonb_object_agg(name,state) FROM (VALUES '+','.join('('+lit(t)+','+digest(t)+')' for t in publictables)+') x(name,state))'
identity=f"(SELECT jsonb_build_object('oid',n.oid::text,'owner',n.nspowner::text,'tables',(SELECT jsonb_agg(c.relname ORDER BY c.relname) FROM pg_class c WHERE c.relnamespace=n.oid AND c.relkind='r')) FROM pg_namespace n WHERE n.nspname={lit(schema)})"
rows='(SELECT jsonb_object_agg(name,rows) FROM (VALUES '+','.join('('+lit(t)+f",(SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)::text),'[]'::jsonb) FROM {quoted}.\"{t}\" r))" for t in tables)+') x(name,rows))'
readq=f"BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET LOCAL timezone TO 'UTC'; SELECT jsonb_build_object('context',{context},'ownMetadata',{ownmeta},'identity',{identity},'public',{public_expr},'rows',{rows}); COMMIT;"
docker=['/Applications/Docker.app/Contents/Resources/bin/docker','--host','unix://'+str(Path.home()/'.docker/run/docker.sock')];cid='fe49138667130d145117696b7c76e5acb52471483e780e8324cd3be8c5a5c805';req(cmd(docker+['inspect','--format','{{.Id}}','jdy-erp-postgres'])==cid,'Exact DB target')
fresh=json.loads(cmd(docker+['exec',cid,'psql','-X','-qAt','-v','ON_ERROR_STOP=1','-U','jdy','-d','jdy_erp','-c',readq]))
req(fresh['context']==initial['initial']['context'] and fresh['ownMetadata']==initial['ownMetadata'] and fresh['identity']==initial['metadata'] and fresh['public']==intent['publicBefore'],'Original/context/metadata changed')
for t in tables:
 actual=fresh['rows'][t]
 if t in initial['initial']['graph']:
  owned=initial['initial']['graph'][t];req(all(r in actual for r in owned),'Owned model row changed')
  other=[r for r in actual if r not in owned];req(len(other)==initial['initial']['protected'][t]['count'],'Protected model rows changed')
 elif t=='inv_stock_balance':req(actual==[initial['initial']['balance']],'Balance changed')
 elif t=='document_number_sequence':req(actual==initial['initial']['numbers'],'Numbers changed')
 elif t=='sys_operation_log':req(actual==initial['initial']['actorLogs'],'Logs changed')
# Full protected row digests include exact previously unowned NULL/sentinel rows.
protected={t:initial['initial']['protected'][t] for t in tables};graphids={t:{r['id'] for r in rs} for t,rs in initial['initial']['graph'].items()}
checks=[]
for t in tables:
 predicate='TRUE' if t=='protected_sentinel' else ('r.id::text NOT IN ('+','.join(lit(i) for i in graphids[t])+')' if t in graphids and graphids[t] else 'TRUE' if t in graphids else 'FALSE')
 expr="(SELECT jsonb_build_object('count',count(*),'sha256',encode(public.digest(COALESCE(string_agg(value::text,E'\\n' ORDER BY value::text),''),'sha256'),'hex')) FROM jsonb_array_elements("+lit(json.dumps(fresh['rows'][t],separators=(',',':')))+"::jsonb) value WHERE "+predicate.replace('r.id::text',"value->>'id'")+")";checks.append('('+lit(t)+','+expr+')')
pro=json.loads(cmd(docker+['exec',cid,'psql','-X','-qAt','-v','ON_ERROR_STOP=1','-U','jdy','-d','jdy_erp','-c','SELECT jsonb_object_agg(name,state) FROM (VALUES '+','.join(checks)+') x(name,state)']))
req(pro==protected,'Complete test protected rows changed')
full_model=json.loads(cmd(docker+['exec',cid,'psql','-X','-qAt','-v','ON_ERROR_STOP=1','-U','jdy','-d','jdy_erp','-c','SELECT jsonb_object_agg(name,state) FROM (VALUES '+','.join('('+lit(t)+",(SELECT jsonb_build_object('count',count(*),'sha256',encode(public.digest(COALESCE(string_agg(value::text,E'\\n' ORDER BY value::text),''),'sha256'),'hex')) FROM jsonb_array_elements("+lit(json.dumps(fresh['rows'][t],separators=(',',':')))+"::jsonb)))" for t in tables)+') x(name,state)']))
j=lambda v:lit(json.dumps(v,separators=(',',':')))+'::jsonb'
cleanup=f"SET lock_timeout TO '5s'; SET statement_timeout TO '30s'; SET timezone TO 'UTC'; BEGIN; LOCK TABLE "+','.join(f'{quoted}."{t}"' for t in tables)+" IN ACCESS EXCLUSIVE MODE; DO $close$ BEGIN "+f"IF {context} IS DISTINCT FROM {j(fresh['context'])} OR {ownmeta} IS DISTINCT FROM {j(initial['ownMetadata'])} OR {identity} IS DISTINCT FROM {j(initial['metadata'])} OR {public_expr} IS DISTINCT FROM {j(intent['publicBefore'])} THEN RAISE EXCEPTION 'A112_PG_FAILURE_CLOSURE_CONTEXT_REFUSAL'; END IF; "+' '.join(f"IF {digest(t,schema)} IS DISTINCT FROM {j(full_model[t])} THEN RAISE EXCEPTION 'A112_PG_FAILURE_CLOSURE_ROWS_REFUSAL'; END IF;" for t in tables)+" END $close$; DROP TABLE "+','.join(f'{quoted}."{t}"' for t in tables)+f" RESTRICT; DROP SCHEMA {quoted} RESTRICT; COMMIT; SELECT jsonb_build_object('removed',true,'tables',12);"
req(len(cleanup.encode())<120*1024,'Bounded SQL');afterq=f"BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SELECT jsonb_build_object('context',{context},'public',{public_expr},'schemaCount',(SELECT count(*) FROM pg_namespace WHERE nspname={lit(schema)})); COMMIT;"
for n,v in [('owner-private.json',owner),('fresh-private.json',fresh),('expected-private.json',{'context':fresh['context'],'public':intent['publicBefore']})]: (P/n).write_text(json.dumps(v,indent=2)+'\n')
for n,v in [('read.sql',readq),('drop.sql',cleanup),('after.sql',afterq)]: (P/n).write_text(v)
plan={'run':run,'schema':schema,'tables':tables,'originalTables':105,'originalRefusalStatus':1,'expectedMarker':'A112_CONTEXT_CAS_REFUSAL','originalCommitAttempted':False,'originalPidsAbsent':[proc['pid'],proc['parentPid']],'completeOriginalPublicAndTestModelUnchanged':True,'ownerSha256':sha(claim.path/'owner.json'),'claimIdentity':[info.st_dev,info.st_ino],'privateDir':str(P),'originalJournalPins':{v.name:sha(v) for v in J.iterdir()},'sql':{n:{'sha256':sha(P/(n+'.sql')),'bytes':(P/(n+'.sql')).stat().st_size} for n in ['read','drop','after']},'builderSha256':sha(__file__),'mutationExecuted':False,'noBusinessCleanupOrReplay':True}
(D/'failure-closure-plan-safe-03.json').write_text(json.dumps(plan,ensure_ascii=False,indent=2)+'\n');print(json.dumps({'ok':True,'preparationOnly':True,'testTables':12,'original105Unchanged':True,'dropSqlBytes':len(cleanup.encode()),'planSha256':sha(D/'failure-closure-plan-safe-03.json')}))

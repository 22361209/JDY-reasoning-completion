import datetime, hashlib, json, os, pathlib, subprocess, tempfile
ROOT=pathlib.Path('/Users/linzhenyue/Projects/JDY 推理补完')
BASE=ROOT/'verification/a214/inventory-remaining-02'
LOCK=pathlib.Path(tempfile.gettempdir())/'jdy-erp-regression-suite.lock'
OBS=json.loads((BASE/'migration-recovery-inspection.json').read_text())
PG=OBS['postgresId']; REDIS=OBS['redisId']; TOKEN='cbc89002aea4'
RESULT=ROOT/f'verification/a147-migration-isolation/a147-migration-{TOKEN}-result.json'
EXPECTED='6afba72ad199e2323e881cd318bdf2be033f40b8a4e430b297c51556cb785841'
OWNER=(LOCK/'owner.json').read_bytes(); owner=json.loads(OWNER)
assert owner['runId']=='683ab39fc5db4bf8b6720b9662a2a345' and owner['childPid']==0
assert OBS['ok'] and OBS['token']==TOKEN and OBS['redisOwnedKeyCount']==0
assert hashlib.sha256(RESULT.read_bytes()).hexdigest()==EXPECTED
result=json.loads(RESULT.read_bytes());names=[f'jdy_a147_mig_{TOKEN}',f'jdy_a147_fresh_{TOKEN}']
assert result['runtime']['createdDatabases']==result['runtime']['ownedDatabases']==names
assert result['cleanup']['processesClosed'] and not result['cleanup']['processResidue']
assert not (BASE/'migration-recovery-completed.json').exists()
cmd=lambda args: subprocess.check_output(args,text=True,cwd=ROOT).strip()
def quiet():
 assert (LOCK/'owner.json').read_bytes()==OWNER and not list((LOCK/'private').iterdir())
 for p in OBS['processes']:
  try:os.kill(p['pid'],0)
  except ProcessLookupError:pass
  else:raise RuntimeError('recorded process exists')
 for name,expected in [('jdy-erp-postgres',PG),('jdy-erp-redis',REDIS)]:
  assert cmd(['docker','inspect','--format','{{.Id}}',name])==expected
 for prefix in [result['runtime']['redisNamespace'],result['runtime']['passwordResetRedisPrefix']]:
  assert cmd(['docker','exec',REDIS,'redis-cli','--scan','--pattern',prefix+'*'])==''
def dbs():
 sql="SELECT coalesce(jsonb_agg(to_jsonb(d) ORDER BY d.datname),'[]'::jsonb)::text FROM pg_database d"
 return json.loads(cmd(['docker','exec',PG,'psql','-X','-v','ON_ERROR_STOP=1','-U','jdy','-d','postgres','-tAq','-c',sql]))
def current(name):
 sql="SELECT coalesce(jsonb_agg(jsonb_build_object('oid',oid,'name',datname,'owner',pg_get_userbyid(datdba),'template',datistemplate,'allowConnections',datallowconn,'connections',(select count(*) from pg_stat_activity a where a.datid=pg_database.oid))),'[]'::jsonb)::text FROM pg_database WHERE datname='"+name+"'"
 return json.loads(cmd(['docker','exec',PG,'psql','-X','-v','ON_ERROR_STOP=1','-U','jdy','-d','postgres','-tAq','-c',sql]))
quiet();before=dbs();others=[x for x in before if x['datname'] not in names]
assert all(current(row['name'])==[row] for row in OBS['databases'])
proof={'ok':False,'startedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'originalRunId':owner['runId'],'token':TOKEN,'originalResultSha256':EXPECTED,'databases':OBS['databases'],'deleted':[],'redisWrites':0,'forceDrop':False,'privateDirectory':OBS['privateDirectory']}
private=pathlib.Path(OBS['privateDirectory'])
(private/'cleanup-intent.json').write_text(json.dumps(proof,indent=2)+'\n');os.chmod(private/'cleanup-intent.json',0o600)
for name in names:
 quiet();expected=next(x for x in OBS['databases'] if x['name']==name);assert current(name)==[expected]
 # Exact database created by this run. Do not force-drop active connections.
 cmd(['docker','exec',PG,'dropdb','-U','jdy',name])
 assert current(name)==[];proof['deleted'].append({'name':name,'oid':expected['oid']})
 (private/'cleanup-progress.json').write_text(json.dumps(proof,indent=2)+'\n');os.chmod(private/'cleanup-progress.json',0o600)
quiet();after=dbs();assert after==others
assert hashlib.sha256(RESULT.read_bytes()).hexdigest()==EXPECTED
proof.update(ok=True,finishedAt=datetime.datetime.now(datetime.timezone.utc).isoformat(),databaseResidue=0,redisOwnedKeys=0,otherDatabaseMetadataUnchanged=True,originalResultPreserved=True,oldLockUnmodified=True)
(BASE/'migration-recovery-completed.json').write_text(json.dumps(proof,indent=2)+'\n')
print(json.dumps(proof))

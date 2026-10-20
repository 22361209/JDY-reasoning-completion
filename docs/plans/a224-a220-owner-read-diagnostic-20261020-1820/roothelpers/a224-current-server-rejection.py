"""Single bounded current-run guard-warning category; never export raw logs."""
from pathlib import Path
import datetime, hashlib, importlib.util, json, os, subprocess, time
Q=Path('/private/tmp/a224-current-owner-visibility.py')
assert hashlib.sha256(Q.read_bytes()).hexdigest()=='300df507c0d21b746f307ae20cefca680700701ba54975e5d718d272541cc61b'
s=importlib.util.spec_from_file_location('fixed_current_scene',Q);m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
def main():
 os.umask(0o077);start=time.monotonic();calls=0
 out={'task':'A220_CURRENT_SERVER_REJECTION_CATEGORY','runId':m.RUN,'observedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'sourcePin':m.pin(Path(__file__)),'planPin':m.pin(m.E/'CURRENT-SERVER-REJECTION-PLAN.json'),'fixedInspectorPin':m.pin(Q),'status':'UNKNOWN','rawLogContentExported':False,'ownerReads':0,'oldSceneLogReads':0,'mutations':0,'databaseCalls':0,'browserStarts':0,'businessAccepted':False,'wholeOrdinalAccepted':False}
 try:
  result=m.read(m.E/'A220-OUTER-RESULT.json');assert result['runId']==m.RUN and result['lifecycle']['closed'] is True and result['ok'] is False
  calls+=1;a=m.inspect();assert a['id']==m.CID and a['running'] is True and a['name']=='/a220-'+m.RUN+'-a220' and a['labels'].get('a224.owner')=='a220-'+m.RUN
  life=result['lifecycle'];since=str(life['startedNs']//10**9);until=str(life['endedNs']//10**9+1)
  calls+=1
  r=subprocess.run([m.D,'--host',m.SOCKET,'logs','--timestamps','--since',since,'--until',until,'--tail','200',m.CID],env={'PATH':'/usr/bin:/bin:/usr/sbin:/sbin'},capture_output=True,timeout=10)
  assert r.returncode==0 and len(r.stdout)+len(r.stderr)<=65536
  text=(r.stdout+b'\n'+r.stderr).decode('utf-8',errors='strict');rows=text.splitlines();assert len(rows)<=201
  marker='Regression fixture control metadata was rejected: '
  categories={
   'regression control directory is not private':'DIRECTORY_BOUNDARY',
   'regression control file is not one private inode':'FILE_BOUNDARY',
   'regression control file changed before read':'FILE_CHANGED_BEFORE_READ',
   'regression control file read was incomplete':'FILE_READ_INCOMPLETE',
   'regression control file changed during read':'FILE_CHANGED_DURING_READ',
   'regression suite owner private path is invalid':'PRIVATE_PATH_SCHEMA',
   '/tmp/jdy-erp-regression-suite.lock/owner.json':'OWNER_PATH_IO_CLASS_UNEXPOSED',
   '/tmp/jdy-erp-regression-suite.lock':'LOCK_PATH_IO_CLASS_UNEXPOSED',
   '/tmp/jdy-erp-regression-suite.lock/private':'PRIVATE_PATH_IO_CLASS_UNEXPOSED'}
  projected=[]
  for row in rows:
   if marker not in row:continue
   message=row.split(marker,1)[1].strip()
   category=categories.get(message,'OWNER_SCHEMA' if message.startswith('regression suite owner schema is invalid (fields=') and message.endswith(')') else 'UNCLASSIFIED')
   projected.append(category)
  calls+=1;b=m.inspect();assert a==b
  out.update(status='BOUNDED_CURRENT_RUN_CATEGORY_OBSERVED',backendIdentityStable=True,logReads=1,observedByteCount=len(r.stdout)+len(r.stderr),observedLineCount=len(rows),guardWarningCount=len(projected),guardWarningCategories=projected,uniqueRecognizedGuardWarning=len(projected)==1 and projected[0]!='UNCLASSIFIED',sameHttpCallIndependentlyBound=False,exactJavaExceptionClassExposed=False,historicalPublicationVisibilityReconstructed=False)
 except BaseException as error:
  out['diagnosticFailureClass']='TIMEOUT' if isinstance(error,subprocess.TimeoutExpired) else 'REFUSED_OR_CATEGORY_UNPROVEN'
 finally:
  out.update(dockerCalls=calls,elapsedSeconds=time.monotonic()-start)
  q=m.E/'CURRENT-SERVER-REJECTION-RESULT.json';fd=os.open(q,os.O_CREAT|os.O_EXCL|os.O_WRONLY|os.O_NOFOLLOW,0o600)
  with os.fdopen(fd,'w') as f:json.dump(out,f,ensure_ascii=False,indent=2);f.write('\n');f.flush();os.fsync(f.fileno())
  print(json.dumps(out,ensure_ascii=False))
if __name__=='__main__':main()

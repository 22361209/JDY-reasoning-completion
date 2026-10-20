"""Read only the new run's closed, fixed, credential-free 403 observation."""
import datetime,hashlib,json,os,pathlib,re,stat,sys

CONTEXT=pathlib.Path('/private/tmp/a224-current-a220-prefix.json')
EXPECTED_OUTPUT='/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a220-owner-read-diagnostic-20261020-1820/prefix-observation-execution'
PHASES={'INPUT','HTTP_SEND','OWNER_READ','HEADER_PERSIST','BODY_READ','BODY_LIMIT'}
REFUSALS={'ARGUMENTS','INPUT_SHAPE','INPUT_IO','OWNER_SHAPE','BODY_LIMIT','HTTP_CONNECT_TIMEOUT','HTTP_CONNECT','HTTP_TIMEOUT','HTTP_IO','HEADER_EXISTS','OWNER_IO','OWNER_NO_SUCH_FILE','OWNER_ACCESS_DENIED','OWNER_MALFORMED_UTF8','OWNER_UNMAPPABLE_UTF8','OWNER_NOT_DIRECTORY','OWNER_FILESYSTEM_LOOP','OWNER_FILESYSTEM_IO','HEADER_IO','BODY_IO','UNCLASSIFIED'}
CATEGORIES={'SERVER_403_CONTROL_UNAVAILABLE','SERVER_403_CAPABILITY_INVALID','SERVER_403_RECOVERY_OPEN_FORBIDDEN','SERVER_403_FIXTURE_OWNERSHIP_INVALID','SERVER_403_UNCLASSIFIED'}
SECONDARY={'NONE','BODY_TIMEOUT','BODY_IO','BODY_LIMIT','OBSERVATION_DEADLINE'}
KEYS={'kind','status','serverCategory','bodyByteCount','bodyFinished','secondaryObservationError','primaryClientPhase','primaryClientRefusal','requestBodySha256'}
FENCE_KEYS={'kind','phase','action','actorLabel','closed','timedOut','code','signal','stdoutUtf8Bytes','stderrUtf8Bytes','stderrControlFailureToken','statusParsed','status','bodyFinished','controlFailure','controlRequestDigest'}
CLIENT_KEYS={'kind','phase','httpStatus','bodyBytes','bodyFinished','refusal'}

def require(v):
 if not v:raise ValueError('FIXED_OBSERVATION_UNPROVEN')
def read(p):return json.loads(pathlib.Path(p).read_text())
def pin(p):
 b=pathlib.Path(p).read_bytes();return {'path':str(p),'sha256':hashlib.sha256(b).hexdigest(),'bytes':len(b)}
def signature(s):return (s.st_dev,s.st_ino,s.st_mode,s.st_uid,s.st_nlink,s.st_size,s.st_mtime_ns,s.st_ctime_ns)
def project_client(value):
 try:
  require(type(value) is dict and set(value)==FENCE_KEYS and value['kind']=='DOCUMENT_FENCE_FAILURE')
  require(value['phase'] in {'COMMAND','ENVELOPE','BODY','STATE','JOURNAL','UNCLASSIFIED'} and value['action'] in {'OPEN','CLOSE_AND_DRAIN','UNCLASSIFIED'} and value['actorLabel'] in {'a220_main_create','a220_main_admin','a220_roles_r','a220_roles_rc','a220_roles_ra','a220_roles_rv','a220_roles_rd','a220_roles_empty','UNCLASSIFIED'})
  for k in ['closed','timedOut','stderrControlFailureToken','bodyFinished']:require(value[k] is None or type(value[k]) is bool)
  require(value['code'] is None or type(value['code']) is int);require(value['signal'] in {None,'SIGTERM','SIGKILL','SIGINT','SIGHUP','OTHER'})
  for k in ['stdoutUtf8Bytes','stderrUtf8Bytes']:require(value[k] is None or type(value[k]) is int and value[k]>=0)
  require(type(value['statusParsed']) is bool and (type(value['status']) is int and 100<=value['status']<=599 if value['statusParsed'] else value['status'] is None))
  digest=value['controlRequestDigest'];require(digest is None or type(digest) is str and re.fullmatch('[a-f0-9]{64}',digest))
  cf=value['controlFailure']
  if cf is not None:
   require(type(cf) is dict and set(cf)==CLIENT_KEYS and cf['kind']=='A220_FENCE_CONTROL_FAILURE' and cf['phase'] in PHASES and cf['refusal'] in REFUSALS)
   require(cf['httpStatus'] is None or type(cf['httpStatus']) is int and 100<=cf['httpStatus']<=599);require(cf['bodyBytes'] is None or type(cf['bodyBytes']) is int and 0<=cf['bodyBytes']<=65537);require(cf['bodyFinished'] is None or type(cf['bodyFinished']) is bool)
   if cf['httpStatus'] is None:require(cf['bodyBytes'] is None and cf['bodyFinished'] is None)
   if cf['bodyFinished'] is True:require(type(cf['bodyBytes']) is int and cf['bodyBytes']<=65536)
  return value
 except BaseException:return None
def put(p,v):
 fd=os.open(p,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
 with os.fdopen(fd,'w') as f:json.dump(v,f,ensure_ascii=False,indent=2);f.write('\n');f.flush();os.fsync(f.fileno())
 fd=os.open(p.parent,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
 try:os.fsync(fd)
 finally:os.close(fd)

def main():
 os.umask(0o077);require(sys.flags.isolated and sys.flags.dont_write_bytecode and sys.flags.no_site and len(sys.argv)==1)
 c=read(CONTEXT);require(c['outputRoot']==EXPECTED_OUTPUT and set(c['modes'])=={'prefix'});m=c['modes']['prefix'];E=pathlib.Path(m['reportingRoot'])/'evidence'
 review=read(pathlib.Path(c['outputRoot'])/'evidence/SOURCE-REVIEW.json');require(review['sourceAccepted'] is True and review['openP1']==review['openP2']==0 and review['observationReaderPin']==pin(pathlib.Path(__file__)))
 spec=read(m['specPath']);require(spec['runId']==m['runId'] and spec['proposalPin']['path']==m['proposalPath'] and pin(spec['proposalPin']['path'])==spec['proposalPin']);proposal=read(m['proposalPath'])
 require(proposal['runDir']=='/private/tmp/a220-'+m['runId'] and proposal['executionMode']=='prefix' and proposal['reportingRoot']==m['reportingRoot'])
 outer_path=E/'A220-OUTER-RESULT.json';outer_pin=pin(outer_path);outer=read(outer_path);life=outer['lifecycle']
 require(outer['runId']==m['runId'] and all(life[k] is True for k in ['closed','childClosed','processGroupEmpty','outputDescriptorsClosed']))
 finite_pin=outer['resultPin'];require(finite_pin and finite_pin['path']==str(E/'A220-RESULT.json') and pin(finite_pin['path'])==finite_pin);finite=read(finite_pin['path']);require(finite['task']=='A220' and finite['runId']==m['runId'] and finite['mode']=='prefix')
 first=finite.get('firstFailure');require(first is None or type(first) is dict and set(first)=={'stage','code'} and all(type(x) is str and re.fullmatch('[A-Za-z0-9_/-]{1,100}',x) for x in first.values()))
 ff=project_client(finite.get('fenceFailure'));cf=ff.get('controlFailure') if ff is not None else None
 result={'task':'A220_SAME_CALL_403_OBSERVATION','runId':m['runId'],'observedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'outerResultPin':outer_pin,'finiteResultPin':finite_pin,'primaryFirstFailure':finite.get('firstFailure'),'status':'UNKNOWN','serverObservation':None,'clientFenceObservation':ff,'sameRequestBound':False,'firstROpenBound':False,'observationErrors':[],'firstFailureUnchanged':True,'ownerReads':0,'logReads':0,'rawPrivateContentExported':False,'wholeOrdinalAccepted':False}
 http_status=cf.get('httpStatus') if type(cf) is dict else ff.get('status') if type(ff) is dict and ff.get('statusParsed') is True else None
 if ff is None:
  result['status']='NO_SERVER_REJECTION_PREFIX_PROVEN' if finite.get('fenceFailure') is None and finite.get('prefixAccepted') is True and finite.get('prefixProof',{}).get('firstROpen') is True and first is None else 'UNKNOWN_NO_QUALIFIED_CLIENT_FENCE_OBSERVATION'
 elif http_status is None:
  result['status']='UNKNOWN_HTTP_STATUS'
 elif http_status!=403:
  result['status']='NOT_APPLICABLE_KNOWN_NON403_STATUS'
 else:
  path=pathlib.Path(proposal['runDir'])/'backend-tmp/a220-first-403-observation.json';fd=None
  try:
   for d in [path.parent,path.parent.parent]:
    st=d.lstat();require(stat.S_ISDIR(st.st_mode) and not stat.S_ISLNK(st.st_mode) and st.st_uid==os.getuid() and stat.S_IMODE(st.st_mode)==0o700 and d.resolve()==d)
   before=path.lstat();require(stat.S_ISREG(before.st_mode) and not stat.S_ISLNK(before.st_mode) and before.st_uid==os.getuid() and before.st_nlink==1 and stat.S_IMODE(before.st_mode)==0o600 and 0<before.st_size<=4096 and life['startedNs']<=before.st_mtime_ns<=life['endedNs'])
   fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK);require(signature(before)==signature(os.fstat(fd)));raw=os.read(fd,4097);require(len(raw)==before.st_size and signature(before)==signature(os.fstat(fd)) and signature(before)==signature(path.lstat()))
   row=json.loads(raw.decode('utf8'));require(type(row) is dict and set(row)==KEYS and row['kind']=='A220_FIRST_403_OBSERVATION' and type(row['status']) is int and row['status']==403)
   require(row['serverCategory'] in CATEGORIES and row['secondaryObservationError'] in SECONDARY and type(row['bodyFinished']) is bool)
   require(row['bodyByteCount'] is None or type(row['bodyByteCount']) is int and 0<=row['bodyByteCount']<=65537)
   require(row['primaryClientPhase'] is None or row['primaryClientPhase'] in PHASES);require(row['primaryClientRefusal'] is None or row['primaryClientRefusal'] in REFUSALS)
   require(type(row['requestBodySha256']) is str and re.fullmatch('[a-f0-9]{64}',row['requestBodySha256']) and row['requestBodySha256']==ff.get('controlRequestDigest'))
   if type(cf) is dict:require(row['primaryClientPhase']==cf['phase'] and row['primaryClientRefusal']==cf['refusal'])
   else:require(row['primaryClientPhase'] is None and row['primaryClientRefusal'] is None and ff.get('statusParsed') is True and ff.get('status')==403)
   if row['serverCategory']!='SERVER_403_UNCLASSIFIED':require(row['bodyFinished'] is True and row['secondaryObservationError']=='NONE' and type(row['bodyByteCount']) is int and row['bodyByteCount']<=65536)
   require(pin(outer_path)==outer_pin and pin(finite_pin['path'])==finite_pin)
   result.update({'status':'SAME_CALL_OBSERVATION_BOUND','serverObservation':row,'sameRequestBound':True,'firstROpenBound':ff.get('action')=='OPEN' and ff.get('actorLabel')=='a220_roles_r','observationSidecarSha256':hashlib.sha256(raw).hexdigest(),'observationSidecarBytes':len(raw)})
  except FileNotFoundError:result['observationErrors'].append('FIXED_NEW_RUN_SIDECAR_ABSENT')
  except BaseException:result['observationErrors'].append('SIDECAR_IDENTITY_SHAPE_OR_SAME_CALL_BINDING_UNPROVEN')
  finally:
   if fd is not None:os.close(fd)
 require(pin(outer_path)==outer_pin and pin(finite_pin['path'])==finite_pin)
 put(E/'SAME-CALL-403-OBSERVATION.json',result);print(json.dumps({k:result[k] for k in ['task','status','sameRequestBound','firstROpenBound','serverObservation','observationErrors','wholeOrdinalAccepted']}))

if __name__=='__main__':main()

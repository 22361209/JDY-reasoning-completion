"""One-run cleanup only. No login, SQL, resource mutation, or old receipt writes."""
import datetime,fcntl,hashlib,json,os,pathlib,re,stat,subprocess,sys,zipfile

RUN='90107d43fe3b46a4b9ad02af086ce204'
ROOT=pathlib.Path('/private/tmp/a224-a119_ui-'+RUN)
CLAIM=pathlib.Path(str(ROOT)+'-approval')
F=pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-cleanup-closeout-20261021-1145')
OLD=pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-c-minimum-20261021-1022')
REPO=pathlib.Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository')
TARGETS=[('private/login-credentials.json','01159'),('a119-ui/backend.properties','01161')]
PARENTS=[('', '00001'),('private','00002'),('a119-ui','01160')]
FIELDS=['st_dev','st_ino','st_mode','st_nlink','st_uid','st_gid','st_size','st_mtime_ns','st_ctime_ns']
class Refused(Exception):pass
def require(value,code):
 if not value:raise Refused(code)
def signature(s):return {k:getattr(s,k) for k in FIELDS}
def digest(b):return hashlib.sha256(b).hexdigest()
def read_stable(p,limit=1048576,mode=0o600):
 s=p.lstat();require(stat.S_ISREG(s.st_mode) and s.st_uid==os.getuid() and s.st_nlink==1 and stat.S_IMODE(s.st_mode)==mode and s.st_size<=limit,'RECORD_IDENTITY')
 with os.fdopen(os.open(p,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK),'rb') as f:
  require(signature(os.fstat(f.fileno()))==signature(s),'RECORD_OPEN_CHANGED');b=f.read(limit+1)
  require(len(b)<=limit and signature(os.fstat(f.fileno()))==signature(s),'RECORD_READ_CHANGED')
 require(signature(p.lstat())==signature(s),'RECORD_PATH_CHANGED');return b,s
def read(p):return json.loads(read_stable(p)[0])
def verify_delete_identity(fd,parentfd,name,expected):
 require(signature(os.fstat(fd))==expected and signature(os.stat(name,dir_fd=parentfd,follow_symlinks=False))==expected,'DELETE_IDENTITY_CHANGED')
def parent_identity_after_unlink(before,after,own):
 return all(after[k]==before[k] for k in ['st_dev','st_ino','st_mode','st_uid','st_gid']) and after['st_nlink']==before['st_nlink']-(1 if own else 0)
def put(p,d):
 fd=os.open(p,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
 with os.fdopen(fd,'w') as f:json.dump(d,f,ensure_ascii=False,indent=2);f.write('\n');f.flush();os.fsync(f.fileno())
 fd=os.open(p.parent,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
 try:os.fsync(fd)
 finally:os.close(fd)
def acquisition(relative,sequence,kind):
 p=ROOT/relative;ip=CLAIM/('initialization-'+sequence+'-intent.json');cp=CLAIM/('initialization-'+sequence+'-completed.json')
 ib,si=read_stable(ip,65536);cb,sc=read_stable(cp,65536);i=json.loads(ib);c=json.loads(cb)
 require(i=={'runId':RUN,'state':'INTENT','kind':kind,'path':str(p)},'CREATION_INTENT_BINDING')
 require(set(c)=={'runId','state','kind','path','dev','ino','mode'} and c['runId']==RUN and c['state']=='COMPLETED' and c['kind']==kind and c['path']==str(p),'CREATION_RECEIPT_BINDING')
 return c,si.st_mtime_ns,sc.st_mtime_ns,[{'path':str(ip),'sha256':digest(ib)},{'path':str(cp),'sha256':digest(cb)}]
def producer_login_bytes(raw):
 def closed(pairs):
  obj={}
  for k,v in pairs:require(k not in obj,'CREDENTIAL_DUPLICATE_KEY');obj[k]=v
  return obj
 try:d=json.loads(raw,object_pairs_hook=closed)
 except Refused:raise
 except Exception:raise Refused('CREDENTIAL_FORMAT')
 require(set(d)=={'accountSet','actors'} and d['accountSet']=='BLD-TEST' and isinstance(d['actors'],list) and len(d['actors'])==1,'CREDENTIAL_SHAPE')
 a=d['actors'][0];require(set(a)=={'role','username','initialPassword'} and a['role']=='normal' and a['username']=='r_a119_normal_'+RUN and isinstance(a['initialPassword'],str) and re.fullmatch('[A-Za-z0-9_-]{32}',a['initialPassword']),'CREDENTIAL_ACTOR')
 recreated=(json.dumps({'accountSet':'BLD-TEST','actors':[{'role':'normal','username':'r_a119_normal_'+RUN,'initialPassword':a['initialPassword']}]},indent=2)+'\n').encode()
 require(raw==recreated,'PRODUCER_BYTES_CHANGED');return recreated
def authority():
 a=OLD/'execution/short';outer=read(a/'admission/OUTER-RESULT.json');life=outer['lifecycle'];result=read(a/'evidence/result.json');body=read(a/'evidence/business-result.json')
 require(body==result['body'] and body['runId']==RUN and body['ok'] is True and body['firstFailure'] is None and body['snapshotPsqlCalls']==4,'OLD_BODY_BINDING')
 require(life['exitCode']==1 and all(life[k] for k in ['childClosed','processGroupEmpty','outputDescriptorsClosed']),'OLD_PROCESS_CLOSURE')
 cases=result['operatorOutcome']['cases'];require(len(cases)==1 and cases[0]['caseLabel']=='normal' and cases[0]['loginObserved'] and cases[0]['normalLogout'] and cases[0]['clientsClosed'] and cases[0]['closeErrors']==0,'AUTHENTICATION_WITNESS')
 require(cases[0]['http']['attempts']=={'CREATE_ACCOUNT_SET':1,'SWITCH_ACCOUNT_SET':1,'CREATE_OLD_ORDER':1,'CREATE_MASTER_DATA':1,'AUDIT_MASTER_DATA':1} and cases[0]['http']['completed']==5 and cases[0]['http']['pending']==0 and not cases[0]['http']['unknown'],'CLOSED_HTTP_WRITE_SCOPE')
 normal=body['cases'][0];require(normal['label']=='normal' and normal['ok'] and normal['cNativeProof']['identityBefore']['username']=='r_a119_normal_'+RUN and normal['cNativeProof']['identityAfter']==normal['cNativeProof']['identityBefore'],'ACTOR_IDENTITY_WITNESS')
 freeze=read(a/'SOURCE-FREEZE.json');frozen={x['path']:x for x in freeze['files']}
 task=OLD/'TASK.json';taskBytes=task.read_bytes();require(digest(taskBytes)==frozen[str(task)]['sha256'],'ORIGINAL_TASK_CHANGED');require(json.loads(taskBytes)['ownership']['root'].startswith('native candidate/controller/manifest/evidence/config/docs'),'SOLE_NATIVE_WRITER_POLICY')
 names=['tools/a224-a119-java-config-recovery/next-a119-effect-c11/stage/scripts/future-initializer.mjs','tools/a224-a119-java-config-recovery/next-a119-effect-c11/stage/scripts/a119-native-owner.mjs','tools/a224-a119-java-config-recovery/next-a119-effect-c11/stage/scripts/helpers/agent-ui-login.mjs']
 for relative in names:
  p=REPO/relative;require(str(p) in frozen and digest(p.read_bytes())==frozen[str(p)]['sha256'],'FROZEN_AUTH_SOURCE_CHANGED')
 external=REPO/'tools/a224-a119-java-config-recovery/next-a119-effect-c11/EXTERNAL-INPUTS.json';eb=external.read_bytes();require(digest(eb)==frozen[str(external)]['sha256'],'EXTERNAL_ARTIFACT_BINDING');ext=json.loads(eb)
 jar=pathlib.Path(ext['jar']['path']);require(digest(jar.read_bytes())==ext['jar']['sha256']=='daa37ae4174339d7ea0caed281cb0b835712a68726e289554aab8499007e65f1','ORIGINAL_AUTH_JAR_CHANGED')
 with zipfile.ZipFile(jar) as z:
  for name,sha in [('CurrentSessionService','141531a500a1a8d3a2e55c11f5b229129eeda7e780a2eed23fbd040f53bc9278'),('PasswordHashService','5c3e68bda04f406cc1c7461b8cf3f7a764ecf95c5b44963d62b442327c3510aa')]:
   require(digest(z.read('BOOT-INF/classes/com/jdy/erp/system/security/'+name+'.class'))==sha,'EXECUTED_AUTH_BYTECODE_CHANGED')
 claim=read(CLAIM/'claim.json');approval=read(a/'admission/APPROVAL.json');require(claim=={'status':'CONSUMED_NO_AUTOMATIC_RETRY','runId':RUN,'approvalId':approval['approvalId'],'scopeDigest':approval['scopeDigest']},'ORIGINAL_CLAIM_BINDING')
 return life
def quiescent(pid,targets=TARGETS):
 try:os.kill(pid,0)
 except ProcessLookupError:pass
 else:raise Refused('ORIGINAL_CHILD_PID_PRESENT')
 try:os.killpg(pid,0)
 except ProcessLookupError:pass
 else:raise Refused('ORIGINAL_PROCESS_GROUP_PRESENT')
 q=subprocess.run(['/usr/sbin/lsof','-nP','-Fpcfan',*[str(ROOT/r) for r,_ in targets]],capture_output=True,text=True,timeout=20,env={'PATH':'/usr/bin:/bin:/usr/sbin:/sbin','LC_ALL':'C'})
 require(q.returncode in [0,1] and not q.stderr and len(q.stdout)<65536,'TARGET_DESCRIPTOR_OBSERVATION_UNKNOWN')
 rows=[];process=None;entry=None
 for line in q.stdout.splitlines():
  key,value=line[:1],line[1:]
  if key=='p':
   if entry is not None:rows.append(entry);entry=None
   require(value.isdigit(),'DESCRIPTOR_PID_UNKNOWN');process=int(value)
  elif key=='c':pass
  elif key=='f':
   if entry is not None:rows.append(entry)
   require(process is not None and value.isdigit(),'DESCRIPTOR_FD_UNKNOWN');entry={'pid':process,'fd':int(value)}
  elif key in ['a','n']:
   require(entry is not None and key not in entry,'DESCRIPTOR_FIELD_UNKNOWN');entry[key]=value
  else:raise Refused('DESCRIPTOR_UNRECOGNIZED_FIELD')
 if entry is not None:rows.append(entry)
 for row in rows:
  require(row.get('a')=='r' and row.get('n') in [str(ROOT/r) for r,_ in targets],'ACTIVE_OR_UNKNOWN_TARGET_WRITER')
  ps=subprocess.run(['/bin/ps','-p',str(row['pid']),'-o','comm='],capture_output=True,text=True,timeout=5)
  require(ps.returncode==0 and ps.stdout.strip()=='/System/Library/Frameworks/Virtualization.framework/Versions/A/XPCServices/com.apple.Virtualization.VirtualMachine.xpc/Contents/MacOS/com.apple.Virtualization.VirtualMachine','UNEXPECTED_TARGET_READER')
 return rows
def parent_handles(expected=None):
 held=[]
 try:
  for relative,sequence in PARENTS:
   p=ROOT/relative;c,_,_,_=acquisition(relative,sequence,'DIRECTORY');s=p.lstat()
   require(stat.S_ISDIR(s.st_mode) and s.st_uid==os.getuid() and stat.S_IMODE(s.st_mode)==0o700 and s.st_dev==c['dev'] and s.st_ino==c['ino'] and str(p.resolve())==str(p),'PARENT_ORIGINAL_IDENTITY')
   fd=os.open(p,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW);require(signature(os.fstat(fd))==signature(s),'PARENT_OPEN_CHANGED')
   if expected is not None:require(signature(s)==expected[relative],'PARENT_CHANGED_SINCE_PREPARATION')
   held.append((relative,p,fd,signature(s)))
  return held
 except BaseException:
  for _,_,fd,_ in held:os.close(fd)
  raise
def parent_recheck(held):
 for _,p,fd,s in held:require(signature(p.lstat())==s and signature(os.fstat(fd))==s and str(p.resolve())==str(p),'PARENT_CONCURRENT_CHANGE')
def open_target(relative,sequence,held,life):
 c,lo,hi,records=acquisition(relative,sequence,'PRIVATE_FILE');parent=relative.split('/')[0];fdparent=next(fd for r,_,fd,_ in held if r==parent);name=relative.split('/')[1]
 s=os.stat(name,dir_fd=fdparent,follow_symlinks=False)
 require(stat.S_ISREG(s.st_mode) and s.st_uid==os.getuid() and s.st_nlink==1 and stat.S_IMODE(s.st_mode)==0o600 and 0<s.st_size<=4096 and s.st_dev==c['dev'] and s.st_ino==c['ino'],'TARGET_ORIGINAL_IDENTITY')
 birth=getattr(s,'st_birthtime_ns',round(s.st_birthtime*1e9));require(life['startedNs']<=lo<=s.st_mtime_ns<=hi<=life['endedNs'] and lo<=s.st_ctime_ns<=hi and lo<=birth<=hi,'TARGET_CHANGED_AFTER_CREATION_WINDOW')
 fd=os.open(name,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK,dir_fd=fdparent)
 try:
  fcntl.flock(fd,fcntl.LOCK_EX|fcntl.LOCK_NB);require(signature(os.fstat(fd))==signature(s),'TARGET_OPEN_CHANGED');raw=os.read(fd,4097)
  require(len(raw)==s.st_size and signature(os.fstat(fd))==signature(s) and signature(os.stat(name,dir_fd=fdparent,follow_symlinks=False))==signature(s),'TARGET_READ_CHANGED');parent_recheck(held)
  return fd,fdparent,name,s,raw,records
 except BaseException:os.close(fd);raise
def prepare():
 life=authority();recovered=read(F/'private/RECOVERED-ORIGINAL-CONFIG-PIN.json');quiescent(recovered['childPid']);held=parent_handles();rows=[]
 try:
  for relative,sequence in TARGETS:
   fd,_,_,s,raw,records=open_target(relative,sequence,held,life)
   try:
    if relative.startswith('private/'):
     expected=digest(producer_login_bytes(raw));origin='RECONSTRUCTED_FIXED_PRODUCER_BYTES_WITH_ORIGINAL_NORMAL_AUTHENTICATION_AND_CREATION_CONTINUITY'
    else:expected=recovered['originalConfigPin']['sha256'];origin='ORIGINAL_OWNER_EXECUTION_BASELINE_SHA256'
    require(digest(raw)==expected,'ORIGINAL_CONTENT_CAS');rows.append({'relative':relative,'sequence':sequence,'signature':signature(s),'expectedSha256':expected,'digestOrigin':origin,'creationRecords':records})
   finally:os.close(fd)
  parent_recheck(held)
  plan={'runId':RUN,'originalChildPid':recovered['childPid'],'parents':{r:s for r,_,_,s in held},'files':rows,'scriptSha256':digest(pathlib.Path(__file__).read_bytes()),'originalAuthorityVerified':True}
  put(F/'private/PREPARED-CLEANUP-CAS.json',plan)
  put(F/'evidence/FILE-IDENTITY-ADMISSION.json',{'runId':RUN,'originalDevInoVerified':True,'creatorRecordsWithinOriginalLifecycle':True,'birthMtimeCtimeWithinOriginalCreationWindow':True,'stableFileAndParentDescriptors':True,'noActiveFileWriters':True,'onlyKnownReadonlyVirtualizationDescriptorsAllowed':True,'credentialUnlinkIsMemoryErasure':False,'originalChildAndGroupAbsent':True,'backendOriginalContentDigestMatched':True,'loginProducerBytesReconstructed':True,'loginMatchesFixedProducerBytes':True,'successfulOriginalNormalPasswordAuthenticationBound':True,'closedNativeWriterAndRequestScopeSourceBound':True,'reconstructedDigestIsPersistedHistoricalDigest':False,'originalContentCasSatisfied':True,'secretValuesOrDigestsExported':False,'cleanupExecuted':False,'minimumAccepted':False})
 finally:
  for _,_,fd,_ in held:os.close(fd)
def execute(remaining=False):
 planPath=F/'private'/('PREPARED-CLEANUP-REMAINING.json' if remaining else 'PREPARED-CLEANUP-CAS.json');reviewPath=F/'evidence'/('INDEPENDENT-REMAINING-ADMISSION.json' if remaining else 'INDEPENDENT-CLEANUP-ADMISSION.json')
 plan=read(planPath);review=read(reviewPath)
 require(review['sourceAccepted'] is True and review['fileIdentityAdmissionAccepted'] is True and review['openP1']==review['openP2']==0 and review['scriptSha256']==digest(pathlib.Path(__file__).read_bytes())==plan['scriptSha256'] and review['preparedPlanSha256']==digest(planPath.read_bytes()),'INDEPENDENT_ADMISSION_REQUIRED')
 scope=[TARGETS[1]] if remaining else TARGETS
 require(plan['runId']==RUN and [(p['relative'],p['sequence']) for p in plan['files']]==scope and set(plan['parents'])=={r for r,_ in PARENTS},'FIXED_DELETE_SCOPE')
 if remaining:
  failure=read(F/'evidence/CLEANUP-EXECUTION-FAILURE-01.json');first=read(F/'evidence/DELETE-01-ATTEMPT.json');original=read(F/'private/PREPARED-CLEANUP-CAS.json')
  require(plan['files']==[original['files'][1]] and plan['originalChildPid']==original['originalChildPid'],'REMAINING_ORIGINAL_FILE_CAS')
  require(failure['code']=='PARENT_AFTER_DELETE_IDENTITY' and failure['firstFilePathAbsent'] is True and failure['secondFileStillPresent'] is True and failure['delete02AttemptExists'] is False and first['relative']==TARGETS[0][0] and first['expectedDev']==original['files'][0]['signature']['st_dev'] and first['expectedIno']==original['files'][0]['signature']['st_ino'],'PRIOR_UNLINK_EVIDENCE')
  require(not os.path.lexists(ROOT/TARGETS[0][0]) and not os.path.lexists(F/'evidence/DELETE-02-ATTEMPT.json') and read(F/'evidence/CLEANUP-CLAIM.json')['status']=='CONSUMED_ONCE_NO_RETRY','UNATTEMPTED_SECOND_FILE_ONLY')
 require(read(F/'evidence/OWNED-ABSENCE-VERIFIED.json')['allFiveOwnedResourcesAbsent'] is True,'OWNED_RESOURCE_ABSENCE_REQUIRED')
 life=authority();quiescent(plan['originalChildPid'],scope);put(F/'evidence'/('REMAINING-CLEANUP-CLAIM.json' if remaining else 'CLEANUP-CLAIM.json'),{'runId':RUN,'status':'CONSUMED_ONCE_NO_RETRY','authorization':'本轮用户仅本run清理收尾直接授权','at':datetime.datetime.now(datetime.timezone.utc).isoformat()})
 held=parent_handles(plan['parents']);opened=[];receipts=[]
 try:
  for p in plan['files']:
   item=open_target(p['relative'],p['sequence'],held,life);fd,_,_,s,raw,_=item
   try:require(signature(s)==p['signature'] and digest(raw)==p['expectedSha256'],'PREPARED_FILE_CAS_CHANGED')
   except BaseException:os.close(fd);raise
   opened.append((p,item))
  parent_recheck(held)
  for index,(p,(fd,parentfd,name,s,raw,_)) in enumerate(opened,2 if remaining else 1):
   parent_recheck(held);verify_delete_identity(fd,parentfd,name,p['signature'])
   os.lseek(fd,0,os.SEEK_SET);require(digest(os.read(fd,4097))==p['expectedSha256'],'DELETE_CONTENT_CHANGED')
   require(signature(os.fstat(fd))==p['signature'] and signature(os.stat(name,dir_fd=parentfd,follow_symlinks=False))==p['signature'],'DELETE_FINAL_IDENTITY_CHANGED')
   put(F/'evidence'/('DELETE-%02d-ATTEMPT.json'%index),{'runId':RUN,'relative':p['relative'],'status':'EXACT_ORIGINAL_IDENTITY_AND_CONTENT_CAS_VERIFIED','expectedDev':s.st_dev,'expectedIno':s.st_ino,'digestOrigin':p['digestOrigin'],'rawContentExported':False})
   parent_recheck(held);verify_delete_identity(fd,parentfd,name,p['signature'])
   beforeNames=sorted(os.listdir(parentfd));require(name in beforeNames,'OWNED_PARENT_ENTRY_MISSING')
   os.unlink(name,dir_fd=parentfd);os.fsync(parentfd)
   require(sorted(os.listdir(parentfd))==[x for x in beforeNames if x!=name],'OWNED_PARENT_ENTRIES_CHANGED')
   try:os.stat(name,dir_fd=parentfd,follow_symlinks=False)
   except FileNotFoundError:pass
   else:raise Refused('EXACT_FILE_REMAINS')
   require(os.fstat(fd).st_nlink==0,'UNLINK_ORIGINAL_INODE_NOT_CLOSED')
   updated=[]
   for r,path,dfd,previous in held:
    now=signature(os.fstat(dfd));require(parent_identity_after_unlink(previous,now,dfd==parentfd),'PARENT_AFTER_DELETE_IDENTITY')
    if dfd!=parentfd:require(now==previous,'OTHER_PARENT_CHANGED')
    require(signature(path.lstat())==now,'PARENT_AFTER_DELETE_PATH');updated.append((r,path,dfd,now))
   held=updated;receipt={'runId':RUN,'relative':p['relative'],'originalDevInoAndContentCas':True,'preciseUnlink':True,'parentFsynced':True,'exactPathAbsent':True,'originalOpenInodeLinks':0,'digestOrigin':p['digestOrigin'],'secretValuesOrDigestsExported':False};put(F/'evidence'/('DELETE-%02d-RECEIPT.json'%index),receipt);receipts.append(receipt)
  put(F/'evidence'/('REMAINING-FILE-CLEANUP.json' if remaining else 'PRIVATE-FILES-CLEANUP.json'),{'runId':RUN,'status':'REMAINING_EXACT_ORIGINAL_FILE_REMOVED' if remaining else 'BOTH_EXACT_ORIGINAL_FILES_REMOVED','files':receipts,'cleanupAttemptsPerFile':1,'nativeOrBusinessStarts':0,'originalFailureRewritten':False,'minimumAccepted':False,'wholeOrdinalAccepted':False})
 finally:
  for _,(fd,*_) in opened:os.close(fd)
  for _,_,fd,_ in held:os.close(fd)
if __name__=='__main__':
 try:
  require(sys.flags.isolated and sys.flags.dont_write_bytecode and sys.flags.no_site and sys.argv[1:] in [['prepare'],['execute'],['finish-remaining']],'ISOLATED_FIXED_ACTION')
  if sys.argv[1]=='finish-remaining':execute(remaining=True)
  else:globals()[sys.argv[1]]()
  print(json.dumps({'status':'CLEANUP_'+sys.argv[1].upper()+'_RECORDED','nativeRuns':0,'businessRuns':0,'minimumAccepted':False}))
 except BaseException as error:
  code=str(error) if type(error) is Refused else 'UNEXPECTED_CLEANUP_'+type(error).__name__.upper()
  print(json.dumps({'status':'CLEANUP_REFUSED_OR_INCOMPLETE','code':code,'nativeRuns':0,'businessRuns':0,'minimumAccepted':False}));sys.exit(1)

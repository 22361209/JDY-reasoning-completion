"""One A220 owner diagnostic; no ERP, fence HTTP, database, or old-file writes."""
from pathlib import Path
import ast,datetime,hashlib,importlib.util,json,os,stat,subprocess,sys,time
R=Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository')
T=R/'tools/a224-a119-java-config-recovery'
P=T/'next-a220-owner-read-r4'
F=Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a220-owner-read-diagnostic-20261020-1820')
E=F/'evidence'
BASE='ce23d0a319d2e84e39a80e99acbfbc7a0d12caf6'
CID='eaf7dce9353c602557602b1cfcd65eea051b775025513d1eb5fba574449d1a52'
OLD=Path('/private/tmp/a220-78047989044528c844abe7cb1580d566/backend-tmp')
NAME='a224-owner-read-585a6a71595e49efad0e577f63fe9894'
DOCKER='/opt/homebrew/Cellar/docker/29.6.0/bin/docker'
SOCKET='unix:///Users/linzhenyue/.docker/run/docker.sock'
JAVA='/opt/homebrew/Cellar/openjdk@21/21.0.11/libexec/openjdk.jdk/Contents/Home/bin/java'
JAVAC='/opt/homebrew/Cellar/openjdk@21/21.0.11/libexec/openjdk.jdk/Contents/Home/bin/javac'
ENV={'PATH':'/usr/bin:/bin:/usr/sbin:/sbin','LC_ALL':'C','DOCKER_HOST':SOCKET}
FIXED=[(T.parent/'a224-a119-java-fresh/protection.py','d97dcc13246db22b5afcac85b47416acece331e4a4ecd4d64bb57f44888a993d'),(Path('/private/tmp/a224-a220-low-r-launch.py'),'d2a419da2263ea0d2282967d7083a44eee0ef9b04e9766ad1c7f73dcc5b570e8'),(T/'next-a142-execution-r5/launch.py','fdec894861b44874d3eaba1f835e6a1f62f050dce1646770355535e92564813f'),(T/'resume/runner.py','f76f69ea2f1d26e8c5d191001df436b5fe0f36dd7135717867d70d84691c8c36'),(Path(DOCKER),'7c1371ad997710754e73b97ba7f57c25fd4299eb7a75a8d2e668899cf225b9c0'),(Path(JAVA),'04005388bac0c272ea914210ca519ce94b2f873ea3962b9874a6859f74d7f279'),(Path(JAVAC),'f41eb6fe1261bd92ef06604ba2765ee35171e822f79efa54dbd150028b93219f')]
def require(v,c='DIAGNOSTIC_REQUIREMENT'):
 if not v:raise RuntimeError(c)
def pin(q):
 q=Path(q);s=q.lstat();require(stat.S_ISREG(s.st_mode) and not q.is_symlink(),'PIN_NOT_REGULAR');b=q.read_bytes();return {'path':str(q),'sha256':hashlib.sha256(b).hexdigest(),'bytes':len(b)}
def read(q):return json.loads(Path(q).read_text())
def put(q,v):
 fd=os.open(q,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
 with os.fdopen(fd,'w') as f:json.dump(v,f,ensure_ascii=False,indent=2);f.write('\n');f.flush();os.fsync(f.fileno())
def module(q,n):
 s=importlib.util.spec_from_file_location(n,q);m=importlib.util.module_from_spec(s);s.loader.exec_module(m);return m
def fixed():
 for q,h in FIXED:require(pin(q)['sha256']==h,'FIXED_PIN_DRIFT')
def command(args,seconds=20):
 x=subprocess.run(args,cwd=P,env=ENV,capture_output=True,timeout=seconds);require(len(x.stdout)<=2*1024*1024 and len(x.stderr)<=65536,'OUTPUT_LIMIT');return x
def docker(*args):return command([DOCKER,'--host',SOCKET,*args])
def checked(x):require(x.returncode==0,'COMMAND_FAILED');return x.stdout.decode().strip()
def owner_metadata():
 rows=[]
 for q in [OLD,OLD/'jdy-erp-regression-suite.lock',OLD/'jdy-erp-regression-suite.lock/owner.json']:
  s=q.lstat();require(not q.is_symlink() and str(q.resolve())==str(q),'OWNER_PATH_DRIFT');rows.append({'path':str(q),'dev':s.st_dev,'ino':s.st_ino,'mode':stat.S_IMODE(s.st_mode),'uid':s.st_uid,'nlink':s.st_nlink,'bytes':s.st_size,'mtimeNs':s.st_mtime_ns,'ctimeNs':s.st_ctime_ns,'directory':stat.S_ISDIR(s.st_mode),'regular':stat.S_ISREG(s.st_mode)})
 require(all(x['uid']==501 for x in rows) and all(x['directory'] and x['mode']==0o700 for x in rows[:2]) and rows[2]['regular'] and rows[2]['mode']==0o600 and rows[2]['nlink']==1 and rows[2]['bytes']==776255,'OWNER_BOUNDARY_DRIFT');return rows
def retained():
 # Projection excludes environment and private file contents.
 fmt='{{json .Id}}\n{{json .Name}}\n{{json .Image}}\n{{json .State.StartedAt}}\n{{json .State.Status}}\n{{json .Config.User}}\n{{json .Config.Labels}}\n{{json .Mounts}}\n{{json .HostConfig.ReadonlyRootfs}}'
 rows=[json.loads(s) for s in checked(docker('container','inspect','--format',fmt,CID)).splitlines()];require(len(rows)==9 and rows[0]==CID and rows[1]=='/a220-78047989044528c844abe7cb1580d566-a220' and rows[4]=='running' and rows[5]=='501' and rows[8] is True,'RETAINED_IDENTITY_DRIFT')
 require(rows[6].get('a224.owner')=='a220-78047989044528c844abe7cb1580d566','RETAINED_LABEL_DRIFT')
 for target in ['/tmp','/run/a112']:require(sum(m['Destination']==target and m['Source']==str(OLD) and m['Type']=='bind' and m['RW'] is True for m in rows[7])==1,'RETAINED_MOUNT_DRIFT')
 require(checked(docker('image','inspect','--format','{{.Id}}',rows[2]))==rows[2],'IMAGE_DRIFT')
 return {'id':rows[0],'name':rows[1],'image':rows[2],'startedAt':rows[3],'state':rows[4],'user':rows[5],'labels':rows[6],'mounts':rows[7],'readOnlyRootfs':rows[8]}
def protection():return module(FIXED[0][0],'a220_readonly_protection')
def source_pins():
 for name in ['SOURCE-PINS.json','tests/TEST-SOURCE-PINS.json']:
  v=read(P/name)
  rows=[row for row in v.values() if isinstance(row,dict) and {'path','sha256','bytes'}.issubset(row)]
  require(len(rows)>=2,'SOURCE_PIN_MANIFEST_EMPTY')
  for row in rows:require(pin(row['path'])=={k:row[k] for k in ['path','sha256','bytes']},'SOURCE_PIN_DRIFT')
def baseline():
 fixed();p=protection();original=p.original();iv=p.inventory();old=read(Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-binding-window-20261020-1722/protocol/POSTFLIGHT.json'))['inventory'];require(iv==old,'NATIVE_BASELINE_DRIFT');require(checked(command(['/usr/bin/git','rev-parse','HEAD']))==BASE and not checked(command(['/usr/bin/git','diff','--cached','--name-only'])),'GIT_DRIFT');body={'task':'A224_A220_OWNER_READ_FINITE_DIAGNOSTIC','at':datetime.datetime.now(datetime.timezone.utc).isoformat(),**original,'inventory':iv,'counts':{k:len(v) for k,v in iv.items()},'retainedBackend':retained(),'ownerMetadata':owner_metadata(),'privateRawRead':False,'businessRuns':0,'nativeMutations':0};put(E/'READONLY-BASELINE.json',body);print(json.dumps({'status':'BASELINE_READY','counts':body['counts']}))
def review(name,flag):
 v=read(E/name);require(v[flag] is True and v['openP1']==v['openP2']==0,'REVIEW_REQUIRED')
 if name=='SOURCE-REVIEW.json':require(v['rootControllerPin']==pin(Path(__file__)),'REVIEW_CONTROLLER_DRIFT')
 return v
def compile_sources():
 fixed();source_pins();v=review('SOURCE-REVIEW.json','compileApproved');require(v['sourcePinsPin']==pin(P/'SOURCE-PINS.json') and v['testSourcePinsPin']==pin(P/'tests/TEST-SOURCE-PINS.json'),'REVIEW_PIN_DRIFT');require(not (P/'classes').exists() and not (E/'COMPILE-ATTEMPT.json').exists(),'COMPILE_CONSUMED');(P/'classes').mkdir(mode=0o700);put(E/'COMPILE-ATTEMPT.json',{'attempts':1,'sourceReviewPin':pin(E/'SOURCE-REVIEW.json')});s=time.monotonic();x=command([JAVAC,'--release','21','-proc:none','-encoding','UTF-8','-d',str(P/'classes'),str(P/'OwnerReadDiagnostic.java'),str(P/'tests/OwnerReadDiagnosticTest.java')],30);put(E/'COMPILE-RESULT.json',{'exitCode':x.returncode,'stdoutBytes':len(x.stdout),'stderrBytes':len(x.stderr),'elapsedSeconds':time.monotonic()-s,'compilerPin':pin(JAVAC),'classes':[pin(q) for q in sorted((P/'classes').glob('*.class'))],'productBuilds':0});require(x.returncode==0 and not x.stdout and not x.stderr,'COMPILE_FAILED');print(json.dumps({'status':'COMPILED_ONCE','classes':len(list((P/'classes').glob('*.class')))}))
def pure():
 fixed();source_pins();v=review('SOURCE-REVIEW.json','pureApproved');require(v['sourcePinsPin']==pin(P/'SOURCE-PINS.json') and v['testSourcePinsPin']==pin(P/'tests/TEST-SOURCE-PINS.json'),'REVIEW_PIN_DRIFT');c=read(E/'COMPILE-RESULT.json');require(c['exitCode']==0,'COMPILE_REQUIRED')
 for row in c['classes']:require(pin(row['path'])==row,'CLASS_DRIFT')
 out=F/'pure';out.mkdir(mode=0o700);put(E/'PURE-ATTEMPT.json',{'attempts':1,'sourceReviewPin':pin(E/'SOURCE-REVIEW.json')});s=module(FIXED[1][0],'a220_pinned_supervisor');s.PACKAGE=P;life=s.run_process([JAVA,'-XX:-UsePerfData','-cp',str(P/'classes'),'OwnerReadDiagnosticTest'],ENV,out,20,lambda:source_pins());put(E/'PURE-PROCESS-CLOSURE.json',life);stdout=(out/'.private-a220-stdout').read_bytes();stderr_size=(out/'.private-a220-stderr').stat().st_size;result=None
 if stdout==b'OWNER_READ_DIAGNOSTIC_TEST PASS checks=13\n':result={'passed':True,'checks':13}
 else:
  stages=['NO_SUCH_FILE','ACCESS_DENIED','MALFORMED_UTF8','UNMAPPABLE_UTF8','NOT_DIRECTORY','FILESYSTEM_LOOP','FILESYSTEM_IO','OTHER_IO','SECURITY','UNCLASSIFIED','NULL_INPUT','FILE_NOT_FOUND_FALLBACK','CHARACTER_CODING_FALLBACK','PRIVACY']
  for stage in stages:
   if stdout==('OWNER_READ_DIAGNOSTIC_TEST FAIL stage='+stage+'\n').encode():result={'passed':False,'stage':stage}
 put(E/'PURE-RESULT.json',{'lifecycle':life,'stdoutBytes':len(stdout),'stderrBytes':stderr_size,'finiteResult':result,'wholeOrdinalAccepted':False,'businessRuns':0});print(json.dumps({'status':'PURE_RETURNED','exitCode':life['exitCode'],'finiteResult':result,'stderrBytes':stderr_size}))
def main():
 require(sys.flags.isolated and sys.flags.dont_write_bytecode and sys.flags.no_site and len(sys.argv)==2 and sys.argv[1] in ['baseline','compile','pure'],'ISOLATED_FIXED_ENTRY');os.umask(0o077);globals()[{'compile':'compile_sources'}.get(sys.argv[1],sys.argv[1])]()
if __name__=='__main__':main()

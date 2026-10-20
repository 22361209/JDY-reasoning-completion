import datetime,importlib.util,json,os,pathlib,sys,time
sys.dont_write_bytecode=True
R=pathlib.Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository')
C=json.loads(pathlib.Path('/private/tmp/a224-current-a105-contract-execution-r4.json').read_text());O=pathlib.Path(C['outputRoot']);E=O/'evidence'
s=importlib.util.spec_from_file_location('readonly_original_and_inventory',R/'tools/a224-a119-java-fresh/protection.py');p=importlib.util.module_from_spec(s);s.loader.exec_module(p)
started=time.monotonic();original=p.original();inventory=p.inventory()
p.require(inventory==p.read(pathlib.Path(C['priorPostflight']))['inventory'],'PRIOR_INVENTORY_DRIFT')
p.require({k:len(v) for k,v in inventory.items()}==C['expectedNativeCounts'],'BASELINE_COUNTS')
ports=[]
for n in C['ports'].values():
 q=p.command(['/usr/sbin/lsof','-nP','-iTCP:'+str(n),'-sTCP:LISTEN','-Fp']);p.require(q.returncode in [0,1],'PORT_UNKNOWN');ports.append({'port':n,'closed':q.returncode==1 and not q.stdout.strip()})
browsers=sum(x.strip().startswith('/Users/linzhenyue/Library/Caches/ms-playwright/chromium-1234/') for x in p.checked(['/bin/ps','-axo','comm=']).splitlines())
p.require(all(x['closed'] for x in ports) and browsers==0,'PORT_OR_BROWSER_BUSY')
prior=p.read(pathlib.Path(C['priorOuter']))['lifecycle']
p.require(all(prior[k] for k in ['closed','childClosed','processGroupEmpty','outputDescriptorsClosed']),'PRIOR_NOT_CLOSED')
for run in [C['shortRunId'],C['originalRunId']]:
 for suffix in ['', '-credentials','-approval']:p.require(not os.path.lexists('/private/tmp/a224-a105-'+run+suffix),'RUN_PATH_EXISTS')
p.require(p.checked(['/usr/bin/git','rev-parse','HEAD'],R)==C['baseCommit'],'HEAD_DRIFT')
p.require(not p.checked(['/usr/bin/git','diff','--cached','--name-only'],R),'INDEX_NOT_EMPTY')
v={'task':'A105','status':'READONLY_PREPARATION_READY','at':datetime.datetime.now(datetime.timezone.utc).isoformat(),**original,'inventory':inventory,'counts':{k:len(v) for k,v in inventory.items()},'ports':ports,'nativeTestBrowserProcesses':browsers,'previousProcessClosed':True,'oldUnknownCleared':False,'privateContentsRead':False,'databaseContentsRead':False,'nativeMutations':0,'actualRuns':0,'elapsedSeconds':time.monotonic()-started}
p.write(E/'PREPARATION-BASELINE.json',v)
print(json.dumps({k:v[k] for k in ['task','status','counts','ports','sourceFilesVerified','elapsedSeconds']}))

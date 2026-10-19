#!/usr/bin/env python3
"""Verify closure independently after the one-use child has exited."""
import datetime,hashlib,importlib.util,json,os,pathlib,struct,subprocess
ROOT=pathlib.Path(__file__).resolve().parents[1]
OUT=pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-real-a135-20261019-0900')
E=OUT/'evidence'
frozen=json.loads((OUT/'SOURCE-FREEZE.json').read_text())
for pin in frozen['files']:
 assert hashlib.sha256(pathlib.Path(pin['path']).read_bytes()).hexdigest()==pin['sha256']
spec=importlib.util.spec_from_file_location('a135_readonly_preflight',ROOT/'preflight.py');p=importlib.util.module_from_spec(spec);spec.loader.exec_module(p)
m=json.loads(p.MANIFEST.read_text());changed=[]
for pin in m['worktreeFiles']:
 f=pathlib.Path(m['source'])/pin['relative']
 if f.is_symlink() or not f.is_file() or f.stat().st_size!=pin['bytes'] or p.sha(f)!=pin['sha256']:changed.append(pin['relative'])
assert not changed and p.cmd(['/usr/bin/git','rev-parse','HEAD'],m['source']).strip()==m['sourceHead'] and p.cmd(['/usr/bin/git','status','--short'],m['source'])==m['originalStatus']
assert p.docker(['info','--format','{{.ID}}']).strip()==p.DAEMON
current={'containers':sorted(p.docker(['ps','-a','--no-trunc','--format','{{.ID}} {{.Names}} {{.State}}']).splitlines()),'volumes':sorted(p.docker(['volume','ls','-q']).splitlines()),'networks':sorted(p.docker(['network','ls','--no-trunc','--format','{{.ID}} {{.Name}}']).splitlines())}
old=json.loads(p.OLD.read_text());assert all(current[k]==old[k] for k in current)
for port in [54270,63270,18270,15270]:
 r=subprocess.run(['/usr/sbin/lsof','-nP',f'-iTCP:{port}','-sTCP:LISTEN','-Fp'],capture_output=True,timeout=10);assert r.returncode==1 and not r.stdout and not r.stderr
result=json.loads((E/'A135-EXECUTION-RESULT.json').read_text());outer=json.loads((E/'A135-OUTER-EXECUTION.json').read_text())
assert outer['childClosed'] and outer['childExitCode']==0 and not outer['watchdogTimedOut'] and not outer['outerCancelled'] and not outer['waitError']
assert outer['executionResult']['sha256']==p.sha(E/'A135-EXECUTION-RESULT.json') and result['status']=='HUMAN_ONLY_PASS' and result['retainData'] is False
private_root=pathlib.Path('/private/tmp/a135-agent-03bda800209b-credentials')
assert not os.path.lexists(private_root) and not os.path.lexists('/private/tmp/a135-agent-03bda800209b/main/backend.properties')
screens=[]
for row in result['body']['browser']['screenshotReceipts']:
 f=OUT/'actual/project'/row['path'];data=f.read_bytes();assert data[:8]==b'\x89PNG\r\n\x1a\n' and struct.unpack('>II',data[16:24])==(1366,768) and len(data)==row['bytes'] and p.sha(f)==row['sha256'];screens.append(row)
assert len(screens)==2 and p.docker(['info','--format','{{.ID}}']).strip()==p.DAEMON
x={'createdAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'runId':'03bda800209b','sourceFilesVerified':len(m['worktreeFiles']),'originalHeadPreserved':True,'originalStatusPreserved':True,'originalWritten':False,'frozenProductionFilesUnchanged':len(frozen['files']),'daemonPreserved':True,'inventory':current,'counts':{k:len(v) for k,v in current.items()},'priorInventoryUnchanged':True,'fourPortsClosed':True,'ownedThreeContainersTwoVolumesOneNetworkAbsent':True,'privateCredentialDirectoryAbsent':True,'backendConfigurationAbsent':True,'privateJournalAndClaimPreserved':True,'databaseContentsRead':False,'privateContentsRead':False,'cleanupAttempted':False,'screenshots':screens,'childClosed':True,'childExitCode':0,'outerResultHashBound':True,'wholeA135Accepted':False}
with open(E/'INDEPENDENT-POSTFLIGHT.json','x') as f:json.dump(x,f,ensure_ascii=False,indent=2);f.write('\n')
print(json.dumps({k:x[k] for k in ['sourceFilesVerified','frozenProductionFilesUnchanged','counts','fourPortsClosed','privateCredentialDirectoryAbsent','childClosed','childExitCode']}))

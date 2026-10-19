"""Read-only protection and closure proof; never performs cleanup or reads secrets."""
import datetime,hashlib,importlib.util,json,os,pathlib,stat,subprocess
ROOT=pathlib.Path(__file__).resolve().parents[1]
OUT=pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-real-a105-20261019-0945')
RUN='1faf049c385b40108a643647e7a562a1'
OWNER='a224-a105-'+RUN
RUN_DIR=pathlib.Path('/private/tmp')/OWNER
E=OUT/'evidence'

def metadata(p):
    if not os.path.lexists(p):return {'path':str(p),'exists':False}
    s=p.lstat()
    return {'path':str(p),'exists':True,'regularFile':stat.S_ISREG(s.st_mode),'directory':stat.S_ISDIR(s.st_mode),'symlink':stat.S_ISLNK(s.st_mode),'uid':s.st_uid,'mode':oct(stat.S_IMODE(s.st_mode)),'bytes':s.st_size}

def main():
    assert len(os.sys.argv)==1
    spec=importlib.util.spec_from_file_location('a105_readonly_preflight',ROOT/'preflight.py')
    p=importlib.util.module_from_spec(spec);spec.loader.exec_module(p)
    assert p.sha(p.DOCKER)=='7c1371ad997710754e73b97ba7f57c25fd4299eb7a75a8d2e668899cf225b9c0'
    frozen=json.loads((OUT/'SOURCE-FREEZE.json').read_text());assert frozen['runId']==RUN
    for pin in frozen['files']:assert p.sha(pin['path'])==pin['sha256']
    original=json.loads(p.MANIFEST.read_text())
    for pin in original['worktreeFiles']:
        f=pathlib.Path(original['source'])/pin['relative']
        assert not f.is_symlink() and f.is_file() and f.stat().st_size==pin['bytes'] and p.sha(f)==pin['sha256']
    assert p.cmd(['/usr/bin/git','rev-parse','HEAD'],original['source']).strip()==original['sourceHead']
    assert p.cmd(['/usr/bin/git','status','--short'],original['source'])==original['originalStatus']
    assert p.docker(['info','--format','{{.ID}}']).strip()==p.DAEMON
    inventory={'containers':sorted(p.docker(['ps','-a','--no-trunc','--format','{{.ID}} {{.Names}} {{.State}}']).splitlines()),'volumes':sorted(p.docker(['volume','ls','-q']).splitlines()),'networks':sorted(p.docker(['network','ls','--no-trunc','--format','{{.ID}} {{.Name}}']).splitlines())}
    baseline=json.loads((E/'READONLY-PREFLIGHT.json').read_text())['inventory']
    missing={k:sorted(set(baseline[k])-set(inventory[k])) for k in inventory}
    added={k:sorted(set(inventory[k])-set(baseline[k])) for k in inventory}
    assert not any(missing.values()),'A105_PREVIOUS_RESOURCE_CHANGED'
    assert all(OWNER+'-' in row for rows in added.values() for row in rows),'A105_UNRELATED_RESOURCE_CHANGE'
    ports=[]
    for port in [54275,63275,18275,15275]:
        r=subprocess.run(['/usr/sbin/lsof','-nP',f'-iTCP:{port}','-sTCP:LISTEN','-Fp'],capture_output=True,timeout=10)
        assert r.returncode in [0,1] and not r.stderr
        ports.append({'port':port,'closed':r.returncode==1 and not r.stdout})
    result_path=E/'A105-EXECUTION-RESULT.json'
    result=json.loads(result_path.read_text());outer=json.loads((E/'A105-OUTER-EXECUTION.json').read_text())
    assert result['runId']==outer['runId']==RUN and outer['executionResult']['sha256']==p.sha(result_path)
    assert outer['childClosed'],'A105_POSTFLIGHT_REQUIRES_CHILD_CLOSED'
    credentials=pathlib.Path(str(RUN_DIR)+'-credentials')
    private=[metadata(x) for x in [credentials,credentials/'login-credentials.json',credentials/'database.password',RUN_DIR/'private/a105-initial-hash.json',RUN_DIR/'a105/backend.properties']]
    audit=[metadata(x) for x in [RUN_DIR/'journal',RUN_DIR/'private',pathlib.Path(str(RUN_DIR)+'-approval'),pathlib.Path(str(RUN_DIR)+'-approval/claim.json')]]
    passed=result['status']=='A105_PASS' and result['retainData'] is False
    if passed:
        assert outer['childExitCode']==0 and not outer['watchdogTimedOut'] and not outer['outerCancelled'] and not outer['waitError']
        assert not any(added.values()) and all(x['closed'] for x in ports)
        assert not any(x['exists'] for x in private)
        assert all(x['exists'] and not x['symlink'] and x['uid']==os.getuid() for x in audit)
    assert p.docker(['info','--format','{{.ID}}']).strip()==p.DAEMON
    proof={'createdAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'runId':RUN,'sourceFilesVerified':len(original['worktreeFiles']),'originalHeadPreserved':True,'originalStatusPreserved':True,'originalWritten':False,'frozenProductionFilesUnchanged':len(frozen['files']),'daemonPreserved':True,'inventory':inventory,'counts':{k:len(v) for k,v in inventory.items()},'oldResourcesPreserved':True,'remainingNewOwnedResources':added,'priorInventoryUnchanged':not any(added.values()),'ports':ports,'privateFileMetadata':private,'retainedAuditMetadata':audit,'childClosed':True,'childExitCode':outer['childExitCode'],'outerResultHashBound':True,'candidatePass':passed,'wholeOrdinalAccepted':False,'databaseContentsRead':False,'privateContentsRead':False,'cleanupAttempted':False}
    with (E/'INDEPENDENT-POSTFLIGHT.json').open('x') as f:json.dump(proof,f,ensure_ascii=False,indent=2);f.write('\n')
    print(json.dumps({k:proof[k] for k in ['sourceFilesVerified','frozenProductionFilesUnchanged','counts','oldResourcesPreserved','priorInventoryUnchanged','candidatePass','childClosed']}))

if __name__=='__main__':main()

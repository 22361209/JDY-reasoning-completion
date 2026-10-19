"""One affected-only public closure read. No imports of production or native IO."""
import hashlib,json,os,pathlib,stat,time
E=pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-java-fresh-20261019-1221/evidence')
T=pathlib.Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/tools/a224-a119-java-fresh')
def write(path,value):
    fd=os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
    with os.fdopen(fd,'w') as f:json.dump(value,f,indent=2);f.write('\n');f.flush();os.fsync(f.fileno())
    fd=os.open(path.parent,os.O_RDONLY|os.O_DIRECTORY)
    try:os.fsync(fd)
    finally:os.close(fd)
def main():
    start=time.monotonic()
    old=json.loads((E/'final-preflight-closure-scan.raw.json').read_text())
    closure=json.loads((T/'inputs/CLOSURE.json').read_text())
    known={r['path']:r for k in ['backend','repository','toolFiles'] for r in closure[k]}
    changed={r['path'] for r in old['metadataDrift']};mismatch={r['path'] for r in old['pinMismatch']}
    targets=sorted(mismatch)
    assert len(targets)==2
    assert set(targets)<=set(known) and old['checked']==2217
    fields=['st_dev','st_ino','st_mode','st_uid','st_gid','st_nlink','st_size','st_mtime_ns','st_ctime_ns','st_flags','st_blocks']
    snapshot=lambda s:{k:getattr(s,k) for k in fields}
    results=[]
    for name in targets:
        began=time.monotonic();p=pathlib.Path(name);r=known[name]
        assert str(p.resolve(strict=True))==r['realpath']==name and not p.is_symlink()
        before=p.lstat();assert stat.S_ISREG(before.st_mode)
        h=hashlib.sha256();count=0
        with os.fdopen(os.open(p,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK),'rb') as f:
            opened=os.fstat(f.fileno())
            for block in iter(lambda:f.read(1048576),b''):
                count+=len(block);h.update(block)
            ended=os.fstat(f.fileno())
        after=p.lstat()
        states=[snapshot(x) for x in (before,opened,ended,after)]
        stable=all(x==states[0] for x in states)
        matches=h.hexdigest()==r['sha256'] and count==r['bytes']==before.st_size
        results.append({'path':name,'realpath':name,'expectedSha256':r['sha256'],'actualSha256':h.hexdigest(),
            'expectedBytes':r['bytes'],'actualReadBytes':count,'states':states,
            'metadataStable':stable,'hashAndLengthMatch':matches,'passed':stable and matches,'elapsedSeconds':time.monotonic()-began})
    result={'kind':'INDEPENDENT_TWO_PUBLIC_JAR_STABLE_READ_AFTER_DOWNLOAD_REQUEST','originalClosureFiles':2217,
        'firstMetadataChanges':len(changed),'firstHashMismatches':len(mismatch),'targetCount':len(targets),
        'unchangedFilesNotReread':2217-len(targets),'results':results,
        'passed':all(r['passed'] for r in results),'failedPaths':[r['path'] for r in results if not r['passed']],
        'elapsedSeconds':time.monotonic()-start,'productionEdits':0,'privateReads':0,'nativeCommands':0,'testsRun':0}
    write(E/'DEPENDENCY-INDEPENDENT-TWO-POINT-VERIFY.json',result)
    print(json.dumps({k:v for k,v in result.items() if k!='results'}))
if __name__=='__main__':main()

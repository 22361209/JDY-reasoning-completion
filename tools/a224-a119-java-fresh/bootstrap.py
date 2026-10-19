"""Isolated Python bootstrap; only frozen package modules enter sys.path."""
import hashlib,importlib.util,json,os,pathlib,stat,sys
ROOT=pathlib.Path(__file__).resolve().parent
OUT=pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-java-fresh-20261019-1221')
RUN='1e70b110ef0647d08584a0a24a46facd'
def main():
    freeze=json.loads((OUT/'SOURCE-FREEZE.json').read_text())
    assert freeze['runId']==RUN and freeze['packageRoot']==str(ROOT)
    for row in freeze['files']:
        p=pathlib.Path(row['path']);before=p.lstat()
        assert p.is_relative_to(ROOT) and str(p.resolve())==row['realpath']==str(p) and stat.S_ISREG(before.st_mode)
        with os.fdopen(os.open(p,os.O_RDONLY|os.O_NOFOLLOW),'rb') as f:
            assert hashlib.sha256(f.read()).hexdigest()==row['sha256']
        after=p.lstat()
        assert all(getattr(before,k)==getattr(after,k) for k in ['st_dev','st_ino','st_size','st_mtime_ns','st_ctime_ns'])
    assert len(sys.argv)==4 and sys.argv[1]=='--execute-approved-once'
    assert sys.argv[2:]==[str(OUT/'evidence/JAVA-PLAN.json'),str(OUT/'evidence/JAVA-APPROVAL.json')]
    sys.dont_write_bytecode=True
    sys.path.insert(0,str(ROOT/'scripts'))
    spec=importlib.util.spec_from_file_location('a119_fresh_main',ROOT/'scripts/java106-fresh.py')
    module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
    return module.cli(sys.argv[1:])
if __name__=='__main__':raise SystemExit(main())

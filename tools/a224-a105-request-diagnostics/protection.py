"""Read-only original-worktree and retained-inventory comparison; no private reads."""
from pathlib import Path
import hashlib,json,subprocess
MANIFEST=Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-document-adapter-corrections-20261018-1333/SOURCE-MANIFEST.json')
BASELINE=Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-real-a105-20261019-0945/evidence/INDEPENDENT-POSTFLIGHT.json')
DOCKER='/opt/homebrew/Cellar/docker/29.6.0/bin/docker'
SOCKET='unix:///Users/linzhenyue/.docker/run/docker.sock'
DAEMON='1bce7378-0b88-44f3-b830-75868814963a'
def sha(p):
    h=hashlib.sha256()
    with open(p,'rb') as f:
        for b in iter(lambda:f.read(1048576),b''):h.update(b)
    return h.hexdigest()
def command(args,cwd=None):
    p=subprocess.run(args,cwd=cwd,capture_output=True,timeout=20)
    assert p.returncode==0 and not p.stderr
    return p.stdout.decode()
def check_protection():
    assert sha(DOCKER)=='7c1371ad997710754e73b97ba7f57c25fd4299eb7a75a8d2e668899cf225b9c0'
    source=json.loads(MANIFEST.read_text())
    for pin in source['worktreeFiles']:
        p=Path(source['source'])/pin['relative']
        assert p.is_file() and not p.is_symlink() and p.stat().st_size==pin['bytes'] and sha(p)==pin['sha256']
    assert command(['/usr/bin/git','rev-parse','HEAD'],source['source']).strip()==source['sourceHead']
    assert command(['/usr/bin/git','status','--short'],source['source'])==source['originalStatus']
    docker=lambda args:command([DOCKER,'--host',SOCKET,*args])
    assert docker(['info','--format','{{.ID}}']).strip()==DAEMON
    inventory={'containers':sorted(docker(['ps','-a','--no-trunc','--format','{{.ID}} {{.Names}} {{.State}}']).splitlines()),'volumes':sorted(docker(['volume','ls','-q']).splitlines()),'networks':sorted(docker(['network','ls','--no-trunc','--format','{{.ID}} {{.Name}}']).splitlines())}
    assert inventory==json.loads(BASELINE.read_text())['inventory']
    return {'originalFilesVerified':len(source['worktreeFiles']),'originalHeadAndStatusUnchanged':True,'retainedInventoryUnchanged':True,'counts':{k:len(v) for k,v in inventory.items()},'databaseRedisContentsRead':False,'privateContentsRead':False,'resourceMutation':False}

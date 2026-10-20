"""Fixed existing process supervisor; one synthetic sample with a real180s outer bound."""
from pathlib import Path
import hashlib,importlib.util,json,os,signal,sys
OLD=Path('/private/tmp/a224-a220-low-r-launch.py')
assert hashlib.sha256(OLD.read_bytes()).hexdigest()=='d2a419da2263ea0d2282967d7083a44eee0ef9b04e9766ad1c7f73dcc5b570e8'
s=importlib.util.spec_from_file_location('existing_process_supervisor',OLD);m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
F=Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a220-atomic-visibility-20261020-2115')
P=Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/tools/a224-a119-java-config-recovery/next-a220-atomic-visibility-r5');m.PACKAGE=P
PY=Path('/Users/linzhenyue/.local/share/uv/python/cpython-3.11.15-macos-aarch64-none/bin/python3.11')
def check():
 assert sys.flags.isolated and sys.flags.dont_write_bytecode and sys.flags.no_site
 assert m.pin(PY)['sha256']=='68100c5188b837802c7ae52398389d121b1c063ed244dec11649775b539c3a30'
 r=json.loads((F/'evidence/SOURCE-REVIEW.json').read_text())
 assert r['actualRunApproved'] is True and r['openP1']==r['openP2']==0
 assert r['launchPin']==m.pin(Path(__file__)) and r['sourcePin']==m.pin(P/'atomic-visibility.py') and r['taskPin']==m.pin(F/'TASK.json') and r['baselinePin']==m.pin(F/'evidence/BASELINE.json') and r['operationMaximumSeconds']==180
def main():
 os.umask(0o077);check();out=F/'actual';out.mkdir(mode=0o700)
 def cancel(_n,_f):
  m.CANCELLED=True
  raise m.old.Refused()
 prior={n:signal.signal(n,cancel) for n in (signal.SIGINT,signal.SIGTERM,signal.SIGHUP)}
 try:life=m.run_process([str(PY),'-I','-B','-S',str(P/'atomic-visibility.py'),'run'],m.old.environment(),out,180,check)
 finally:
  for n,h in prior.items():signal.signal(n,h)
 m.put(F/'evidence/PROCESS-CLOSURE.json',life)
 print(json.dumps({'task':'A224_A220_ATOMIC_VISIBILITY_MINIMUM','lifecycle':life,'finiteResultPresent':(F/'evidence/RESULT.json').exists(),'rawStdoutOrStderrExported':False}))
if __name__=='__main__':main()

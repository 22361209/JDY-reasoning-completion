import ast,os,pathlib,signal,subprocess,types,unittest
from unittest.mock import patch
SOURCE=pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-config-recovery-20261019-0349/execute-once.py')
# Execute only these pure dependency-injected definitions. main/import-time IO never executes.
names={'node_environment','DirectChildCancellation','run_node_once'}
tree=ast.parse(SOURCE.read_text());selected=[n for n in tree.body if isinstance(n,(ast.FunctionDef,ast.ClassDef)) and n.name in names]
namespace={'signal':signal,'subprocess':subprocess}
exec(compile(ast.Module(body=selected,type_ignores=[]),str(SOURCE),'exec'),namespace)
Relay=namespace['DirectChildCancellation'];run=namespace['run_node_once'];environment=namespace['node_environment']
class Child:
 def __init__(self):self.pid=12345;self.returncode=None;self.signals=[];self.waits=0
 def poll(self):return self.returncode
 def send_signal(self,n):self.signals.append(n)
 def wait(self):self.waits+=1;self.returncode=-self.signals[-1] if self.signals else 0;return self.returncode
class Contracts(unittest.TestCase):
 def test_minimal_environment_drops_all_inherited_preloads(self):
  calls=[];child=Child();relay=Relay(lambda e:None)
  def popen(*args,**kwargs):calls.append(kwargs);return child
  with patch.dict(os.environ,{'NODE_OPTIONS':'--require=FAKE_SECRET','NODE_PATH':'FAKE_PATH','LD_PRELOAD':'FAKE_LIB','DYLD_INSERT_LIBRARIES':'FAKE_DYLD'},clear=False):
   result,terminal=run(['pinned-node'],'.',None,None,{'toolPath':'/frozen/bin:/usr/bin'},relay,lambda p:None,popen)
  self.assertIs(result,child);self.assertEqual(calls[0]['env'],{'PATH':'/frozen/bin:/usr/bin','HOME':'/Users/linzhenyue','LANG':'C.UTF-8','TMPDIR':'/private/tmp'})
  self.assertTrue(calls[0]['start_new_session']);self.assertTrue(terminal['childWaitCompleted']);self.assertEqual(child.waits,1)
 def test_early_signal_is_recorded_and_no_child_spawned(self):
  records=[];relay=Relay(records.append);relay.receive(signal.SIGHUP)
  def forbidden(*a,**k):self.fail('early cancellation must not spawn')
  child,terminal=run([],'.',None,None,{'toolPath':'/frozen/bin'},relay,lambda p:None,forbidden)
  self.assertIsNone(child);self.assertIsNone(terminal);self.assertEqual(records[0]['signal'],'SIGHUP');self.assertTrue(records[0]['beforeChild'])
 def test_signal_during_spawn_is_forwarded_to_exact_direct_child_and_waited(self):
  records=[];relay=Relay(records.append);child=Child();order=[]
  def popen(*a,**k):relay.receive(signal.SIGINT);order.append('spawn');return child
  def started(p):self.assertEqual(p.signals,[signal.SIGINT]);order.append('start-record');relay.receive(signal.SIGTERM)
  result,terminal=run([],'.',None,None,{'toolPath':'/frozen/bin'},relay,started,popen)
  self.assertIs(result,child);self.assertEqual(child.signals,[signal.SIGINT,signal.SIGTERM]);self.assertEqual(child.waits,1);self.assertEqual(terminal['exitCode'],-signal.SIGTERM)
  self.assertTrue(all(e['forwarded'] for e in relay.public()['signals']));self.assertEqual(order,['spawn','start-record'])
  relay.receive(signal.SIGHUP);self.assertEqual(child.signals,[signal.SIGINT,signal.SIGTERM]);self.assertFalse(relay.public()['signals'][-1]['forwarded'])
 def test_signal_record_failure_still_forwards_and_start_record_failure_still_waits(self):
  def failed(_):raise OSError('fake disk refusal')
  relay=Relay(failed);child=Child()
  result,terminal=run([],'.',None,None,{'toolPath':'/frozen/bin'},relay,failed,lambda *a,**k:child)
  self.assertIs(result,child);self.assertEqual(child.signals,[signal.SIGTERM]);self.assertEqual(child.waits,1);self.assertFalse(terminal['startReceiptComplete']);self.assertFalse(relay.public()['signalReceiptsComplete'])
 def test_handlers_cover_three_signals_restore_and_final_receipt_follows_wait(self):
  calls=[];relay=Relay(lambda e:None)
  with patch.object(signal,'signal',side_effect=lambda n,h:calls.append((n,h)) or 'old-handler'):
   relay.install();relay.restore()
  self.assertEqual([n for n,h in calls[:3]],[signal.SIGINT,signal.SIGTERM,signal.SIGHUP]);self.assertTrue(all(h=='old-handler' for n,h in calls[3:]))
  main=next(n for n in tree.body if isinstance(n,ast.FunctionDef) and n.name=='main')
  calls_in_main=[n for n in ast.walk(main) if isinstance(n,ast.Call) and isinstance(n.func,ast.Name)];run_call=next(n for n in calls_in_main if n.func.id=='run_node_once');receipt=next(n for n in calls_in_main if n.func.id=='write_once' and any(isinstance(c,ast.Constant) and c.value=='evidence/actual-execution.json' for c in ast.walk(n)));self.assertLess(run_call.lineno,receipt.lineno)
  self.assertNotIn('os.environ',ast.unparse(tree));self.assertNotIn('killpg',ast.unparse(tree));self.assertEqual(sum(isinstance(n,ast.Call) and isinstance(n.func,ast.Name) and n.func.id=='popen' for n in ast.walk(tree)),1)
if __name__=='__main__':unittest.main(verbosity=2)

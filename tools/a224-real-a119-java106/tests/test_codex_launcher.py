"""Focused Codex admission and launch-seal contracts; no native resources."""
import contextlib, copy, importlib.util, json, os, pathlib, tempfile, unittest
from unittest.mock import patch
ROOT=pathlib.Path(__file__).resolve().parents[1]
import sys
sys.path.insert(0,str(ROOT/'scripts'))
spec=importlib.util.spec_from_file_location('java106codex',ROOT/'scripts/java106-human.py')
M=importlib.util.module_from_spec(spec);spec.loader.exec_module(M)
class Contracts(unittest.TestCase):
 def setUp(self):
  self.tmp=tempfile.TemporaryDirectory(prefix='java106-contract-',dir='/private/tmp');self.base=pathlib.Path(self.tmp.name);self.owned=self.base/'owned';self.change=patch.object(M,'OWNED',self.owned);self.change.start()
 def tearDown(self):self.change.stop();self.tmp.cleanup()
 def admission(self,change=None,proposal_change=None):
  p=M.proposal()
  if proposal_change:proposal_change(p)
  pp=self.base/'proposal.json';pp.write_text(json.dumps(p))
  a={'status':'APPROVED','task':'A119_JAVA','runId':M.RUN_ID,'approvalId':'SYNTHETIC_CONTRACT_ONLY','proposalSha256':M.pin(pp)['sha256'],'budget':p['budget'],'oneRun':True,'formalWrites':False,'executionMode':'ACTUAL_CODEX_ORIGINAL_JAVA','operator':'codex','humanReadyClaim':False,**{k:True for k in M.AUTH_FLAGS}}
  if change:change(a)
  ap=self.base/'approval.json';ap.write_text(json.dumps(a));return pp,ap
 def test_codex_non_tty_accepted_with_exact_three_exceptions(self):
  pp,ap=self.admission()
  with patch.object(M,'verify_source_inputs') as verify,patch.object(M.sys.stdin,'isatty',side_effect=AssertionError('TTY_MUST_NOT_BE_QUERIED')):
   p,a,*_=M.admit(pp,ap);verify.assert_called_once();self.assertEqual(p['operator'],'codex');self.assertFalse(a['humanReadyClaim'])
  self.assertFalse(self.owned.exists());self.assertFalse(pathlib.Path(str(self.owned)+'-approval').exists())
 def test_each_original_fixture_exception_remains_required(self):
  for flag in M.AUTH_FLAGS:
   with self.subTest(flag=flag):
    pp,ap=self.admission(lambda a:a.update({flag:False}))
    with patch.object(M,'verify_source_inputs') as verify,self.assertRaises(RuntimeError):M.admit(pp,ap)
    verify.assert_not_called()
 def test_old_human_mode_cannot_admit(self):
  pp,ap=self.admission(lambda a:a.update(executionMode='FUTURE_HUMAN_ONLY'))
  with patch.object(M,'verify_source_inputs') as verify,self.assertRaises(RuntimeError):M.admit(pp,ap)
  verify.assert_not_called()
 def test_fabricated_human_ready_claim_cannot_admit(self):
  pp,ap=self.admission(lambda a:a.update(humanReadyClaim=True))
  with patch.object(M,'verify_source_inputs') as verify,self.assertRaises(RuntimeError):M.admit(pp,ap)
  verify.assert_not_called()
 def test_wrong_operator_cannot_admit(self):
  pp,ap=self.admission(lambda a:a.update(operator='human'))
  with patch.object(M,'verify_source_inputs') as verify,self.assertRaises(RuntimeError):M.admit(pp,ap)
  verify.assert_not_called()
 def test_mismatched_proposal_or_budget_cannot_admit(self):
  for change in [lambda a:a.update(proposalSha256='0'*64),lambda a:a['budget'].update(mavenProcesses=2),lambda a:a.update(oneRun=False)]:
   with self.subTest(change=change):
    pp,ap=self.admission(change)
    with patch.object(M,'verify_source_inputs') as verify,self.assertRaises(RuntimeError):M.admit(pp,ap)
    verify.assert_not_called()
 def test_old_execution_proposal_rejected_even_if_approval_matches(self):
  pp,ap=self.admission(proposal_change=lambda p:p.update(executionMode='FUTURE_HUMAN_ONLY'))
  with patch.object(M,'verify_source_inputs') as verify,self.assertRaises(RuntimeError):M.admit(pp,ap)
  verify.assert_not_called()
 def test_claim_and_private_directory_are_one_use(self):
  pp,ap=self.admission()
  for occupied in [self.owned,pathlib.Path(str(self.owned)+'-approval')]:
   occupied.mkdir()
   try:
    with patch.object(M,'verify_source_inputs'),self.assertRaises(RuntimeError):M.admit(pp,ap)
   finally:occupied.rmdir()
 def test_environment_does_not_inherit_java_maven_or_user_options(self):
  private={'JDY_DB_URL':'jdbc:postgresql://127.0.0.1:54278/a119_owned','JDY_DB_USERNAME':'isolatedrole','JDY_DB_PASSWORD':'SYNTHETIC_SECRET','JDY_REDIS_HOST':'127.0.0.1','JDY_REDIS_PORT':'63278'}
  poisoned={k:'POISON' for k in ['MAVEN_ARGS','MAVEN_CONFIG','JAVA_TOOL_OPTIONS','JDK_JAVA_OPTIONS','_JAVA_OPTIONS','HOME','MAVEN_OPTS','PATH']}
  with patch.dict(os.environ,poisoned):env=M.maven_environment(private)
  for k in ['MAVEN_ARGS','MAVEN_CONFIG','JAVA_TOOL_OPTIONS','JDK_JAVA_OPTIONS','_JAVA_OPTIONS']:self.assertNotIn(k,env)
  self.assertNotIn('POISON',str(env));self.assertEqual(env['MAVEN_SKIP_RC'],'true');self.assertEqual(env['MAVEN_BASEDIR'],str(self.owned/'backend'))
  self.assertEqual(env['JDY_DB_PASSWORD'],'SYNTHETIC_SECRET');self.assertEqual(private['JDY_DB_PASSWORD'],'SYNTHETIC_SECRET')
 def test_original_class_selection_and_nonretry_fork_budget_preserved(self):
  methods=json.loads((ROOT/'inputs/ORIGINAL-SOURCES.json').read_text())['methods'];args=M.maven_args(methods)
  self.assertEqual(len(methods),8);self.assertEqual(sum(map(len,methods.values())),34)
  self.assertEqual(next(x for x in args if x.startswith('-Dtest=')),'-Dtest='+','.join(methods))
  for a in ['-o','-B','-ntp','-DforkCount=1','-DreuseForks=true','-Dsurefire.rerunFailingTestsCount=0','-DfailIfNoTests=true','-Djunit.jupiter.execution.parallel.enabled=false']:self.assertIn(a,args)
  self.assertEqual(args[-1],'test');self.assertFalse(any('skipTests' in x for x in args))
 def sealed_fixture(self):
  self.owned.mkdir(mode=0o700)
  source=self.base/'source';source.mkdir(mode=0o700)
  files={'backend/pom.xml':'<project/>','backend/.mvn/wrapper/maven-wrapper.properties':'distributionUrl=synthetic','repository/artifact.jar':'synthetic jar','runtime.properties':'synthetic runtime'}
  for rel,contents in files.items():
   f=source/rel;f.parent.mkdir(parents=True,exist_ok=True,mode=0o700);f.write_text(contents);f.chmod(0o600)
  closure={}
  private={}
  for key in ['backend','repository']:
   dest=self.owned/key;dest.mkdir(mode=0o700);closure[key+'Root']=str(source/key);closure[key]=[M.pin(p) for p in (source/key).rglob('*') if p.is_file()];private.update(M.copy_pinned(closure[key],source/key,dest))
  closure['runtimeTemplate']=M.pin(source/'runtime.properties')
  for name,contents in [('settings.xml',M.SETTINGS),('a119-runtime.properties','synthetic runtime')]:
   M.write_new(self.owned/name,contents);private[str(self.owned/name)]=M.file_identity(self.owned/name)
  for directory in self.owned.rglob('*'):
   if directory.is_dir():directory.chmod(0o700)
  return closure,private
 def test_private_seal_allows_exact_wrapper_only_copies(self):
  closure,private=self.sealed_fixture()
  with patch.object(M,'verify_source_inputs') as verify:M.verify_launch_inputs({},closure,{},private)
  verify.assert_called_once()
 def test_modified_private_artifact_is_rejected(self):
  closure,private=self.sealed_fixture();(self.owned/'repository/artifact.jar').write_text('tampered jar!')
  with patch.object(M,'verify_source_inputs'),self.assertRaises(RuntimeError):M.verify_launch_inputs({},closure,{},private)
 def test_replaced_inode_with_identical_bytes_is_rejected(self):
  closure,private=self.sealed_fixture();p=self.owned/'backend/pom.xml';data=p.read_text();p.rename(p.with_suffix('.saved'));M.write_new(p,data);p.with_suffix('.saved').unlink()
  with patch.object(M,'verify_source_inputs'),self.assertRaises(RuntimeError):M.verify_launch_inputs({},closure,{},private)
 def test_extra_maven_config_is_rejected(self):
  closure,private=self.sealed_fixture();M.write_new(self.owned/'backend/.mvn/jvm.config','-Dsynthetic=changed')
  with patch.object(M,'verify_source_inputs'),self.assertRaises(RuntimeError):M.verify_launch_inputs({},closure,{},private)
 def test_private_settings_drift_is_rejected(self):
  closure,private=self.sealed_fixture();(self.owned/'settings.xml').write_text('<settings/>')
  with patch.object(M,'verify_source_inputs'),self.assertRaises(RuntimeError):M.verify_launch_inputs({},closure,{},private)
 def test_symlink_in_private_tree_is_rejected(self):
  closure,private=self.sealed_fixture();p=self.owned/'repository/artifact.jar';p.unlink();p.symlink_to(self.base/'source/repository/artifact.jar')
  with patch.object(M,'verify_source_inputs'),self.assertRaises(RuntimeError):M.verify_launch_inputs({},closure,{},private)
 def test_source_drift_at_last_gate_never_spawns_or_signals(self):
  self.owned.mkdir(mode=0o700);methods={'synthetic':['only']};p={'budget':{'mavenWallSeconds':1800}}
  private={'JDY_DB_URL':'jdbc:postgresql://127.0.0.1:54278/a119_owned','JDY_DB_USERNAME':'isolatedrole','JDY_DB_PASSWORD':'SYNTHETIC_SECRET','JDY_REDIS_HOST':'127.0.0.1','JDY_REDIS_PORT':'63278'}
  with patch.object(M,'verify_launch_inputs',side_effect=RuntimeError('INPUT_PIN_DRIFT')) as verify,patch.object(M.subprocess,'Popen') as launch,patch.object(M.os,'killpg') as kill,self.assertRaisesRegex(RuntimeError,'CHILD_NOT_STARTED_RETAIN'):M.run_maven(methods,private,1800,p,{}, {'methods':methods},{})
  verify.assert_called_once();launch.assert_not_called();kill.assert_not_called();self.assertFalse((self.owned/'exit.json').exists())
if __name__=='__main__':unittest.main(verbosity=2)

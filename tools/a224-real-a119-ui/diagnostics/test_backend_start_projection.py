import importlib.util,pathlib,unittest,json
spec=importlib.util.spec_from_file_location('projection',pathlib.Path(__file__).with_name('backend-start-projection.py'));m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
class Contracts(unittest.TestCase):
 def test_known_patterns_and_sqlstate(self):
  p=m.project(b'Application run failed\norg.postgresql.util.PSQLException\nSQL State : 28P01');self.assertEqual(p['matches']['SPRING_STARTUP_FAILED'],1);self.assertEqual(p['sqlStates'],['28P01'])
 def test_secret_unknown_and_arbitrary_state_not_exported(self):
  p=m.project(b'CANARY_PASSWORD_SECRET arbitrary error USER_CUSTOM_EXCEPTION SQL State : ABCDE');self.assertNotIn('CANARY',json.dumps(p));self.assertNotIn('USER_CUSTOM',json.dumps(p));self.assertEqual(p['sqlStates'],[]);self.assertTrue(all(v==0 for v in p['matches'].values()))
 def test_size_type_limit(self):
  with self.assertRaises(AssertionError):m.project('private text')
  with self.assertRaises(AssertionError):m.project(b'x'*(4*1024*1024+1))
 def test_exact_identity_required_without_start_or_probe(self):
  calls=[]
  def cmd(args):
   calls.append(args);return m.DAEMON.encode() if args[0]=='info' else json.dumps({'id':'foreign'}).encode()
  old=m.command;m.command=cmd
  try:
   with self.assertRaises(AssertionError):m.observed()
  finally:m.command=old
  self.assertEqual([a[0] for a in calls],['info','inspect'])
if __name__=='__main__':unittest.main()

import importlib.util,pathlib,unittest,json
p=pathlib.Path(__file__).with_name('backend-property-projection.py');spec=importlib.util.spec_from_file_location('property_projection',p);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
class Contracts(unittest.TestCase):
 def test_exact_fixed_literals(self):
  r=m.classify('PasswordResetRequestProperties redisConnectTimeout 必须大于 0'.encode());self.assertEqual(r,{'PASSWORD_RESET_PROPERTIES':1,'REDIS_CONNECT_TIMEOUT_NONPOSITIVE':1})
 def test_unknown_private_text_never_exported(self):
  r=m.classify(b'CANARY_PASSWORD_SECRET arbitrary redisConnectTimeout error');self.assertEqual(sum(r.values()),0);self.assertNotIn('CANARY',json.dumps(r))
 def test_input_bounds(self):
  with self.assertRaises(AssertionError):m.classify('private')
  with self.assertRaises(AssertionError):m.classify(b'x'*(4*1024*1024+1))
if __name__=='__main__':unittest.main()

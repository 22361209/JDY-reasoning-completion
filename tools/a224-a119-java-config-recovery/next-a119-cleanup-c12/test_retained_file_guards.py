import importlib.util,json,os,pathlib,tempfile,unittest
from unittest.mock import patch

spec=importlib.util.spec_from_file_location('fixed_cleanup',pathlib.Path(__file__).with_name('close-retained-files.py'))
c=importlib.util.module_from_spec(spec);spec.loader.exec_module(c)

class RetainedFileGuards(unittest.TestCase):
 def test_apfs_own_unlink_decrements_only_its_parent_link_count(self):
  with tempfile.TemporaryDirectory(prefix='a119-apfs-unit-') as d:
   p=pathlib.Path(d)/'owned';p.write_bytes(b'synthetic');before=c.signature(pathlib.Path(d).stat());p.unlink();after=c.signature(pathlib.Path(d).stat())
   self.assertEqual(after['st_nlink'],before['st_nlink']-1)
   self.assertTrue(c.parent_identity_after_unlink(before,after,True))
   self.assertFalse(c.parent_identity_after_unlink(before,after,False))
   wrong=dict(after);wrong['st_ino']+=1;self.assertFalse(c.parent_identity_after_unlink(before,wrong,True))
 def test_review_refuses_non_boolean_acceptance_before_any_claim(self):
  for source,identity in [(False,True),('false',True),('true',True),(True,'false'),(True,1)]:
   review={'sourceAccepted':source,'fileIdentityAdmissionAccepted':identity}
   with self.subTest(source=source,identity=identity),patch.object(c,'read',side_effect=[{},review]):
    with self.assertRaisesRegex(c.Refused,'INDEPENDENT_ADMISSION_REQUIRED'):c.execute()
 def credential(self):return {'accountSet':'BLD-TEST','actors':[{'role':'normal','username':'r_a119_normal_'+c.RUN,'initialPassword':'A'*32}]}
 def test_producer_reconstruction_rejects_same_value_different_bytes(self):
  data=self.credential();raw=(json.dumps(data,indent=2)+'\n').encode();self.assertEqual(c.producer_login_bytes(raw),raw)
  reordered={'actors':data['actors'],'accountSet':'BLD-TEST'}
  for bad in [(json.dumps(reordered,indent=2)+'\n').encode(),json.dumps(data).encode(),raw+b'\n',raw.replace(b'"accountSet": "BLD-TEST",',b'"accountSet": "BLD-TEST", "accountSet": "BLD-TEST",')]:
   with self.assertRaises(c.Refused):c.producer_login_bytes(bad)
 def test_changed_inode_or_content_is_rejected_before_unlink(self):
  for mutation in ['content','replacement','mode','link']:
   with self.subTest(mutation=mutation),tempfile.TemporaryDirectory(prefix='a119-cas-unit-') as d:
    p=pathlib.Path(d)/'owned';p.write_bytes(b'original synthetic fixture');p.chmod(0o600)
    directory=os.open(d,os.O_RDONLY|os.O_DIRECTORY);fd=os.open(p,os.O_RDONLY|os.O_NOFOLLOW);expected=c.signature(os.fstat(fd))
    try:
     c.verify_delete_identity(fd,directory,'owned',expected)
     if mutation=='content':p.write_bytes(b'changed synthetic fixture')
     elif mutation=='replacement':p.unlink();p.write_bytes(b'original synthetic fixture');p.chmod(0o600)
     elif mutation=='mode':p.chmod(0o400)
     else:os.link(p,pathlib.Path(d)/'other')
     with self.assertRaises(c.Refused):c.verify_delete_identity(fd,directory,'owned',expected)
     self.assertTrue(p.exists())
    finally:os.close(fd);os.close(directory)

if __name__=='__main__':unittest.main()

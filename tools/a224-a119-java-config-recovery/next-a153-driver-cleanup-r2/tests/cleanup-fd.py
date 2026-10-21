"""Synthetic files only: exercise exact cleanup FD-CAS and first-error retention."""
import importlib.util,pathlib,tempfile,os,unittest
from unittest.mock import patch
spec=importlib.util.spec_from_file_location('a153_cleanup_fd_under_test',pathlib.Path(__file__).resolve().parents[1]/'cleanup.py')
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
class FDContract(unittest.TestCase):
 def setUp(self):
  self.temp=tempfile.TemporaryDirectory(prefix='a153-synthetic-fd-');self.root=pathlib.Path(self.temp.name).resolve();os.chmod(self.root,0o700);self.file=self.root/'synthetic.txt'
  fd=os.open(self.file,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600);os.write(fd,b'SYNTHETIC-NOT-A-CREDENTIAL\n');os.close(fd)
  self.pin=m.regular(self.file)[1];self.parent=m.directory(self.root);self.pfd=os.open(self.root,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW);self.errors=[]
 def tearDown(self):os.close(self.pfd);self.temp.cleanup()
 def remove(self):return m.remove_verified_file(self.pin,self.pfd,self.parent,self.errors)
 def test_same_fd_is_open_at_unlink_and_reports_zero_links(self):
  original_open=os.open;original_unlink=os.unlink;held=[];observed=[]
  def opened(*a,**k):
   fd=original_open(*a,**k)
   if a[0]==self.file.name:held.append(fd)
   return fd
  def unlinked(name,**k):
   self.assertEqual(k['dir_fd'],self.pfd);self.assertEqual(os.fstat(held[-1]).st_ino,self.pin['ino']);original_unlink(name,**k);observed.append(os.fstat(held[-1]).st_nlink)
  with patch.object(m.os,'open',opened),patch.object(m.os,'unlink',unlinked):self.assertEqual(self.remove(),str(self.file))
  self.assertEqual(observed,[0]);self.assertFalse(self.file.exists());self.assertEqual(self.errors,[])
 def test_changed_bytes_refused_without_unlink(self):
  self.file.write_bytes(b'SYNTHETIC-CHANGED');self.assertRaisesRegex(RuntimeError,'A153_CLEANUP_FILE_DRIFT',self.remove);self.assertTrue(self.file.exists())
 def test_replaced_inode_refused_without_unlink(self):
  self.file.unlink();fd=os.open(self.file,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600);os.write(fd,b'SYNTHETIC-NOT-A-CREDENTIAL\n');os.close(fd)
  self.assertRaisesRegex(RuntimeError,'A153_CLEANUP_FILE_DRIFT',self.remove);self.assertTrue(self.file.exists())
 def test_extra_hardlink_refused(self):
  os.link(self.file,self.root/'synthetic-link.txt');self.assertRaisesRegex(RuntimeError,'A153_CLEANUP_FILE_DRIFT',self.remove);self.assertTrue(self.file.exists())
 def test_symlink_refused_without_touching_target(self):
  target=self.root/'synthetic-target.txt';target.write_bytes(b'SYNTHETIC-TARGET');self.file.unlink();self.file.symlink_to(target)
  self.assertRaises(OSError,self.remove);self.assertEqual(target.read_bytes(),b'SYNTHETIC-TARGET')
 def test_close_error_is_secondary_and_does_not_replace_primary(self):
  self.file.write_bytes(b'SYNTHETIC-CHANGED');original_close=os.close
  def closed(fd):original_close(fd);raise OSError('synthetic unexported close detail')
  with patch.object(m.os,'close',closed):self.assertRaisesRegex(RuntimeError,'A153_CLEANUP_FILE_DRIFT',self.remove)
  self.assertEqual(self.errors,[{'stage':'PRIVATE_FILE_FD_CLOSE','code':'A153_CLEANUP_FD_CLOSE_FAILED'}]);self.assertTrue(self.file.exists())
 def test_snapshot_guard_refuses_added_file_and_foreign_inode(self):
  bad=dict(self.pin);bad['ino']+=1
  self.assertRaisesRegex(RuntimeError,'A153_CLEANUP_FILE_DRIFT',lambda:m.remove_verified_file(bad,self.pfd,self.parent,self.errors));self.assertTrue(self.file.exists())
if __name__=='__main__':unittest.main()

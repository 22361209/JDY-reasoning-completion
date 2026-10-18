import importlib.util, pathlib, tempfile, unittest, signal, contextlib, io
from unittest.mock import patch
SOURCE = '/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-oid-contract-20261019-0535/execute-catalog-once.py'
spec=importlib.util.spec_from_file_location('catalog_launcher',SOURCE)
module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)

class Child:
    def __init__(self): self.returncode=None;self.signals=[]
    def poll(self): return self.returncode
    def send_signal(self,number): self.signals.append(number)
    def wait(self): self.returncode=0;return 0

class LauncherContract(unittest.TestCase):
    def run_fixture(self,mode):
        calls=[];receipts=[];child=Child()
        def launch(*args,**kwargs):
            calls.append((args,kwargs))
            if mode=='attach_cancel': signal.getsignal(signal.SIGTERM)(signal.SIGTERM,None)
            return child
        def save(path,value):
            receipts.append(value)
            if mode=='publish_cancel': signal.getsignal(signal.SIGTERM)(signal.SIGTERM,None)
        def admit():
            if mode=='reject': raise ValueError('fixture rejection')
            return {'fixture':True}
        with tempfile.TemporaryDirectory(prefix='a119-catalog-launcher-fixture-') as directory:
            with patch.object(module,'O',pathlib.Path(directory)),patch.object(module,'admit',admit),patch.object(module,'write_new',save),patch.object(module.subprocess,'Popen',launch),patch.object(module.sys,'argv',[SOURCE]),contextlib.redirect_stdout(io.StringIO()):
                code=module.main()
        return code,calls,receipts,child
    def test_admission_failure_cannot_launch(self):
        code,calls,receipts,_=self.run_fixture('reject')
        self.assertEqual((code,len(calls),len(receipts)),(1,0,0))
    def test_exact_child_and_minimal_environment(self):
        code,calls,receipts,child=self.run_fixture('success')
        self.assertEqual(code,0);self.assertEqual(len(calls),1)
        args,kwargs=calls[0]
        self.assertEqual(args[0],[module.NODE,module.SOURCE_PATHS[0],'--execute-once'])
        self.assertEqual(set(kwargs['env']),{'PATH','HOME','LANG','LC_ALL','TMPDIR'})
        self.assertFalse(kwargs['start_new_session']);self.assertEqual(kwargs['stdin'],module.subprocess.DEVNULL)
        self.assertTrue(receipts[0]['childWaitCompleted']);self.assertEqual(receipts[0]['actualRuns'],1)
    def test_cancel_in_attach_gap_is_forwarded_and_refused(self):
        code,calls,receipts,child=self.run_fixture('attach_cancel')
        self.assertEqual(code,1);self.assertEqual(child.signals,[signal.SIGTERM])
        self.assertTrue(receipts[0]['cancelled']);self.assertTrue(receipts[0]['childWaitCompleted'])
    def test_cancel_during_receipt_publication_refuses_exit_zero(self):
        code,calls,receipts,child=self.run_fixture('publish_cancel')
        self.assertEqual(code,1);self.assertTrue(receipts[0]['childWaitCompleted'])
        self.assertFalse(receipts[0]['cancelled']) # disk candidate alone cannot establish acceptance

if __name__=='__main__':unittest.main(verbosity=2)

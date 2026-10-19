"""Only new A126 projection/spec seams. No execution admission or child driver."""
import copy
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import unittest

HERE=Path(__file__).resolve().parent
spec=importlib.util.spec_from_file_location('a126_wrapper_under_test',HERE/'launch.py')
launch=importlib.util.module_from_spec(spec);spec.loader.exec_module(launch)

class A126Seams(unittest.TestCase):
    def test_a126_spec_and_vm_dispatch_selector(self):
        value={'schemaVersion':1,'status':'AUTHORIZED_SINGLE_ATTEMPT','task':'A126','runId':'a'*32,'proposalPin':{},'approvalPin':{},'readyPath':'/synthetic/ready.json','outputRoot':'/synthetic/output','sourceFreezePin':{},'preflightReviewPath':'/synthetic/review.json','maximumSeconds':1900}
        self.assertEqual(launch.validate_spec(value),value)
        for change in ({'task':'A220'},{'status':'NOT_AUTHORIZED'},{'maximumSeconds':1901},{'runId':'invalid'}):
            with self.subTest(change=change),self.assertRaises(launch.Refused):launch.validate_spec({**value,**change})
        self.assertEqual(launch.PACKAGE,launch.T/'next-a126/runtime-v3')
        self.assertEqual(launch.arguments(Path('/synthetic/spec.json')),[str(launch.NODE),'--experimental-vm-modules',str(HERE/'bootstrap.mjs'),'--spec','/synthetic/spec.json'])

    def test_new_projection_and_cross_language_finite_contract(self):
        result=subprocess.run([str(launch.NODE),'--experimental-vm-modules',str(HERE/'test_projection.mjs')],env={'HOME':'/Users/linzhenyue','PATH':'/usr/bin:/bin','LANG':'C.UTF-8','TMPDIR':'/private/tmp/'},cwd=HERE,stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=20,check=False)
        self.assertEqual(result.returncode,0,result.stderr.decode())
        self.assertNotIn(b'SYNTHETIC_NEVER_EXPORT_A126',result.stdout)
        data=json.loads(result.stdout);self.assertEqual(data['actualRuns'],0);self.assertEqual(data['privateReads'],0)
        self.assertEqual(launch.finite_result(data['passed'],data['runId']),data['passed'])
        self.assertEqual(launch.finite_result(data['partial'],data['runId']),data['partial'])
        for name,mutate in [
            ('wrong-task',lambda v:v.update(task='A220')),
            ('wrong-ordinal',lambda v:v.update(ordinal=105)),
            ('f021-missing',lambda v:v['scope'].update(f021Excluded=False)),
            ('normal-ui-missing',lambda v:v['authentication'].update(normalUiLogins=None)),
            ('restore-missing',lambda v:v['leafCleanup'].update(businessRestored=False)),
            ('extra-adjustment',lambda v:v['adjustments'].update(quantityTotal=1171)),
            ('native-open',lambda v:v['nativeCleanup'].update(closed=None)),
            ('missing-field',lambda v:v['coverage'].pop('screenshotCount'))
        ]:
            candidate=copy.deepcopy(data['passed']);mutate(candidate)
            with self.subTest(name=name),self.assertRaises(launch.Refused):launch.finite_result(candidate,data['runId'])

if __name__=='__main__':unittest.main(verbosity=2)

"""One focused postrun group: finite output validation plus fake Node bridge."""
import copy
import importlib.util
from pathlib import Path
import subprocess
import unittest

HERE=Path(__file__).resolve().parent
spec=importlib.util.spec_from_file_location('postrun_under_test',HERE/'controller.py')
c=importlib.util.module_from_spec(spec);spec.loader.exec_module(c)


def blank():
    return {'schemaVersion':1,'diagnosticId':c.ID,'status':'REFUSED','contractAccepted':False,'contractRejection':None,
        'metadata':None,'dataCounts':None,'dataMismatchKeys':[],'dataUnknownKeyCount':None,
        'seedMismatchCounts':None,'seedMismatchTables':[],'seedUnknownKeyCount':None,
        'credentialVerificationComplete':False,'credentialVerificationCode':None,'verifiedSeedCredentialProofCount':0,
        'databaseIdentityVerified':False,'identityStable':False,'metadataStable':False,'connectionCount':0,
        'transactionCount':0,'redisRequests':0,'redisCounts':None,'closed':True,'unknown':True,
        'finiteReasons':['STATE_UNKNOWN'],'cleanupAuthorized':False,'wholeOrdinalAccepted':False}


class PostrunBoundary(unittest.TestCase):
    def test_new_node_projection_group(self):
        p=subprocess.run(['/opt/homebrew/Cellar/node/26.5.1/bin/node','--test',str(HERE/'test_probe.mjs')],
            capture_output=True,text=True,timeout=20,env={'PATH':'/usr/bin:/bin','LANG':'C'})
        self.assertEqual(p.returncode,0,p.stdout+p.stderr)

    def test_private_additions_unknown_names_and_raw_errors_are_rejected(self):
        self.assertEqual(c.validate(blank())['status'],'REFUSED')
        original=blank();original['contractRejection']={'code':'RETAINED_DB_BUSINESSROWS','stage':'VALIDATE_EVIDENCE'}
        self.assertEqual(c.validate(original)['contractRejection']['code'],'RETAINED_DB_BUSINESSROWS')
        for mutate in (lambda v:v.update(credentialRows=['PRIVATE-SENTINEL']),
                lambda v:v.update(dataMismatchKeys=['PRIVATE-SENTINEL']),
                lambda v:v.update(contractRejection={'code':'PRIVATE-SENTINEL','stage':'VALIDATE_EVIDENCE'}),
                lambda v:v.update(finiteReasons=['PRIVATE-SENTINEL'])):
            value=blank();mutate(value)
            with self.assertRaises(c.state.Refused):c.validate(value)

    def test_connection_transaction_redis_and_credential_caps(self):
        for field,value in [('connectionCount',2),('transactionCount',3),('redisRequests',2),('verifiedSeedCredentialProofCount',4),('dataUnknownKeyCount','PRIVATE-SENTINEL')]:
            row=blank();row[field]=value
            with self.subTest(field=field),self.assertRaises(c.state.Refused):c.validate(row)

    def test_native_drift_stays_unknown_and_password_buffer_is_wiped(self):
        class Fake:
            def __init__(self):self.n=0;self.secret=bytearray(b'x'*43+b'\n')
            def check(self):return None
            def guard(self):self.n+=1;return self.n
            def password(self):return self.secret
            def probe(self,password):return blank()
            def closed(self):return True
        fake=Fake();value=c.run(fake)
        self.assertFalse(value['nativeStable']);self.assertTrue(value['unknown']);self.assertEqual(fake.secret,bytearray(44));self.assertFalse(value['cleanupAuthorized'])


if __name__=='__main__':unittest.main(verbosity=2)

"""Focused in-memory adoption contracts; no provision/credential/native IO."""
import copy
import hashlib
import os
import json
from pathlib import Path
import stat
import subprocess
import types
import unittest
from unittest.mock import patch

ROOT=Path(__file__).resolve().parent


def load(path,name):
    module=types.ModuleType(name);module.__file__=str(path)
    exec(compile(path.read_bytes(),str(path),'exec'),module.__dict__)
    return module


C=load(ROOT/'controller.py','cleanup_adapter_contract')
# Reuse the existing synthetic command model, not a second cleanup algorithm.
OLDTEST=load(C.FRESH/'tests/test_fresh_native.py','original_native_memory_model')
N=OLDTEST.N


def evidence():
    pins={key:{'path':'/synthetic/'+key,'sha256':'a'*64,'bytes':1} for key in ('fullResult','fullReview','authenticationApproval','postrunResult','postrunReview')}
    binding_pin={'path':str(C.T/'state/bindings.json'),'sha256':'b'*64,'bytes':1}
    scope={'task':'A119_RETAINED_NATIVE_CLEANUP','attemptId':C.ATTEMPT,'retainedOwnerRunId':C.OWNER,'approved':True,
           'nativeCleanup':True,'oneUse':True,'maximumCleanupRuns':1,'journalDirectory':str(C.JOURNAL),'currentUnknown':False,
           'newResources':0,'credentialGenerations':0,'mavenRuns':0,'restoreCalls':0,'evidencePins':pins,'sourcePins':[binding_pin]}
    scope_pin={'path':'/synthetic/scope','sha256':'c'*64,'bytes':1}
    review={'accepted':True,'openP1':0,'openP2':0,'scopePin':scope_pin}
    full={'attemptId':C.ATTEMPT,'retainedOwnerRunId':C.OWNER,'phase':'FULL','status':'PASSED','counts':C.COUNTS.copy(),
          'exitCode':0,'childStarted':True,'originalAssertionsUnchanged':True,'unknown':False,'closed':True,'processGroupEmpty':True,'outputDescriptorsClosed':True}
    full_review={'accepted':False,'fullTargetedTestResultAccepted':True,'fullResultPin':pins['fullResult'],
                 'attemptId':C.ATTEMPT,'retainedOwnerRunId':C.OWNER,'openP1':0,'openP2':0}
    auth={'approved':True,'attemptId':C.ATTEMPT,'retainedOwnerRunId':C.OWNER,**{k:True for k in C.AUTH}}
    post={'unknown':False,'nativeStable':True,'closed':True,'processGroupEmpty':True,'outputDescriptorsClosed':True,'businessRows':7}
    post_review={'accepted':True,'cleanupEligible':True,'currentUnknown':False,'openP1':0,'openP2':0,'resultPin':pins['postrunResult']}
    return scope,review,dict(fullResult=full,fullReview=full_review,authenticationApproval=auth,postrunResult=post,postrunReview=post_review),scope_pin


def private_stat(file=True,**changes):
    values=dict(st_dev=1,st_ino=3 if file else 2,st_uid=os.getuid(),st_gid=1,st_mode=(stat.S_IFREG|0o600) if file else (stat.S_IFDIR|0o700),
                st_nlink=1,st_size=20,st_mtime_ns=1,st_ctime_ns=1)
    values.update(changes);return types.SimpleNamespace(**values)


class Contracts(unittest.TestCase):
    def test_plan_cli_success_exit_is_preserved(self):
        result=subprocess.run([str(C.PYTHON),'-I','-B','-S',str(ROOT/'controller.py'),'PLAN'],capture_output=True,text=True,timeout=15)
        self.assertEqual(result.returncode,0,result.stdout+result.stderr)
        plan=json.loads(result.stdout)
        self.assertEqual(plan['status'],'PUBLIC_SOURCE_PLAN_ONLY')
        self.assertEqual(plan['journalDirectory'],str(C.JOURNAL))
        self.assertEqual(plan['nativeProvisionPin']['path'],str(C.PROVISION))
        self.assertEqual(len(plan['sourcePins']),len(C.source_paths()))
        self.assertEqual(result.stderr,'')

    def test_targeted_full_acceptance_does_not_require_whole_or_seed_only(self):
        s,r,d,p=evidence();self.assertTrue(C.validate_evidence(s,r,d,p))
        self.assertFalse(d['fullReview']['accepted']);self.assertGreater(d['postrunResult']['businessRows'],0)

    def test_unknown_auth_counts_or_review_pin_refuse(self):
        for which in ('unknown','auth','counts','pin','cleanup-ineligible'):
            with self.subTest(which=which):
                s,r,d,p=evidence()
                if which=='unknown':d['postrunResult']['unknown']=True
                if which=='auth':d['authenticationApproval'][C.AUTH[0]]=False
                if which=='counts':d['fullResult']['counts']['tests']=33
                if which=='pin':r['scopePin']={}
                if which=='cleanup-ineligible':d['postrunReview']['cleanupEligible']=False
                with self.assertRaisesRegex(RuntimeError,C.CODE):C.validate_evidence(s,r,d,p)

    def test_public_binding_crosscheck_rejects_foreign_resource_or_baseline(self):
        provision=C.read_json(C.PROVISION);binding=C.read_json(C.T/'state/bindings.json');baseline=C.read_json(C.FRESH/'inputs/BASELINE.json')
        self.assertTrue(C.cross_bind(provision,binding,baseline))
        for kind in ('resource','baseline'):
            p,b,z=copy.deepcopy((provision,binding,baseline))
            if kind=='resource':b['resources'][-1]['identity']['owner']='foreign'
            else:z['expected_inventory']['container'].pop()
            with self.assertRaisesRegex(RuntimeError,C.CODE):C.cross_bind(p,b,z)

    def test_private_api_identity_and_extended_metadata_cas(self):
        current=private_stat();parent=private_stat(False);captured={}
        def identity(_):return {'dev':current.st_dev,'ino':current.st_ino,'uid':current.st_uid,'mode':current.st_mode,'size':current.st_size,'sha256':'d'*64}
        api=types.SimpleNamespace(file_identity=identity)
        def ls(p):return parent if p==C.OLD else current
        path=C.OLD/'database.password'
        self.assertEqual(C.private_identity(api,path,captured,ls,lambda p:p)['sha256'],'d'*64)
        # Authorized earlier credential deletion can change directory timestamps.
        parent.st_mtime_ns+=1;self.assertTrue(C.private_identity(api,path,captured,ls,lambda p:p))
        current.st_ctime_ns+=1
        with self.assertRaisesRegex(RuntimeError,C.CODE):C.private_identity(api,path,captured,ls,lambda p:p)

    def test_hardlink_mode_or_path_refused_without_original_private_read(self):
        for field,value in [('st_nlink',2),('st_mode',stat.S_IFREG|0o644),('st_mode',stat.S_IFLNK|0o600)]:
            with self.subTest(field=field,value=value):
                calls=[];bad=private_stat(**{field:value})
                api=types.SimpleNamespace(file_identity=lambda p:calls.append(p))
                with self.assertRaisesRegex(RuntimeError,C.CODE):C.private_identity(api,C.OLD/'private.env',{},lambda p:private_stat(False) if p==C.OLD else bad,lambda p:p)
                self.assertEqual(calls,[])
        with self.assertRaisesRegex(RuntimeError,C.CODE):C.private_identity(None,Path('/foreign/private.env'),{},clean=lambda p:p)

    def test_native_journal_only_mapping_never_rewrites_old_private(self):
        calls=[];write=lambda p,v:calls.append((p,v))
        C.mapped_write(write,C.OLD/'native-0000.json',{'kind':'ADOPTED_CURRENT_VERIFIED'})
        self.assertEqual(calls[0][0],C.JOURNAL/'native-0000.json')
        for path in (C.OLD/'private.env',C.OLD/'native-0.json',C.OLD/'nested/native-0000.json'):
            with self.assertRaisesRegex(RuntimeError,C.CODE):C.mapped_write(write,path,{})
        self.assertEqual(len(calls),1)

    def test_command_scope_refuses_create_wrong_id_and_extension(self):
        binding=C.read_json(C.T/'state/bindings.json');prefix=[N.DOCKER,'--host',N.DOCKER_HOST,'--config',str(C.OLD/'docker-config')]
        pg=next(r['identity']['id'] for r in binding['resources'] if (r['kind'],r['role'])==('container','pg'))
        self.assertTrue(C.command_allowed(prefix+['container','stop','--time','20',pg],N,binding,True))
        self.assertFalse(C.command_allowed(prefix+['container','stop','--time','20',pg],N,binding,False))
        for args in [['container','create','new'],['container','rm','f'*64],['container','start',pg],['container','exec',pg,'psql','-c',N.EXTENSION_SQL]]:
            self.assertFalse(C.command_allowed(prefix+args,N,binding,True))

    def memory(self):
        io=OLDTEST.MemoryIO();public=C.read_json(C.PROVISION)
        # Public old IDs are merely data in this synthetic model. No provision
        # method, entropy source or command outside MemoryIO is invoked.
        for row in public['resources']:
            io.resources[row['kind']][row['identity']['id']]=copy.deepcopy(row['identity'])
        io.proof=copy.deepcopy(public['database']);io.system_id=public['database']['systemIdentifier']
        for i,name in enumerate(C.CREDENTIALS):
            io.files[C.OLD/name]=b'synthetic-existing';io.inodes[C.OLD/name]=100+i
        native=N.Native(io.external,io)
        original_write=io.write_new
        def write(path,value):
            # The existing memory model accepts old-root journal names; map for
            # that model only while recording the actual adapter destination.
            io.events.append(('adoption-journal-path',str(path)))
            return original_write(C.OLD/path.name,value)
        api=types.SimpleNamespace(**{k:getattr(io,k) for k in ('OWNED','RUN_ID','PORTS','DOCKER','DOCKER_HOST','expected_inventory','assert_active','command','file_identity','clean','digest')})
        api.write_new=lambda p,v:C.mapped_write(write,p,v)
        native.api=api
        return io,native,api,public

    def test_adoption_then_original_cleanup_only_no_creation(self):
        io,native,api,public=self.memory();steps=[]
        guard=lambda:(steps.append('guard') or {'current':'verified'})
        def check():steps.append('check')
        identity=lambda:(steps.append('identity') or copy.deepcopy(public['database']))
        C.adopt(native,api,public,{},guard,check,identity)
        self.assertTrue(native.provisioned);self.assertFalse(native.unknown)
        self.assertLess(steps.index('identity'),len(steps)-1)
        native.cleanup_authorized=native.probe_closed=native.maven_closed=True
        receipt=native.cleanup()
        self.assertTrue(receipt['privateCredentialsRemoved']);self.assertEqual(receipt['resourcesRemaining'],0)
        self.assertEqual(io.creates(),[]);self.assertEqual(len(io.deletes()),5)
        self.assertTrue(all(str(C.JOURNAL) in value for key,value in io.events if key=='adoption-journal-path'))
        adopted=[v for v in io._journal() if v['kind']=='ADOPTED_CURRENT_VERIFIED']
        self.assertEqual(adopted[0]['evidenceTime'],'ADOPTION_TIME_NOT_CREATION')

    def test_identity_or_second_guard_drift_never_restores_native_records(self):
        for defect in ('identity','guard','prior-unknown'):
            with self.subTest(defect=defect):
                io,native,api,public=self.memory();calls=[]
                if defect=='prior-unknown':native.unknown=True
                def guard():calls.append(1);return {'value':len(calls) if defect=='guard' else 1}
                identity=lambda:{} if defect=='identity' else public['database']
                with self.assertRaisesRegex(RuntimeError,C.CODE):C.adopt(native,api,public,{},guard,lambda:None,identity)
                self.assertEqual(native.records,[]);self.assertFalse(native.provisioned);self.assertEqual(io.deletes(),[])


if __name__=='__main__':unittest.main()

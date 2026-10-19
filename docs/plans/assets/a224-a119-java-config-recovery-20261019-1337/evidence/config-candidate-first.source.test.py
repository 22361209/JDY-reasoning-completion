"""Two affected candidate contracts, using only the inherited synthetic IO."""
import ast
import copy
import hashlib
import importlib.util
import json
from pathlib import Path
import unittest
from unittest import mock

T=Path(__file__).resolve().parents[1]
SOURCE=T/'candidate/project.py'
def load(name,path):
    spec=importlib.util.spec_from_file_location(name,path);module=importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module);return module
DONOR=T/'tests/test_config_projection.py'
assert hashlib.sha256(DONOR.read_bytes()).hexdigest()=='93ccff9baa8f49f23ca118354205e5e717866df1caba8122239985d11d12daf1'
D=load('inherited_candidate_fixture',DONOR);P=load('candidate_production',SOURCE);D.P=P
encoded,SECRET=D.encoded,D.SECRET
def base(extra=b'',name='safe-app',legacy='false'):
    return D.base(('jdy.dev-auth.enabled='+legacy+'\nspring.application.name='+name+'\n').encode()+extra)


class MemoryIO(D.MemoryIO):
    def __init__(self,data=None):
        self.supplement_updates={};self.pin_updates={};self.record_updates={}
        super().__init__(base() if data is None else data)
    def refresh(self):
        super().refresh()
        review=self.public.pop(str(P.E/'CONFIG-PREFLIGHT-REVIEW.json'))
        approval=json.loads(self.public.pop(str(P.E/'CONFIG-APPROVAL.json')))
        self.public[str(P.E/'CONFIG-CANDIDATE-PREFLIGHT-REVIEW.json')]=review
        def pin(key):
            path=P.CANDIDATE_PUBLIC[key];data=self.public[str(path)]
            return {'path':str(path),'sha256':P.sha(data),'bytes':len(data)}
        for prefix in ('first','compat','keys'):
            prior={'status':'PROJECTED','diagnosticRunId':P.RUN,'retainedOwnerRunId':P.OWNER,
                'templateMatchesRetainedPrivateCopy':True,'privateRawContentExported':False,
                'wholeOrdinalAccepted':False,'inputBytes':482,'inputSha256':P.sha(self.template)}
            if prefix in ('first','compat'):
                prior.update(candidateFiles=None,projection={'candidateEligible':False,
                    'missingKeyIds':sorted(P.EXPECTED),'unknownNonTargetKeyCount':2})
            else:
                prior.update(keyIdentityOnly=True,candidateWrites=0,projection={
                    'identificationStatus':'COMPLETE','identityComplete':True,
                    'identifiedUnknownKeys':[
                        {'aliasUsed':False,'canonicalId':'jdy.dev-auth.enabled','kind':'LEGACY','occurrences':1},
                        {'aliasUsed':False,'canonicalId':'spring.application.name','kind':'PROPERTY','occurrences':1}],
                    'observedUnknownNonTargetKeyCount':2,'catalogIdentifiedUnknownKeyCount':2,'remainingUnknownCount':0,
                    'legacyDevAuthState':'EXACT_FALSE','normalizedDuplicateCanonicalKeyIds':[], 'ambiguousCanonicalKeyIds':[]})
            prior.update(copy.deepcopy(self.record_updates.get(prefix+'ProjectionPin',{})))
            self.public[str(P.CANDIDATE_PUBLIC[prefix+'ProjectionPin'])]=encoded(prior)
            execution={'diagnosticRunId':P.RUN,'closed':True,'childStarted':True,'childExitCode':0,
                'failure':None,'timedOut':False,'cancelled':False,'result':pin(prefix+'ProjectionPin'),
                'privateRawContentExported':False,'wholeOrdinalAccepted':False}
            execution.update(copy.deepcopy(self.record_updates.get(prefix+'ExecutionPin',{})))
            self.public[str(P.CANDIDATE_PUBLIC[prefix+'ExecutionPin'])]=encoded(execution)
            outer={'diagnosticRunId':P.RUN,'closed':True,'actualOuterExitCode':0,'childExitCode':0,
                'source':pin(prefix+'ExecutionPin'),'wholeOrdinalAccepted':False}
            outer.update(copy.deepcopy(self.record_updates.get(prefix+'OuterAttestationPin',{})))
            self.public[str(P.CANDIDATE_PUBLIC[prefix+'OuterAttestationPin'])]=encoded(outer)
        self.public[str(P.CANDIDATE_PUBLIC['publicEvidencePin'])]=encoded({'syntheticPublicEvidence':True})
        auth={'schemaVersion':1,'task':'A119_JAVA_CONFIG_RECOVERY','phase':'CONFIG_CANDIDATE',
            'diagnosticRunId':P.RUN,'retainedOwnerRunId':P.OWNER,'approved':True,
            'maximumAdditionalCandidateProjections':1,'businessRuns':0,'newResources':0,'maximumCandidateFiles':2,
            'cleanup':False,'restore':False,'baselineTaskSha256':P.sha(self.public[str(P.OUT/'TASK.json')]),
            'baselineAuthorizationSha256':P.sha(self.public[str(P.OUT/'CONTINUATION-AUTHORIZATION.json')]),
            **{key:pin(key) for key in P.CANDIDATE_PUBLIC}}
        for key,updates in self.pin_updates.items():auth[key].update(updates)
        auth.update(self.supplement_updates)
        self.public[str(P.E/'CONFIG-CANDIDATE-AUTHORIZATION.json')]=encoded(auth)
        approval['candidateAuthorizationSha256']=P.sha(encoded(auth));approval.update(self.approval_updates)
        self.public[str(P.E/'CONFIG-CANDIDATE-APPROVAL.json')]=encoded(approval)
    def run(self):
        with mock.patch.object(P,'INPUT_SHA',self.input_sha), \
             mock.patch.object(P,'BASELINE_TASK_SHA',P.sha(self.public[str(P.OUT/'TASK.json')])), \
             mock.patch.object(P,'BASELINE_AUTH_SHA',P.sha(self.public[str(P.OUT/'CONTINUATION-AUTHORIZATION.json')])), \
             mock.patch.object(P,'PUBLIC_EVIDENCE_SHA',P.sha(self.public[str(P.CANDIDATE_PUBLIC['publicEvidencePin'])])):
            return P.safe_project(self)


class CandidateContracts(unittest.TestCase):
    def finite(self,value):
        self.assertNotIn(SECRET,json.dumps(value));self.assertNotIn('${JDY_DB_PASSWORD}',json.dumps(value))
        return value
    def test_01_only_two_identified_keys_exact_predicates_preserve_non_target_bytes(self):
        self.assertEqual(P.EXTRA_KEYS,{'jdy.dev-auth.enabled','spring.application.name'})
        for name in ('a','A0._-', 'a'*128,SECRET):
            report,candidate,mapping=P.analyze(base(name=name));self.finite(report)
            self.assertTrue(report['candidateEligible']);self.assertTrue(report['applicationNameSafeIdentifier'])
            self.assertTrue(report['legacyMarkerExactFalse']);self.assertFalse(report['legacyMarkerIsAuthenticationProof'])
            self.assertEqual(report['knownApprovedNonTargetKeyIds'],sorted(P.EXTRA_KEYS))
            self.assertEqual(report['missingKeyIds'],sorted(P.EXPECTED));self.assertEqual(mapping,P.EXPECTED)
            original_other=''.join(line for key,line in P.parse_properties(base(name=name))[1] if key not in P.EXPECTED)
            candidate_other=''.join(line for key,line in P.parse_properties(candidate)[1] if key not in P.EXPECTED)
            self.assertEqual(original_other,candidate_other)
        styled=base().replace(b'spring.application.name=safe-app\n',b' \tspring.application.name \t= \tsafe-app\r\n')
        report,candidate,_=P.analyze(styled)
        self.assertTrue(report['candidateEligible']);self.assertIn(b' \tspring.application.name \t= \tsafe-app\r\n',candidate)
        for name in ('','-name','.name','_name','a'*129,'a b','a/b','${OPAQUE}','name ', '应用'):
            report,candidate,mapping=P.analyze(base(name=name));self.finite(report)
            self.assertFalse(report['candidateEligible']);self.assertEqual(report['conflictingApprovedNonTargetKeyIds'],['spring.application.name'])
            self.assertIsNone(candidate);self.assertIsNone(mapping)
        for legacy in ('','False','FALSE','false ','0','${OPAQUE}',SECRET):
            report,candidate,mapping=P.analyze(base(legacy=legacy));self.finite(report)
            self.assertFalse(report['candidateEligible']);self.assertEqual(report['conflictingApprovedNonTargetKeyIds'],['jdy.dev-auth.enabled'])
            self.assertIsNone(candidate);self.assertIsNone(mapping)
        for key in sorted(P.EXTRA_KEYS):
            data=b''.join(line for line in base().splitlines(keepends=True) if not line.startswith((key+'=').encode()))
            report,candidate,_=P.analyze(data);self.assertFalse(report['candidateEligible'])
            self.assertEqual(report['missingApprovedNonTargetKeyIds'],[key]);self.assertIsNone(candidate)
        for extra in (b'spring.data.redis.database=0\n',b'server.servlet.session.timeout=30m\n',
            b'mybatis.configuration.map-underscore-to-camel-case=true\n',('unapproved.'+SECRET+'=opaque\n').encode()):
            report,candidate,_=P.analyze(base(extra));self.finite(report)
            self.assertFalse(report['candidateEligible']);self.assertEqual(report['unknownNonTargetKeyCount'],1);self.assertIsNone(candidate)
        for data in (base(b'spring.data.redis.url=opaque\n'),base().replace(b'dev-open-api=false',b'dev-open-api=true'),
            base().replace(b'active=prod',b'active=unknown'),base((P.PREFIX+'global-max-attempts=101\n').encode())):
            report,candidate,_=P.analyze(data);self.assertFalse(report['candidateEligible']);self.assertIsNone(candidate)

    def test_02_three_closed_runs_supplement_and_public_cuts_gate_candidate(self):
        old=ast.parse((T/'scripts/config_projection.py').read_text());new=ast.parse(SOURCE.read_text())
        oldnodes={n.name:n for n in old.body if isinstance(n,(ast.FunctionDef,ast.ClassDef))}
        newnodes={n.name:n for n in new.body if isinstance(n,(ast.FunctionDef,ast.ClassDef))}
        for name in ('Refused','require','sha','obj','parse_properties','ActualIO','safe_project'):
            self.assertEqual(ast.dump(oldnodes[name]),ast.dump(newnodes[name]))
        project=copy.deepcopy(newnodes['project'])
        project.body=[node for node in project.body if not(isinstance(node,ast.Expr) and isinstance(node.value,ast.Call)
            and isinstance(node.value.func,ast.Name) and node.value.func.id=='candidate_admission')]
        class Normalize(ast.NodeTransformer):
            def visit_Constant(self,node):
                if isinstance(node.value,str):node.value=node.value.replace('CONFIG-CANDIDATE-','CONFIG-')
                return node
            def visit_Set(self,node):
                node.elts=[n for n in node.elts if not(isinstance(n,ast.Constant) and n.value=='candidateAuthorizationSha256')]
                return self.generic_visit(node)
        self.assertEqual(ast.dump(oldnodes['project']),ast.dump(Normalize().visit(project)))
        outer=(T/'scripts/run_config_candidate.py').read_text().replace('/candidate/project.py','/scripts/config_projection.py').replace('CONFIG-CANDIDATE-','CONFIG-').replace('.private-config-candidate-','.private-config-')
        self.assertEqual(ast.dump(ast.parse((T/'scripts/run_config.py').read_text())),ast.dump(ast.parse(outer)))
        io=MemoryIO();result=self.finite(io.run());self.assertEqual(result['status'],'PROJECTED')
        self.assertTrue(result['projection']['candidateEligible']);self.assertEqual(len(io.writes),1)
        self.assertEqual(set(result['candidateFiles']),{'runtime.properties','binder-values.json'})
        first_private=next(i for i,row in enumerate(io.reads) if row[1])
        for path in [P.E/'CONFIG-CANDIDATE-AUTHORIZATION.json',*P.CANDIDATE_PUBLIC.values()]:
            self.assertTrue(any(row[0]==str(path) for row in io.reads[:first_private]))
        for key,bad in [('phase','CONFIG_KEYS'),('diagnosticRunId','old-run'),('retainedOwnerRunId','old-owner'),
            ('approved',False),('maximumAdditionalCandidateProjections',True),('maximumAdditionalCandidateProjections',2),
            ('maximumCandidateFiles',True),('maximumCandidateFiles',3),('businessRuns',False),('newResources',1),
            ('cleanup',True),('restore',True),('baselineTaskSha256','0'*64),('extra',SECRET)]:
            io=MemoryIO();io.supplement_updates[key]=bad;io.refresh();result=self.finite(io.run())
            self.assertEqual(result['status'],'REFUSED');self.assertFalse(any(row[1] for row in io.reads));self.assertEqual(io.writes,[])
        for key in P.CANDIDATE_PUBLIC:
            io=MemoryIO();io.pin_updates[key]={'path':'/synthetic/private/'+SECRET};io.refresh();result=self.finite(io.run())
            self.assertEqual(result['status'],'REFUSED');self.assertFalse(any(row[1] for row in io.reads));self.assertEqual(io.writes,[])
        for prefix in ('first','compat','keys'):
            for suffix,update in [('ProjectionPin',{'inputSha256':'0'*64}),('ExecutionPin',{'closed':False}),
                ('ExecutionPin',{'childExitCode':False}),('OuterAttestationPin',{'actualOuterExitCode':1})]:
                io=MemoryIO();io.record_updates[prefix+suffix]=update;io.refresh();result=self.finite(io.run())
                self.assertEqual(result['status'],'REFUSED');self.assertFalse(any(row[1] for row in io.reads));self.assertEqual(io.writes,[])
        for field,changed in [('identificationStatus','CONFLICT'),('identityComplete',False),('legacyDevAuthState','OTHER'),
            ('normalizedDuplicateCanonicalKeyIds',['spring.application.name']),('ambiguousCanonicalKeyIds',['spring.application.name']),
            ('remainingUnknownCount',1),('identifiedUnknownKeys',[])]:
            io=MemoryIO();detail=json.loads(io.public[str(P.CANDIDATE_PUBLIC['keysProjectionPin'])])['projection']
            detail[field]=changed;io.record_updates['keysProjectionPin']={'projection':detail};io.refresh()
            result=self.finite(io.run());self.assertEqual(result['status'],'REFUSED')
            self.assertFalse(any(row[1] for row in io.reads));self.assertEqual(io.writes,[])
        for field,value in [('aliasUsed',0),('aliasUsed',True),('occurrences',True)]:
            io=MemoryIO();detail=json.loads(io.public[str(P.CANDIDATE_PUBLIC['keysProjectionPin'])])['projection']
            detail['identifiedUnknownKeys'][0][field]=value
            io.record_updates['keysProjectionPin']={'projection':detail};io.refresh()
            result=self.finite(io.run());self.assertEqual(result['status'],'REFUSED');self.assertEqual(io.writes,[])
        for path in [P.E/'CONFIG-CANDIDATE-AUTHORIZATION.json',*P.CANDIDATE_PUBLIC.values()]:
            io=MemoryIO();io.drift=str(path);result=self.finite(io.run())
            self.assertEqual(result['code'],'INPUT_CHANGED');self.assertEqual(io.writes,[])
        io=MemoryIO();io.approval_updates['candidateAuthorizationSha256']='0'*64;io.refresh()
        result=self.finite(io.run());self.assertEqual(result['status'],'REFUSED');self.assertFalse(any(row[1] for row in io.reads))
        io=MemoryIO()
        for suffix in ('APPROVAL','PREFLIGHT-REVIEW'):
            io.public[str(P.E/('CONFIG-'+suffix+'.json'))]=io.public.pop(str(P.E/('CONFIG-CANDIDATE-'+suffix+'.json')))
        result=self.finite(io.run());self.assertEqual(result['status'],'REFUSED');self.assertFalse(any(row[1] for row in io.reads))


if __name__=='__main__':unittest.main(verbosity=2)

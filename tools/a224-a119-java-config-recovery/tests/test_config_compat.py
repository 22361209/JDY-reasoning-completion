"""Two affected contracts; reuse prior synthetic fixture without rerunning its suite."""
import ast
import copy
import hashlib
import importlib.util
import json
from pathlib import Path
import unittest
from unittest import mock

T = Path(__file__).resolve().parents[1]
SOURCE = T / 'scripts/config_compat_projection.py'
DONOR = T / 'tests/test_config_projection.py'


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


assert hashlib.sha256(DONOR.read_bytes()).hexdigest() == '93ccff9baa8f49f23ca118354205e5e717866df1caba8122239985d11d12daf1'
D = load('prior_config_fixture_only', DONOR)
P = load('compat_projection_contract', SOURCE)
D.P = P  # reuse the reviewed memory transport against the new production entry
encoded, base, SECRET = D.encoded, D.base, D.SECRET


class CompatIO(D.MemoryIO):
    def __init__(self, data=None):
        self.compat_updates = {}; self.pin_updates = {}; self.record_updates = {}
        super().__init__(data)

    def refresh(self):
        super().refresh()
        review = self.public.pop(str(P.E / 'CONFIG-PREFLIGHT-REVIEW.json'))
        approval = json.loads(self.public.pop(str(P.E / 'CONFIG-APPROVAL.json')))
        self.public[str(P.E / 'CONFIG-COMPAT-PREFLIGHT-REVIEW.json')] = review
        prior = {'status':'PROJECTED','diagnosticRunId':P.RUN,'retainedOwnerRunId':P.OWNER,
            'candidateFiles':None,'templateMatchesRetainedPrivateCopy':True,
            'privateRawContentExported':False,'wholeOrdinalAccepted':False,
            'projection':{'candidateEligible':False,'requiredKeyCount':17,'presentRequiredKeyCount':0,
                'missingKeyIds':sorted(P.EXPECTED),'unknownNonTargetKeyCount':2}}
        prior.update(copy.deepcopy(self.record_updates.get('priorProjectionPin', {})))
        contract = {'status':'SYNTHETIC_PUBLIC_CONTRACT','extraKeys':sorted(P.COMPAT_EXPECTED)}
        contract.update(copy.deepcopy(self.record_updates.get('publicContractPin', {})))
        self.public[str(P.COMPAT_PUBLIC['priorProjectionPin'])] = encoded(prior)
        self.public[str(P.COMPAT_PUBLIC['publicContractPin'])] = encoded(contract)
        def pin(key):
            path = P.COMPAT_PUBLIC[key]; data = self.public[str(path)]
            return {'path':str(path),'sha256':P.sha(data),'bytes':len(data)}
        execution = {'diagnosticRunId':P.RUN,'closed':True,'childStarted':True,'childExitCode':0,
            'failure':None,'timedOut':False,'cancelled':False,'result':pin('priorProjectionPin'),
            'privateRawContentExported':False,'wholeOrdinalAccepted':False}
        execution.update(copy.deepcopy(self.record_updates.get('priorExecutionPin', {})))
        self.public[str(P.COMPAT_PUBLIC['priorExecutionPin'])] = encoded(execution)
        outer = {'diagnosticRunId':P.RUN,'closed':True,'actualOuterExitCode':0,'childExitCode':0,
            'source':pin('priorExecutionPin'),'wholeOrdinalAccepted':False}
        outer.update(copy.deepcopy(self.record_updates.get('priorOuterAttestationPin', {})))
        self.public[str(P.COMPAT_PUBLIC['priorOuterAttestationPin'])] = encoded(outer)
        auth = {'schemaVersion':1,'task':'A119_JAVA_CONFIG_RECOVERY','phase':'CONFIG_COMPAT',
            'diagnosticRunId':P.RUN,'retainedOwnerRunId':P.OWNER,'approved':True,
            'maximumAdditionalConfigurationProjections':1,'businessRuns':0,'newResources':0,
            'cleanup':False,'restore':False,'baselineTaskSha256':P.sha(self.public[str(P.OUT/'TASK.json')]),
            'baselineAuthorizationSha256':P.sha(self.public[str(P.OUT/'CONTINUATION-AUTHORIZATION.json')]),
            **{key:pin(key) for key in P.COMPAT_PUBLIC}}
        for key, changes in self.pin_updates.items(): auth[key].update(changes)
        auth.update(self.compat_updates)
        self.public[str(P.E/'CONFIG-COMPAT-AUTHORIZATION.json')] = encoded(auth)
        approval['compatibilityAuthorizationSha256'] = P.sha(encoded(auth))
        approval.update(self.approval_updates)
        self.public[str(P.E/'CONFIG-COMPAT-APPROVAL.json')] = encoded(approval)

    def run(self):
        with mock.patch.object(P,'INPUT_SHA',self.input_sha), \
             mock.patch.object(P,'BASELINE_TASK_SHA',P.sha(self.public[str(P.OUT/'TASK.json')])), \
             mock.patch.object(P,'BASELINE_AUTHORIZATION_SHA',P.sha(self.public[str(P.OUT/'CONTINUATION-AUTHORIZATION.json')])), \
             mock.patch.object(P,'COMPAT_CONTRACT_SHA',P.sha(self.public[str(P.COMPAT_PUBLIC['publicContractPin'])])):
            return P.safe_project(self)


class CompatibilityContracts(unittest.TestCase):
    def safe(self, result):
        self.assertNotIn(SECRET,json.dumps(result));self.assertNotIn('${JDY_DB_PASSWORD}',json.dumps(result))
        self.assertIs(result['privateRawContentExported'],False)
        self.assertEqual(result['privateInputWrites'],0);self.assertEqual(result['businessRuns'],0)
        self.assertIs(result['wholeOrdinalAccepted'],False)
        return result

    def test_01_exact_public_keys_conflicts_and_blocked_ids_keep_original_guards(self):
        expected={'spring.data.redis.database':'0','server.servlet.session.timeout':'30m',
            'mybatis.configuration.map-underscore-to-camel-case':'true'}
        blocked={'jdy.dev-auth.enabled','server.address','jdy.inventory.test-adjustment-api.enabled',
            'jdy.inventory.test-adjustment-api.allowed-account-set-codes'}
        self.assertEqual(P.COMPAT_EXPECTED,expected);self.assertEqual(P.BLOCKED_KNOWN_OTHER,blocked)
        report,candidate,mapping=P.analyze(base())
        self.assertEqual(report['knownCompatibilityKeyIds'],[])
        self.assertEqual(report['conflictingCompatibilityKeyIds'],[])
        self.assertEqual(report['blockedKnownNonTargetKeyIds'],[])
        self.assertTrue(report['candidateEligible'])
        self.assertTrue(all(key not in P.parse_properties(candidate)[0] for key in expected))
        for key,value in expected.items():
            with self.subTest(exact=key):
                data=base((' \t'+key+' \t= \t'+value+'\r\n').encode())
                report,candidate,mapping=P.analyze(data)
                self.assertEqual(report['knownCompatibilityKeyIds'],[key]);self.assertEqual(report['unknownNonTargetKeyCount'],0)
                self.assertTrue(report['candidateEligible']);self.assertEqual(mapping,P.EXPECTED)
                before=''.join(line for k,line in P.parse_properties(data)[1] if k not in P.EXPECTED)
                after=''.join(line for k,line in P.parse_properties(candidate)[1] if k not in P.EXPECTED)
                self.assertEqual(before,after)
            for wrong in (value+' ',SECRET,'${UNAPPROVED}', {'0':'00','30m':'1800s','true':'TRUE'}[value]):
                with self.subTest(conflict=key,value_hash=P.sha(wrong.encode())):
                    report,candidate,mapping=P.analyze(base((key+'='+wrong+'\n').encode()))
                    self.assertFalse(report['candidateEligible']);self.assertIsNone(candidate);self.assertIsNone(mapping)
                    self.assertEqual(report['knownCompatibilityKeyIds'],[])
                    self.assertEqual(report['conflictingCompatibilityKeyIds'],[key]);self.assertNotIn(SECRET,json.dumps(report))
        all_exact=(''.join(key+'='+value+'\n' for key,value in expected.items())).encode()
        report,candidate,_=P.analyze(base(all_exact))
        self.assertEqual(report['knownCompatibilityKeyIds'],sorted(expected));self.assertTrue(report['candidateEligible'])
        for key in sorted(blocked):
            report,candidate,mapping=P.analyze(base((key+'='+SECRET+'\n').encode()))
            self.assertEqual(report['blockedKnownNonTargetKeyIds'],[key]);self.assertEqual(report['unknownNonTargetKeyCount'],1)
            self.assertFalse(report['candidateEligible']);self.assertIsNone(candidate);self.assertNotIn(SECRET,json.dumps(report))
        report,_,_=P.analyze(base(b'not.public.'+SECRET.encode()+b'=opaque\n'))
        self.assertEqual(report['blockedKnownNonTargetKeyIds'],[]);self.assertEqual(report['unknownNonTargetKeyCount'],1)
        self.assertNotIn(SECRET,json.dumps(report))
        for unsafe in (base(all_exact+b'spring.data.redis.url=opaque\n'),
                       base(all_exact).replace(b'dev-open-api=false',b'dev-open-api=true'),
                       base(all_exact).replace(b'active=prod',b'active=unknown'),
                       base(all_exact+(P.PREFIX+'global-max-attempts=101\n').encode())):
            report,candidate,mapping=P.analyze(unsafe)
            self.assertFalse(report['candidateEligible']);self.assertIsNone(candidate);self.assertIsNone(mapping)

    def test_02_additional_public_admission_and_unchanged_io_outer_derivation(self):
        old=ast.parse((T/'scripts/config_projection.py').read_text());new=ast.parse(SOURCE.read_text())
        old_nodes={n.name:n for n in old.body if isinstance(n,(ast.FunctionDef,ast.ClassDef))}
        new_nodes={n.name:n for n in new.body if isinstance(n,(ast.FunctionDef,ast.ClassDef))}
        for name in ('Refused','require','sha','obj','parse_properties','ActualIO','safe_project'):
            self.assertEqual(ast.dump(old_nodes[name]),ast.dump(new_nodes[name]),name)
        # Only the new gate and its extra approval hash differ inside project.
        project=copy.deepcopy(new_nodes['project'])
        project.body=[n for n in project.body if not(isinstance(n,ast.Expr) and isinstance(n.value,ast.Call)
            and isinstance(n.value.func,ast.Name) and n.value.func.id=='compatibility_admission')]
        class Normalize(ast.NodeTransformer):
            def visit_Constant(self,node):
                if isinstance(node.value,str):node.value=node.value.replace('CONFIG-COMPAT-','CONFIG-')
                return node
            def visit_Set(self,node):
                node.elts=[n for n in node.elts if not(isinstance(n,ast.Constant) and n.value=='compatibilityAuthorizationSha256')]
                return self.generic_visit(node)
        project=Normalize().visit(project)
        self.assertEqual(ast.dump(old_nodes['project']),ast.dump(project))
        outer=(T/'scripts/run_config_compat.py').read_text().replace('config_compat_projection.py','config_projection.py').replace('CONFIG-COMPAT-','CONFIG-').replace('.private-config-compat-','.private-config-')
        self.assertEqual(ast.dump(ast.parse((T/'scripts/run_config.py').read_text())),ast.dump(ast.parse(outer)))
        io=CompatIO(base(b'spring.data.redis.database=0\n'))
        result=self.safe(io.run());self.assertEqual(result['status'],'PROJECTED');self.assertEqual(len(io.writes),1)
        first_private=next(i for i,row in enumerate(io.reads) if row[1])
        for path in [P.E/'CONFIG-COMPAT-AUTHORIZATION.json',*P.COMPAT_PUBLIC.values()]:
            self.assertTrue(any(row[0]==str(path) for row in io.reads[:first_private]))
        mutations=[('phase','CONFIG'),('diagnosticRunId','old-run'),('retainedOwnerRunId','old-owner'),
            ('approved',False),('maximumAdditionalConfigurationProjections',True),
            ('maximumAdditionalConfigurationProjections',2),('businessRuns',False),('newResources',1),
            ('cleanup',True),('restore',True),('baselineTaskSha256','0'*64),
            ('baselineAuthorizationSha256','0'*64),('extra',SECRET)]
        for key,value in mutations:
            with self.subTest(auth=key,value_hash=P.sha(encoded(value))):
                io=CompatIO();io.compat_updates[key]=value;io.refresh();result=self.safe(io.run())
                self.assertEqual(result['status'],'REFUSED');self.assertFalse(any(r[1] for r in io.reads));self.assertEqual(io.writes,[])
        for key in P.COMPAT_PUBLIC:
            for change in ({'path':'/synthetic/private/'+SECRET},{'sha256':'0'*64},{'bytes':True}):
                with self.subTest(pin=key,field=next(iter(change))):
                    io=CompatIO();io.pin_updates[key]=change;io.refresh();result=self.safe(io.run())
                    self.assertEqual(result['status'],'REFUSED');self.assertFalse(any(r[1] for r in io.reads));self.assertEqual(io.writes,[])
        cases=[('priorProjectionPin',{'candidateFiles':{'not':'null'}}),
               ('priorProjectionPin',{'projection':{'candidateEligible':True}}),
               ('priorExecutionPin',{'closed':False}),('priorExecutionPin',{'childExitCode':False}),
               ('priorExecutionPin',{'cancelled':True}),('priorExecutionPin',{'result':{}}),
               ('priorOuterAttestationPin',{'actualOuterExitCode':1}),('priorOuterAttestationPin',{'source':{}})]
        for key,update in cases:
            with self.subTest(closure=key,field=next(iter(update))):
                io=CompatIO();io.record_updates[key]=update;io.refresh();result=self.safe(io.run())
                self.assertEqual(result['status'],'REFUSED');self.assertFalse(any(r[1] for r in io.reads));self.assertEqual(io.writes,[])
        for mode in ('old-gate-only','wrong-supplement-hash'):
            io=CompatIO()
            if mode=='old-gate-only':
                for suffix in ('APPROVAL','PREFLIGHT-REVIEW'):
                    io.public[str(P.E/('CONFIG-'+suffix+'.json'))]=io.public.pop(str(P.E/('CONFIG-COMPAT-'+suffix+'.json')))
            else:
                io.approval_updates['compatibilityAuthorizationSha256']='0'*64;io.refresh()
            result=self.safe(io.run());self.assertEqual(result['status'],'REFUSED')
            self.assertFalse(any(r[1] for r in io.reads));self.assertEqual(io.writes,[])
        for path in [P.E/'CONFIG-COMPAT-AUTHORIZATION.json',*P.COMPAT_PUBLIC.values()]:
            io=CompatIO();io.drift=str(path);result=self.safe(io.run())
            self.assertEqual(result['code'],'INPUT_CHANGED');self.assertEqual(io.writes,[])


if __name__=='__main__':unittest.main(verbosity=2)

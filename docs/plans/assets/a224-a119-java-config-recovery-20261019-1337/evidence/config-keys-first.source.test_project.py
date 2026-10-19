"""Three new production seams; synthetic private inputs, public catalog only."""
import ast
import copy
import hashlib
import importlib.util
import io
import itertools
import json
from pathlib import Path
import unittest
from unittest import mock
import zipfile

ROOT=Path(__file__).resolve().parents[1]
SOURCE=ROOT/'keys/project.py'
def load(name,path):
    spec=importlib.util.spec_from_file_location(name,path);module=importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module);return module
P=load('keys_production',SOURCE)
C=P.load_donor(P.DONOR.read_bytes())
D=load('inherited_config_memory_fixture',ROOT/'tests/test_config_projection.py')
SECRET='SYNTHETIC_PRIVATE_UNKNOWN_DO_NOT_EXPORT'
def encoded(value):return (json.dumps(value,sort_keys=True)+'\n').encode()
def sample(extra=b''):
    return (''.join(k+'='+v+'\n' for k,v in C['PLACEHOLDERS'].items())+'jdy.security.dev-open-api=false\n').encode()+extra
def catalog():
    rows=[{'canonicalId':P.LEGACY,'aliases':[P.LEGACY,'jdy.devAuth.enabled'],'kind':'SCALAR'},
        {'canonicalId':'public.option-name','aliases':['public.option-name','public.optionName','public.option_name','public.optionname'],'kind':'SCALAR'},
        {'canonicalId':'spring.data.redis.host','aliases':['spring.data.redis.host','spring.data.redisHost'],'kind':'SCALAR'},
        {'canonicalId':'public.map-name','aliases':['public.map-name','public.mapName'],'kind':'MAP_PARENT'},
        {'canonicalId':'public.map-name.nested','aliases':['public.map-name.nested','public.mapName.nested'],'kind':'MAP_PARENT'},
        {'canonicalId':'public.key-store','aliases':['public.key-store','public.keystore'],'kind':'SCALAR'},
        {'canonicalId':'public.keystore','aliases':['public.keystore'],'kind':'SCALAR'}]
    return {'schemaVersion':1,'rows':rows,'ambiguousAliases':[{'alias':'public.keystore','canonicalIds':['public.key-store','public.keystore']}],
        'semanticCollisionGroups':[{'canonicalIds':['public.key-store','public.keystore']}]}


class MemoryIO:
    def __init__(self,data=None):
        self.donor=C;self.reads=[];self.writes=[];self.drift=None;self.identity_drift=None;self.raise_at=None
        self.template=D.fixed482(sample(b'jdy.dev-auth.enabled=false\npublic.optionName=opaque\n') if data is None else data)
        self.template_path='/synthetic/public/template';self.private_path='/synthetic/retained/private'
        self.catalog=catalog();self.auth_updates={};self.approval_updates={};self.pin_updates={};self.record_updates={}
        self.public={str(P.SOURCE):b'# synthetic source pin only\n',str(P.DONOR):P.DONOR.read_bytes(),
            str(P.OUT/'TASK.json'):encoded({'task':'A119_JAVA_CONFIG_RECOVERY','diagnosticRunId':P.RUN}),
            str(P.OUT/'CONTINUATION-AUTHORIZATION.json'):encoded({'diagnosticRunId':P.RUN,'retainedOwnerRunId':P.OWNER}),
            '/synthetic/public/metadata':b'public synthetic metadata\n','/synthetic/public/old-input':b'public original dependency\n'}
        self.refresh()
    def pin(self,path):
        raw=self.public[str(path)];return {'path':str(path),'sha256':P.sha(raw),'bytes':len(raw)}
    def refresh(self):
        self.public[str(P.CATALOG)]=encoded(self.catalog)
        for prefix in ('first','compat'):
            prior={'status':'PROJECTED','diagnosticRunId':P.RUN,'retainedOwnerRunId':P.OWNER,
                'candidateFiles':None,'templateMatchesRetainedPrivateCopy':True,'privateRawContentExported':False,
                'wholeOrdinalAccepted':False,'projection':{'candidateEligible':False,
                    'missingKeyIds':sorted(C['EXPECTED']),'unknownNonTargetKeyCount':2}}
            prior.update(copy.deepcopy(self.record_updates.get(prefix+'ProjectionPin',{})))
            self.public[str(P.PUBLIC[prefix+'ProjectionPin'])]=encoded(prior)
            execution={'diagnosticRunId':P.RUN,'closed':True,'childStarted':True,'childExitCode':0,
                'failure':None,'timedOut':False,'cancelled':False,'result':self.pin(P.PUBLIC[prefix+'ProjectionPin']),
                'privateRawContentExported':False,'wholeOrdinalAccepted':False}
            execution.update(copy.deepcopy(self.record_updates.get(prefix+'ExecutionPin',{})))
            self.public[str(P.PUBLIC[prefix+'ExecutionPin'])]=encoded(execution)
            outer={'diagnosticRunId':P.RUN,'closed':True,'actualOuterExitCode':0,'childExitCode':0,
                'source':self.pin(P.PUBLIC[prefix+'ExecutionPin']),'wholeOrdinalAccepted':False}
            outer.update(copy.deepcopy(self.record_updates.get(prefix+'OuterAttestationPin',{})))
            self.public[str(P.PUBLIC[prefix+'OuterAttestationPin'])]=encoded(outer)
        auth={'schemaVersion':1,'task':'A119_JAVA_CONFIG_RECOVERY','phase':'CONFIG_KEYS',
            'diagnosticRunId':P.RUN,'retainedOwnerRunId':P.OWNER,'approved':True,
            'maximumAdditionalKeyIdentityProjections':1,'businessRuns':0,'newResources':0,'candidateWrites':0,
            'cleanup':False,'restore':False,'baselineTaskSha256':self.pin(P.OUT/'TASK.json')['sha256'],
            'baselineAuthorizationSha256':self.pin(P.OUT/'CONTINUATION-AUTHORIZATION.json')['sha256'],
            **{key:self.pin(path) for key,path in P.PUBLIC.items()}}
        for key,changes in self.pin_updates.items():auth[key].update(changes)
        auth.update(self.auth_updates)
        self.public[str(P.E/'CONFIG-KEYS-AUTHORIZATION.json')]=encoded(auth)
        inputs={'originalTemplate':{'path':self.template_path,'sha256':P.sha(self.template)},
            'privateCopy':{'path':self.private_path,'expectedSha256':P.sha(self.template)},
            'publicInputs':{'synthetic':self.pin('/synthetic/public/old-input')}}
        self.public[str(P.INPUTS)]=encoded(inputs);self.input_sha=P.sha(encoded(inputs))
        review={'accepted':True,'openP1':0,'openP2':0,'diagnosticRunId':P.RUN,'sourcePin':self.pin(P.SOURCE)}
        self.public[str(P.E/'CONFIG-KEYS-PREFLIGHT-REVIEW.json')]=encoded(review)
        approval={'status':'APPROVED','diagnosticRunId':P.RUN,'sourceSha256':self.pin(P.SOURCE)['sha256'],
            'inputSha256':self.input_sha,'taskSha256':self.pin(P.OUT/'TASK.json')['sha256'],
            'authorizationSha256':self.pin(P.OUT/'CONTINUATION-AUTHORIZATION.json')['sha256'],
            'reviewSha256':P.sha(encoded(review)),'oneUse':True,'keyIdentityOnlyApproved':True,
            'keyIdentityAuthorizationSha256':P.sha(encoded(auth))}
        approval.update(self.approval_updates);self.public[str(P.E/'CONFIG-KEYS-APPROVAL.json')]=encoded(approval)
    def read(self,path,private=False,maximum=P.PUBLIC_MAX):
        path=str(path);assert path in self.public or path in (self.template_path,self.private_path)
        assert private==(path==self.private_path)
        if self.raise_at==path:raise OSError(SECRET)
        self.reads.append((path,private,maximum))
        raw=self.template if path in (self.template_path,self.private_path) else self.public[path]
        repeated=sum(row[0]==path for row in self.reads)>1
        if self.drift==path and repeated:raw+=b'changed'
        assert len(raw)<=maximum
        identity=(path,len(raw),P.sha(raw),2 if repeated and self.identity_drift==path else 1)
        return raw,identity
    def run(self):
        with mock.patch.object(P,'INPUT_SHA',self.input_sha), \
             mock.patch.object(P,'BASELINE_TASK_SHA',self.pin(P.OUT/'TASK.json')['sha256']), \
             mock.patch.object(P,'BASELINE_AUTH_SHA',self.pin(P.OUT/'CONTINUATION-AUTHORIZATION.json')['sha256']), \
             mock.patch.object(P,'CATALOG_SHA',self.pin(P.CATALOG)['sha256']), \
             mock.patch.object(P,'ARTIFACT_PINS',[self.pin('/synthetic/public/metadata'),self.pin(P.DONOR)]):
            return P.safe_project(self)


class KeyIdentityContracts(unittest.TestCase):
    def finite(self,value):
        text=json.dumps(value);self.assertNotIn(SECRET,text);self.assertNotIn('${JDY_DB_PASSWORD}',text)
        return value
    def test_01_catalog_alias_map_collision_and_legacy_are_finite(self):
        cat=catalog()
        value=self.finite(P.analyze(sample(b'jdy.dev-auth.enabled=false\npublic.optionName='+SECRET.encode()+b'\n'),cat,C))
        self.assertEqual(value['identificationStatus'],'COMPLETE');self.assertTrue(value['identityComplete'])
        self.assertEqual(value['observedUnknownNonTargetKeyCount'],2)
        self.assertEqual(value['legacyDevAuthState'],'EXACT_FALSE')
        self.assertEqual(next(x for x in value['identifiedUnknownKeys'] if x['canonicalId']=='public.option-name')['aliasUsed'],True)
        for data,state in [(b'', 'ABSENT'),(b'jdy.devAuth.enabled=false\n','EXACT_FALSE'),
            (b'jdy.dev-auth.enabled=false \n','OTHER'),(b'jdy.dev-auth.enabled=FALSE\n','OTHER'),
            (b'jdy.dev-auth.enabled='+SECRET.encode()+b'\n','OTHER')]:
            value=self.finite(P.analyze(sample(data),cat,C));self.assertEqual(value['legacyDevAuthState'],state)
        for data,canonical in [
            (b'public.option-name=x\npublic.optionName=y\n','public.option-name'),
            (b'spring.data.redisHost=opaque\n','spring.data.redis.host'),
            (b'jdy.dev-auth.enabled=false\njdy.devAuth.enabled=false\n',P.LEGACY),
            (b'public.map-name.'+SECRET.encode()+b'=x\npublic.mapName.'+SECRET.encode()+b'=y\n','public.map-name'),
            (b'public.map-name.foo-bar=x\npublic.mapName.FOO_bar=y\n','public.map-name')]:
            value=self.finite(P.analyze(sample(data),cat,C));self.assertEqual(value['identificationStatus'],'CONFLICT')
            self.assertFalse(value['identityComplete']);self.assertIn(canonical,value['normalizedDuplicateCanonicalKeyIds'])
        value=self.finite(P.analyze(sample(b'public.map-name.'+SECRET.encode()+b'=x\npublic.mapName.distinct=y\n'),cat,C))
        self.assertEqual(value['normalizedDuplicateCanonicalKeyIds'],[])
        self.assertEqual(value['identifiedUnknownKeys'],[{'canonicalId':'public.map-name','kind':'MAP_ENTRY','aliasUsed':True,'occurrences':2}])
        value=self.finite(P.analyze(sample(b'public.mapName.nested.'+SECRET.encode()+b'=x\n'),cat,C))
        self.assertEqual(value['identifiedUnknownKeys'][0]['canonicalId'],'public.map-name.nested')
        for data in (b'public.key-store=x\n',b'public.keystore=x\n'):
            value=self.finite(P.analyze(sample(data),cat,C));self.assertEqual(value['identificationStatus'],'CONFLICT')
            self.assertEqual(value['ambiguousCanonicalKeyIds'],['public.key-store','public.keystore'])
            self.assertEqual(value['identifiedUnknownKeys'],[])
        for key in ('public.OptionName','PUBLIC_OPTION_NAME','public.map-name.',SECRET):
            value=self.finite(P.analyze(sample((key+'=opaque\n').encode()),cat,C))
            self.assertEqual(value['remainingUnknownCount'],1);self.assertEqual(value['identifiedUnknownKeys'],[])
        for malformed in ('missing-ambiguity','missing-collision','duplicate-canonical'):
            bad=copy.deepcopy(cat)
            if malformed=='missing-ambiguity':bad['ambiguousAliases']=[]
            elif malformed=='missing-collision':bad['semanticCollisionGroups']=[]
            else:bad['rows'].append(copy.deepcopy(bad['rows'][0]))
            with self.assertRaises(P.Refused):P.catalog_index(bad)

    def test_02_new_public_gate_two_closed_runs_and_double_cut_precede_output(self):
        io=MemoryIO();value=self.finite(io.run());self.assertEqual(value['status'],'PROJECTED')
        self.assertEqual(value['candidateWrites'],0);self.assertTrue(value['keyIdentityOnly']);self.assertNotIn('candidateFiles',value)
        first_private=next(i for i,row in enumerate(io.reads) if row[1])
        for path in [P.E/'CONFIG-KEYS-AUTHORIZATION.json',*P.PUBLIC.values(),P.DONOR,Path('/synthetic/public/metadata')]:
            self.assertTrue(any(row[0]==str(path) for row in io.reads[:first_private]))
        for key,bad in [('phase','CONFIG_COMPAT'),('diagnosticRunId','old-run'),('retainedOwnerRunId','old-owner'),
            ('approved',False),('maximumAdditionalKeyIdentityProjections',True),('maximumAdditionalKeyIdentityProjections',2),
            ('candidateWrites',1),('businessRuns',False),('newResources',1),('cleanup',True),('restore',True),
            ('baselineTaskSha256','0'*64),('extra',SECRET)]:
            io=MemoryIO();io.auth_updates[key]=bad;io.refresh();value=self.finite(io.run())
            self.assertEqual(value['status'],'REFUSED');self.assertFalse(any(row[1] for row in io.reads))
        for key in P.PUBLIC:
            io=MemoryIO();io.pin_updates[key]={'path':'/synthetic/private/'+SECRET};io.refresh()
            value=self.finite(io.run());self.assertEqual(value['status'],'REFUSED');self.assertFalse(any(row[1] for row in io.reads))
        for prefix in ('first','compat'):
            for suffix,change in [('ProjectionPin',{'candidateFiles':{}}),('ExecutionPin',{'closed':False}),
                ('ExecutionPin',{'childExitCode':False}),('OuterAttestationPin',{'actualOuterExitCode':1})]:
                io=MemoryIO();io.record_updates[prefix+suffix]=change;io.refresh();value=self.finite(io.run())
                self.assertEqual(value['status'],'REFUSED');self.assertFalse(any(row[1] for row in io.reads))
        for key,bad in [('keyIdentityOnlyApproved',False),('oneUse',False),('sourceSha256','0'*64),
            ('inputSha256','0'*64),('keyIdentityAuthorizationSha256','0'*64)]:
            io=MemoryIO();io.approval_updates[key]=bad;io.refresh();value=self.finite(io.run())
            self.assertEqual(value['status'],'REFUSED');self.assertFalse(any(row[1] for row in io.reads))
        for path in [P.CATALOG,P.DONOR,P.E/'CONFIG-KEYS-AUTHORIZATION.json',*P.PUBLIC.values(),
                     Path('/synthetic/public/metadata'),Path('/synthetic/public/old-input'),
                     Path('/synthetic/public/template'),Path('/synthetic/retained/private')]:
            io=MemoryIO();io.identity_drift=str(path);value=self.finite(io.run())
            self.assertEqual(value['status'],'REFUSED');self.assertEqual(value['code'],'INPUT_CHANGED')
        io=MemoryIO();io.public['/synthetic/public/metadata']+=b'changed'
        # Pin changes before admission are not authorized by the fixed production pin.
        original=io.pin('/synthetic/public/metadata');original['sha256']='0'*64
        with mock.patch.object(P,'ARTIFACT_PINS',[original]),mock.patch.object(P,'INPUT_SHA',io.input_sha), \
             mock.patch.object(P,'BASELINE_TASK_SHA',io.pin(P.OUT/'TASK.json')['sha256']), \
             mock.patch.object(P,'BASELINE_AUTH_SHA',io.pin(P.OUT/'CONTINUATION-AUTHORIZATION.json')['sha256']), \
             mock.patch.object(P,'CATALOG_SHA',io.pin(P.CATALOG)['sha256']):
            self.assertEqual(self.finite(P.safe_project(io))['code'],'PUBLIC_PIN_CHANGED')
        self.assertFalse(any(row[1] for row in io.reads))
        io=MemoryIO(sample(b'jdy.dev-auth.enabled=false\n'))
        self.assertEqual(self.finite(io.run())['code'],'BASELINE_UNKNOWN_MISMATCH')
        io=MemoryIO();io.raise_at=io.private_path
        self.assertEqual(self.finite(io.run())['code'],'GENERIC_UNKNOWN')

    def test_03_public_catalog_reproduction_frozen_donor_and_outer_derivation(self):
        raw=P.CATALOG.read_bytes();self.assertEqual(P.sha(raw),P.CATALOG_SHA)
        full=P.obj(raw);rows,aliases,maps,collisions=P.catalog_index(full)
        self.assertEqual(len(rows),1932);self.assertEqual(len(aliases),8663)
        self.assertEqual(sum(row['kind']=='MAP_PARENT' for row in rows.values()),58)
        self.assertEqual(len(full['semanticCollisionGroups']),16)
        plan_path=P.E/'config-key-catalog-public-plan.json';plan_raw=plan_path.read_bytes()
        self.assertEqual(P.sha(plan_raw),'b2ba978451eba678b3b10ec37bbcda0ce45f158c0246bb3a05ad9588c715c402')
        plan=json.loads(plan_raw)
        self.assertEqual(raw,(json.dumps(plan['catalog'],ensure_ascii=False,sort_keys=True,separators=(',',':'))+'\n').encode())
        names=set()
        for source in plan['metadataSources']:
            data=Path(source['jarPin']['path']).read_bytes()
            self.assertEqual(len(data),source['jarPin']['bytes']);self.assertEqual(P.sha(data),source['jarPin']['sha256'])
            with zipfile.ZipFile(io.BytesIO(data)) as jar:
                for entry in source['entries']:
                    self.assertIn(entry['entry'],('META-INF/spring-configuration-metadata.json','META-INF/additional-spring-configuration-metadata.json'))
                    metadata=jar.read(entry['entry']);self.assertEqual(len(metadata),entry['bytes']);self.assertEqual(P.sha(metadata),entry['sha256'])
                    names.update(row['name'] for row in json.loads(metadata).get('properties',[]))
        self.assertEqual(len(names),1908);self.assertTrue(names<=set(rows));self.assertEqual(len(set(rows)-names),24)
        for row in full['rows']:
            segments=[]
            for part in row['canonicalId'].split('.'):
                pieces=part.split('-')
                segments.append(set([part,pieces[0]+''.join(x[:1].upper()+x[1:] for x in pieces[1:]),'_'.join(pieces),''.join(pieces)]))
            self.assertEqual(set(row['aliases']),{'.'.join(parts) for parts in itertools.product(*segments)})
        for item in P.ARTIFACT_PINS:
            data=Path(item['path']).read_bytes();self.assertEqual(len(data),item['bytes']);self.assertEqual(P.sha(data),item['sha256'])
        old=(ROOT/'scripts/run_config.py').read_text();new=(ROOT/'scripts/run_config_keys.py').read_text()
        new=new.replace('/keys/project.py','/scripts/config_projection.py').replace('CONFIG-KEYS-','CONFIG-').replace('.private-config-keys-','.private-config-').replace('keyIdentityOnlyApproved','privateCandidateApproved')
        self.assertEqual(ast.dump(ast.parse(old)),ast.dump(ast.parse(new)))
        self.assertEqual(P.sha(P.DONOR.read_bytes()),P.DONOR_SHA)
        self.assertEqual(C['parse_properties'].__code__.co_filename,str(P.DONOR))
        self.assertNotIn('write_candidate',P.ActualIO.__dict__)
        self.assertFalse(any(isinstance(node,ast.Import) and any(alias.name in ('subprocess','socket') for alias in node.names) for node in ast.walk(ast.parse(SOURCE.read_text()))))


if __name__=='__main__':unittest.main(verbosity=2)

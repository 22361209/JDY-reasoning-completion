"""Pure mocks prove durable collection survives conflicts and malformed success."""
import importlib.util,json,pathlib,types
P=pathlib.Path(__file__).resolve().parents[1]
def model(mode):
 s=importlib.util.spec_from_file_location('a153_collection_'+mode,P/'control-r2.py');m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
 written={};m.check=lambda:{'entryPin':{'path':'synthetic-entry'},'approvedPlanPin':{'path':'synthetic-plan'},'maximumSeconds':1800}
 m.check_ready=lambda:None;m.unused=lambda:None
 m.pin=lambda q:{'path':str(q),'sha256':'0'*64,'bytes':1}
 m.put=lambda q,v:written.__setitem__(pathlib.Path(q).name,v)
 life={'closed':True,'exitCode':0,'failureCode':None,'cancelled':False,'startedNs':1}
 m.supervisor.run_process=lambda *a:life
 original_exists=m.os.path.lexists;original_lstat=m.pathlib.Path.lstat
 m.os.path.lexists=lambda q:str(q).endswith('-RESULT.json') or (mode=='conflict' and str(q).endswith('-FAILURE.json'))
 m.pathlib.Path.lstat=lambda q:types.SimpleNamespace(st_uid=m.os.getuid(),st_mode=0o100600,st_nlink=1,st_mtime_ns=2)
 def read(q):
  if str(q).endswith('-FAILURE.json'):return {'runId':m.RUN,'task':'A153','ok':False,'firstFailure':{'stage':'SYNTHETIC_FIRST','code':'A153_TEST_FIRST'}}
  return {'runId':m.RUN,'entry':'A153','ok':True,'businessAccepted':True,'actualRuntimeExecuted':True,'synthetic':False}
 m.read=read
 try:m.launch()
 finally:m.os.path.lexists=original_exists;m.pathlib.Path.lstat=original_lstat
 assert 'RESULT-COLLECTION.json' in written and 'OUTER-RESULT.json' in written
 assert not written['OUTER-RESULT.json']['ok']
 expected='A153_CONFLICTING_PUBLIC_RESULTS' if mode=='conflict' else 'A153_PUBLIC_SUCCESS_SHAPE_UNPROVEN'
 assert expected in written['OUTER-RESULT.json']['collectionErrors']
 if mode=='conflict':assert written['RESULT-COLLECTION.json']['records'][1]['result']['firstFailure']['code']=='A153_TEST_FIRST'
 return {'case':mode,'passed':True,'nativeStarts':0}
if __name__=='__main__':print(json.dumps({'tests':[model('conflict'),model('missing-success-shape')],'nativeStarts':0}))

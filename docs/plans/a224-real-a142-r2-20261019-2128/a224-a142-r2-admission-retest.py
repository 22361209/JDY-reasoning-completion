"""Read-only complete admission before the single new isolated A142 call."""
import importlib.util,json,pathlib,sys,time,traceback
sys.dont_write_bytecode=True
R=pathlib.Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository');W=R/'tools/a224-a119-java-config-recovery/next-a142-execution-r4';O=pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-real-a142-r2-20261019-2128')
s=importlib.util.spec_from_file_location('a142_public_admission',W/'launch.py');m=importlib.util.module_from_spec(s);s.loader.exec_module(m);started=time.monotonic()
spec=m.json_read(O/'EXECUTION-SPEC.json');out={'task':'A142','runId':spec['runId'],'kind':'READONLY_COMPLETE_ADMISSION','actualRuns':0,'nativeOperations':0,'privateContentsRead':False,'credentialInitializations':0,'approvalClaims':0,'sourcePin':m.pin(pathlib.Path(__file__).resolve()),'launchPin':m.pin(W/'launch.py')}
try:
 spec,snapshot=m.admission(O/'EXECUTION-SPEC.json',fresh=True);out.update(admissionPassed=True,sourceFreezePin=snapshot['sourceFreezePin'],specPin=snapshot['specPin'])
except BaseException as error:out.update(admissionPassed=False,exceptionType=type(error).__name__,publicStack=[{'file':f.filename,'line':f.lineno,'function':f.name} for f in traceback.extract_tb(error.__traceback__)])
out['elapsedSeconds']=time.monotonic()-started;m.put(O/'evidence/READONLY-ADMISSION-RETEST.json',out);print(json.dumps({k:out[k] for k in ['task','kind','admissionPassed','elapsedSeconds','actualRuns','nativeOperations']}));sys.exit(0 if out['admissionPassed'] else 1)

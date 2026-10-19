"""Read-only reproduction of the previously failing whole admission call."""
import importlib.util,json,pathlib,sys,time,traceback
sys.dont_write_bytecode=True
R=pathlib.Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository');W=R/'tools/a224-a119-java-config-recovery/next-a136-execution-r3';O=pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-real-a136-20261019-2049/revision-r2')
s=importlib.util.spec_from_file_location('a136_fixed_public_admission',W/'launch.py');m=importlib.util.module_from_spec(s);s.loader.exec_module(m);started=time.monotonic()
out={'task':'A136','runId':'5c10dd82f694406fb17277e012047778','kind':'READONLY_MINIMUM_FAILED_ADMISSION_RETEST','actualRuns':0,'nativeOperations':0,'privateContentsRead':False,'credentialInitializations':0,'approvalClaims':0,'sourcePin':m.pin(pathlib.Path(__file__).resolve()),'fixedLaunchPin':m.pin(W/'launch.py'),'originalFailurePin':m.pin(O.parent/'evidence/PRE-ATTEMPT-ADMISSION-FAILURE.json')}
try:
 spec,snapshot=m.admission(O/'EXECUTION-SPEC.json',fresh=True);out.update(admissionPassed=True,frontendCanonicalPinsAccepted=375,sourceFreezePin=snapshot['sourceFreezePin'],specPin=snapshot['specPin'])
except BaseException as error:out.update(admissionPassed=False,exceptionType=type(error).__name__,publicStack=[{'file':f.filename,'line':f.lineno,'function':f.name} for f in traceback.extract_tb(error.__traceback__)])
out['elapsedSeconds']=time.monotonic()-started;m.put(O/'evidence/READONLY-ADMISSION-RETEST.json',out);print(json.dumps({k:out[k] for k in ['task','kind','admissionPassed','elapsedSeconds','actualRuns','nativeOperations']}));sys.exit(0 if out['admissionPassed'] else 1)

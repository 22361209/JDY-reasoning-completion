"""Root one-use outer for the two reviewed finite diagnostic controllers.

No private input is read here. Child captures stay private; only the frozen
controllers' bounded JSON may be published after their outer process closes.
"""
from pathlib import Path
import datetime
import hashlib
import json
import math
import re
import os
import signal
import subprocess
import sys
import time

R = Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository')
T = R / 'tools/a224-a119-java-config-recovery'
O = Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-java-config-recovery-20261019-1337')
E = O / 'evidence'
RUN = 'f3a5836281174bf3a3a56bf54c65ddea'
OWNER = '1e70b110ef0647d08584a0a24a46facd'
PYTHON = Path('/Users/linzhenyue/.local/share/uv/python/cpython-3.11.15-macos-aarch64-none/bin/python3.11')
PYTHON_SHA = '68100c5188b837802c7ae52398389d121b1c063ed244dec11649775b539c3a30'
SPECS = {'BINDER': (T/'scripts/binder_candidate_execution.py', T/'binder/MANIFEST.json', 62),
         'STATE': (T/'state/controller.py', T/'state/source-manifest.json', 125)}

def pin(path):
    data = path.read_bytes()
    return {'path': str(path), 'sha256': hashlib.sha256(data).hexdigest(), 'bytes': len(data)}

def put(path, value):
    with path.open('x') as stream:
        json.dump(value, stream, ensure_ascii=False, indent=2)
        stream.write('\n'); stream.flush(); os.fsync(stream.fileno())
    fd = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY)
    try: os.fsync(fd)
    finally: os.close(fd)

def check(condition):
    if not condition: raise ValueError('OUTER_REFUSED')

def admission(phase):
    check(phase in SPECS)
    source, manifest, seconds = SPECS[phase]
    approval_path, review_path = E/(phase+'-APPROVAL.json'), E/(phase+'-PREFLIGHT-REVIEW.json')
    approval = json.loads(approval_path.read_bytes()); review = json.loads(review_path.read_bytes())
    check(review['accepted'] is True and type(review['openP1']) is int and review['openP1'] == 0
          and type(review['openP2']) is int and review['openP2'] == 0
          and review['diagnosticRunId'] == RUN and review['sourcePin'] == pin(source)
          and review['runnerPin'] == pin(Path(__file__)) and review['manifestPin'] == pin(manifest)
          and review['taskPin'] == pin(O/'TASK.json')
          and review['authorizationPin'] == pin(O/'CONTINUATION-AUTHORIZATION.json'))
    check(approval['diagnosticRunId'] == RUN and pin(PYTHON)['sha256'] == PYTHON_SHA)
    if phase == 'BINDER':
        check(approval['status'] == 'APPROVED' and approval['oneUse'] is True
              and approval['sourceSha256'] == pin(source)['sha256']
              and approval['reviewSha256'] == pin(review_path)['sha256']
              and approval['manifestSha256'] == pin(manifest)['sha256'])
    else:
        check(approval['approved'] is True and approval['retainedOwnerRunId'] == OWNER
              and approval['stateManifestSha256'] == pin(manifest)['sha256']
              and review['bindingsPin'] == pin(T/'state/bindings.json')
              and approval['bindingsSha256'] == review['bindingsPin']['sha256'])
    return source, seconds, {'source':pin(source),'manifest':pin(manifest),'approval':pin(approval_path),
        'review':pin(review_path),'runner':pin(Path(__file__)),'task':pin(O/'TASK.json'),
        'authorization':pin(O/'CONTINUATION-AUTHORIZATION.json')}

def unique_json(data):
    def pairs(items):
        out={}
        for key,value in items:
            check(key not in out);out[key]=value
        return out
    return json.loads(data,object_pairs_hook=pairs,parse_constant=lambda _:check(False))

def count(value, maximum):
    return type(value) is int and 0<=value<=maximum

def digest(value):
    return type(value) is str and re.fullmatch('[0-9a-f]{64}',value) is not None

def validate(value, phase):
    check(type(value) is dict and value['diagnosticRunId']==RUN and value['retainedOwnerRunId']==OWNER)
    if phase=='BINDER':
        keys={'status','diagnosticRunId','retainedOwnerRunId','code','binderJvmDispatchAttempts',
            'helperChildStarted','helperChildClosed','processGroupEmpty','outputDescriptorsClosed','unknown',
            'childResult','elapsedSeconds','manifestSha256','lifecycleSha256','configProjectionSha256',
            'privateRawContentExported','businessRuns','wholeOrdinalAccepted'}
        check(set(value)==keys and value['status'] in ('VERIFIED','REFUSED')
              and value['code'] in ('OK','ADMISSION_REFUSED','PUBLIC_PIN_CHANGED','CONFIG_NOT_CLOSED',
                  'PRIVATE_MAPPING_REFUSED','INPUT_CHANGED','BINDER_PROCESS_REFUSED','BINDER_CLOSURE_UNKNOWN',
                  'BINDER_CANCELLED','BINDER_TIMEOUT')
              and value['privateRawContentExported'] is False and value['wholeOrdinalAccepted'] is False
              and count(value['businessRuns'],0) and count(value['binderJvmDispatchAttempts'],1)
              and all(type(value[k]) is bool for k in ('helperChildStarted','helperChildClosed','processGroupEmpty','outputDescriptorsClosed','unknown'))
              and all(digest(value[k]) for k in ('manifestSha256','lifecycleSha256'))
              and (value['configProjectionSha256'] is None or digest(value['configProjectionSha256']))
              and (value['elapsedSeconds'] is None or (type(value['elapsedSeconds']) in (int,float) and math.isfinite(value['elapsedSeconds']) and value['elapsedSeconds']>=0)))
        if value['status']=='VERIFIED':
            check(value['code']=='OK' and value['helperChildStarted'] is True and value['helperChildClosed'] is True
                  and value['processGroupEmpty'] is True and value['outputDescriptorsClosed'] is True
                  and value['unknown'] is False and value['binderJvmDispatchAttempts']==1)
            child=value['childResult']
            childkeys={'schemaVersion','diagnosticRunId','status','code','keyCount','bound','originalConstructorCompleted',
                'profileGuardCompleted','strictEmptyProfiles','applicationContextStarted','databaseConnections','networkConnections'}
            check(type(child) is dict and set(child)==childkeys and type(child['schemaVersion']) is int
                  and child['schemaVersion']==1 and child['diagnosticRunId']==RUN and child['status']=='VERIFIED'
                  and child['code']=='OK' and type(child['keyCount']) is int and child['keyCount']==17
                  and all(child[k] is True for k in ('bound','originalConstructorCompleted','profileGuardCompleted','strictEmptyProfiles'))
                  and child['applicationContextStarted'] is False and count(child['databaseConnections'],0) and count(child['networkConnections'],0))
        else:check(value['unknown'] is True and value['childResult'] is None and value['code']!='OK')
    else:
        keys={'status','diagnosticRunId','retainedOwnerRunId','classification','finiteReasons','databaseIdentity','counts',
            'connectionCount','transactionCount','redisRequests','redisCounts','nativeStable','closed','processGroupEmpty',
            'outputDescriptorsClosed','unknown','sourcePins','resourcesMutated','reuseAuthorized','cleanupAuthorized','businessAccepted'}
        reasons={'STATE_UNKNOWN','STATE_SHAPE_REFUSED','STATE_DEADLINE','STATE_CANCELLED','SOURCE_REFUSED','ADMISSION_REFUSED',
            'CREDENTIAL_METADATA_REFUSED','NATIVE_REFUSED','NATIVE_DAEMON_CHANGED','NATIVE_INVENTORY_CHANGED',
            'NATIVE_RESOURCE_CHANGED','NATIVE_IMAGE_CHANGED','DATABASE_IDENTITY_REJECTED','DATABASE_BUDGET_REJECTED',
            'DATABASE_CONTRACT_REJECTED','DATABASE_DRIFT','SEED_CREDENTIAL_REJECTED','BRIDGE_UNKNOWN',
            'REDIS_REFUSED','REDIS_NOT_EMPTY','CLOSE_UNKNOWN'}
        check(set(value)==keys and value['status'] in ('PROJECTED','REFUSED')
              and all(value[k] is False for k in ('resourcesMutated','reuseAuthorized','cleanupAuthorized','businessAccepted'))
              and all(type(value[k]) is bool for k in ('nativeStable','closed','processGroupEmpty','outputDescriptorsClosed','unknown'))
              and count(value['connectionCount'],1) and count(value['transactionCount'],3) and count(value['redisRequests'],1)
              and type(value['finiteReasons']) is list and len(value['finiteReasons'])<=4
              and all(type(x) is str and x in reasons for x in value['finiteReasons']))
        check(type(value['sourcePins']) is list and len(value['sourcePins'])<=22)
        manifest=unique_json((T/'state/source-manifest.json').read_bytes())
        paths={x['path'] for x in manifest['files']+manifest['tools']}|{str(T/'state/source-manifest.json'),str(E/'STATE-APPROVAL.json')}
        for item in value['sourcePins']:
            check(type(item) is dict and set(item)=={'path','realpath','sha256','bytes'}
                  and item['path'] in paths and item['realpath']==item['path'] and digest(item['sha256'])
                  and count(item['bytes'],268435456))
        redis=value['redisCounts']
        if redis is not None:
            check(type(redis) is dict and set(redis)=={'databases','keys','expires','empty'}
                  and count(redis['databases'],16) and count(redis['keys'],2**63-1) and count(redis['expires'],redis['keys'])
                  and type(redis['empty']) is bool and redis['empty']==(redis['keys']==0))
        if value['status']=='PROJECTED':
            check(value['closed'] is True and value['nativeStable'] is True and value['unknown'] is False
                  and value['processGroupEmpty'] is True and value['outputDescriptorsClosed'] is True
                  and value['classification'] in ('BOOTSTRAP_ONLY','COMPLETE_SEED_ONLY') and value['finiteReasons']==[]
                  and value['connectionCount']==1 and value['redisRequests']==1 and redis is not None and redis['empty'])
            identity=value['databaseIdentity']
            expected={'systemIdentifier':'7698241349532549158','databaseOid':'16384','database':'a119_owned','currentUser':'isolatedrole'}
            check(type(identity) is dict and set(identity)==set(expected)|{'serverVersion','readOnly'}
                  and all(identity[k]==v for k,v in expected.items()) and identity['readOnly'] is True
                  and type(identity['serverVersion']) is str and re.fullmatch('16[0-9]{4}',identity['serverVersion']) is not None)
            expected_counts={'flyway':0,'seedUsers':0,'accountSets':0,'businessTables':0,'businessRows':0,'seedCredentialVerified':0}
            if value['classification']=='COMPLETE_SEED_ONLY':expected_counts.update(flyway=129,seedUsers=3,accountSets=1,businessTables=83,seedCredentialVerified=3)
            check(type(value['counts']) is dict and value['counts']==expected_counts and all(type(x) is int for x in value['counts'].values())
                  and value['transactionCount']==(2 if value['classification']=='BOOTSTRAP_ONLY' else 3))
        else:check(value['unknown'] is True and value['classification']=='UNKNOWN' and value['databaseIdentity'] is None and value['counts'] is None)
    return value

def run(phase):
    os.umask(0o077)
    source, seconds, pins = admission(phase)
    start = time.monotonic()
    put(E/(phase+'-ATTEMPT.json'), {'diagnosticRunId':RUN,'phase':phase,
        'startedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'pins':pins,
        'maximumAttempts':1,'businessRuns':0})
    cancelled = []
    def defer(number, _frame): cancelled.append(number)
    previous = {number:signal.signal(number,defer) for number in (signal.SIGHUP,signal.SIGINT,signal.SIGTERM)}
    child=None; closed=False; timed_out=False; forced=False; failure=None; result_pin=None; value=None
    stdout=O/('.private-'+phase.lower()+'-stdout');stderr=O/('.private-'+phase.lower()+'-stderr')
    try:
        with stdout.open('xb') as out, stderr.open('xb') as err:
            try:
                check(not cancelled)
                # Verify source/approval/review once more immediately before dispatch.
                check(admission(phase)[2] == pins)
                check(not cancelled)
                child=subprocess.Popen([str(PYTHON),'-I','-B','-S',str(source)],cwd=R,
                    stdin=subprocess.DEVNULL,stdout=out,stderr=err,start_new_session=True,
                    env={'PATH':'/usr/bin:/bin','LANG':'C','LC_ALL':'C','PYTHONDONTWRITEBYTECODE':'1'})
                while child.poll() is None and not cancelled:
                    remaining=seconds-(time.monotonic()-start)
                    if remaining<=0: timed_out=True;break
                    try: child.wait(timeout=min(.2,remaining))
                    except subprocess.TimeoutExpired: pass
            finally:
                if child is not None:
                    if child.poll() is None:
                        # Controllers handle TERM and drain their separate child groups.
                        child.terminate()
                        try: child.wait(timeout=10)
                        except subprocess.TimeoutExpired:
                            forced=True;child.kill()
                    try: child.wait(timeout=3);closed=True
                    except subprocess.TimeoutExpired: failure='OUTER_CLOSURE_UNKNOWN'
        if closed and not forced and not timed_out and not cancelled and child.returncode in (0,1) and stderr.stat().st_size==0 and 0<stdout.stat().st_size<=262144:
            value=validate(unique_json(stdout.read_bytes()),phase)
            check((value['status']=='REFUSED') == (child.returncode==1))
            put(E/(phase+'-PROJECTION.json'),value);result_pin=pin(E/(phase+'-PROJECTION.json'))
    except BaseException:
        failure=failure or 'CONTROLLER_OR_PUBLICATION_FAILED'
    finally:
        receipt={'diagnosticRunId':RUN,'retainedOwnerRunId':OWNER,'phase':phase,
            'closed':closed,'childStarted':child is not None,'childExitCode':child.returncode if child else None,
            'timedOut':timed_out,'cancelled':bool(cancelled),'forcedKill':forced,'failure':failure,
            'elapsedSeconds':time.monotonic()-start,'stdout':pin(stdout) if stdout.exists() else None,
            'stderr':pin(stderr) if stderr.exists() else None,'result':result_pin,
            'privateRawContentExported':False,'businessRuns':0,'cleanupAttempted':False,'wholeOrdinalAccepted':False}
        try: put(E/(phase+'-EXECUTION.json'),receipt)
        finally:
            for number,handler in previous.items():signal.signal(number,handler)
    print(json.dumps(receipt,sort_keys=True))
    return 0 if result_pin and closed and not failure and not forced and not timed_out and not cancelled and child.returncode==0 else 1

if __name__=='__main__':
    try:
        check(len(sys.argv)==2)
        code=run(sys.argv[1])
    except BaseException:
        print(json.dumps({'status':'REFUSED','code':'OUTER_ADMISSION_OR_CLAIM_REFUSED','businessRuns':0,'wholeOrdinalAccepted':False}))
        code=1
    sys.exit(code)

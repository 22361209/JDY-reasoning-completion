import pathlib,json,hashlib,datetime,os,importlib.util,subprocess,sys
R=pathlib.Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository');T=R/'tools/a224-a119-java-config-recovery';C=json.loads(pathlib.Path('/private/tmp/a224-current-a220-prefix.json').read_text());O=pathlib.Path(C['outputRoot']);P=pathlib.Path(C['package']);mode=sys.argv[1];assert mode in C['modes'];M=C['modes'][mode];E=pathlib.Path(M['reportingRoot'])/'evidence'
s=importlib.util.spec_from_file_location('public_pin_utilities',T/'next-a142-execution-r5/launch.py');u=importlib.util.module_from_spec(s);s.loader.exec_module(u)
def read(p):return json.loads(pathlib.Path(p).read_text())
def pin(p):return u.pin(pathlib.Path(p))
def p4(p):
 q=pin(p);return {'path':q['path'],'realpath':str(pathlib.Path(p).resolve()),'sha256':q['sha256'],'bytes':q['bytes']}
def put(p,v):u.put(pathlib.Path(p),v)
p=read(M['proposalPath']);forecast=read(M['forecastPath']);assert p['runId']==M['runId'] and p['executionMode']==mode and p['reportingRoot']==M['reportingRoot'] and p['ports']=={'backend':19420,'frontend':16420,'pg':55220,'redis':64220}
assert forecast['proposalPin']==pin(M['proposalPath']) and forecast['status']=='PUBLIC_FORECAST_WITHIN_ORIGINAL_LIMIT' and forecast['ownerFields']==23 and forecast['preparedPinsCount']==len(p['inputs']['inputPins'])+251 and all(x['withinOriginalLimits'] for x in forecast['allEightActorBounds']) and forecast['limitUnchanged']==1048576
src=read(O/'evidence/SOURCE-REVIEW.json');assert src['sourceAccepted'] and src['openP1']==src['openP2']==0
code="const f=await import('node:fs/promises'),c=await import('node:crypto');process.stdout.write(c.createHash('sha256').update(JSON.stringify(JSON.parse(await f.readFile(process.argv[1],'utf8')))).digest('hex'))"
r=subprocess.run(['/opt/homebrew/Cellar/node/26.5.1/bin/node','--input-type=module','-e',code,M['proposalPath']],capture_output=True,text=True,check=True);digest=r.stdout;assert len(digest)==64 and set(digest)<=set('0123456789abcdef')
approval={'status':'APPROVED','approved':True,'approvalId':'a220-codex-'+p['runId']+'-one','scope':p['approvalScope'],'proposalSha256':digest,'runId':p['runId'],'budget':p['budget'],'claimDirectory':p['claimDirectory'],'oneRun':True,'initialProvisioning':True,'privateCredentialInitialization':True,'stockAdjustmentCapabilityForFence':True,'operator':'codex','normalUiPasswordLoginApproved':True,'normalUiSensitivePasswordApproved':True,'automaticPasswordApiLogin':False,'humanReadinessClaim':False,'formalWrites':False,'fullRuns':False,'authorizationReference':pin(O/'CONTINUATION-AUTHORIZATION.json'),'executionMode':mode}
put(M['approvalPath'],approval)
paths={pathlib.Path(x['path']) for x in p['inputs']['inputPins']}
for q in P.rglob('*'):
 if q.is_file() and not any(x.startswith('codex-ui-') for x in q.relative_to(P).parts):paths.add(q)
paths.update(pathlib.Path(x) for x in [M['proposalPath'],M['approvalPath'],M['forecastPath']]);paths.add(pathlib.Path(C['stageRoot'])/'TASK.json');paths.add(pathlib.Path(C['stageRoot'])/'PREFIX-SCOPE-ADDENDUM.json');paths.update(O/n for n in ['CURRENT-14-STATUS.json','CONTINUATION-AUTHORIZATION.json','evidence/PREPARATION-BASELINE.json','evidence/SOURCE-REVIEW.json','evidence/ROOT-EXECUTION-REVIEW.json'])
paths.add(pathlib.Path(C['stageRoot'])/'TWO-BLOCKER-SCOPE-ADDENDUM.json');paths.add(pathlib.Path('/private/tmp/a224-a220-prefix-observation.py'));paths.update(pathlib.Path('/private/tmp')/n for n in ['a224-current-a220-prefix.json','a224-a220-prefix-baseline.py','a224-a220-prefix-prepare.py','a224-a220-prefix-protection.py','a224-a220-prefix-launch.py']);paths.update([T/'next-a142-execution-r5/launch.py',T/'resume/runner.py',R/'tools/a224-a119-java-fresh/protection.py'])
if mode=='full':
 prev='short'
 for n in ['A220-RESULT.json','A220-OUTER-RESULT.json','POSTFLIGHT.json','ACTUAL-REVIEW.json']:paths.add(O/prev/'evidence'/n)
freeze={'task':'A220','mode':mode,'runId':p['runId'],'createdAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'files':[p4(q) for q in sorted(paths)]};F=pathlib.Path(M['reportingRoot'])/'SOURCE-FREEZE.json';put(F,freeze)
spec={'task':'A220','mode':mode,'runId':p['runId'],'status':'AUTHORIZED_SINGLE_ATTEMPT','proposalPin':pin(M['proposalPath']),'approvalPin':pin(M['approvalPath']),'sourceFreezePin':pin(F),'entryPin':pin(P/'prefix-entry.mjs'),'readyPath':M['readyPath'],'outputRoot':M['reportingRoot'],'preflightReviewPath':str(E/'FINAL-PREFLIGHT-REVIEW.json'),'maximumSeconds':600};put(M['specPath'],spec)
print(json.dumps({'task':'A220','mode':mode,'runId':p['runId'],'frozenFiles':len(freeze['files']),'completePreparedOwnerPins':forecast['preparedPinsCount'],'ownerUtf8UpperBound':forecast['utf8BytesUpperBound'],'ownerUtf16UpperBound':forecast['javaUtf16CodeUnitsUpperBound'],'actualRuns':0}))

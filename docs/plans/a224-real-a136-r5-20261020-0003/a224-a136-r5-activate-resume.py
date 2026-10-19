import datetime,hashlib,json,os,pathlib,subprocess
R=pathlib.Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository');T=R/'tools/a224-a119-java-config-recovery';O=pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-real-a136-r5-20261020-0003');D=R/'docs/plans'/O.name;E=O/'evidence';P=T/'next-a136/integration-v7';W=T/'next-a136-execution-r7';prior=O.parent/'a224-real-a136-r4-20261019-2325'
def pin(q):
 b=q.read_bytes();return {'path':str(q),'sha256':hashlib.sha256(b).hexdigest(),'bytes':len(b)}
def put(q,v):
 q.parent.mkdir(parents=True,exist_ok=True);fd=os.open(q,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
 with os.fdopen(fd,'w') as f:json.dump(v,f,ensure_ascii=False,indent=2);f.write('\n')
receipt=json.loads((prior/'DELIVERY-RECEIPT.json').read_text());head=subprocess.check_output(['git','rev-parse','HEAD'],cwd=R,text=True).strip();assert receipt['commit']==head and receipt['bareTreeMatches'] and receipt['totalBusinessInvocations']==36
assert not subprocess.check_output(['git','diff','--cached','--name-only'],cwd=R,text=True).strip()
sourceReview=prior/'evidence/P7-WR7-INDEPENDENT-REVIEW.json';v=json.loads(sourceReview.read_text());assert v['sourceAccepted'] and v['openP1']==v['openP2']==0
task=json.loads((O/'TASK.json').read_text()); proposal=json.loads((P/'evidence/A136-PROPOSAL-UNAPPROVED.json').read_text())
context={'outputRoot':str(O),'docRoot':str(D),'package':str(P),'wrapper':str(W),'baseCommit':head,'runId':proposal['runId'],'priorPostflight':str(prior/'evidence/POSTFLIGHT.json'),'expectedNativeCounts':{'containers':39,'volumes':37,'networks':19}};put(pathlib.Path('/private/tmp/a224-current-a136-r5.json'),context)
text='当前唯一活动A136 ordinal112修复后r5准入准备：P7/Wr7创建响应guard与失败报告最小修复；4项request纯验证通过且首harness失败保留。原9+7、10UI/4表单/9注销、105表备份恢复/fullCAS/身份/资源清理标准不变。A224仍8/14，已完成真实调用36。原6343与39C37V19N旧现场保护。用户硬截止2026-10-19T16:20:33Z（北京时间00:20:33），届时A136未整项通过即暂停；不晚于16:09Z开始一次600秒执行。A153最后、A225未启动。当前未准入实际执行。'
q=R/'docs/09-交接清单.md';s=q.read_text();end=s.index('\n---\n',4)+5;q.write_text((s[:end]+'\n**'+text+'**\n任务包 `plans/'+O.name+'/TASK.json`。以下为历史。\n'+s[end:]).rstrip()+'\n')
q=R/'docs/12-当前批次验收清单.md';s=q.read_text().replace('title: A224 A136 r4失败检查点','title: A224 A136 r5真实验收准备',1).replace('# A224 A136 r4失败检查点','# A224 A136 r5真实验收准备',1);end=s.index('\n# ');he=s.index('\n',end+1);s=s[:he+1]+'\n'+text+'任务包 `plans/'+O.name+'/TASK.json`。以下为历史。\n'+s[he+1:];q.write_text(s.rstrip()+'\n')
print(json.dumps({'task':'A136','phase':'ACTIVATED_PUBLIC_PREPARATION','baseCommit':head,'callsBefore':36,'runId':proposal['runId'],'newActualRuns':0}))

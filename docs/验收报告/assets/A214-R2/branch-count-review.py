"""Read saved evidence only; explain the two permitted A142 concurrency branches."""
from pathlib import Path
import collections,hashlib,json,re
ROOT=Path('/Users/linzhenyue/Projects/JDY 推理补完')
NEW=Path('/var/folders/97/7tqts6sx2hl16hrmyjjzmy6m0000gn/T/a214-r2-targeted-jek1x0_d')
OLD=Path('/var/folders/97/7tqts6sx2hl16hrmyjjzmy6m0000gn/T/a214-a142-preserved-x6jyi9us')
sha=lambda b:hashlib.sha256(b).hexdigest()
items=json.loads((NEW/'capture-journal.json').read_text());ni=next(x for x in items if x['source'].startswith('verification/a142-sales-return-regression-'));nr=Path(ni['privateObject']).read_bytes();assert sha(nr)==ni['sha256'];new=json.loads(nr)
oi=next(x for x in json.loads((OLD/'index.json').read_text())['files'] if x['source'].startswith('verification/a142-sales-return-regression-'));ob=Path(oi['object']).read_bytes();assert sha(ob)==oi['sha256'];old=json.loads(ob)
ready=json.loads((ROOT/'verification/a214-r2/ready.json').read_text());s=next(x for x in ready['sources'] if x['path']=='scripts/a142-sales-return-regression.mjs');assert sha((ROOT/s['path']).read_bytes())==s['sha256']
freeze=json.loads(Path('/tmp/a214-r2-recovery-sources/index.json').read_text());assert next(x for x in freeze if x['source']==s['path'])['sha256']==s['sha256']
def counts(v):return collections.Counter(re.sub(r'\b(XSTH|XSCKD|FHTZD|XSDD|SKD)\d+\b',r'\1#',x['message'].replace(v['runId'],'RUN')) for x in v['assertions'])
a,b=counts(old),counts(new);removed=a-b;added=b-a
expected_removed=collections.Counter(['销售退货 XSTH# DELETE 必须由调用点显式声明是否曾过账','销售退货 XSTH# 删除前必须存在唯一账套、单头及明细','从未审核的销售退货 XSTH# 不得产生库存过账历史','sales return XSTH# delete (public) HTTP 状态不符合合同','save-vs-reverse return winner 必须生成 XSTH 单号','保存胜出时只能是源已审核 + 退货草稿终态','保存胜出、反审核 409 时库存和完整 AR 台账必须零副作用'])
expected_added=collections.Counter(['反审核胜出时源只能落 DRAFT，退货保存不得留下单据','源出库反审核胜出时 AR 必须保留原正项并新增等额负项，净金额/实收/退货冲销均为 0','源出库反审核胜出必须完整恢复已发库存并恢复发货通知预留'])
assert removed==expected_removed and added==expected_added and sum((a&b).values())==392
current=new['concurrency']['saveVsSource']['reverse'];previous=old['concurrency']['saveVsSource']['reverse']
assert (current['winner'],current['saveStatus'],current['actionStatus'])==('source-reverse',409,200)
assert (previous['winner'],previous['saveStatus'],previous['actionStatus'])==('return-draft',201,409)
assert new['concurrency']['saveVsSource']['red']['winner']==old['concurrency']['saveVsSource']['red']['winner']
assert old['coverage']==new['coverage'] and len(new['coverage'])==20 and all(new['coverage'].values())
parent=json.loads((ROOT/'verification/a214-r2/targeted-01/parent-summary.json').read_text());completion=json.loads((ROOT/'verification/a214-r2/targeted-01/completion.json').read_text());i=parent['results'][0]['invocationEvidence'];c=new['cleanup'];o=new['ownedAccountSet']
assert parent['ok'] and parent['total']==parent['expectedTotal']==1 and parent['badCount']==0
assert completion['captureComplete'] and all(completion['closures'].values()) and completion['invocationPassed']
assert new['ok'] and new['failure'] is None and c['businessRestored'] and c['identitiesClosed'] and c['requestsDrained'] and not c['requestOutcomeUncertain'] and all(count==0 for schema in c['remaining'].values() for count in schema.values())
assert o['ok'] and o['removed'] and o['identitiesClosed'] and o['clientsClosed'] and o['requestsDrained']
assert i['available'] and i['sealed'] and not i['partial'] and i['docker']['intent']==i['docker']['completed']<1024 and i['docker']['pending']==i['spawn']['pending']==0
result={'ok':True,'kind':'read-only-permitted-branch-acceptance','parentRunId':parent['runId'],'childRunId':new['runId'],'scriptSha256':s['sha256'],'childEvidenceSha256':ni['sha256'],'referenceEvidenceSha256':oi['sha256'],'sharedAssertions':392,'referenceAssertions':399,'actualAssertions':395,'referenceBranchAssertions':dict(removed),'actualBranchAssertions':dict(added),'currentWinner':{k:current[k] for k in ['winner','saveStatus','actionStatus']},'coverage':new['coverage'],'parentAllClosuresPassed':True,'ownedRemoved':True,'allReportedBusinessResidueZero':True,'invocationEvidence':i,'collectorOriginalExit':1,'collectorOriginalCountCondition':399,'collectorOriginalResultPreserved':True,'businessRerun':False,'sourceOrAssertionsModified':False,'reviewer':'/root/a214_full_a43_diagnosis'}
p=ROOT/'verification/a214-r2/branch-count-acceptance.json';assert not p.exists();p.write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n');print(json.dumps({'ok':True,'sharedAssertions':392,'actualAssertions':395,'coverage':20,'dockerCalls':i['docker']['intent'],'redisCalls':i['docker']['tools']['redis-cli'],'businessRerun':False}))

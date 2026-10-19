"""Add required governance evidence without rewriting closed historical archives."""
import hashlib,json,os,pathlib,shutil
R=pathlib.Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository');O=pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a142-simple-pilot-20261020-0136');D=R/'docs/plans'/O.name;A=R/'docs/plans/assets'/O.name
def pin(q):
 b=q.read_bytes();return {'path':str(q),'sha256':hashlib.sha256(b).hexdigest(),'bytes':len(b)}
def read(q):return json.loads(q.read_text())
def write(q,v):q.write_text(json.dumps(v,ensure_ascii=False,indent=2)+'\n')
g=read(O/'GOVERNANCE-CHECK-CURRENT.json');c=g['classification'];assert g['exitCode']==1 and c['errors']==2236 and c['newStageErrors']==0 and c['allRemainingAreLinkFailures'] and c['remainingSourcePathsPresentBeforeStage']
known={'passed':False,'remainingInheritedLinkFailures':2236,'newStageFailures':0,'sourcePathsAllPresentInBaseCommit':True,'firstFailurePin':pin(O/'GOVERNANCE-CHECK.json'),'currentFailurePin':pin(O/'GOVERNANCE-CHECK-CURRENT.json'),'followup':'Record separate A224 documentary closure dependency if final closure requires it; do not rewrite historical evidence or expand A142 product scope.','businessAcceptanceMeaning':False}
root=read(O/'ROOT-ACCEPTANCE.json');root['documentationGovernance']=known;write(O/'ROOT-ACCEPTANCE.json',root);rp=pin(O/'ROOT-ACCEPTANCE.json')
ledger=read(O/'CURRENT-14-STATUS.json');ledger['latestCurrentAcceptance']=rp;ledger['activeStage']['receipt']=rp;next(x for x in ledger['items'] if x['ordinal']==121)['acceptanceReceipt']=rp;ledger['knownDocumentaryClosureDependency']=known
for q in [O/'CURRENT-14-STATUS.json',D/'CURRENT-14-STATUS.json']:write(q,ledger)
for q in [O/'STATUS.json',D/'STATUS.json']:
 v=read(q);v['rootReceipt']=rp;v['documentationGovernancePassed']=False;v['inheritedLinkFailures']=2236;write(q,v)
note='\n文档治理检查：当前元数据与新增证据归类已对齐；复查仍FAIL，2236条均为base commit已存在文件的相对链接错误，新阶段错误0。原失败与复查原文保留，不标记全门禁通过，不在此改写历史报告；A142原20/恢复/清理接受不变。\n'
for q in [O/'RESULT.md',D/'RESULT.md']:q.write_text(q.read_text()+note)
origins=read(O/'ARCHIVE-ORIGINS.json')
for row in origins['files']:
 q=pathlib.Path(row['sourcePin']['path']);dest=R/row['archiveRelative'];new=pin(q)
 if new!=row['sourcePin']:
  assert q in [O/'ROOT-ACCEPTANCE.json',O/'CURRENT-14-STATUS.json',O/'STATUS.json',O/'RESULT.md'];shutil.copyfile(q,dest);os.chmod(dest,0o600);row['sourcePin']=new
for name in ['GOVERNANCE-CHECK.json','GOVERNANCE-CHECK-CURRENT.json','ARCHIVED-TEXT-CLASSIFICATION.json']:
 q=O/name;dest=A/'governance'/name;dest.parent.mkdir(parents=True,exist_ok=True);assert not dest.exists();shutil.copyfile(q,dest);os.chmod(dest,0o600);origins['files'].append({'sourcePin':pin(q),'archiveRelative':str(dest.relative_to(R))})
write(O/'ARCHIVE-ORIGINS.json',origins)
helper=pathlib.Path(__file__).resolve();shutil.copyfile(helper,D/helper.name)
manifest=read(O/'CHECKPOINT-FILES.json');stage=set()
for root in [R/'tools/a224-a119-java-config-recovery/next-a142-simple-pilot-v1',D,A]:stage.update(q for q in root.rglob('*') if q.is_file())
stage.update([R/'docs/09-交接清单.md',R/'docs/12-当前批次验收清单.md'])
manifest['files']=[{'relative':str(q.relative_to(R)),**pin(q)} for q in sorted(stage)];manifest['publicArchiveFiles']=len(origins['files']);manifest['archiveOriginsPin']=pin(O/'ARCHIVE-ORIGINS.json');manifest['documentationGovernancePassed']=False;manifest['inheritedDocumentLinkFailures']=2236;manifest['newDocumentGateFailures']=0;write(O/'CHECKPOINT-FILES.json',manifest)
print(json.dumps({'manifestPin':pin(O/'CHECKPOINT-FILES.json'),'files':len(stage),'archiveOrigins':len(origins['files']),'accepted':manifest['acceptedItems'],'knownGovernanceFailRecorded':True}))

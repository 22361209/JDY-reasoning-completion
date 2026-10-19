import pathlib,json,hashlib,shutil,os,datetime
R=pathlib.Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository');O=pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-real-a105-r3-20261019-2110');D=R/'docs/plans'/O.name;E=O/'evidence';A=R/'docs/plans/assets'/O.name
pin=lambda q:{'path':str(q),'sha256':hashlib.sha256(q.read_bytes()).hexdigest(),'bytes':q.stat().st_size}
def write(q,v):q.write_text(json.dumps(v,ensure_ascii=False,indent=2)+'\n')
files=[O/'CURRENT-14-STATUS.json',D/'CURRENT-14-STATUS.json',R/'docs/12-当前批次验收清单.md',A/'CURRENT-14-STATUS.json',O/'CHECKPOINT-FILES.json',O/'ARCHIVE-ORIGINS.json'];H=E/'checkpoint-metadata-before-review';H.mkdir(mode=0o700);rows=[]
for i,q in enumerate(files):
 d=H/(str(i)+'-'+q.name);shutil.copyfile(q,d);os.chmod(d,0o400);rows.append({'originalPin':pin(q),'preservedPin':pin(d)})
write(H/'PRESERVATION.json',{'reason':'Independent review stale A105 metadata correction only; execution/source/acceptance unchanged','files':rows})
v=json.loads((O/'CURRENT-14-STATUS.json').read_text());x=next(x for x in v['items'] if x['ordinal']==93);first=x['priorAttempts'][0]
for k in ['latestDiagnostic','candidateOfflineValidated','candidateRealRuntimeValidated']:
 if k in x:first[k]=x.pop(k)
x['priorAttempts'][-1]['normalLogoutAccepted']=x.pop('normalLogoutAccepted');x['currentResourceProposal']=pin(E/'A105-PLAN.json');x['restorationCommitAttempts']=0;x['latestCurrentAggregateDiagnosticStatus']='NOT_RUN';v['createdAt']=datetime.datetime.now(datetime.timezone.utc).isoformat()
for q in [O/'CURRENT-14-STATUS.json',D/'CURRENT-14-STATUS.json',A/'CURRENT-14-STATUS.json']:write(q,v)
q=R/'docs/12-当前批次验收清单.md';s=q.read_text().replace('当前唯一活动A105 ordinal93 r3：','以下为A105 r3启动前历史准备，已由末尾失败检查点取代：A105 ordinal93 r3：',1);q.write_text(s)
a=json.loads((O/'ARCHIVE-ORIGINS.json').read_text())
for row in a['files']:
 if row['sourcePin']['path']==str(O/'CURRENT-14-STATUS.json'):row['sourcePin']=pin(O/'CURRENT-14-STATUS.json')
for q in sorted(H.iterdir()):
 d=A/'evidence/checkpoint-metadata-before-review'/q.name;d.parent.mkdir(parents=True,exist_ok=True);assert not d.exists();shutil.copyfile(q,d);os.chmod(d,0o600);a['files'].append({'sourcePin':pin(q),'archiveRelative':str(d.relative_to(R))})
write(O/'ARCHIVE-ORIGINS.json',a);m=json.loads((O/'CHECKPOINT-FILES.json').read_text());paths={pathlib.Path(r['path']) for r in m['files']};paths.update(A/'evidence/checkpoint-metadata-before-review'/q.name for q in H.iterdir());helper=pathlib.Path(__file__).resolve();dest=D/helper.name;shutil.copyfile(helper,dest);paths.add(dest);m['files']=[{'relative':str(q.relative_to(R)),**pin(q)} for q in sorted(paths)];m['publicArchiveFiles']=len(a['files']);m['archiveOriginsPin']=pin(O/'ARCHIVE-ORIGINS.json');write(O/'CHECKPOINT-FILES.json',m);print(json.dumps({'files':len(paths),'archiveFiles':len(a['files']),'manifestPin':pin(O/'CHECKPOINT-FILES.json')}))

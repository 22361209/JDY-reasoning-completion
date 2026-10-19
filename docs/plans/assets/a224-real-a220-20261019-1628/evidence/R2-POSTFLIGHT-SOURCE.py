import importlib.util,json,pathlib,datetime,time,os,stat
R=pathlib.Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository')
O=pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-real-a220-20261019-1628')
E=O/'evidence';RUN='44211af2a318fe522f8aaa3ad6d66acb'
s=importlib.util.spec_from_file_location('protection',R/'tools/a224-a119-java-fresh/protection.py');p=importlib.util.module_from_spec(s);s.loader.exec_module(p)
start=time.monotonic();f=p.read(O/'SOURCE-FREEZE-R2.json');p.require(f['runId']==RUN,'FREEZE_RUN')
for row in f['files']:
 q=pathlib.Path(row['path']);p.require(str(q.resolve())==str(q) and p.sha(q)==row['sha256'] and q.stat().st_size==row['bytes'],'FROZEN_DRIFT')
outerPath=O/'inspection-attempt-r2/evidence/A220-OUTER-RESULT.json';outer=p.read(outerPath);life=outer['lifecycle']
p.require(outer['runId']==RUN and life['childClosed'] and life['processGroupEmpty'] and life['outputDescriptorsClosed'],'PROCESS_NOT_CLOSED')
protection=p.original();current=p.inventory();base=p.read(E/'NATIVE-BASELINE-R2.json')['inventory']
add={k:sorted(set(current[k])-set(base[k])) for k in base};old=all(set(base[k]).issubset(current[k]) for k in base)
p.require(old,'OLD_RESOURCE_CHANGED')
ports=[]
for n in [18420,15420,54420,63420]:
 q=p.command(['/usr/sbin/lsof','-nP','-iTCP:'+str(n),'-sTCP:LISTEN','-Fp']);p.require(q.returncode in [0,1],'PORT_UNKNOWN');ports.append({'port':n,'closed':q.returncode==1 and not q.stdout.strip()})
result={'task':'A220','runId':RUN,'kind':'READONLY_NATIVE_AND_ORIGINAL_PROTECTION','at':datetime.datetime.now(datetime.timezone.utc).isoformat(),'frozenFilesVerified':len(f['files']),**protection,'inventory':current,'counts':{k:len(v) for k,v in current.items()},'inventoryExactlyBaseline':current==base,'oldResourcesPreserved':old,'additions':add,'ports':ports,'outerPin':p.pin(outerPath),'childClosed':True,'processGroupEmpty':True,'outputDescriptorsClosed':True,'privateContentRead':False,'databaseContentRead':False,'nativeMutations':0,'wholeOrdinalAccepted':False,'elapsedSeconds':time.monotonic()-start}
p.write(E/'R2-POSTFLIGHT.json',result)
leafPath=pathlib.Path('/private/tmp/a220-'+RUN+'/project/verification/a220/roles/'+RUN[:16]+'/result.json')
if leafPath.exists():
 leaf=p.read(leafPath);phase=leaf.get('phase');p.require(phase in ['prepare','setup','init','cleanup','domain-sales','domain-purchase','domain-inventory','domain-production',None],'PHASE_OUTSIDE_PUBLIC_ENUM')
 finite={'task':'A220','runId':RUN,'kind':'READONLY_PUBLIC_ORIGINAL_LEAF_PROJECTION','originalResultPin':p.pin(leafPath),'ok':leaf.get('ok') is True,'phase':phase,'assertionCount':len(leaf.get('assertions',[])),'matrixCount':len(leaf.get('matrix',[])),'cleanupCount':len(leaf.get('cleanup',[])),'cleanupAllOk':bool(leaf.get('cleanup')) and all(x.get('ok') is True for x in leaf.get('cleanup',[])),**{k:leaf.get(k) if type(leaf.get(k)) is bool else None for k in ['clientsClosed','unknownWrite','recoveryFailed','ownedRolesRemoved']},'privateContentRead':False,'actualInvocations':0,'rawRowsExported':False}
 p.write(E/'R2-LEAF-FINITE-PROJECTION.json',finite)
else:
 p.write(E/'R2-LEAF-FINITE-PROJECTION.json',{'task':'A220','runId':RUN,'originalResultExists':False,'privateContentRead':False,'actualInvocations':0,'wholeOrdinalAccepted':False})
p.write(E/'ROOT-R2-EXIT-ATTESTATION.json',{'task':'A220','runId':RUN,'actualDispatch':{'chunkId':'aef3ec','sessionId':56065,'completionChunkId':'d617d3','exitCode':1},'outerPin':p.pin(outerPath),'elapsedSeconds':(life['endedNs']-life['startedNs'])/1e9,'singleAttempt':True,'automaticRetries':0,'fullRuns':0,'accepted':False})
print(json.dumps({k:result[k] for k in ['frozenFilesVerified','oldResourcesPreserved','counts','inventoryExactlyBaseline','additions','ports']}))

import json,sys,subprocess,hashlib,uuid
from pathlib import Path
sys.dont_write_bytecode=True
import runtime as rt
r=rt.load();p=json.loads((rt.EVIDENCE/'progress.json').read_text())
o=json.loads(subprocess.check_output(['python3',str(rt.OUT/'observe.py')],text=True))
f=json.loads((rt.EVIDENCE/'financial-production-final-readonly.json').read_text())['data']
checks=[]
def check(value,label):
    if not value: raise RuntimeError(label)
    checks.append(label)
check(set(p['completed'])=={'initial','purchase','sales','count','production','permissions','browser'},'seven directed stages completed without repeating passed stages')
check(o['account']['id']==r['accountSetId'] and o['account']['locked'] and o['account']['lockReason']=='FIRST_FORMAL_STOCK','own account naturally locked by formal synthetic posting')
check(len(o['balances'])==2 and len(o['transactions'])==12,'exactly two owned balances and twelve traces including one reservation')
for key,qty in [('raw',3),('fg',4)]:
    b=next(x for x in o['balances'] if x['code']==p['codes'][key]);tx=[x for x in o['transactions'] if x['code']==b['code']]
    check(b['onHand']==b['available']+b['reserved']==qty and b['reserved']==0,'final '+key+' available+reserved equals onhand')
    total=0
    for t in tx:
        total+=t['qty_delta'];check(t['qty_on_hand_after']==total,'each '+key+' trace running balance equals stored after')
    check(total==qty,'complete '+key+' trace sum equals final balance')
expected=[('purchaseIn','raw',5,'PURCHASE_IN','AUDIT'),('purchaseReturn','raw',-2,'PURCHASE_RETURN','AUDIT'),('purchaseReplenish','raw',2,'PURCHASE_IN','AUDIT'),('delivery','fg',0,'DELIVERY_NOTICE','RESERVE'),('salesOut','fg',-3,'SALES_OUT','AUDIT'),('salesReturn','fg',1,'SALES_RETURN','AUDIT'),('countLoss','raw',-2,'STOCK_COUNT_LOSS','AUDIT'),('issue','raw',-6,'PRODUCTION_MATERIAL_ISSUE','AUDIT'),('completion','fg',2,'PRODUCTION_COMPLETION','AUDIT'),('materialReturn','raw',2,'PRODUCTION_MATERIAL_RETURN','AUDIT')]
for key,product,delta,typ,action in expected:
    rows=[x for x in o['transactions'] if x['source_bill_no']==p['bills'][key]]
    check(len(rows)==1,'one trace only for '+key)
    t=rows[0]
    check(t['code']==p['codes'][product] and t['qty_delta']==delta and t['source_bill_type']==typ and t['posting_action']==action and t['trace_quality']=='EXACT','exact document/product/quantity/action trace '+key)
    uuid.UUID(t['source_bill_id']);uuid.UUID(t['source_bill_line_id'])
check(len(f['receivable'])==1 and f['receivable'][0]['source_bill_no']==p['bills']['salesOut'],'one receivable bound to own sales out')
ar=f['receivable'][0];check(ar['amount']==30 and ar['return_offset_amount']==10 and ar['received_amount']==0 and ar['amount']-ar['return_offset_amount']==20,'sales receivable30/return offset10/net20')
ap={x['source_bill_no']:x['amount'] for x in f['payable']};check(ap=={p['bills']['purchaseIn']:50,p['bills']['purchaseReturn']:-20,p['bills']['purchaseReplenish']:20} and sum(ap.values())==50,'purchase payable50 minus return20 plus replenish20 equals50')
t=f['task'];s=f['snapshots'][0]
check(len(f['snapshots'])==1 and t['bill_no']==p['bills']['task'] and t['source_kind']=='PLAN_ROOT' and t['qty']==4 and t['completed_qty']==2 and t['issued_qty']==2,'root task quantity4/completed2/issued two product sets')
check(s['unit_qty']==2 and s['required_qty']==8 and s['issued_qty']==4 and s['bom_version_no']==1 and s['task_id']==t['id'],'frozen BOM material required8/netissued4/version1')
source=json.loads((rt.EVIDENCE/'production-04/result.json').read_text())['kitSources']['rows'][0]
check(source['id']==s['id'] and source['taskId']==t['id'] and source['planId']==t['plan_id'] and source['planLineNo']==1 and source['sourceKind']=='PLAN_ROOT','net-kit source exact frozen snapshot/task/plan/line identifiers')
check(f['material']['auditStatus']=='AUDITED' and f['material']['isPurchase'] is True and f['material']['purchasePrice']==11,'in-use material remains audited and purchasable after permitted reference-price maintenance')
identity=json.loads((rt.EVIDENCE/'identities-created.json').read_text());check(identity['bootstrap']=={'userCount':7,'roleCount':7,'grantCount':7,'accountSetCount':1},'exact seven identities and one granted account')
for u in identity['users'].values():check(not any(x.startswith('system.') for x in u['permissions']),'no system permission in '+u['duty'])
check(identity['users']['empty']['permissions']==[],'EMPTY permission set empty')
proof=json.loads((rt.EVIDENCE/'reuse-basis.json').read_text());check(rt.formal_snapshot()==r['formalBefore'],'formal source/head/index unchanged before cleanup')
sources={'runtime.py':hashlib.sha256((rt.OUT/'runtime.py').read_bytes()).hexdigest(),'acceptance.mjs':hashlib.sha256((rt.OUT/'acceptance.mjs').read_bytes()).hexdigest(),'observe.py':hashlib.sha256((rt.OUT/'observe.py').read_bytes()).hexdigest(),'task.json':hashlib.sha256((rt.OUT/'task.json').read_bytes()).hexdigest()}
result={'runId':r['runId'],'ok':True,'completedAt':rt.now(),'checks':checks,'finalInventory':o,'financialProductionReceipt':'financial-production-final-readonly.json','sources':sources,'jarSha256':proof['jarSha256'],'productionSourceFileCount':proof['matchingProductionSourceFiles'],'newFullRuns':0,'newPasswordChangeResetRuns':0,'limits':['One new entire database and one public-schema logical account; not an independent-schema or cross-tenant claim','Single-material partial quantity, not new proof of two-material selective row deletion','No full, formal deployment, frozen failure rewriting or F058/F066 scope change','Earlier driver attempts not bound to per-attempt driver SHA; original failed and partial successful evidence retained']}
rt.receipt('final-invariants.json',result);print(json.dumps({'ok':True,'checks':len(checks),'traces':12,'inventory':{'RAW':3,'FG':4},'payableNet':50,'receivableNet':20}))

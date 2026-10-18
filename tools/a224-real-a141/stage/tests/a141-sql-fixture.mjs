import {createHash} from 'node:crypto';
import {readFile,readdir} from 'node:fs/promises';
import path from 'node:path';
const hash=x=>createHash('sha256').update(typeof x==='string'?x:JSON.stringify(x)).digest('hex');
const clone=x=>structuredClone(x);
export async function createSQLFixture(sourceRoot,runId,variant='pass'){
 const dir=path.join(sourceRoot,'backend/src/main/resources/db/migration');
 const scripts=(await readdir(dir)).filter(x=>/^V\d+__.*\.sql$/.test(x));
 const javaDir=path.join(sourceRoot,'backend/src/main/java/db/migration');
 for(const x of await readdir(javaDir))if(/^V\d+__.*\.java$/.test(x))scripts.push('db.migration.'+x.slice(0,-5));
 scripts.sort((a,b)=>Number(a.match(/V(\d+)/)[1])-Number(b.match(/V(\d+)/)[1]));
 function checksum(s){let c=0xffffffff;for(const line of s.replace(/^\uFEFF/,'').split(/\r?\n/))for(const byte of Buffer.from(line)){c^=byte;for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0);}return (c^0xffffffff)|0;}
 const history=[];for(const [i,script]of scripts.entries()){const version=script.match(/V(\d+)/)[1];history.push({installedRank:i+1,installed_rank:i+1,version,description:script,type:script.endsWith('.sql')?'SQL':'JDBC',script,checksum:script.endsWith('.sql')?checksum(await readFile(path.join(dir,script),'utf8')):0,success:true});}
 let seq=0;const uuid=()=>{const h=hash(`${runId}:${++seq}`);return `${h.slice(0,8)}-${h.slice(8,12)}-4${h.slice(13,16)}-a${h.slice(17,20)}-${h.slice(20,32)}`;};
 const tenantId=uuid(),backupId=uuid(),batchId=uuid();
 const fixture=()=>({customerId:uuid(),supplierId:uuid(),receivableId:uuid(),receiptIds:[uuid(),uuid()],payableId:uuid(),paymentIds:[uuid(),uuid()]});
 const fixtures={public:fixture(),tenant:fixture()};const tenantSchema='tenant_a141_mig_'+runId,backupSchema='bk_a141_mig_'+runId,backupName=`BK-A141-MIG-${runId.toUpperCase()}-${runId.toUpperCase()}`;
 const phase=new Map(),calls=[],dbs=new Map();let repaired=false,restored=false,mutated=false;
 const names=Array.from({length:90},(_,i)=>`offline_table_${String(i).padStart(3,'0')}`);names[0]='stock_count';names[1]='purchase_return';
 const column=(name='id')=>({name,position:1,typeOid:'2950',typeMod:-1,collation:'0',notNull:false,default:null,identity:'',generated:''});
 const tables=ns=>ns.map(name=>({name,kind:'r',columns:[column()],digest:hash(name)}));
 function state(db){const p=phase.get(db)??101,current=p>104;const ns=current?[...names,'production_material_return','production_material_return_line']:names.slice(0,74);const templates=tables(ns);if(current){for(const [name,col]of [['stock_count','baseline_registry'],['purchase_return','replenishment_basis']])templates.find(t=>t.name===name).columns.push({...column(col),position:2,typeOid:'3802'});}
 const backupTables=tables(current?(repaired?ns:names):ns);return {database:{name:db,oid:dbs.get(db)?.oid??'42',owner:'42',systemIdentifier:'12345'},history:history.filter(h=>Number(h.version)<=p),catalog:ns.map((table_name,i)=>({table_name,restore_order:i})),templates,accounts:[{id:tenantId,schema_name:tenantSchema}],accountSets:[{id:tenantId,schema_name:tenantSchema}],historyDigest:hash('history'+p),catalogDigest:hash(ns),templatesDigest:hash(templates),accountRegistryDigest:hash(tenantId),clientBackends:[],targets:[{backup:{id:backupId,account_set_id:tenantId,backup_schema_name:backupSchema,backup_name:backupName,table_count:74},backupDigest:hash('backup'),account:{id:tenantId,schema_name:tenantSchema},schema:{name:backupSchema,oid:'200',digest:hash('schema'+repaired),tables:backupTables}}]};}
 function legacy(f){return {customer:{id:f.customerId},supplier:{id:f.supplierId},receivable:{id:f.receivableId,amount:'100.00',receivedAmount:'60.00'},payable:{id:f.payableId,amount:'200.00',paidAmount:'75.00'},receipts:f.receiptIds.map(id=>({id})),payments:f.paymentIds.map(id=>({id}))};}
 function formal(f){const row=(id,partyId)=>({id,partyId,currency:'CNY',status:'AUDITED',version:'0',remark:null,legacyImported:true,createdAt:'2026-01-01',updatedAt:'2026-01-01',auditedAt:'2026-01-01',auditedBy:null});return {sources:{receivableCurrency:'CNY',payableCurrency:'CNY'},receipts:f.receiptIds.map(id=>row(id,f.customerId)),payments:f.paymentIds.map(id=>row(id,f.supplierId)),receiptFundLineCount:variant==='fund_lines'?1:0,paymentFundLineCount:0,receiptAllocations:f.receiptIds.map((receiptId,i)=>({receiptId,lineNo:1,receivableId:f.receivableId,sourceAmount:'100.00',settledBefore:i?'20.00':'0.00',unsettledBefore:i?'80.00':'100.00',settlementAmount:i?'40.00':'20.00',remark:null})).sort((a,b)=>a.receiptId.localeCompare(b.receiptId)),paymentAllocations:f.paymentIds.map((paymentId,i)=>({paymentId,lineNo:1,payableId:f.payableId,sourceAmount:'200.00',settledBefore:i?'30.00':'0.00',unsettledBefore:i?'170.00':'200.00',settlementAmount:i?'45.00':'30.00',remark:null})).sort((a,b)=>a.paymentId.localeCompare(b.paymentId))};}
 function execute(db,sql){calls.push({db,sql});if(variant==='sql_error'&&sql.includes('INSERT INTO public.sys_account_set'))throw Object.assign(Error('PRIVATE password=do-not-project'),{code:'OFFLINE_SQL_FAILURE'});
 if(sql.includes('pg_temp.jdy_backup_state')){if(sql.includes('COMMIT;'))repaired=true;return JSON.stringify(state(db))+'\n';}
 if(sql.includes('FROM public.flyway_schema_history')){const rows=clone(history.filter(h=>Number(h.version)<=(phase.get(db)??101)));if(variant==='history_checksum'&&(phase.get(db)??101)>104)rows.find(x=>x.version==='105').checksum++;if(variant==='head'&&(phase.get(db)??101)>104)rows.pop();return JSON.stringify(rows);}
 if(sql.includes("'customer'")){const f=sql.includes('"public".')?fixtures.public:fixtures.tenant;const x=legacy(f);if(variant==='legacy'&&sql.includes('legacy_receivable_id'))x.receivable.receivedAmount='0.00';if(variant==='restored_semantics'&&restored&&sql.includes(tenantSchema))x.receivable.receivedAmount='0.00';return JSON.stringify(x);}
 if(sql.includes("'receiptAllocations'"))return JSON.stringify(formal(sql.includes('"public".')?fixtures.public:fixtures.tenant));
 if(sql.includes("'publicChecks'"))return JSON.stringify({publicChecks:variant==='checks'?129:130,tenantChecks:130,versionCopies:3,legacyRows:0});
 if(sql.includes("'formalTables'"))return JSON.stringify({managedTables:92,formalTables:4,salesReturnTables:3,importBatchTables:1,receivableOffsetColumns:1,legacyReceipts:0,legacyPayments:0,nonPublicRegisteredTenants:0,managedChecks:130,numberingVersionType:'bigint'});
 if(sql.includes('jdy_sync_tenant_schema'))return variant==='sync'?'91':'92';
 if(sql.includes("'restoredAtSet'"))return JSON.stringify({restoredAtSet:true,restoredBySet:true,backupSchema,backupName});
 if(sql.includes("'payloadCleared'"))return JSON.stringify({status:variant==='import_expire'?'PENDING':'EXPIRED',payload:[],payloadCleared:true,version:1});
 if(sql.includes("'receipts'"))return JSON.stringify({receipts:0,payments:0,received:'0.00',paid:'0.00'});
 if(sql.includes('DELETE FROM')&&sql.includes('ar_receipt'))mutated=true;
 if(/SELECT count\(\*\)/.test(sql)){if(sql.includes('sys_tenant_managed_table'))return '82';if(sql.includes('sales_return_finance_allocation'))return '3';if(sql.includes('return_offset_amount'))return '1';if(sql.includes('md_import_batch'))return sql.includes('information_schema.tables')?'3':sql.includes("contype = 'f'")||sql.includes(`nspname = '${backupSchema}'`)?'0':'4';}
 return '';}
 return {history,fixtures,tenantId,backupId,batchId,tenantSchema,backupSchema,backupName,calls,dbs,phase,execute,restore(){restored=true;},get mutationBeforeRestore(){return mutated;},sourceMetadata:{scripts,head:history.at(-1),sha256:hash(history)}};
}

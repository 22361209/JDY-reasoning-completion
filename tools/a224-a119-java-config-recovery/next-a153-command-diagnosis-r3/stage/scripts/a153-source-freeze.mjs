import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {inflateRawSync} from 'node:zlib';
import {readFileSync,lstatSync,realpathSync,writeFileSync,readdirSync,existsSync} from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
export const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
export const A153_REQUIRED_ORDINALS=Object.freeze([93,105,106,107,111,112,119,121,122,124,129,134,136,172]);
const SHA=/^[a-f0-9]{64}$/;
export function readPinned(pin){
  assert(pin&&path.isAbsolute(pin.path)&&SHA.test(pin.sha256),'A153_INPUT_PIN_REQUIRED');
  const before=lstatSync(pin.path);assert(before.isFile()&&!before.isSymbolicLink()&&realpathSync(pin.path)===pin.path,'A153_INPUT_REGULAR_REALPATH');
  const bytes=readFileSync(pin.path),after=lstatSync(pin.path);
  assert(before.dev===after.dev&&before.ino===after.ino&&before.size===after.size&&before.mtimeMs===after.mtimeMs,'A153_INPUT_CHANGED_DURING_READ');
  assert(hash(bytes)===pin.sha256&&(pin.size===undefined||bytes.length===pin.size),'A153_INPUT_DIGEST_CHANGED');return bytes;
}
export function makePin(file){const absolute=path.resolve(file);const bytes=readFileSync(absolute);return {path:absolute,sha256:hash(bytes),size:bytes.length};}
export function collectA153DependencyPins(){
  const root=path.resolve(import.meta.dirname,'..'),found=new Set();
  function module(file){if(found.has(file))return;found.add(file);const text=readFileSync(file,'utf8');for(const match of text.matchAll(/(?:from\s*|import\s*)["'](\.[^"']+)["']/g)){const target=path.resolve(path.dirname(file),match[1]);assert(existsSync(target),'A153_LOCAL_IMPORT_MISSING');module(target);}}
  module(path.join(root,'scripts/a153-6e-closure-regression.mjs'));
  function tree(dir){for(const e of readdirSync(dir,{withFileTypes:true})){assert(!e.isSymbolicLink(),'A153_DEPENDENCY_ALIAS');const file=path.join(dir,e.name);if(e.isDirectory())tree(file);else {assert(e.isFile());found.add(file);}}}
  for(const directory of ['/Users/linzhenyue/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright','/Users/linzhenyue/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright-core','/Users/linzhenyue/Documents/Codex/2026-10-05/task/a223-mac-drill-20261009/project/frontend/dist'])tree(directory);
  return [...found].sort().map(makePin);
}
export function verifyBuildApplicability(pin,jarPin){
  const proof=JSON.parse(readPinned(pin));
  assert(proof.schema==='A153_ACCEPTED_BUILD_APPLICABILITY_V1'&&proof.accepted===true&&proof.buildReused===true&&proof.formalMigrationEquivalence===false,'A153_ACCEPTED_BUILD_BASIS_REQUIRED');
  const basis=JSON.parse(readPinned(proof.basis));
  assert(basis.jarSha256===proof.jar.sha256&&basis.sourceRoot===proof.sourceRoot&&basis.matchingProductionSourceFiles===447&&basis.migrationScope===proof.migrationScope,'A153_BUILD_BASIS_MISMATCH');
  assert(proof.productionFiles.length===447&&new Set(proof.productionFiles.map(x=>x.relative)).size===447,'A153_COMPLETE_PRODUCT_SOURCE_SET');
  for(const row of proof.productionFiles){readPinned(row.current);readPinned(row.accepted);assert(row.current.sha256===row.accepted.sha256,'A153_PRODUCT_SOURCE_CHANGED');}
  assert(proof.frontendAssets.length===375&&new Set(proof.frontendAssets.map(x=>x.relative)).size===375,'A153_COMPLETE_ACCEPTED_FRONTEND');
  readPinned(proof.frontendBuildLog);
  for(const asset of proof.frontendAssets){readPinned(asset.current);readPinned(asset.accepted);assert(asset.current.sha256===asset.accepted.sha256,'A153_ACCEPTED_FRONTEND_CHANGED');}
  for(const migration of proof.sanitizedMigrations)readPinned(migration);
  for(const difference of proof.migrationDifferences){readPinned(difference.current);readPinned(difference.sanitized);}
  readPinned(proof.jar);assert(jarPin.path===proof.jar.path&&jarPin.sha256===proof.jar.sha256,'A153_ACCEPTED_JAR_REQUIRED');
  return {jarSha256:proof.jar.sha256,productionSourceFiles:447,migrationScope:proof.migrationScope,formalMigrationEquivalence:false};
}
export function assertRealPriorRaw(raw){
  assert(raw&&typeof raw==='object'&&!Array.isArray(raw)&&Object.keys(raw).length>0,'A153_RAW_RUNTIME_RESULT_REQUIRED');
  for(const row of [raw,raw.evidence,raw.result].filter(x=>x&&typeof x==='object')){
    assert(row.synthetic!==true&&row.businessExecuted!==false&&row.actualRuntimeExecuted!==false&&row.actualRuntimeRuns!==0&&row.realRuntimeRuns!==0&&row.realRuntimeRuns!==false&&row.scope!=='static-source-contract'&&!/SYNTHETIC|OFFLINE_CONTRACT/i.test(row.schema??''),'A153_SYNTHETIC_OR_UNEXECUTED_PRIOR_REFUSED');
  }
  return true;
}
// Read-only OOXML decoding reuses the existing bounded A213 ZIP reader. This
// verifies the original approval workbook itself, not a new-record assertion.
function crc32(bytes){let value=0xffffffff;for(const byte of bytes){value^=byte;for(let bit=0;bit<8;bit++)value=(value>>>1)^((value&1)?0xedb88320:0);}return (value^0xffffffff)>>>0;}
function zipEntries(bytes){
  assert(bytes.length<10*1024*1024);let end=-1;for(let offset=bytes.length-22;offset>=Math.max(0,bytes.length-65557);offset--)if(bytes.readUInt32LE(offset)===0x06054b50){end=offset;break;}assert(end>=0);
  const count=bytes.readUInt16LE(end+10);let position=bytes.readUInt32LE(end+16),total=0;assert(count>0&&count<500);const entries=new Map();
  for(let index=0;index<count;index++){
    assert.equal(bytes.readUInt32LE(position),0x02014b50);const method=bytes.readUInt16LE(position+10),compressed=bytes.readUInt32LE(position+20),size=bytes.readUInt32LE(position+24),nameLength=bytes.readUInt16LE(position+28),extraLength=bytes.readUInt16LE(position+30),commentLength=bytes.readUInt16LE(position+32),local=bytes.readUInt32LE(position+42);
    const name=bytes.subarray(position+46,position+46+nameLength).toString('utf8');assert(!entries.has(name)&&!name.startsWith('/')&&!name.split('/').includes('..'));assert.equal(bytes.readUInt32LE(local),0x04034b50);
    const start=local+30+bytes.readUInt16LE(local+26)+bytes.readUInt16LE(local+28);assert(start+compressed<=bytes.length);total+=size;assert(total<=50*1024*1024);const packed=bytes.subarray(start,start+compressed);
    const data=method===0?Buffer.from(packed):method===8?inflateRawSync(packed,{maxOutputLength:50*1024*1024}):null;assert(data&&data.length===size);assert.equal(crc32(data),bytes.readUInt32LE(position+16));entries.set(name,data);position+=46+nameLength+extraLength+commentLength;
  }return entries;
}

export function readA126ApprovedWorkbook(bytes){
  assert(hash(bytes)==='3583e7c1265644b792cbfeb2a8036062c616e44ab496317f3b72fa7320223825','A153_ORIGINAL_APPROVAL_WORKBOOK_CHANGED');
  const parts=zipEntries(bytes),xml=name=>{assert(parts.has(name),'A153_APPROVAL_WORKBOOK_PART_REQUIRED');return parts.get(name).toString('utf8');};
  assert(/<sheet\b[^>]*name="功能审批"[^>]*r:id="rId1"/.test(xml('xl/workbook.xml')),'A153_APPROVAL_WORKSHEET_REQUIRED');
  assert(/<Relationship\b[^>]*Id="rId1"[^>]*Target="worksheets\/sheet1.xml"/.test(xml('xl/_rels/workbook.xml.rels')),'A153_APPROVAL_WORKSHEET_BINDING');
  const decode=t=>t.replace(/&#x([0-9a-f]+);/gi,(_,n)=>String.fromCodePoint(parseInt(n,16))).replace(/&#(\d+);/g,(_,n)=>String.fromCodePoint(Number(n))).replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&apos;/g,"'").replace(/&amp;/g,'&');
  const strings=[...xml('xl/sharedStrings.xml').matchAll(/<si(?:\s[^>]*)?>([\s\S]*?)<\/si>/g)].map(m=>[...m[1].matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(t=>decode(t[1])).join(''));
  const cells={};for(const m of xml('xl/worksheets/sheet1.xml').matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)){const name=/\br="([A-Z]+\d+)"/.exec(m[1])?.[1];if(!/^[A-I](22|23|24)$/.test(name??''))continue;assert(/\bt="s"/.test(m[1]),'A153_APPROVAL_SHARED_CELL_REQUIRED');const index=Number(/<v>(\d+)<\/v>/.exec(m[2])?.[1]);assert(Number.isInteger(index)&&typeof strings[index]==='string'&&!Object.hasOwn(cells,name),'A153_APPROVAL_CELL_REQUIRED');cells[name]=strings[index];}
  for(const [name,value]of Object.entries({B22:'销售报价单',E22:'后面再说',G22:'第二版',H22:'若销售直接下订单可不做',B23:'销售订单',E23:'要',G23:'第一版',B24:'销售出库单',E24:'要',G24:'第一版'}))assert.equal(cells[name],value,'A153_APPROVAL_CELL_SEMANTICS');
  return cells;
}
export function verifyA126ScopeApplicability(pin,entry){
  const evidence=JSON.parse(readPinned(pin));
  assert(evidence.schema==='A126_EXISTING_APPROVED_SCOPE_APPLICABILITY_V1'&&evidence.policyExceptionId==='A126_F021_DEFERRED'&&evidence.decisionStatus==='EXISTING_GLOBAL_SCOPE_APPLIES'&&evidence.newBusinessDecisionRequired===false&&evidence.businessScopeOnly===true,'A153_A126_EXISTING_SCOPE_REQUIRED');
  assert(evidence.accepted===false&&evidence.businessAccepted===false&&evidence.actualRuns===0&&evidence.runtimeApprovalGranted===false&&evidence.a112RuntimeApprovalReused===false&&evidence.originalWholeAccepted===false&&evidence.entireA126Deferred===false&&evidence.executionDisposition==='CURRENT_SCOPE_CANDIDATE_PENDING_RUNTIME_APPROVAL','A153_A126_SCOPE_IS_NOT_RUNTIME_ACCEPTANCE');
  assert.deepEqual(evidence.excludedFeatureIds,['F021']);
  assert(evidence.sourcePath===entry.path&&evidence.sourceSha256===entry.sha256,'A153_A126_APPLICABILITY_SOURCE_MISMATCH');readPinned(entry);readPinned(evidence.originalSource);
  const kinds=['original-xlsx','approved-feature-scope','effective-feature-scope','implementation-overrides','feature-delivery-status','a222-current-scope','a222-writeback-receipt','a112-current-scope','a112-cumulative-acceptance','a112-independent-review'];
  assert(Array.isArray(evidence.scopeAuthorityPins)&&evidence.scopeAuthorityPins.length===kinds.length,'A153_A126_SCOPE_AUTHORITIES_REQUIRED');
  assert.deepEqual(evidence.scopeAuthorityPins.map(p=>p.kind).sort(),[...kinds].sort(),'A153_A126_SCOPE_AUTHORITY_SET');
  const authority=new Map(evidence.scopeAuthorityPins.map(p=>[p.kind,{pin:p,bytes:readPinned(p)}]));
  const workbook=authority.get('original-xlsx'),cells=readA126ApprovedWorkbook(workbook.bytes);
  assert(workbook.pin.worksheet==='xl/worksheets/sheet1.xml'&&workbook.pin.row===22,'A153_A126_WORKBOOK_ROW_BINDING');
  for(const [key,value]of Object.entries(workbook.pin.cells))assert.equal(cells[key],value,'A153_A126_DECLARED_WORKBOOK_CELL_MISMATCH');
  const approved=JSON.parse(authority.get('approved-feature-scope').bytes),effective=JSON.parse(authority.get('effective-feature-scope').bytes),delivery=JSON.parse(authority.get('feature-delivery-status').bytes);
  assert.equal(approved.source,workbook.pin.path,'A153_A126_APPROVAL_SOURCE_WORKBOOK');
  for(const [id,row,decision]of [['F021',22,'later'],['F022',23,'build'],['F023',24,'build']]){
    const expected={approval:cells['E'+row],decision,targetVersion:cells['G'+row],note:cells['H'+row]};assert.deepEqual(evidence.scope[id],expected,'A153_A126_DECLARED_SCOPE_MISMATCH');
    for(const document of [approved,effective]){const rows=document.features.filter(x=>x.id===id);assert(rows.length===1,'A153_A126_AUTHORITY_FEATURE_REQUIRED');for(const[k,v]of Object.entries(expected))assert.equal(rows[0][k],v,'A153_A126_AUTHORITY_SEMANTICS');}
  }
  const quote=delivery.features.filter(x=>x.id==='F021');assert(quote.length===1&&quote[0].state==='deferred'&&quote[0].exposure==='hold'&&quote[0].surface==='catalog','A153_A126_QUOTE_DELIVERY_DEFERRED');
  assert(evidence.deferred?.status==='DEFERRED_NOT_TESTED'&&evidence.deferred.quoteRequestsAllowed===0,'A153_A126_QUOTE_REMAINS_UNTESTED');
  for(const p of evidence.directOrderEvidence??[])readPinned(p);
  return {evidence,scopeApplicabilitySha256:pin.sha256};
}
export function verifyA126PriorReceipt(result,scope){
  assert(result.policyExceptionId==='A126_F021_DEFERRED'&&result.scopeApplicabilitySha256===scope.scopeApplicabilitySha256&&result.outcome==='SCOPED_BUSINESS_ACCEPTED'&&result.businessAccepted===true&&result.originalWholeAccepted===false,'A153_A126_SCOPED_REAL_RECEIPT_REQUIRED');
  assert.deepEqual(result.excludedFeatureIds,['F021'],'A153_A126_EXACT_DEFERRED_FEATURE_SET');
  // The A126 future entry owns exact approval/run/source validation. Root only
  // attests which actual approval evidence it reviewed; A112's old one-run grant
  // is not promoted into a fresh A126 runtime authorization here.
  assert(result.runtimeApprovalEntry==='A126'&&result.runtimeApprovalReusedFromA112===false,'A153_A126_SEPARATE_RUNTIME_APPROVAL_EVIDENCE_REQUIRED');
  readPinned(result.runtimeApprovalEvidence);
}

export function verifySourceFreeze(freeze,{requirePriorExecutions=false,startedAt=Date.now()}={}){
  assert(freeze?.schema==='A224_CURRENT_SOURCE_FREEZE_V1','A153_CURRENT_FREEZE_REQUIRED');
  assert(/^[a-f0-9]{40}$/.test(freeze.gitHead)&&SHA.test(freeze.backendFingerprint),'A153_SOURCE_IDENTITY_REQUIRED');
  assert(Array.isArray(freeze.files)&&freeze.files.length&&new Set(freeze.files.map(x=>x.path)).size===freeze.files.length,'A153_SOURCE_FILE_SET_REQUIRED');
  const sorted=[...freeze.files].sort((a,b)=>a.path.localeCompare(b.path));for(const pin of sorted)readPinned(pin);
  assert(Array.isArray(freeze.entries)&&new Set(freeze.entries.map(x=>x.ordinal)).size===freeze.entries.length,'A153_ENTRY_SET_REQUIRED');
  assert.deepEqual(freeze.entries.map(x=>x.ordinal).sort((a,b)=>a-b),A153_REQUIRED_ORDINALS,'A153_EXACT_CURRENT_14_REQUIRED');
  const entry=freeze.entries.find(x=>x.ordinal===136);assert(entry&&path.basename(entry.script)==='a153-6e-closure-regression.mjs','A153_ORDINAL_136_REQUIRED');
  assert(entry.path===path.join(import.meta.dirname,'a153-6e-closure-regression.mjs'),'A153_EXECUTING_RUNNER_PATH_REQUIRED');
  for(const required of collectA153DependencyPins())assert(sorted.some(p=>p.path===required.path&&p.sha256===required.sha256),'A153_RUNTIME_DEPENDENCY_NOT_FROZEN');
  for(const row of freeze.entries){assert(Number.isInteger(row.ordinal)&&row.ordinal>0&&sorted.some(pin=>pin.path===row.path&&pin.sha256===row.sha256),'A153_ENTRY_SOURCE_NOT_FROZEN');readPinned(row);}
  const a143=freeze.a143;assert(a143&&a143.sourceSha256==='4203faf956547a58f67eb4482f23fd64963883a5c07a8bb36917beee947faae0','A153_CURRENT_A143_SOURCE_REQUIRED');
  assert(a143.resultPath.endsWith('/a224-a143-test-writeback-and-unattended-close-20261014-01/MAIN-GATE-RESULT.json'),'A153_STALE_A143_RESULT_REFUSED');
  readPinned({path:a143.sourcePath,sha256:a143.sourceSha256});
  const gate=JSON.parse(readPinned({path:a143.resultPath,sha256:a143.resultSha256}));
  assert(gate.ok===true&&gate.taskId==='A143'&&gate.scope==='static-source-contract'&&gate.assertions===569&&gate.dynamicCoverage===false,'A153_A143_569_STATIC_CONTRACT_REQUIRED');
  assert(Array.isArray(freeze.policyExceptions),'A153_EXPLICIT_POLICY_DECISIONS_REQUIRED');
  let a126Scope;
  for(const item of freeze.policyExceptions){
    const a126=item.entryOrdinal===107&&item.id==='A126_F021_DEFERRED';
    assert(typeof item.id==='string'&&item.id&&typeof item.reason==='string'&&item.reason&&item.decision===(a126?'existing-approved-scope':'accepted-current-scope'),'A153_POLICY_EXCEPTION_UNACCEPTED');
    assert(freeze.entries.some(x=>x.ordinal===item.entryOrdinal&&x.sha256===item.sourceSha256),'A153_POLICY_SOURCE_MISMATCH');
    const pin={path:item.evidencePath,sha256:item.evidenceSha256};
    if(a126){assert(!a126Scope,'A153_A126_APPLICABILITY_DUPLICATE');a126Scope=verifyA126ScopeApplicability(pin,freeze.entries.find(x=>x.ordinal===107));}
    else {const evidence=JSON.parse(readPinned(pin));assert(evidence.policyExceptionId===item.id&&evidence.accepted===true&&evidence.sourceSha256===item.sourceSha256,'A153_POLICY_EVIDENCE_MISMATCH');}
  }
  assert(a126Scope,'A153_A126_EXISTING_SCOPE_APPLICABILITY_REQUIRED');
  if(requirePriorExecutions){
    const required=freeze.entries.filter(x=>x.ordinal!==136);assert(Array.isArray(freeze.priorExecutions)&&freeze.priorExecutions.length===required.length,'A153_MUST_EXECUTE_LAST');
    assert(new Set(freeze.priorExecutions.map(x=>x.ordinal)).size===required.length,'A153_PRIOR_ORDINAL_DUPLICATE');
    for(const row of required){
      const pin=freeze.priorExecutions.find(x=>x.ordinal===row.ordinal);assert(pin&&pin.sourceSha256===row.sha256,'A153_PRIOR_CURRENT_SOURCE_REQUIRED');
      const result=JSON.parse(readPinned(pin));
      assert(result.schema==='A224_PRE_A153_ACCEPTANCE_V1'&&result.ordinal===row.ordinal&&result.reviewer==='root'&&result.accepted===true&&result.actualRuntimeExecuted===true&&result.rawEvidenceKind==='REAL_RUNTIME'&&result.sourceSha256===row.sha256&&Number.isFinite(Date.parse(result.completedAt))&&Date.parse(result.completedAt)<=startedAt,'A153_ROOT_PRIOR_ACCEPTANCE_REQUIRED');
      assertRealPriorRaw(JSON.parse(readPinned(result.rawResult)));
      if(row.ordinal===107)verifyA126PriorReceipt(result,a126Scope);
      else assert(result.outcome==='BUSINESS_ACCEPTED'&&result.businessAccepted===true,'A153_PRIOR_EXECUTION_NOT_ACCEPTED');
    }
  }
  return Object.freeze({gitHead:freeze.gitHead,sourceSha256:hash(JSON.stringify(sorted)),sourceFileCount:sorted.length,backendFingerprint:freeze.backendFingerprint,runnerSha256:entry.sha256});
}
export function loadSourceFreeze(pin,options){const freeze=JSON.parse(readPinned(pin));return {freeze,identity:verifySourceFreeze(freeze,options)};}
// Freezing sources is an offline operation; it never supplies execution approval.
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
  assert(process.argv[2]==='--freeze'&&process.argv.length===5,'usage: --freeze spec.json output.json');
  const spec=JSON.parse(readFileSync(process.argv[3],'utf8'));
  const freeze={...spec,schema:'A224_CURRENT_SOURCE_FREEZE_V1',files:spec.files.map(x=>makePin(typeof x==='string'?x:x.path))};
  freeze.entries=spec.entries.map(x=>({...x,...makePin(x.path)}));
  verifySourceFreeze(freeze);writeFileSync(process.argv[4],JSON.stringify(freeze,null,2)+'\n',{flag:'wx',mode:0o600});
}

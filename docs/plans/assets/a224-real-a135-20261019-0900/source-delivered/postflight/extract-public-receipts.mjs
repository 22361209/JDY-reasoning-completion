import * as fs from 'node:fs/promises';
import {constants} from 'node:fs';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

const OUT='/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-real-a135-20261019-0900';
const RUN='03bda800209b';
const OUTER=OUT+'/evidence/A135-OUTER-EXECUTION.json';
const OUTER_SHA='db6df2353032655d8a091b4a046b0ee70923f8e00f950c9a158c02102759c889';
const SOURCE=OUT+'/.private-a135-stdout';
const DESTINATION=OUT+'/evidence/a135-public-close-receipts.json';
const LANES=Object.freeze(['ADMIN_API','WAREHOUSE_API','FINANCE_API','WAREHOUSE_UI']);
const KINDS=new Set(['A135_NORMAL_LOGOUT','CONTEXT_CLOSED','BROWSER_CLEANUP','A135_CLIENT_CLOSE']);
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const need=value=>{if(!value)throw new Error('PUBLIC_RECEIPT_EXTRACTION_REFUSED');};
const identity=(a,b)=>['dev','ino','uid','gid','mode','nlink','size','mtimeMs','ctimeMs'].every(k=>a[k]===b[k]);
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value)&&Object.getPrototypeOf(value)===Object.prototype;
const exact=(value,keys)=>need(object(value)&&Object.keys(value).sort().join(',')===[...keys].sort().join(','));

// No arbitrary text, source keys, source values, hashes of authentication data,
// error messages, or raw rows can reach this projection.
export function projectCloseReceipts(text){
 need(typeof text==='string'&&text.endsWith('\n'));
 let lines=text.slice(0,-1).split('\n');const receipts=[];let omitted=0;
 const normal=new Set(),closed=new Set();let browserCount=0,clientCount=0;
 try{
  need(lines.length>0&&lines.length<=1000);
  for(const line of lines){
   need(Buffer.byteLength(line)<=65536);const row=JSON.parse(line);
   if(!object(row)||row.kind!=='MANUAL_PUBLIC_RECEIPT'||!object(row.receipt)||!KINDS.has(row.receipt.kind)){omitted++;continue;}
   exact(row,['kind','runId','receipt']);need(row.runId===RUN);
   const r=row.receipt;let projected;
   if(r.kind==='A135_NORMAL_LOGOUT'){
    exact(r,['kind','lane','contextTrack','status','bodyFinished','sessionStatus','authenticated','pagePreserved','contextClosed','ownedHandleVerified']);
    const index=LANES.indexOf(r.lane);need(index>=0&&r.contextTrack===`context-${index+1}`&&!normal.has(r.lane));
    need(r.status===200&&r.bodyFinished===true&&r.sessionStatus===200&&r.authenticated===false&&r.ownedHandleVerified===true&&r.pagePreserved===(index===3)&&r.contextClosed===(index!==3));
    normal.add(r.lane);projected={kind:'A135_NORMAL_LOGOUT',lane:LANES[index],contextTrack:`context-${index+1}`,status:200,bodyFinished:true,sessionStatus:200,authenticated:false,pagePreserved:index===3,contextClosed:index!==3,ownedHandleVerified:true};
   }else if(r.kind==='CONTEXT_CLOSED'){
    exact(r,['kind','contextTrack','contextKind','lane']);const index=LANES.indexOf(r.lane);
    need(index>=0&&r.contextTrack===`context-${index+1}`&&r.contextKind===(index===3?'UI':'API')&&!closed.has(r.contextTrack));
    closed.add(r.contextTrack);projected={kind:'CONTEXT_CLOSED',contextTrack:`context-${index+1}`,contextKind:index===3?'UI':'API',lane:LANES[index]};
   }else if(r.kind==='BROWSER_CLEANUP'){
    exact(r,['kind','resourcesRemaining','contextsStarted','peakContexts','manualLoginCount','agentLoginCount','agentLoginAttempts','passwordAutomation','errorCount']);
    need(++browserCount===1&&r.resourcesRemaining===0&&r.contextsStarted===4&&r.peakContexts===4&&r.manualLoginCount===0&&r.agentLoginCount===4&&r.agentLoginAttempts===4&&r.passwordAutomation===4&&r.errorCount===0);
    projected={kind:'BROWSER_CLEANUP',resourcesRemaining:0,contextsStarted:4,peakContexts:4,manualLoginCount:0,agentLoginCount:4,agentLoginAttempts:4,passwordAutomation:4,errorCount:0};
   }else{
    exact(r,['kind','clientsClosed','directClosed','runtimeClosed','errorCount']);
    need(++clientCount===1&&r.clientsClosed===true&&r.directClosed===true&&r.runtimeClosed===true&&r.errorCount===0);
    projected={kind:'A135_CLIENT_CLOSE',clientsClosed:true,directClosed:true,runtimeClosed:true,errorCount:0};
   }
   receipts.push(Object.freeze(projected));
  }
  need(normal.size===4&&closed.size===4&&browserCount===1&&clientCount===1);
  return {receipts,counts:{normalLogouts:4,contextsClosed:4,browserCleanups:1,strictClientCloses:1,omittedRecords:omitted},strictCloseReceiptsComplete:true};
 }finally{lines.fill('');lines=[];text='';}
}

async function readStable(file,maximum,expected){
 need([OUTER,SOURCE].includes(file));const before=await fs.lstat(file);
 const privateRegular=st=>need(st.isFile()&&!st.isSymbolicLink()&&st.uid===process.getuid()&&st.nlink===1&&(st.mode&0o7777)===0o600&&Number.isSafeInteger(st.size)&&st.size>0&&st.size<=maximum);
 privateRegular(before);need(await fs.realpath(file)===file);
 const parent=path.dirname(file),directory=await fs.lstat(parent);
 need(directory.isDirectory()&&!directory.isSymbolicLink()&&directory.uid===process.getuid()&&(directory.mode&0o022)===0&&await fs.realpath(parent)===parent);
 let handle,bytes;
 try{
  handle=await fs.open(file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);const opened=await handle.stat();privateRegular(opened);need(identity(before,opened));
  bytes=Buffer.alloc(before.size+1);const read=await handle.read(bytes,0,bytes.length,0);need(read.bytesRead===before.size);
  const after=await handle.stat(),pathAfter=await fs.lstat(file);privateRegular(after);privateRegular(pathAfter);need(identity(before,after)&&identity(before,pathAfter)&&await fs.realpath(file)===file);
  const directoryAfter=await fs.lstat(parent);need(['dev','ino','uid','mode'].every(k=>directory[k]===directoryAfter[k])&&await fs.realpath(parent)===parent);
  const digest=hash(bytes.subarray(0,before.size));need(digest===expected.sha256&&before.size===expected.bytes);
  return {bytes:Buffer.from(bytes.subarray(0,before.size)),sha256:digest,size:before.size};
 }finally{bytes?.fill(0);if(handle)await handle.close();}
}

export async function extractPublicCloseReceipts(){
 let outerBytes,sourceBytes,sourceText='';
 try{
  let absent=false;try{await fs.lstat(DESTINATION);}catch(error){if(error?.code==='ENOENT')absent=true;else throw error;}need(absent);
  outerBytes=(await readStable(OUTER,16384,{sha256:OUTER_SHA,bytes:1244})).bytes;
  const outer=JSON.parse(outerBytes.toString('utf8'));
  need(outer.runId===RUN&&outer.childStarted===true&&outer.childClosed===true&&outer.childExitCode===0&&outer.watchdogTimedOut===false&&outer.waitError===false&&outer.outerCancelled===false&&Array.isArray(outer.receivedSignals)&&outer.receivedSignals.length===0&&outer.executionResultState==='PARSED_FIXED_ENVELOPE'&&outer.executionResult?.status==='HUMAN_ONLY_PASS'&&outer.executionResult.retainData===false);
  need(Array.isArray(outer.privateStreams)&&outer.privateStreams.length===2);const matches=outer.privateStreams.filter(pin=>pin.path===SOURCE);need(matches.length===1);const pin=matches[0];exact(pin,['path','sha256','bytes']);need(/^[a-f0-9]{64}$/.test(pin.sha256)&&Number.isSafeInteger(pin.bytes)&&pin.bytes>0&&pin.bytes<=256*1024);
  const source=await readStable(SOURCE,256*1024,pin);sourceBytes=source.bytes;sourceText=sourceBytes.toString('utf8');need(Buffer.from(sourceText,'utf8').equals(sourceBytes));
  const projected=projectCloseReceipts(sourceText);sourceText='';sourceBytes.fill(0);
  const result={schemaVersion:'A135_PUBLIC_CLOSE_RECEIPTS_V1',runId:RUN,outerProof:{path:OUTER,sha256:OUTER_SHA,bytes:1244,closedExitZero:true},sourceProof:{path:SOURCE,sha256:source.sha256,bytes:source.size},...projected,actualAcceptanceClaim:false,credentialFilesRead:false,stderrRead:false,rawTextPublished:false};
  const file=await fs.open(DESTINATION,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
  try{await file.writeFile(JSON.stringify(result,null,2)+'\n');await file.sync();}finally{await file.close();}
  const dir=await fs.open(path.dirname(DESTINATION),constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);try{await dir.sync();}finally{await dir.close();}
  return {status:'PUBLIC_CLOSE_RECEIPTS_EXTRACTED',runId:RUN,normalLogouts:4,contextsClosed:4,browserCleanups:1,strictClientCloses:1,rawTextPublished:false};
 }finally{outerBytes?.fill(0);sourceBytes?.fill(0);sourceText='';}
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 if(process.argv.length!==3||process.argv[2]!=='--execute-once'){process.stderr.write('{"status":"PUBLIC_RECEIPT_EXTRACTION_REFUSED"}\n');process.exitCode=1;}
 else extractPublicCloseReceipts().then(result=>process.stdout.write(JSON.stringify(result)+'\n')).catch(()=>{process.stderr.write('{"status":"PUBLIC_RECEIPT_EXTRACTION_FAILED"}\n');process.exitCode=1;});
}

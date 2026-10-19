import test from 'node:test';
import assert from 'node:assert/strict';
import {inflateSync} from 'node:zlib';
import {fixture} from './a135-leaf-fixture.mjs';

// The production leaf, owner, bridge, native runtime, provider, browser runtime,
// DOM contract, form helper and session adapter all execute unchanged. Only the
// OS/filesystem/Docker/browser/HTTP boundaries use synthetic in-memory objects.
const expected=[213,216,222,254,259,262,263,266,284,293,294,296,298,1335,1344,1345,1383,1404,1405,1406,1422,1423];
function assertPng(bytes){
 assert(bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])));
 const crc=data=>{let value=0xffffffff;for(const byte of data){value^=byte;for(let i=0;i<8;i++)value=(value>>>1)^((value&1)?0xedb88320:0);}return (value^0xffffffff)>>>0;};
 let offset=8;const kinds=[],compressed=[];
 while(offset<bytes.length){const length=bytes.readUInt32BE(offset),kind=bytes.toString('ascii',offset+4,offset+8),end=offset+8+length;kinds.push(kind);assert.equal(bytes.readUInt32BE(end),crc(bytes.subarray(offset+4,end)));if(kind==='IHDR'){assert.equal(bytes.readUInt32BE(offset+8),1366);assert.equal(bytes.readUInt32BE(offset+12),768);}if(kind==='IDAT')compressed.push(bytes.subarray(offset+8,end));offset=end+4;}
 assert.deepEqual(kinds,['IHDR','IDAT','IEND']);assert.equal(offset,bytes.length);assert.equal(inflateSync(Buffer.concat(compressed)).length,(1366*4+1)*768);
}
function storedResult(f){return JSON.parse(String([...f.files].find(([name])=>name.endsWith('-result.json'))[1].bytes));}

test('real 22-site companion leaf performs four forms, two valid PNGs and durable pre-close before real bridge cleanup',async()=>{
 const f=await fixture();f.bind();await f.provider.startFrontend();let result;
 try{result=await f.run();}catch(error){assert.fail(JSON.stringify({error:String(error),result:storedResult(f)}));}
 assert.equal(result.ok,true);assert.deepEqual([...new Set(result.assertionReceipts.filter(x=>x.status==='PASS').map(x=>x.sourceLine))].sort((a,b)=>a-b),expected);
 assert.equal(result.assertionReceipts.filter(x=>x.status==='FAIL').length,0);assert.equal(result.manual.confirmedLogins.length,4);assert.equal(result.browser.screenshotReceipts.length,2);
 for(const receipt of result.browser.screenshotReceipts)assertPng(f.files.get(f.plan.sourceRoot+'/'+receipt.path).bytes);
 assert.deepEqual(f.counts,{reads:4,passwordFills:4,submits:4,unsafeReads:0,logoutCalls:4});assert.equal(f.retained.length,0);
 assert.equal(f.dockerObjects.size,0);assert.equal(f.bridge.accessNative().runtime.state.cleanupComplete,true);assert(f.nativeCloses.every(x=>x.sticky===false));
 const preclose=f.events.indexOf('persist:A135_PRE_CLOSE_EVIDENCE');assert(preclose>=0&&preclose<f.nativeCloses[0].eventIndex);assert(f.events.includes('browser-close')&&f.events.includes('proxy-close'));assert.equal(f.provider.coverage().pendingOperations,0);
 assert.equal(result.wholeA135Accepted,false);assert.equal(result.resetRequestsThisRun,0);
});

test('an original menu assertion failure is sticky before first native close and still closes browser/proxy/backend independently',async()=>{
 const f=await fixture({primaryFailure:true});f.bind();await f.provider.startFrontend();await assert.rejects(f.run());const result=storedResult(f);
 assert.equal(result.ok,false);assert(result.assertionReceipts.some(x=>x.sourceLine===1404&&x.status==='FAIL'));assert.equal(f.counts.submits,4);
 assert(f.retained.includes('A135_PRIMARY_ASSERTION_FAILED'));assert(f.nativeCloses.length===1&&f.nativeCloses[0].sticky===true);assert.equal(f.dockerObjects.size,5);
 assert.equal(f.bridge.accessNative().runtime.state.cleanupComplete,false);assert(f.events.includes('browser-close')&&f.events.includes('proxy-close'));assert.equal(f.provider.coverage().pendingOperations,0);
 assert(f.dockerCalls.some(args=>args[0]==='rm'&&args[1]==='a'.repeat(64)));assert(!f.dockerCalls.some(args=>['network','volume'].includes(args[0])&&args[1]==='rm'));
});

test('pre-close receipt persistence failure blocks substrate deletion while every independent client/backend owner drains',async()=>{
 const f=await fixture({preCloseReceiptFail:true});f.bind();await f.provider.startFrontend();await assert.rejects(f.run());const result=storedResult(f);
 assert.equal(result.ok,false);assert.equal(new Set(result.assertionReceipts.filter(x=>x.status==='PASS').map(x=>x.sourceLine)).size,22);assert.equal(result.browser.screenshotReceipts.length,2);
 assert(f.retained.includes('A135_PRE_CLOSE_EVIDENCE_FAILED'));assert(f.nativeCloses.length===1&&f.nativeCloses[0].sticky===true);assert.equal(f.dockerObjects.size,5);
 assert(f.events.includes('browser-close')&&f.events.includes('proxy-close'));assert.equal(f.bridge.accessNative().runtime.state.cleanupComplete,false);
});

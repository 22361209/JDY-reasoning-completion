import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import {constants} from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';

export async function createConnectedModules(sourceDirectory,{fsWorld,dockerWorld,httpWorld,fetchBoundary,processTrace=[],timeBoundary}){
 if(typeof vm.SourceTextModule!=='function')throw Error('USE_NODE_EXPERIMENTAL_VM_MODULES');
 // JSON and structuredClone share the host realm, exactly as real Node imports do.
 // This avoids cross-realm prototypes falsely failing genuine deepStrictEqual.
 const handlers=new Map(),timers=[],cryptoCalls=[];
 const context=vm.createContext({Buffer,JSON,URL,AbortSignal,AbortController,structuredClone,performance,...(timeBoundary?{Date:timeBoundary.Date}:{}),setTimeout:(fn,ms,...args)=>{timers.push(ms);return (timeBoundary?.setTimeout??setTimeout)(fn,ms,...args);},clearTimeout,queueMicrotask,console,fetch:fetchBoundary,
  process:{argv:[],getuid:()=>process.getuid(),on:(signal,handler)=>{processTrace.push({operation:'handler-added',signal});if(!handlers.has(signal))handlers.set(signal,new Set());handlers.get(signal).add(handler);},removeListener:(signal,handler)=>{processTrace.push({operation:'handler-removed',signal});handlers.get(signal)?.delete(handler);},kill:()=>{throw Error('NO_HOST_PROCESS_SIGNAL');},stdout:{write:value=>processTrace.push({operation:'stdout',bytes:Buffer.byteLength(value)})},stderr:{write:value=>processTrace.push({operation:'stderr',bytes:Buffer.byteLength(value)})},exitCode:undefined}});
 const cache=new Map(),sourceHashes={};
 const synthetic=(identifier,values)=>{const names=Object.keys(values);return new vm.SyntheticModule(names,function(){for(const name of names)this.setExport(name,values[name]);},{context,identifier});};
 const asyncFs={...fsWorld.async,default:fsWorld.async},syncFs={...fsWorld.sync,constants,default:{...fsWorld.sync,constants}};
 const externalModules=new Map([
  ['node:fs',syncFs],['node:fs/promises',asyncFs],
  ['node:child_process',{spawn:dockerWorld.spawn,execFileSync:dockerWorld.execFileSync,default:{spawn:dockerWorld.spawn,execFileSync:dockerWorld.execFileSync}}],
  ['node:http',{...httpWorld,default:httpWorld}],
  ['node:net',{default:{createServer:()=>{throw Error('NO_DUMMY_OR_REAL_TCP_SERVER');}}}],
 ]);
 async function loadFile(file){
  const absolute=path.resolve(file);if(cache.has(absolute))return cache.get(absolute);if(!absolute.startsWith(path.resolve(sourceDirectory)+path.sep))throw Error('SOURCE_IMPORT_OUTSIDE_FIXED_SCRIPT_TREE');
  const text=await readFile(absolute,'utf8');sourceHashes[path.relative(sourceDirectory,absolute)]=createHash('sha256').update(text).digest('hex');
  const module=new vm.SourceTextModule(text,{context,identifier:absolute,initializeImportMeta:meta=>{meta.url=pathToFileURL(absolute).href;meta.dirname=path.dirname(absolute);},importModuleDynamically:async specifier=>{if(!specifier.startsWith('node:')||!cache.has(specifier))throw Error('UNPINNED_DYNAMIC_IMPORT');const dependency=cache.get(specifier);if(dependency.status!=='evaluated')await dependency.evaluate();return dependency;}});cache.set(absolute,module);
  await module.link(async(specifier,referencing)=>{
   if(specifier.startsWith('node:')){
    if(!cache.has(specifier)){let values=externalModules.get(specifier)??await import(specifier);if(specifier==='node:crypto'){const real=values;values={...real,randomBytes:(...args)=>{cryptoCalls.push({operation:'randomBytes',bytes:args[0]});return Buffer.alloc(args[0],0x5a);},pbkdf2Sync:(...args)=>{cryptoCalls.push({operation:'pbkdf2Sync',iterations:args[2],bytes:args[3],digest:args[4]});return real.pbkdf2Sync(...args);}};}cache.set(specifier,synthetic(specifier,values));}
    return cache.get(specifier);
   }
   if(!specifier.startsWith('.'))throw Error('ONLY_FIXED_LOCAL_AND_NODE_IMPORTS');return loadFile(path.resolve(path.dirname(referencing.identifier),specifier));
  });return module;
 }
 return {context,processTrace,handlerCount:()=>[...handlers.values()].reduce((n,set)=>n+set.size,0),sourceHashes,cache,timers,cryptoCalls,emitProcessSignal(signal){for(const handler of [...(handlers.get(signal)??[])])handler();},async load(relative){const module=await loadFile(path.join(sourceDirectory,relative));if(module.status!=='evaluated')await module.evaluate();return module.namespace;}};
}

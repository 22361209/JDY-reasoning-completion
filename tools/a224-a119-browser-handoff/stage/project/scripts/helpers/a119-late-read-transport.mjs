import assert from 'node:assert/strict';

const bindings=new WeakMap();
const failure=()=>Object.assign(new Error('A119_LATE_TRANSPORT_UNPROVEN'),{code:'A119_LATE_TRANSPORT_UNPROVEN'});
// This capability never crosses a browser or serialization boundary. The native
// owner binds the exact Page to the same process's owned frontend response gate.
export function registerA119LateReadTransport(page,gate){
 assert(page&&typeof page==='object'&&!bindings.has(page));
 assert(gate&&['open','close','drained','state'].every(name=>typeof gate[name]==='function'));
 let started=false,sealed=false,controller,releasePromise;
 const drain=async()=>{if(started&&(!controller?.drained()||controller.state().failed))throw failure();};
 const binding={
  begin(options){if(started||sealed)throw failure();started=true;controller=gate.open(options);return controller;},
  drain,
  release(){if(!releasePromise){sealed=true;releasePromise=(async()=>{await drain();assert.equal(bindings.get(page),binding);bindings.delete(page);})();}return releasePromise;}
 };
 bindings.set(page,binding);return Object.freeze({drain,release:()=>binding.release()});
}
export function beginA119LateReadTransport(page,options){
 const binding=bindings.get(page);if(!binding)throw failure();return binding.begin(options);
}

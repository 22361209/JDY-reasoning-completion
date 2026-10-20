// Publication projection only. The complete admitted plan and its pins stay intact.
import path from 'node:path';
export const OWNER_PUBLICATION_LIMIT=1048576;
const refused=()=>{throw Error('DOCUMENT_OWNER_PUBLICATION_REFUSED');};
const require=value=>{if(!value)refused();};
export function compactCanonicalOwnerPins(pins){
 require(Array.isArray(pins)&&pins.length>0);
 return pins.map(pin=>{
  require(pin&&typeof pin==='object'&&!Array.isArray(pin));
  const fields=Object.getOwnPropertyDescriptors(pin);
  require(Reflect.ownKeys(fields).length===3&&['path','realpath','sha256'].every(k=>Object.hasOwn(fields,k)&&Object.hasOwn(fields[k],'value')));
  const p=fields.path.value,real=fields.realpath.value,digest=fields.sha256.value;
  require(typeof p==='string'&&path.isAbsolute(p)&&path.normalize(p)===p&&!/[\0\r\n]/.test(p)&&real===p&&typeof digest==='string'&&/^[a-f0-9]{64}$/.test(digest));
  // Keep every path/digest, order and duplicate. Only the identical realpath goes.
  return {path:p,sha256:digest};
 });
}
export function serializeCompactOwnerPublication(owner){
 require(owner&&typeof owner==='object'&&!Array.isArray(owner));
 const fields=Object.getOwnPropertyDescriptors(owner);require(Reflect.ownKeys(fields).every(k=>typeof k==='string'&&Object.hasOwn(fields[k],'value'))&&Object.hasOwn(fields,'executionBaseline'));
 const text=JSON.stringify({...owner,executionBaseline:compactCanonicalOwnerPins(fields.executionBaseline.value)})+'\n';
 // Backend reads UTF8 bytes; unchanged FenceControl counts Java UTF16 units.
 require(Buffer.byteLength(text,'utf8')<=OWNER_PUBLICATION_LIMIT&&text.length<=OWNER_PUBLICATION_LIMIT);
 return text;
}

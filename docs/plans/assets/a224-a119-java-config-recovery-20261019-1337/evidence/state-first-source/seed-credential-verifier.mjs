import {createHash,pbkdf2,timingSafeEqual} from 'node:crypto';
import {constants} from 'node:fs';
import * as fs from 'node:fs/promises';

export const SEED_SOURCE_PATH='/Users/linzhenyue/Documents/Codex/2026-10-05/task/a223-mac-drill-20261009/project/backend/src/main/resources/db/migration/V20__local_login_users.sql';
export const SEED_SOURCE_SHA256='c5c59351c223e7c3fe67e1c44db3369db0a85e9f8641581d5c390f3381d6841f';
const USERS=Object.freeze(['admin','finance','warehouse']);
const PREFIX='{pbkdf2-sha256-v1}';
const ROW_KEYS=Object.freeze(['id','username','passwordHash']);
const errors=new WeakMap(),bindings=new WeakMap();
const identity=s=>[s.dev,s.ino,s.uid,s.mode,s.nlink,s.size,s.mtimeMs,s.ctimeMs];
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function fail(code){const error=new Error(code);errors.set(error,code);throw error;}
function need(value,code){if(!value)fail(code);}
export function projectSeedCredentialFailure(error){const code=errors.get(error);return code?{code}:null;}
function record(value,keys){
 need(value!==null&&typeof value==='object'&&!Array.isArray(value),'RETAINED_SEED_ROW_SHAPE');
 const descriptors=Object.getOwnPropertyDescriptors(value),own=Reflect.ownKeys(descriptors);
 need(own.length===keys.length&&own.every(k=>typeof k==='string'&&keys.includes(k))&&keys.every(k=>Object.hasOwn(descriptors[k],'value')),'RETAINED_SEED_ROW_SHAPE');
 return Object.fromEntries(keys.map(k=>[k,descriptors[k].value]));
}
function rows(value){
 need(Array.isArray(value),'RETAINED_SEED_ROWS_SHAPE');
 const descriptors=Object.getOwnPropertyDescriptors(value),keys=Reflect.ownKeys(descriptors);
 need(keys.length===4&&keys.every(k=>['0','1','2','length'].includes(k))&&descriptors.length?.value===3&&['0','1','2'].every(k=>Object.hasOwn(descriptors[k],'value')),'RETAINED_SEED_ROWS_SHAPE');
 const result=['0','1','2'].map(k=>record(descriptors[k].value,ROW_KEYS));
 need(result.every(r=>typeof r.username==='string'&&USERS.includes(r.username)&&typeof r.id==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(r.id))&&new Set(result.map(r=>r.username)).size===3&&new Set(result.map(r=>r.id)).size===3,'RETAINED_SEED_IDENTITY');
 need(result.every(r=>typeof r.passwordHash==='string'&&/^\{pbkdf2-sha256-v1\}[0-9a-f]{96}$/.test(r.passwordHash)),'RETAINED_SEED_FORMAT');
 return result.sort((a,b)=>USERS.indexOf(a.username)-USERS.indexOf(b.username));
}
async function sourcePasswords(fsIO){
 let handle,bytes,text='',matches=[],passwords=new Map(),success=false;
 try{
  const before=await fsIO.lstat(SEED_SOURCE_PATH);
  need(before.isFile()&&!before.isSymbolicLink()&&before.nlink===1&&before.uid===process.getuid()&&(before.mode&0o022)===0&&before.size>0&&before.size<=65536&&await fsIO.realpath(SEED_SOURCE_PATH)===SEED_SOURCE_PATH,'RETAINED_SEED_SOURCE_IDENTITY');
  handle=await fsIO.open(SEED_SOURCE_PATH,constants.O_RDONLY|constants.O_NOFOLLOW);
  need(same(identity(before),identity(await handle.stat())),'RETAINED_SEED_SOURCE_IDENTITY');
  bytes=await handle.readFile();
  need(bytes.length===before.size&&bytes.length<=65536&&same(identity(before),identity(await handle.stat()))&&same(identity(before),identity(await fsIO.lstat(SEED_SOURCE_PATH)))&&await fsIO.realpath(SEED_SOURCE_PATH)===SEED_SOURCE_PATH,'RETAINED_SEED_SOURCE_IDENTITY');
  need(createHash('sha256').update(bytes).digest('hex')===SEED_SOURCE_SHA256,'RETAINED_SEED_SOURCE_PIN');
  text=bytes.toString('utf8');
  const section=/^INSERT INTO sys_user \(username, display_name, password_hash, enabled\)\s+VALUES\s+([\s\S]*?)\s+ON CONFLICT \(username\)/.exec(text);
  need(section!==null,'RETAINED_SEED_SOURCE_FORMAT');
  matches=[...section[1].matchAll(/\(\s*'((?:''|[^'])*)'\s*,\s*'(?:''|[^'])*'\s*,\s*'((?:''|[^'])*)'\s*,\s*TRUE\s*\)/g)];
  need(matches.length===3,'RETAINED_SEED_SOURCE_FORMAT');
  for(const match of matches){
   const username=match[1].replaceAll("''","'");let encoded=match[2].replaceAll("''","'");
   need(USERS.includes(username)&&!passwords.has(username)&&encoded.startsWith('{noop}')&&encoded.length>6,'RETAINED_SEED_SOURCE_FORMAT');
   passwords.set(username,Buffer.from(encoded.slice(6),'utf8'));encoded='';
  }
  need(passwords.size===3,'RETAINED_SEED_SOURCE_FORMAT');
  const closing=handle;handle=null;await closing.close();success=true;return passwords;
 }finally{
  bytes?.fill(0);text='';matches=[];
  if(!success){for(const password of passwords.values())password.fill(0);passwords.clear();}
  if(handle)await handle.close();
 }
}
const derive=(password,salt)=>new Promise((resolve,reject)=>pbkdf2(password,salt,600000,32,'sha256',(error,key)=>error?reject(error):resolve(key)));

// Only fixed counts and an empty opaque capability leave this module. The exact
// identity/encoded-credential binding remains in a private WeakMap, never a digest
// included in the public database proof or takeover snapshot.
export async function verifySeedCredentials(value,{fsIO=fs}={}){
 let checked=[],passwords,material,salt,expected,derived;
 try{
  checked=rows(value);passwords=await sourcePasswords(fsIO);
  for(const row of checked){
   material=Buffer.from(row.passwordHash.slice(PREFIX.length),'hex');salt=material.subarray(0,16);expected=material.subarray(16);
   derived=await derive(passwords.get(row.username),salt);
   need(derived.length===32&&timingSafeEqual(derived,expected),'RETAINED_SEED_PASSWORD_MISMATCH');
   derived.fill(0);material.fill(0);derived=material=salt=expected=null;
  }
  const capability=Object.freeze(Object.create(null));
  bindings.set(capability,Buffer.from(JSON.stringify(checked.map(({id,username,passwordHash})=>[id,username,passwordHash])),'utf8'));
  return {capability,counts:{seedCredentialMismatchCount:0,seedCredentialFormatValidCount:3,seedCredentialVerifiedCount:3}};
 }catch(error){if(errors.has(error))throw error;fail('RETAINED_SEED_VERIFICATION_UNKNOWN');}
 finally{derived?.fill(0);material?.fill(0);if(passwords){for(const password of passwords.values())password.fill(0);passwords.clear();}checked=[];material=salt=expected=derived=null;}
}
export function assertSameSeedCredentials(previous,current){
 const before=bindings.get(previous),after=bindings.get(current);
 need(before&&after,'RETAINED_SEED_CAPABILITY');
 need(before.length===after.length&&timingSafeEqual(before,after),'RETAINED_SEED_CREDENTIAL_DRIFT');
}

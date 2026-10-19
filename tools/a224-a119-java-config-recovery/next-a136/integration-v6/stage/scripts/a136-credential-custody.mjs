import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import {constants} from 'node:fs';
import {createHash} from 'node:crypto';

const hash=value=>createHash('sha256').update(value).digest('hex');
const error=()=>Object.assign(new Error('A136_CREDENTIAL_CUSTODY_UNKNOWN'),{code:'A136_CREDENTIAL_CUSTODY_UNKNOWN'});
const same=(a,b)=>['dev','ino','uid','gid','mode','nlink','size','mtimeMs','ctimeMs'].every(k=>a[k]===b[k]);
const sameDir=(a,b)=>['dev','ino','uid','gid','mode'].every(k=>a[k]===b[k]);
const keys=(value,wanted)=>assert(value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).sort().join(',')===[...wanted].sort().join(','),'A136_CREDENTIAL_FIELDS');

export function initialA136CredentialSlot(plan){
  const a=plan.initialActors.WAREHOUSE;
  return {schema:'A136_PRIVATE_CREDENTIAL_SLOT_V1',runId:plan.runId,userId:a.userId,username:a.username,generation:a.generation,slot:'INITIAL',revision:0,pendingAttempt:null};
}

// Immutable original credential bytes hold old/new values; only this metadata
// slot changes. Its tracked pin is the same object in initializer.created.
export function createA136CredentialCustody({plan,assertScope=async()=>{},onRetain=async()=>{},fsIO=fs}){
  assert.equal(plan.task,'A136');assert.match(plan.runId,/^[a-f0-9]{32}$/);
  assert.equal(plan.runDir,'/private/tmp/a224-a136-'+plan.runId);
  const credential=plan.runDir+'/private/login-credentials.json',statePath=plan.runDir+'/private/a136-credential-slot.json';
  assert.equal(plan.loginCredentialFile,credential);assert.equal(plan.a136CredentialSlotPin?.path,statePath);
  const slotPin=plan.a136CredentialSlotPin;let failed=false,publication=0;
  const retain=async()=>{failed=true;try{await onRetain();}catch{}};
  const active=async()=>{assert(!failed,'A136_CREDENTIAL_STICKY_UNKNOWN');await assertScope();};
  async function withDirectories(operation){
    const opened=[];
    try{
      for(const p of [plan.runDir,plan.runDir+'/private']){
        const before=await fsIO.lstat(p);assert(before.isDirectory()&&!before.isSymbolicLink()&&before.uid===process.getuid()&&(before.mode&0o7777)===0o700);
        assert.equal(await fsIO.realpath(p),p);const fd=await fsIO.open(p,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);opened.push({p,before,fd});assert(sameDir(before,await fd.stat()));
      }
      const check=async()=>{for(const r of opened)assert(sameDir(r.before,await r.fd.stat())&&sameDir(r.before,await fsIO.lstat(r.p)));};
      const value=await operation({check,sync:()=>opened.at(-1).fd.sync()});await check();return value;
    }finally{
      let bad=false;for(const r of opened.reverse())try{await r.fd.close();}catch{bad=true;}
      if(bad){await retain();throw error();}
    }
  }
  async function readBound(p,maxBytes,expected=null){
    let fd,buffer;
    try{
      const before=await fsIO.lstat(p);assert(before.isFile()&&!before.isSymbolicLink()&&before.nlink===1&&before.uid===process.getuid()&&(before.mode&0o7777)===0o600&&before.size>0&&before.size<=maxBytes);
      assert.equal(await fsIO.realpath(p),p);
      if(expected)assert(before.dev===expected.dev&&before.ino===expected.ino);
      fd=await fsIO.open(p,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);assert(same(before,await fd.stat()));
      buffer=Buffer.alloc(before.size+1);const result=await fd.read(buffer,0,buffer.length,0);assert.equal(result.bytesRead,before.size);assert(same(before,await fd.stat())&&same(before,await fsIO.lstat(p)));
      const bytes=buffer.subarray(0,result.bytesRead),sha256=hash(bytes);if(expected)assert.equal(sha256,expected.sha256);
      return {value:JSON.parse(bytes.toString('utf8')),before,pin:{path:p,dev:before.dev,ino:before.ino,sha256}};
    }finally{
      buffer?.fill(0);if(fd)try{await fd.close();}catch{await retain();throw error();}
    }
  }
  function validateState(value){
    keys(value,['schema','runId','userId','username','generation','slot','revision','pendingAttempt']);
    assert.equal(value.schema,'A136_PRIVATE_CREDENTIAL_SLOT_V1');assert.equal(value.runId,plan.runId);
    const a=plan.initialActors.WAREHOUSE;assert.equal(value.userId,a.userId);assert.equal(value.username,a.username);
    assert(Number.isSafeInteger(value.generation)&&value.generation>=0);
    assert(value.slot==='INITIAL'&&value.revision===0||value.slot==='CHANGED'&&value.revision===1);
    assert(value.pendingAttempt===null||typeof value.pendingAttempt==='string'&&/^a136-action-[1-9][0-9]*$/.test(value.pendingAttempt));
    return value;
  }
  async function state(){return validateState((await withDirectories(()=>readBound(statePath,4096,slotPin))).value);}
  async function publish(next){
    let temporary,fd;
    try{
      await active();validateState(next);
      await withDirectories(async directory=>{
        const previous=await readBound(statePath,4096,slotPin);await directory.check();
        temporary=statePath+'.'+(++publication)+'.pending';
        fd=await fsIO.open(temporary,constants.O_CREAT|constants.O_EXCL|constants.O_WRONLY|constants.O_NOFOLLOW,0o600);
        const text=JSON.stringify(next)+'\n';await fd.writeFile(text);await fd.sync();await fd.close();fd=null;
        assert(same(previous.before,await fsIO.lstat(statePath)));await directory.check();
        await fsIO.rename(temporary,statePath);temporary=null;await directory.sync();await directory.check();
        const after=await readBound(statePath,4096);assert.equal(after.pin.sha256,hash(text));
        Object.assign(slotPin,after.pin);
      });
      await active();return true;
    }catch{await retain();throw error();}
    finally{if(fd)try{await fd.close();}catch{await retain();throw error();}}
  }
  const api={
    async withValues({actorKey,purpose,attemptId,generation},operation){
      let selected,changed;
      try{
        await active();const actor=plan.initialActors[actorKey];assert(actor&&actor.generation===generation);const s=await state();
        if(purpose==='OWN_CHANGE_FORM')assert(actorKey==='WAREHOUSE'&&s.slot==='INITIAL'&&s.pendingAttempt===attemptId&&s.generation===generation);
        else assert.equal(s.pendingAttempt,null,'A136_CREDENTIAL_CHANGE_PENDING');
        assert.equal(plan.a136LoginCredentialPin?.path,credential);const bundle=await withDirectories(()=>readBound(credential,8192,plan.a136LoginCredentialPin));keys(bundle.value,['accountSet','actors']);assert.equal(bundle.value.accountSet,'BLD-TEST');assert.equal(bundle.value.actors.length,6);
        const seen=new Set();
        for(const row of bundle.value.actors){
          assert(typeof row.role==='string'&&!seen.has(row.role));seen.add(row.role);
          if(row.role==='WAREHOUSE_ORIGINAL_CHANGE'){
            keys(row,['role','newPassword','wrongLoginRule']);assert.match(row.newPassword,/^[A-Za-z0-9_-]{32}$/);assert.equal(row.wrongLoginRule,'initial password followed by -wrong');changed=row.newPassword;
          }else{
            keys(row,['role','username','initialPassword']);const expected=plan.initialActors[row.role];assert(expected&&expected.username===row.username);assert.match(row.initialPassword,/^[A-Za-z0-9_-]{32}$/);if(row.role===actorKey)selected=row.initialPassword;
          }
        }
        assert.equal(seen.size,6);assert(typeof selected==='string'&&typeof changed==='string');
        if(actorKey==='WAREHOUSE'){assert.notEqual(selected,changed);if(purpose!=='OWN_CHANGE_FORM'&&s.slot==='CHANGED')selected=changed;assert.equal(s.generation,generation);}
        const values=Object.freeze({password:selected,...(purpose==='OWN_CHANGE_FORM'?{newPassword:changed}:{})});
        await active();await operation(values);await active();
      }catch{await retain();throw error();}
      finally{selected='';changed='';}
    },
    async beginOwnChange(ticket){
      try{const s=await state();assert(ticket.kind==='FORM'&&ticket.actorKey==='WAREHOUSE'&&ticket.purpose==='own-change-200-user-log-and-no-password-leak'&&s.slot==='INITIAL'&&s.pendingAttempt===null);await publish({...s,pendingAttempt:ticket.id});}
      catch{await retain();throw error();}
    },
    async commitOwnChange({ticket,userId,username,enabled,generation,previousGeneration}){
      try{
        const s=await state();assert(s.pendingAttempt===ticket.id&&s.slot==='INITIAL'&&s.generation===previousGeneration&&enabled===true&&s.userId===userId&&s.username===username&&generation===previousGeneration+1);
        await publish({...s,generation,slot:'CHANGED',revision:1,pendingAttempt:null});return true;
      }catch{await retain();throw error();}
    },
    async publicState(){try{const s=await state();return {slot:s.slot,revision:s.revision,generation:s.generation,pending:s.pendingAttempt!==null,unknown:failed};}catch{await retain();throw error();}},
    unknown:()=>failed
  };
  return Object.freeze(api);
}

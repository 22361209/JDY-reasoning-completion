import assert from 'node:assert/strict';
const failure=()=>Object.assign(new Error('A136_NORMAL_UI_UNKNOWN'),{code:'A136_NORMAL_UI_UNKNOWN'});
// Receives private values only inside custody callbacks. Does not call a password API.
export function createA136NormalUIOperator({plan,custody,assertScope,onRetain,signal}){
 let failed=false,logins=0,forms=0;
 const retain=async()=>{failed=true;try{await onRetain();}catch{}};
 const active=async page=>{assert(!failed&&!signal?.aborted);await assertScope();assert.equal(new URL(page.url()).origin,plan.scope.frontendOrigin);};
 const passwordControl=async input=>{await input.waitFor({state:'visible',timeout:15000});assert.equal(await input.count(),1);assert.equal(await input.getAttribute('type'),'password');};
 async function loginBindings(page,actor){await active(page);assert.equal(await page.getByTestId('login-username').inputValue(),actor.username);assert.equal(await page.getByTestId('login-account-set').inputValue(),actor.accountSetCode);assert.equal(await page.getByTestId('login-remember').isChecked(),false);await passwordControl(page.getByTestId('login-password'));}
 async function formBindings(page,binding){await active(page);assert.equal(page.url(),plan.scope.frontendOrigin+'/__a224_original/'+binding.id);for(const key of ['runId','phaseId','nonce','id','username','path','method','status'])assert.equal(await page.getByTestId('a136-original-'+key).textContent(),String(binding[key]));for(const name of binding.fields)await passwordControl(page.getByTestId('a136-original-'+name));assert.equal(await page.getByTestId('a136-original-submit').count(),1);}
 return Object.freeze({
  async login({page,actorKey,ticket}){
   try{
    assert(logins<10);logins++;const actor=plan.initialActors[actorKey];assert(actor&&ticket.kind==='LOGIN'&&ticket.actorKey===actorKey);
    await active(page);await page.getByTestId('login-username').fill(actor.username);await page.getByTestId('login-account-set').selectOption(actor.accountSetCode);await page.getByTestId('login-remember').uncheck();await loginBindings(page,actor);
    await custody.withValues({actorKey,purpose:'LOGIN',attemptId:ticket.id,generation:actor.generation},async values=>{await page.getByTestId('login-password').fill(values.password);await loginBindings(page,actor);await page.getByTestId('login-submit').click({timeout:15000});});await active(page);
   }catch{await retain();throw failure();}
  },
  async form({page,actorKey,ticket,binding,verifySession}){
   try{
    assert(forms<4);forms++;const actor=plan.initialActors[actorKey];assert(actor&&actorKey==='WAREHOUSE'&&ticket.kind==='FORM'&&ticket.actorKey===actorKey);assert.equal(typeof verifySession,'function');await formBindings(page,binding);await verifySession();
    const own=binding.id==='own-change-200-user-log-and-no-password-leak';
    await custody.withValues({actorKey,purpose:own?'OWN_CHANGE_FORM':'ORIGINAL_FORM',attemptId:ticket.id,generation:actor.generation},async values=>{
     for(const field of binding.fields)await page.getByTestId('a136-original-'+field).fill(field==='newPassword'?values.newPassword:values.password);
     await formBindings(page,binding);await verifySession();await page.getByTestId('a136-original-submit').click({timeout:15000});
    });await active(page);
   }catch{await retain();throw failure();}
  },
  coverage:()=>({operator:'codex',normalUiLoginSubmissions:logins,normalUiLocalPasswordFormSubmissions:forms,humanReadinessClaim:false,apiPasswordSubmissions:0,failed})
 });
}

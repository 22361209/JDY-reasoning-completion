import assert from 'node:assert/strict';
const html=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function originalFormDocument(spec) {
  assert(/^[a-z0-9-]+$/.test(spec.id));assert(/^[A-Za-z0-9_.-]+$/.test(spec.username));
  let fields,body,operation,help;
  if(spec.path==='/api/system/login'&&spec.method==='POST'&&spec.status===401){fields=['password'];body={username:spec.username,accountSetCode:'BLD-TEST'};operation='old-plus-wrong';help='输入本轮旧测试密码；仅在您亲自提交时，本页附加 -wrong，发送一次错误密码登录。';}
  else if(spec.path==='/api/system/password'&&spec.method==='PUT'&&[200,400].includes(spec.status)){fields=spec.status===400?['currentPassword']:['currentPassword','newPassword'];body={};operation=spec.status===400?'same-password':'own-change';help=spec.status===400?'输入本轮当前测试密码；仅在您亲自提交时，本页将同一个值同时放入当前密码与新密码，验证拒绝重复密码。':'输入当前旧测试密码，以及本轮私有凭据文件中的不同的新测试密码。成功后下一次登录请使用新值。';}
  else if(spec.path===`/api/system/managed-users/${spec.username}/password`&&spec.method==='PUT'&&spec.status===403){fields=['password'];body={};operation='denied-reset';help='当前会话必须为本轮 WAREHOUSE；输入私有凭据文件中的新测试密码，亲自提交对本轮同一用户名的管理员重置请求，预期403。';}
  else if(/^\/api\/document-lifecycle\/salesOrder\/[A-Za-z0-9_.-]+\/void$/.test(spec.path)&&spec.method==='POST'&&[401,409].includes(spec.status)){fields=['password'];body={username:spec.username,reason:'A105 original manual negative'};operation='void';help=spec.status===401?'输入确定错误的测试密码，验证此自有销售订单的作废请求返回401。':'输入本轮正确测试密码，验证已有关联下游单据的自有销售订单作废返回409。';}
  else throw new Error('MANUAL_FIXED_ORIGINAL_FORM_REFUSED');
  const binding=spec.a136Binding;let metadata='';if(binding){assert(binding.id===spec.id&&binding.username===spec.username&&binding.path===spec.path&&binding.method===spec.method&&binding.status===spec.status);assert(/^[a-f0-9]{32}$/.test(binding.runId)&&binding.phaseId==='actor-write'&&/^[a-f0-9]{24}$/.test(binding.nonce));metadata=['runId','phaseId','nonce','id','username','path','method','status'].map(k=>`<span data-testid="a136-original-${k}">${html(binding[k])}</span>`).join('');}
  const cfg=JSON.stringify({path:spec.path,method:spec.method,fields,body,operation}).replaceAll('<','\\u003c');
  return `<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="referrer" content="no-referrer"><title>${binding?'原验收条款正常UI确认':'原验收条款人工操作'}</title><style>body{font:18px system-ui;max-width:720px;margin:60px auto;padding:24px}label{display:block;margin:20px 0}input,button{font:inherit;padding:10px}code{overflow-wrap:anywhere}</style><h1>${binding?'原验收条款正常UI确认':'原验收条款人工操作'}</h1><p>条款：${html(spec.id)}</p><p>本轮用户：${html(spec.username)}</p><p><code>${html(spec.method+' '+spec.path)}</code></p><p>${html(help)} ${binding?'由Codex按本轮直接授权点击原生提交按钮。':'请亲自点击提交。'}预期 HTTP ${spec.status}。此页核对原 API 条款；产品页面另行验收。</p>${metadata}<form autocomplete="off">${fields.map(k=>`<label>${html(k==='currentPassword'?'当前测试密码':k==='newPassword'?'新的测试密码':'本次测试密码')} <input type="password" name="${k}"${binding?` data-testid="a136-original-${k}"`:''} autocomplete="new-password" required></label>`).join('')}<button type="submit"${binding?' data-testid="a136-original-submit"':''}>${binding?'Codex提交本条测试':'本人提交本条测试'}</button></form><p id="result" role="status"></p><script>const cfg=${cfg};const form=document.querySelector('form');let busy=false;form.addEventListener('submit',async event=>{event.preventDefault();if(!event.isTrusted||!navigator.userActivation.isActive||busy)return;busy=true;const data={...cfg.body};for(const key of cfg.fields)data[key]=form.elements.namedItem(key).value;if(cfg.operation==='same-password')data.newPassword=data.currentPassword;if(cfg.operation==='old-plus-wrong')data.password+='-wrong';if(cfg.operation==='own-change'&&data.currentPassword===data.newPassword){busy=false;document.getElementById('result').textContent='新旧密码必须不同';return;}try{const response=await fetch(cfg.path,{method:cfg.method,credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),redirect:'error'});await response.arrayBuffer();document.getElementById('result').textContent='HTTP '+response.status+'，响应已完成';}catch{document.getElementById('result').textContent='请求结果未知，请保留现场';}finally{for(const key of Object.keys(data))data[key]='';for(const key of cfg.fields)form.elements.namedItem(key).value='';form.querySelector('button').disabled=true;}});</script></html>`;
}

// Only serves a fixed GET test page. No fill(), click(), evaluate(), request
// body inspection, login API call, or automatically submitted form exists here.
export async function showOriginalManualForm({page,runtime,frontendOrigin,spec,onFormReady}) {
  const url=frontendOrigin+'/__a224_original/'+spec.id,document=originalFormDocument(spec);
  const route=async r=>{assert.equal(r.request().method(),'GET');await r.fulfill({status:200,contentType:'text/html; charset=utf-8',headers:{'cache-control':'no-store'},body:document});};
  await page.route(url,route);
  const {username,a136Binding,...observation}=spec;
  let ready;const armed=new Promise(resolve=>{ready=resolve;});
  const waiting=runtime.observeHumanRequest(page,observation,{onArmed:ready});waiting.catch(()=>{});
  try{await Promise.race([armed,waiting]);await page.goto(url,{waitUntil:'domcontentloaded'});if(onFormReady)await onFormReady(page);return await waiting;}
  finally{await page.unroute(url,route);}
}

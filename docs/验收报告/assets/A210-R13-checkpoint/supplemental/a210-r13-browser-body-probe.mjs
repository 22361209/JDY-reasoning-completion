import http from 'node:http';
import {createRequire} from 'node:module';
import {writeFile} from 'node:fs/promises';
const require=createRequire('/Users/linzhenyue/Projects/JDY 推理补完/package.json');
const {chromium}=require('playwright');
const server=http.createServer((req,res)=>{
 if(req.url.startsWith('/api/')){req.resume();req.on('end',()=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify({ok:true}));});}
 else {res.setHeader('Content-Type','text/html');res.end('<html><body>synthetic transport probe</body></html>');}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+server.address().port,report={erpAccessed:false,origin,cases:[]};let browser;
try {
 browser=await chromium.launch({headless:true});
 for(const mode of ['unconsumed','consumed','clone-consumed']){
  const context=await browser.newContext(),page=await context.newPage(),events=[],pending=[];const t=Date.now();
  const record=(event,req,more={})=>events.push({event,path:new URL(req.url()).pathname,elapsedMs:Date.now()-t,...more});
  context.on('request',r=>{if(r.url().startsWith(origin+'/api/'))record('request',r)});
  context.on('response',r=>{if(!r.url().startsWith(origin+'/api/'))return;record('response',r.request(),{status:r.status()});pending.push(r.text().then(body=>record('body',r.request(),{bytes:body.length})).catch(e=>record('body-failed',r.request(),{name:e.name})));});
  context.on('requestfinished',r=>{if(r.url().startsWith(origin+'/api/'))record('finished',r)});
  context.on('requestfailed',r=>{if(r.url().startsWith(origin+'/api/'))record('failed',r)});
  await page.goto(origin);await page.evaluate(async mode=>{for(const endpoint of ['password','logout']){const response=await fetch('/api/system/'+endpoint,{method:endpoint==='password'?'PUT':'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({synthetic:true})});if(mode==='consumed')await response.text();if(mode==='clone-consumed')await response.clone().text();if(!response.ok)throw new Error('unexpected response');}document.body.textContent='done';},mode);
  let timer;const complete=await Promise.race([Promise.all(pending).then(()=>true),new Promise(resolve=>{timer=setTimeout(()=>resolve(false),4000)})]);clearTimeout(timer);
  report.cases.push({mode,bodyComplete:complete,events});await context.close();
 }
}finally {if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));}
report.finishedAt=new Date().toISOString();await writeFile('/tmp/a210-r13-browser-body-probe.json',JSON.stringify(report,null,2)+'\n',{mode:0o600});console.log(JSON.stringify(report,null,2));

import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
const assetRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../frontend/dist');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const frozenAssetSetSha256='8dbe681c7a44965cedca3d6556c5258362d6c343580c75448155e8613b815894';
const canonical=x=>JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b))):v);
const pendingTodoPaths=new Set(['/api/lists/purchase-order-form-list','/api/lists/sales-order-form-list','/api/lists/production-task-form-list']);
const pendingTodoSearch='?keyword=&page=1&pageSize=1&view=header&columnFilters=%7B%22pendingTodo%22%3A%7B%22operator%22%3A%22%E7%AD%89%E4%BA%8E%22%2C%22value%22%3A%22true%22%7D%7D';
const frontOrigin='http://127.0.0.1:15280',backendOrigin='http://127.0.0.1:18280';
const browserRoutes=new Set(['GET /api/system/session','GET /api/system/account-sets','POST /api/system/login','POST /api/system/logout']);
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2'};
export async function verifyFrozenFrontend(plan,fsIO=fs) {
 assert(plan.frontend?.assetRoot===assetRoot&&plan.frontend.origin===frontOrigin&&plan.frontend.backendOrigin===backendOrigin,'A141_FROZEN_FRONTEND_PLAN');
 const expected=plan.frontend.files;
 assert(Array.isArray(expected)&&expected.length===375&&sha(canonical(expected))===frozenAssetSetSha256,'A141_COMPLETE_FRONTEND_PINS');
 const actual=[];
 async function walk(dir){const st=await fsIO.lstat(dir);assert(st.isDirectory()&&!st.isSymbolicLink()&&await fsIO.realpath(dir)===dir,'A141_FRONTEND_DIRECTORY_IDENTITY');for(const entry of await fsIO.readdir(dir,{withFileTypes:true})){assert(!entry.isSymbolicLink(),'A141_FRONTEND_ALIAS');const full=path.join(dir,entry.name);if(entry.isDirectory())await walk(full);else {assert(entry.isFile(),'A141_FRONTEND_FILE_TYPE');actual.push(path.relative(assetRoot,full));}}}
 await walk(assetRoot);assert.deepEqual(actual.sort(),expected.map(x=>x.relative).sort(),'A141_FRONTEND_FILE_SET');
 const bytes=new Map();for(const pin of expected){assert(/^[a-zA-Z0-9_ ./-]+$/.test(pin.relative)&&!pin.relative.split('/').includes('..'),'A141_FRONTEND_ASSET_PATH');const file=path.join(assetRoot,pin.relative);const st=await fsIO.lstat(file);assert(st.isFile()&&!st.isSymbolicLink()&&await fsIO.realpath(file)===file,'A141_FRONTEND_ASSET_IDENTITY');const body=await fsIO.readFile(file);assert(sha(body)===pin.sha256&&body.length===pin.size,'A141_FRONTEND_ASSET_SHA');bytes.set('/'+pin.relative,body);}
 assert(bytes.has('/index.html'),'A141_FRONTEND_INDEX_REQUIRED');return bytes;
}
export function frontendRequestRoute(method,rawUrl,host,headers={}){
 assert(host==='127.0.0.1:15280'&&['GET','HEAD','POST'].includes(method),'A141_FRONTEND_REQUEST_SCOPE');
 assert(typeof rawUrl==='string'&&rawUrl.startsWith('/')&&!/[\\#\s]/.test(rawUrl),'A141_FRONTEND_REQUEST_PATH');
 const u=new URL(rawUrl,frontOrigin);assert(u.origin===frontOrigin&&u.pathname+u.search===rawUrl&&!u.pathname.includes('//')&&!u.pathname.includes('%'),'A141_FRONTEND_REQUEST_CANONICAL');
 if(method==='GET'&&pendingTodoPaths.has(u.pathname)&&u.search===pendingTodoSearch&&!headers['transfer-encoding']&&Number(headers['content-length']??0)===0)return {kind:'proxy',pathname:u.pathname+u.search};
 assert(!u.search,'A141_FRONTEND_QUERY_SCOPE');
 if(u.pathname.startsWith('/api/')){assert(browserRoutes.has(method+' '+u.pathname),'A141_BROWSER_API_SCOPE');return {kind:'proxy',pathname:u.pathname};}
 assert(method==='GET'||method==='HEAD','A141_ASSET_METHOD');return {kind:'asset',pathname:u.pathname==='/'?'/index.html':u.pathname};
}
export function createA141FrontendBinding({plan,signal,assertBackendBound,fsIO=fs,httpIO=http}) {
 let server,handle,closing,startup,started=false,drained=false;const sockets=new Set(),upstreams=new Set(),pending=new Set();
 const close=()=>{if(closing)return closing;closing=(async()=>{
  await startup?.catch(()=>{});
  const completed=server?.listening?new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve())):Promise.resolve();
  const socketClosed=[...sockets].map(socket=>new Promise(resolve=>{socket.once('close',resolve);socket.destroy();}));
  for(const request of upstreams)request.destroy(new Error('A141_FRONTEND_CLOSING'));
  await Promise.allSettled([...pending]);await Promise.all(socketClosed);await completed;
  assert(!server?.listening&&upstreams.size===0&&pending.size===0&&sockets.size===0,'A141_FRONTEND_DRAIN_REQUIRED');drained=true;return {clientsClosed:true,serverClosed:true,pending:0};})();return closing;};
 return Object.freeze({
  startFrontend({backend,port}){
   assert(!started&&!closing&&!signal?.aborted&&port===15280&&backend.baseUrl===backendOrigin,'A141_FRONTEND_START_SCOPE');started=true;
   startup=(async()=>{const identity=await assertBackendBound(backend);assert(identity?.id===backend.id,'A141_FRONTEND_BACKEND_OWNER');
   const assets=await verifyFrozenFrontend(plan,fsIO);assert(!closing&&!signal?.aborted,'A141_FRONTEND_CANCELLED');
   server=httpIO.createServer((request,response)=>{
    const work=(async()=>{try {
     assert(!closing&&!signal?.aborted,'A141_FRONTEND_CLOSING');
     const route=frontendRequestRoute(request.method,request.url,request.headers.host,request.headers);
     if(route.kind==='asset'){const body=assets.get(route.pathname);if(!body){response.writeHead(404);response.end();return;}response.writeHead(200,{'content-type':mime[path.extname(route.pathname)]??'application/octet-stream','content-length':body.length,'cache-control':'no-store','x-content-type-options':'nosniff'});response.end(request.method==='HEAD'?undefined:body);return;}
     await assertBackendBound(backend);assert(!closing&&!signal?.aborted,'A141_FRONTEND_CLOSING');
     // Streaming only: no body/header inspection, recording, or credential capture.
     await new Promise((resolve,reject)=>{let finished=false;const done=error=>{if(finished)return;finished=true;upstreams.delete(upstream);error?reject(error):resolve();};
      const headers={...request.headers,host:'127.0.0.1:18280'};delete headers.connection;delete headers['proxy-authorization'];
      const upstream=httpIO.request(backendOrigin+route.pathname,{method:request.method,headers,timeout:120000},remote=>{response.writeHead(remote.statusCode,remote.headers);remote.pipe(response);remote.once('aborted',()=>done(new Error('A141_PROXY_RESPONSE_ABORTED')));remote.once('error',done);response.once('finish',()=>done());response.once('close',()=>{if(!response.writableFinished){upstream.destroy();done(new Error('A141_PROXY_RESPONSE_INCOMPLETE'));}});});
      upstreams.add(upstream);upstream.once('error',done);upstream.once('timeout',()=>upstream.destroy(new Error('A141_PROXY_TIMEOUT')));request.once('aborted',()=>upstream.destroy(new Error('A141_PROXY_REQUEST_ABORTED')));request.pipe(upstream);
     });
    }catch{if(!response.headersSent)response.writeHead(403,{'content-type':'text/plain'});response.end('A141_REQUEST_REFUSED');}})();
    pending.add(work);work.finally(()=>pending.delete(work)).catch(()=>{});
   });
   server.maxConnections=32;server.requestTimeout=120000;server.headersTimeout=10000;
   server.on('connection',socket=>{sockets.add(socket);socket.once('close',()=>sockets.delete(socket));});
   await new Promise((resolve,reject)=>{server.once('error',reject);server.listen({host:'127.0.0.1',port:15280,exclusive:true},resolve);});
   assert(!signal?.aborted&&!closing,'A141_FRONTEND_CANCELLED');const address=server.address();assert(address.address==='127.0.0.1'&&address.port===15280,'A141_FRONTEND_BOUND_ADDRESS');
   handle=Object.freeze({origin:frontOrigin,backendIdentity:identity});return handle;})();startup.catch(()=>{});return startup;
  },
  async stopFrontend(value){assert(value===handle,'A141_FRONTEND_HANDLE_FOREIGN');return close();},
  close,drained:()=>drained,
  evidence:()=>({started,listening:!!server?.listening,pending:pending.size,upstreams:upstreams.size,sockets:sockets.size,drained})
 });
}

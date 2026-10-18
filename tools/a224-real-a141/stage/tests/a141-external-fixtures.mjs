import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {createHash} from 'node:crypto';

// These are external execution/filesystem fixtures, never substitutes for driver,
// owner, native receiving functions, provider, manual helpers, or their guards.
export const sha=value=>createHash('sha256').update(value).digest('hex');
export function virtualFilesystem(){
 const entries=new Map(),fds=new Map(),calls=[];let inode=1,fdCounter=10;
 const absent=path=>Object.assign(new Error('OFFLINE_PATH_ABSENT'),{code:'ENOENT',path});
 const find=key=>{const row=typeof key==='number'?fds.get(key)?.row:entries.get(key);if(!row)throw absent(String(key));return row;};
 const put=(path,kind='file',bytes='',mode=0o600)=>{const row={path,kind,bytes:Buffer.from(bytes),mode,ino:inode++,uid:process.getuid()};entries.set(path,row);return row;};
 const stats=row=>({dev:1,nlink:1,ino:row.ino,uid:row.uid,mode:(row.kind==='dir'?0o040000:0o100000)|row.mode,size:row.bytes.length,mtimeMs:1,ctimeMs:1,isFile:()=>row.kind==='file',isDirectory:()=>row.kind==='dir',isSymbolicLink:()=>false,isSocket:()=>row.kind==='socket'});
 const stat=path=>stats(find(path));
 const read=(key,encoding)=>{calls.push({operation:'read',path:typeof key==='number'?find(key).path:key});const bytes=Buffer.from(find(key).bytes);return typeof encoding==='string'?bytes.toString(encoding):bytes;};
 const mkdir=(path,options={})=>{calls.push({operation:'mkdir',path,mode:options.mode});if(entries.has(path)&&!options.recursive)throw Object.assign(new Error('OFFLINE_ALREADY_EXISTS'),{code:'EEXIST'});if(entries.has(path)&&options.recursive)return;put(path,'dir','',options.mode??0o777);};
 const write=(path,bytes,options={})=>{calls.push({operation:'write',path,flag:options.flag,mode:options.mode});if(options.flag==='wx'&&entries.has(path))throw Object.assign(new Error('OFFLINE_ALREADY_EXISTS'),{code:'EEXIST'});const old=entries.get(path);if(old)old.bytes=Buffer.from(bytes);else put(path,'file',bytes,options.mode??0o666);};
 const open=(path,flags,mode=0o600)=>{let row=entries.get(path);const exclusive=flags==='wx'||(typeof flags==='number'&&(flags&0x800));const creating=flags==='wx'||(typeof flags==='number'&&(flags&0x200));if(exclusive&&row)throw Object.assign(new Error('OFFLINE_ALREADY_EXISTS'),{code:'EEXIST'});if(!row){if(!creating)throw absent(path);row=put(path,'file','',mode);}const fd=fdCounter++;fds.set(fd,{row,position:0});calls.push({operation:'open',path,flags,mode});return fd;};
 const writeSync=(fd,data,offset=0,length=undefined)=>{const item=fds.get(fd);assert(item);const bytes=Buffer.isBuffer(data)?data.subarray(offset,length===undefined?undefined:offset+length):Buffer.from(data);item.row.bytes=Buffer.concat([item.row.bytes,bytes]);return bytes.length;};
 const unlink=path=>{assert(entries.delete(path),'OFFLINE_UNLINK_ABSENT');calls.push({operation:'unlink',path});};
 const link=(oldPath,newPath)=>{assert(!entries.has(newPath),'OFFLINE_LINK_EXISTING');entries.set(newPath,find(oldPath));calls.push({operation:'link',path:newPath});};
 const readdir=(path,options={})=>{find(path);const prefix=path+'/';return [...entries.keys()].filter(p=>p.startsWith(prefix)&&!p.slice(prefix.length).includes('/')).map(p=>{const row=find(p);return options.withFileTypes?{name:p.slice(prefix.length),isFile:()=>row.kind==='file',isDirectory:()=>row.kind==='dir',isSymbolicLink:()=>false}:p.slice(prefix.length);});};
 const sync={lstatSync:stat,fstatSync:stat,readFileSync:read,realpathSync:path=>{find(path);return path;},mkdirSync:mkdir,writeFileSync:write,openSync:open,closeSync:fd=>{assert(fds.delete(fd));calls.push({operation:'close',fd});},fsyncSync:fd=>assert(fds.has(fd)),writeSync,linkSync:link,unlinkSync:unlink};
 const async={lstat:async p=>stat(p),realpath:async p=>sync.realpathSync(p),readFile:async(p,e)=>read(p,e),writeFile:async(p,b,o)=>write(p,b,o),mkdir:async(p,o)=>mkdir(p,o),link:async(a,b)=>link(a,b),unlink:async p=>unlink(p),readdir:async(p,o)=>readdir(p,o),rmdir:async p=>{assert(find(p).kind==='dir');assert(![...entries.keys()].some(x=>x.startsWith(p+'/')));entries.delete(p);},open:async(p,flags,mode)=>{const fd=open(p,flags,mode);return {stat:async()=>stats(find(fd)),readFile:async encoding=>read(fd,encoding),writeFile:async b=>{find(fd).bytes=Buffer.from(b);},write:async(b,o,l)=>({bytesWritten:writeSync(fd,b,o,l)}),sync:async()=>assert(fds.has(fd)),close:async()=>sync.closeSync(fd)};}};
 return {entries,fds,calls,put,sync,async,find};
}

export function externalDockerWorld(plan,{onCommand=()=>{},unknownAt,foreignInspectAt,stderrAt,baseline={containers:[],volumes:[],networks:[]}}={}){
 const calls=[],containers=new Map(),volumes=new Map(),networks=new Map();let idCount=1,clock=0;
 const identity=()=>String(idCount++).padStart(64,'0');
 const value=(args,key)=>args[args.indexOf(key)+1];
 const allValues=(args,key)=>args.flatMap((x,i)=>x===key?[args[i+1]]:[]);
 const fail=code=>{throw Object.assign(new Error(code),{code});};
 const absent=()=>{throw Object.assign(new Error('OFFLINE_LSOF_EMPTY'),{status:1});};
 const execute=(exe,args,options={})=>{
  calls.push({exe,args:[...args],timeout:options.timeout,maxBuffer:options.maxBuffer,encoding:options.encoding,inputBytes:Buffer.byteLength(options.input??'')});
  if(exe==='/usr/sbin/lsof'){const port=Number(args.find(x=>x.startsWith('-iTCP:'))?.slice(6));assert(Object.values(plan.ports).includes(port),'NO_UNSCOPED_PORT_OBSERVATION');return absent();}
  assert.equal(exe,'docker','NO_HOST_JVM_OR_OTHER_EXECUTION');assert.equal(JSON.stringify(args.slice(0,2)),JSON.stringify(['--host',plan.docker.socket]));
  const a=args.slice(2);onCommand(a,options);if(unknownAt?.(a))return fail('OFFLINE_EXTERNAL_UNKNOWN');
  if(a[0]==='info')return plan.docker.daemonId+'\n';
  if(a[0]==='image'&&a[1]==='inspect'){assert(Object.values(plan.images).includes(a[2]));return JSON.stringify([{Id:a[2]}]);}
  if(a[0]==='ps'){assert.equal(JSON.stringify(a),JSON.stringify(['ps','-aq','--no-trunc']));return [...baseline.containers,...containers.keys()].join('\n')+'\n';}
  if(a[0]==='volume'&&a[1]==='ls'){assert.equal(JSON.stringify(a),JSON.stringify(['volume','ls','-q']));return [...baseline.volumes,...volumes.keys()].join('\n')+'\n';}
  if(a[0]==='network'&&a[1]==='ls'){assert.equal(JSON.stringify(a),JSON.stringify(['network','ls','-q','--no-trunc']));return [...baseline.networks,...networks.keys()].join('\n')+'\n';}
  if(a[0]==='network'&&a[1]==='create'){const row={Id:identity(),Name:a.at(-1),Labels:{'a224.owner':plan.owner},Driver:'bridge',Scope:'local',Options:{}};networks.set(row.Id,row);return row.Id+'\n';}
  if(a[0]==='network'&&a[1]==='inspect'){const row=networks.get(a[2]);assert(row);return JSON.stringify([row]);}
  if(a[0]==='network'&&a[1]==='rm'){assert.equal(containers.size,0);assert.equal(volumes.size,0);assert(networks.delete(a[2]));return a[2]+'\n';}
  if(a[0]==='volume'&&a[1]==='create'){const name=a.at(-1),row={Name:name,Labels:{'a224.owner':plan.owner},Driver:'local',CreatedAt:'2026-10-12T00:00:00Z',Options:{},Scope:'local'};volumes.set(name,row);return name+'\n';}
  if(a[0]==='volume'&&a[1]==='inspect'){const row=volumes.get(a[2]);assert(row);return JSON.stringify([row]);}
  if(a[0]==='volume'&&a[1]==='rm'){assert.equal(containers.size,0);assert(volumes.delete(a[2]));return a[2]+'\n';}
  if(a[0]==='create'){
   const imageIndex=a.findIndex(x=>/^sha256:[a-f0-9]{64}$/.test(x));assert(imageIndex>0);const image=a[imageIndex],networkId=value(a,'--network'),network=networks.get(networkId);assert(network);
   const portBindings=Object.fromEntries(allValues(a,'-p').map(text=>{const [ip,hostPort,containerPort]=text.split(':');assert.equal(ip,'127.0.0.1');return [containerPort+'/tcp',[{HostIp:ip,HostPort:hostPort}]];}));
   const mounts=allValues(a,'--mount').map(text=>{const parts=Object.fromEntries(text.split(',').map(x=>x.includes('=')?x.split('='):[x,true]));return {Name:parts.type==='volume'?parts.source:undefined,Source:parts.type==='volume'?'/OFFLINE_VOLUME/'+parts.source:parts.source,Destination:parts.target,Type:parts.type,RW:parts.readonly!==true};});
   const row={Id:identity(),Name:'/'+value(a,'--name'),Image:image,State:{StartedAt:'0001-01-01T00:00:00Z',FinishedAt:'0001-01-01T00:00:00Z',Running:false,Paused:false},Config:{Labels:{'a224.owner':plan.owner},User:a.includes('--user')?value(a,'--user'):'',Cmd:a.slice(imageIndex+1)},HostConfig:{NetworkMode:networkId,PortBindings:portBindings,NanoCpus:a.includes('--cpus')?Number(value(a,'--cpus'))*1e9:0,Memory:a.includes('--memory')?1073741824:0,PidsLimit:a.includes('--pids-limit')?Number(value(a,'--pids-limit')):0,CapDrop:allValues(a,'--cap-drop'),SecurityOpt:allValues(a,'--security-opt'),ReadonlyRootfs:a.includes('--read-only')},Mounts:mounts,NetworkSettings:{Networks:{[network.Name]:{NetworkID:''}},Ports:portBindings}};
   containers.set(row.Id,row);return row.Id+'\n';
  }
  if(a[0]==='inspect'){const row=containers.get(a[1]);assert(row);if(foreignInspectAt?.(row,a))return JSON.stringify([{...row,Image:'sha256:'+'f'.repeat(64)}]);return JSON.stringify([row]);}
  if(a[0]==='start'){const row=containers.get(a[1]);assert(row);row.State.Running=true;row.State.StartedAt=`2026-10-12T00:00:${String(++clock).padStart(2,'0')}Z`;for(const n of Object.values(row.NetworkSettings.Networks))n.NetworkID=row.HostConfig.NetworkMode;return row.Id+'\n';}
  if(a[0]==='stop'){assert.equal(JSON.stringify(a.slice(1,3)),JSON.stringify(['--time','10']));const row=containers.get(a[3]);assert(row);row.State.Running=false;row.State.FinishedAt=`2026-10-12T00:01:${String(++clock).padStart(2,'0')}Z`;return row.Id+'\n';}
  if(a[0]==='rm'){const row=containers.get(a[1]);assert(row&&!row.State.Running);assert(containers.delete(a[1]));return a[1]+'\n';}
  if(a[0]==='exec'){
   const extra=a.slice(a[1]==='-i'?3:2);if(extra[0]==='pg_isready')return 'OFFLINE_READY\n';if(extra[0]==='redis-cli'){assert(extra.includes('PING'),'NO_RESET_REDIS_COMMAND');return 'PONG\n';}
   if(extra[0]==='psql'){const sql=options.input??'';assert(!/(a135pr|PROVISION_RESET52|sys_password_reset_request.*INSERT)/i.test(sql),'NO_RESET_FIXTURES');if(/SELECT oid::text/.test(sql))return '42\n';if(/json_agg\(json_build_object/.test(sql)){assert.equal((sql.match(/UPDATE public.sys_user SET/g)??[]).length,3,'ONLY_THREE_ACTORS');const normalized=sql.replaceAll("''","'");const grants=[...normalized.matchAll(/ua\.role_code='([^']+)'/g)].map(m=>m[1]);assert.equal(JSON.stringify(grants),JSON.stringify(['ADMIN','MEMBER','MEMBER']),'ACTUAL_V78_SEED_GRANTS_ADMIN_MEMBER_MEMBER');assert.equal((sql.match(/UPDATE public.sys_user_role|UPDATE public.sys_user_account_set/g)??[]).length,0,'NO_GRANT_OR_ROLE_MUTATION');return JSON.stringify(Object.values(plan.actors).map((actor,i)=>({id:i+1,username:actor.username})))+'\n';}return '';}
  }
  return fail('UNEXPECTED_OFFLINE_DOCKER_OPERATION');
 };
 const execFileSync=(exe,args,options)=>execute(exe,args,options);
 const spawn=(exe,args,options)=>{const child=new EventEmitter();child.stdout=new EventEmitter();child.stderr=new EventEmitter();child.kill=()=>true;child.stdin={end:input=>queueMicrotask(()=>{try{const out=execute(exe,args,{...options,input});const err=stderrAt?.(args.slice(2));if(err)child.stderr.emit('data',Buffer.from(err));child.stdout.emit('data',Buffer.from(out));child.emit('close',0,null);}catch(e){child.stderr.emit('data',Buffer.from(e.code??'OFFLINE_FAILURE'));child.emit('close',1,null);}})};return child;};
 return {calls,containers,volumes,networks,execFileSync,spawn,absent};
}


export function browserFixture(sql,variant){let connected=true;const contexts=[],events=[];const response=(url,method,status,data)=>({url:()=>url,request:()=>({method:()=>method}),status:()=>status,ok:()=>status>=200&&status<300,finished:async()=>null,json:async()=>data,text:async()=>JSON.stringify(data),dispose:async()=>{}});
 const browser=new EventEmitter();browser.isConnected=()=>connected;browser.contexts=()=>contexts.filter(c=>!c.closed);browser.close=async()=>{connected=false;for(const c of contexts)c.closed=true;};
 browser.newContext=async()=>{const c={authenticated:false,closed:false,browser:()=>browser,close:async()=>{c.closed=true;}};contexts.push(c);const session=()=>c.authenticated?{authenticated:true,user:{username:'admin',roleCode:variant==='wrong_role'?'WAREHOUSE':'ADMIN'},tenant:{id:sql.tenantId,code:variant==='wrong_tenant'?'FOREIGN':'A141-MIG-'+sql.tenantSchema.slice(-12).toUpperCase()}}:{authenticated:false};
 const api=(url,method)=>{const p=new URL(url).pathname;if(p==='/api/system/session')return response(url,method,variant==='session_401'?401:200,session());if(p==='/api/system/logout'){c.authenticated=false;return response(url,method,200,{ok:true});}if(p.endsWith('/restore')){assert(c.authenticated);assert(sql.mutationBeforeRestore);sql.restore();return response(url,method,variant==='restore_401'?401:200,{ok:variant!=='restore_false'});}throw Error('UNEXPECTED_OUTER_BROWSER_ROUTE');};
 c.request={get:async(url)=>api(url,'GET'),fetch:async(url,o)=>{assert.equal(o.data,undefined,'no submitted password/business body');assert(!o.headers);events.push({kind:'OUTER_BROWSER_REQUEST',method:o.method,path:new URL(url).pathname});return api(url,o.method);}};
 c.newPage=async()=>{const p=new EventEmitter(),waits=[];p.context=()=>c;p.isClosed=()=>c.closed;p.url=()=> 'http://127.0.0.1:15280';p.bringToFront=async()=>{};p.goto=async()=>{};p.waitForResponse=(predicate)=>{const pending=new Promise(resolve=>waits.push({predicate,resolve}));const r=response('http://127.0.0.1:15280/api/system/login','POST',variant==='login_401'?401:200,{ok:true});if(predicate(r))queueMicrotask(()=>{events.push({kind:'SYNTHETIC_EXTERNAL_MANUAL_RESPONSE',passwordSubmit:false,status:r.status()});c.authenticated=r.status()===200;p.emit('response',r);for(const w of waits.splice(0))if(w.predicate(r))w.resolve(r);});return pending;};return p;};return c;};
 return {chromium:{launch:async o=>{assert.equal(o.headless,false);return browser;}},events,closed:()=>!connected};}

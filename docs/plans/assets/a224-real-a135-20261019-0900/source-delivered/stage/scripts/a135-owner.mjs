import assert from 'node:assert/strict';
const lit = x => `'${String(x).replaceAll("'", "''")}'`;
const tables=['sys_password_reset_request','sys_operation_log','sys_notification_outbox'];
const predicates={sys_password_reset_request:'TRUE',sys_operation_log:"t.module_code='SYSTEM' AND t.action_code='PASSWORD_RESET_REQUEST'",sys_notification_outbox:"t.source_type='sys_password_reset_request'"};
const rawArray=rows=>'['+rows.map(x=>x.raw).sort().join(',')+']';
const guard=(condition,label)=>`DO ${lit(`BEGIN IF NOT (${condition}) THEN RAISE EXCEPTION '${label}'; END IF; END`)};\n`;
const tableGuard=(table,rows,predicate=predicates[table])=>guard(`(SELECT COALESCE(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text COLLATE "C"),'[]'::jsonb) FROM public.${table} t WHERE ${predicate})=${lit(rawArray(rows))}::jsonb`,'A135_COMPLETE_CAS');
const validateRows=rows=>{
 assert(Array.isArray(rows));assert.equal(new Set(rows.map(x=>x.id)).size,rows.length);
 for(const row of rows){assert.equal(typeof row.id,'string');assert.equal(typeof row.raw,'string');JSON.parse(row.raw);}
 return rows;
};
export function freezeA135Launch(spec) {
 assert(/^[a-z0-9-]+$/.test(spec.name));assert(/^[A-Za-z0-9_-]{1,100}$/.test(spec.batch));
 assert(/^jdy:a135:\{[a-f0-9]{12}-(source|main|bad|guard-default|guard-production|guard-local-production)\}$/.test(spec.redisPrefix));
 assert(['','production','local,production','local'].includes(spec.profile));
 if(!spec.useDefaultLimits){assert.equal(spec.globalMax,100);assert.equal(spec.sourceMax,1000);assert.equal(spec.accountMax,1);assert.equal(spec.maxPending,50);}
 const limits=spec.useDefaultLimits ? {useDefaultLimits:true} : {globalWindow:'10m',globalMax:100,sourceWindow:'10m',sourceMax:1000,accountCooldown:'15m',accountMax:1,maxPending:50,pendingExpiry:'72h',historyRetention:'90d',cleanupBatchSize:500};
 return Object.freeze({...spec,limits:Object.freeze(limits),transport:Object.freeze({connectTimeout:'200ms',readTimeout:'200ms',cleanupFixedDelayMs:3600000,cleanupInitialDelayMs:3600000}),environmentPolicy:'B4_EXACT_CLEAN_ENV'});
}
export function createA135Owner(runtime) {
 for(const key of ['sql','redis','redisRead','launchIsolation','registerProcess','processAlive','signalProcess','reserveHttpPort','startDisconnectingTcpServer','anonymousRequest','health','openUi','logoutUiPreservingPage','closeNative','abort','provisionResetUsers','privateResetSnapshot','privateFixtureSnapshot','assertResetWritersQuiescent','assertTargetIdentity','persistFailure','beginResetIsolation','endResetIsolation'])assert.equal(typeof runtime[key],'function',`A135 bridge missing ${key}`);
 let baseline,last,fixture,aborted=false,uncertain=false,cleanupComplete=false,nativeClosePromise;
 const launches=new Set(),requests=new Set();
 const owned=()=>runtime.assertTargetIdentity();
 const work=()=>{owned();if(aborted||uncertain)throw new Error('A135_NEW_WORK_REFUSED');};
 const sticky=error=>{uncertain=true;aborted=true;runtime.abort('A135_UNKNOWN_OUTCOME');runtime.persistFailure({runId:runtime.runId,code:'A135_UNKNOWN_OUTCOME',retain:true});return error;};
 const snapshot=()=>{const x=runtime.privateResetSnapshot();for(const table of tables)validateRows(x[table]);return x;};
 const fixtureRows=()=>{const x=runtime.privateFixtureSnapshot();for(const key of ['users','roles','grants'])validateRows(x[key]);return x;};
 const committed=r=>assert(r&&r.runId===runtime.runId&&r.commitState==='COMMITTED','A135 precise committed receipt required');
 const owner={rootDir:runtime.rootDir,runId:runtime.runId,resetToken:runtime.resetToken,target:runtime.target,manual:runtime.manual,actors:runtime.actors,
 get aborted(){return aborted;},get uncertain(){return uncertain;},
 abort(signal){aborted=true;runtime.abort(signal);},persistFailure(record){return runtime.persistFailure({...record,runId:runtime.runId,retain:uncertain});},
 sql(statement){owned();if(/\b(UPDATE|INSERT|DELETE|CREATE|DROP|ALTER)\b/i.test(statement))throw new Error('A135_UNREGISTERED_MUTATION');return runtime.sql(statement);},
 redis(args){owned();return runtime.redis(args);},redisRead(args,limits){owned();return runtime.redisRead(args,limits);},
 anonymousRequest(base,path,options){work();const mutating=!['GET','HEAD'].includes(options.method??'GET');
 const pending=Promise.resolve().then(()=>{work();return runtime.anonymousRequest(base,path,options);}).then(response=>{if(mutating)committed(response.receipt);return response;}).catch(error=>{if(mutating)throw sticky(error);throw error;});requests.add(pending);pending.finally(()=>requests.delete(pending)).catch(()=>{});return pending;},
 health(...args){work();return runtime.health(...args);},reserveHttpPort(){work();return runtime.reserveHttpPort();},registerProcess(i){return runtime.registerProcess(i);},processAlive(i){return runtime.processAlive(i);},signalProcess(i,s){return runtime.signalProcess(i,s);},
 launchIsolation(spec){work();const frozen=freezeA135Launch(spec);
 const pending=Promise.resolve().then(()=>{work();return runtime.launchIsolation(frozen);}).then(info=>{
 // Register before receipt validation: an invalid receipt never loses an allocated child.
 runtime.registerProcess(info);assert.equal(info.name,spec.name);assert(Number.isInteger(info.port)&&info.port>0);
 assert.equal(info.baseUrl,`http://127.0.0.1:${info.port}`);assert(info.child&&typeof runtime.ownedLogRoot==='string'&&info.logPath.startsWith(runtime.ownedLogRoot+'/')&&!info.logPath.slice(runtime.ownedLogRoot.length+1).split('/').some(x=>x==='..'||x==='.'||x===''));
 assert.equal(info.receipt?.runId,runtime.runId);assert.equal(info.receipt?.kind,'A135_ISOLATION');assert.equal(info.receipt?.targetDatabaseOid,runtime.target.postgres.databaseOid);assert.equal(info.receipt?.redisContainerId,runtime.target.redis.containerId);assert.deepEqual(info.receipt.launchSpec,frozen);return info;
 });launches.add(pending);pending.finally(()=>launches.delete(pending)).catch(()=>{});return pending;},
 startDisconnectingTcpServer(){work();return runtime.startDisconnectingTcpServer();},openUi(spec){work();return runtime.openUi(spec);},async logoutUiPreservingPage(page){owned();const receipt=await runtime.logoutUiPreservingPage(page);assert.equal(receipt?.status,200);assert.equal(receipt?.authenticated,false);assert.equal(receipt?.sessionStatus,200);assert.equal(receipt?.pagePreserved,true);assert.equal(page.isClosed(),false);return receipt;},
 beginResetIsolation(){work();return runtime.beginResetIsolation();},endResetIsolation(){work();return runtime.endResetIsolation();},
 captureResetBaseline(){work();assert.equal(baseline,undefined);baseline=snapshot();last=structuredClone(baseline);},
 provisionResetUsers(spec){work();assert.equal(fixture,undefined);assert.equal(spec.count,52);assert.equal(spec.roleCode,'WAREHOUSE');assert.equal(spec.accountSetCode,'BLD-TEST');
 try{const receipt=runtime.provisionResetUsers(spec);committed(receipt);fixture=fixtureRows();assert.deepEqual(fixture.users.map(x=>x.id).sort(),receipt.userIds.slice().sort());assert.equal(fixture.users.length,52);assert.equal(fixture.roles.length,52);assert.equal(fixture.grants.length,52);assert.deepEqual(fixture.users.map(x=>x.username).sort(),Array.from({length:52},(_,i)=>`${spec.userPrefix}${String(i+1).padStart(2,'0')}`).sort());assert(fixture.roles.every(x=>fixture.users.some(u=>u.id===x.user_id)));assert(fixture.grants.every(x=>fixture.users.some(u=>u.id===x.user_id)&&x.role_code==='WAREHOUSE'));return receipt;}catch(e){throw sticky(e);}},
 observeResetDelta(){owned();if(uncertain)throw new Error('A135_UNKNOWN_NO_ADOPTION');const now=snapshot();const ids=new Set(fixture?.users.map(x=>x.id)??[]),names=new Set(fixture?.users.map(x=>x.username)??[]);
 for(const table of tables){const base=new Map(baseline[table].map(row=>[row.id,row.raw]));for(const row of now[table]){if(base.has(row.id)){assert.equal(row.raw,base.get(row.id));continue;}if(table==='sys_password_reset_request')assert(names.has(row.username));if(table==='sys_operation_log')assert(row.module_code==='SYSTEM'&&row.action_code==='PASSWORD_RESET_REQUEST'&&row.target_type==='sys_user'&&ids.has(row.target_id));if(table==='sys_notification_outbox')throw new Error('A135_UNEXPECTED_OUTBOX');}for(const row of baseline[table])assert(now[table].some(x=>x.id===row.id));}last=now;},
 markRequestDone(username){work();const rows=last.sys_password_reset_request.filter(x=>x.username===username);assert.equal(rows.length,1);const row=rows[0];const statement='BEGIN;\n'+tableGuard('sys_password_reset_request',last.sys_password_reset_request)+`WITH changed AS (UPDATE public.sys_password_reset_request t SET status='DONE',handled_at=now(),handle_note='A135 database cooldown probe',version=version+1 WHERE id=${lit(row.id)} AND to_jsonb(t)=${lit(row.raw)}::jsonb AND status='PENDING' RETURNING id) SELECT count(*) FROM changed;\n`+guard(`EXISTS(SELECT 1 FROM public.sys_password_reset_request t WHERE t.id=${lit(row.id)} AND t.status='DONE' AND t.handle_note='A135 database cooldown probe' AND t.handled_at IS NOT NULL AND t.version=(${lit(row.raw)}::jsonb->>'version')::bigint+1 AND to_jsonb(t)-ARRAY['status','handled_at','handle_note','version']::text[]=${lit(row.raw)}::jsonb-ARRAY['status','handled_at','handle_note','version']::text[])`,'A135_DONE_POSTGUARD')+'COMMIT;';try{const r=runtime.sql(statement,{mutation:'MARK_DONE',expectedIds:[row.id]});committed(r.receipt);assert.equal(r.affectedRows,1);return 1;}catch(e){throw sticky(e);}},
 cleanupResetFixtures(){if(cleanupComplete)return;try{owned();if(uncertain)throw new Error('A135_UNKNOWN_RETAIN_FIXTURE');runtime.assertResetWritersQuiescent();assert.equal(requests.size,0);assert.deepEqual(snapshot(),last);if(!fixture){assert.deepEqual(last,baseline);cleanupComplete=true;return;}
 assert.deepEqual(fixtureRows(),fixture);let statement='BEGIN;\n';for(const table of [...tables,'sys_user_account_set','sys_user_role','sys_user'])statement+=`LOCK TABLE public.${table} IN SHARE ROW EXCLUSIVE MODE;\n`;
 for(const table of tables)statement+=tableGuard(table,last[table]);
 const userIds=fixture.users.map(x=>lit(x.id)).join(',');
 for(const [table,rows]of[['sys_user_account_set',fixture.grants],['sys_user_role',fixture.roles],['sys_user',fixture.users]])statement+=tableGuard(table,rows,table==='sys_user'?`t.id IN (${userIds})`:`t.user_id IN (${userIds})`);
 for(const table of ['sys_operation_log','sys_notification_outbox','sys_password_reset_request']){const base=new Set(baseline[table].map(x=>x.id));for(const row of last[table].filter(x=>!base.has(x.id)))statement+=`DELETE FROM public.${table} t WHERE t.id=${lit(row.id)} AND to_jsonb(t)=${lit(row.raw)}::jsonb;\n`;}
 for(const [table,rows]of[['sys_user_account_set',fixture.grants],['sys_user_role',fixture.roles],['sys_user',fixture.users]])for(const row of rows)statement+=`DELETE FROM public.${table} t WHERE to_jsonb(t)=${lit(row.raw)}::jsonb;\n`;
 for(const table of tables)statement+=tableGuard(table,baseline[table]);
 for(const table of ['sys_user','sys_user_role','sys_user_account_set'])statement+=tableGuard(table,[],table==='sys_user'?`t.id IN (${userIds})`:`t.user_id IN (${userIds})`);
 statement+='COMMIT;';const r=runtime.sql(statement,{mutation:'RESET_CLEANUP',transaction:true});committed(r.receipt);assert.deepEqual(snapshot(),baseline);cleanupComplete=true;last=structuredClone(baseline);}catch(e){throw sticky(e);}},
 closeNative(){nativeClosePromise??=(async()=>{await Promise.allSettled([...launches,...requests]);return runtime.closeNative({retainData:uncertain||((baseline!==undefined||fixture!==undefined)&&cleanupComplete!==true)});})();return nativeClosePromise;}
 };return owner;
}

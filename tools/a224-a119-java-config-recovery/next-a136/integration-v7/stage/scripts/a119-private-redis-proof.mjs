import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
const hash=(s,algorithm='sha256')=>createHash(algorithm).update(s).digest('hex');
// Reads only the new run's unique Spring namespace. Neither session keys nor
// serialized values leave this private owner boundary. No forced deletion.
export function assertA119RedisOwnerAbsent({plan,io,runtime,username}){
 assert(/^jdy:a224:[a-f0-9]{32}:sessions$/.test(plan.target.redisNamespace));assert(username==='admin'||Object.values(plan.caseActors).some(a=>a.username===username));io.assertContainersSync(runtime.state.containers);const cid=runtime.state.containers.find(c=>c.role==='redis')?.id;assert(cid);
 const prefix=plan.target.redisNamespace+':sessions';plan.redis.exactPrefixes=[prefix];const raw=io.redisSync(cid,['--scan','--pattern',prefix+':*'],{maxBytes:1024*1024});const keys=[...new Set(raw.trim().split(/\r?\n/).filter(k=>k&&k.startsWith(prefix+':')&&!k.slice(prefix.length+1).includes(':')))];assert(keys.length<=1024);
 const value=Buffer.from(username),digests=[value,Buffer.from(JSON.stringify(username)),Buffer.concat([Buffer.from([0xac,0xed,0,5,0x74,value.length>>8,value.length&255]),value])].map(v=>hash(v,'sha1'));
 const lua="local n=0;for _,k in ipairs(KEYS) do local v=redis.call('HGET',k,'sessionAttr:jdy.username');if v then local d=redis.sha1hex(v);if "+digests.map(d=>"d=='"+d+"'").join(' or ')+" then n=n+1 end end end;return n";
 plan.redis.snapshotLuaSha256=hash(lua);plan.redis.exactKeys=keys;
 for(let i=0;i<keys.length;i+=64){const batch=keys.slice(i,i+64),n=io.redisSync(cid,['EVAL',lua,String(batch.length),...batch]);assert.equal(n.trim(),'0','A119_SERVER_REDIS_SESSION_REMAINS');}
 return {ownerSessionsRemaining:0,namespaceScoped:true,forcedRelease:false};
}

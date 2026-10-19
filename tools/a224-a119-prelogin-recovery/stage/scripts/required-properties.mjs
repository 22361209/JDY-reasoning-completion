import assert from 'node:assert/strict';

export const configurationJarSha256='daa37ae4174339d7ea0caed281cb0b835712a68726e289554aab8499007e65f1';
const prefix='jdy.security.password-reset.';
// Exactly the twelve values already used by accepted A151 with this same JAR.
export const requiredPasswordResetDefaults=Object.freeze({
 [prefix+'redis-connect-timeout']:'200ms',
 [prefix+'redis-read-timeout']:'200ms',
 [prefix+'global-window']:'1m',
 [prefix+'global-max-attempts']:100,
 [prefix+'source-window']:'10m',
 [prefix+'source-max-attempts']:10,
 [prefix+'account-cooldown']:'15m',
 [prefix+'account-max-attempts']:1,
 [prefix+'max-pending']:50,
 [prefix+'pending-expiry']:'72h',
 [prefix+'history-retention']:'90d',
 [prefix+'cleanup-batch-size']:500,
});
const integerNames=['redis-port','global-max-attempts','source-max-attempts','account-max-attempts','max-pending','cleanup-batch-size','cleanup-fixed-delay-ms','cleanup-initial-delay-ms'];
const durationNames=['redis-connect-timeout','redis-read-timeout','global-window','source-window','account-cooldown','pending-expiry','history-retention'];
const requiredNames=Object.freeze(['redis-key-prefix','redis-host',...integerNames,...durationNames].sort());
const positiveInteger=value=>typeof value==='string'&&/^[1-9][0-9]*$/.test(value)&&Number.isSafeInteger(Number(value));
const durationMillis=value=>{
 assert(typeof value==='string','A119_RESET_DURATION_TYPE');
 const m=/^([1-9][0-9]*)(ms|s|m|h|d)$/.exec(value);assert(m,'A119_RESET_DURATION_FORMAT');
 const n=Number(m[1])*({ms:1,s:1000,m:60000,h:3600000,d:86400000}[m[2]]);
 assert(Number.isSafeInteger(n)&&n>0,'A119_RESET_DURATION_RANGE');return n;
};

// Pure: no file, process, secret generation or native operation is performed.
// Errors are fixed markers and never print the supplied properties or password.
export function assertRequiredPasswordResetProperties(text,{jarSha256,redisHost,redisPort,redisKeyPrefix}={}){
 assert(jarSha256===configurationJarSha256,'A119_CONFIGURATION_JAR_MISMATCH');
 assert(typeof text==='string'&&Buffer.byteLength(text)<=65536,'A119_CONFIGURATION_TEXT');
 const properties=new Map();
 for(const line of text.split(/\r?\n/)){
  if(!line.trim()||line.trimStart().startsWith('#'))continue;
  const i=line.indexOf('=');assert(i>0,'A119_CONFIGURATION_FORMAT');
  const key=line.slice(0,i).trim(),value=line.slice(i+1).trim();
  assert(!properties.has(key),'A119_CONFIGURATION_DUPLICATE_KEY');properties.set(key,value);
 }
 const actual=[...properties.keys()].filter(k=>k.startsWith(prefix)).map(k=>k.slice(prefix.length)).sort();
 assert(actual.length===17&&actual.every((name,i)=>name===requiredNames[i]),'A119_RESET_REQUIRED_FIELDS');
 for(const name of integerNames)assert(positiveInteger(properties.get(prefix+name)),'A119_RESET_INTEGER_RANGE');
 const read=name=>properties.get(prefix+name),num=name=>Number(read(name));
 assert(num('redis-port')<=65535&&num('cleanup-batch-size')<=500,'A119_RESET_INTEGER_LIMIT');
 for(const name of durationNames){const ms=durationMillis(read(name));if(name.startsWith('redis-'))assert(ms<=2147483647,'A119_RESET_TIMEOUT_LIMIT');}
 assert(typeof redisHost==='string'&&/^[a-z0-9_-]+$/.test(redisHost)&&read('redis-host')===redisHost,'A119_RESET_REDIS_HOST');
 assert(redisPort===6379&&read('redis-port')==='6379','A119_RESET_REDIS_PORT');
 assert(typeof redisKeyPrefix==='string'&&/^jdy:a224:\{[a-f0-9]{32}-reset\}$/.test(redisKeyPrefix)&&read('redis-key-prefix')===redisKeyPrefix,'A119_RESET_REDIS_NAMESPACE');
 for(const [key,value]of Object.entries(requiredPasswordResetDefaults))assert(properties.get(key)===String(value),'A119_RESET_CONSERVATIVE_VALUE');
 assert(read('cleanup-fixed-delay-ms')==='3600000'&&read('cleanup-initial-delay-ms')==='3600000','A119_RESET_CLEANUP_TIMING');
 return Object.freeze({jarSha256:configurationJarSha256,requiredFieldsVerified:17,conservativeValuesVerified:true});
}

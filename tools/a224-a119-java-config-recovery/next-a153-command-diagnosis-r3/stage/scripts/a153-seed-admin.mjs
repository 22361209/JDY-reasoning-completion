import assert from 'node:assert/strict';
import {randomBytes,pbkdf2Sync,createHash} from 'node:crypto';
import * as fs from 'node:fs/promises';
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const prefix='{pbkdf2-sha256-v1}';
const identitySQL=`SELECT jsonb_build_object('userId',u.id::text,'username',u.username,'enabled',u.enabled,'seedCount',(SELECT count(*) FROM public.sys_user),'activeSession',u.active_session_token IS NOT NULL,'secureFormat',u.password_hash ~ '^[{]pbkdf2-sha256-v1[}][0-9a-f]{96}$','roleCodes',(SELECT jsonb_agg(r.code ORDER BY r.code) FROM public.sys_user_role ur JOIN public.sys_role r ON r.id=ur.role_id WHERE ur.user_id=u.id))::text FROM public.sys_user u WHERE u.username='admin';`;
export function encodeSeedAdminPassword(password,salt){
 assert(typeof password==='string'&&password.length>=32&&password.length<=128&&Buffer.isBuffer(salt)&&salt.length===16,'SEED_ADMIN_ENCODING_INPUT');
 // Matches the pinned V124 and PasswordHashService empty-secret Spring encoder.
 return prefix+Buffer.concat([salt,pbkdf2Sync(password,salt,600000,32,'sha256')]).toString('hex');
}
export function assertSeedAdminIdentity(row){
 assert(row&&uuid.test(row.userId)&&row.username==='admin'&&row.enabled===true&&Number(row.seedCount)===3&&row.activeSession===false&&row.secureFormat===true&&JSON.stringify(row.roleCodes)==='["ADMIN"]','SEED_ADMIN_EXACT_NEW_DATABASE_IDENTITY');return row;
}
export async function initializeOwnedSeedAdmin({plan,sql,fsIO=fs,entropy=randomBytes}) {
 const spec=plan.manualAdminBootstrap;assert(plan.admission?.initializeSeedAdmin===true&&spec?.kind==='initialize-existing-seed-admin-once'&&spec.username==='admin'&&spec.database===plan.databases[0]&&spec.credentialPath===plan.runDir+'/manual-admin.txt'&&spec.algorithm==='pbkdf2-sha256-v1','SEED_ADMIN_EXACT_INITIALIZATION_APPROVAL');
 const before=assertSeedAdminIdentity(JSON.parse(sql(identitySQL)));
 const parent=await fsIO.lstat(plan.runDir);assert(parent.isDirectory()&&!parent.isSymbolicLink()&&(parent.mode&0o077)===0&&await fsIO.realpath(plan.runDir)===plan.runDir,'SEED_ADMIN_OWNED_PRIVATE_DIRECTORY');
 let password='Aa9!'+entropy(32).toString('base64url');const encoded=encodeSeedAdminPassword(password,entropy(16));
 const privateFileSha256=createHash('sha256').update(password+'\n').digest('hex');
 const file=await fsIO.open(spec.credentialPath,'wx',0o600);
 try{await file.writeFile(password+'\n');await file.sync();}finally{await file.close();password='';}
 const stat=await fsIO.lstat(spec.credentialPath);assert(stat.isFile()&&!stat.isSymbolicLink()&&(stat.mode&0o777)===0o600&&await fsIO.realpath(spec.credentialPath)===spec.credentialPath,'SEED_ADMIN_PRIVATE_FILE_IDENTITY');
 // The generated password never enters SQL, argv, environment, a receipt or login.
 const update=`WITH changed AS (UPDATE public.sys_user u SET password_hash='${encoded}',updated_at=now(),version=version+1 WHERE u.id='${before.userId}'::uuid AND u.username='admin' AND u.enabled AND u.active_session_token IS NULL AND (SELECT count(*) FROM public.sys_user)=3 AND (SELECT count(*) FROM public.sys_user_role ur JOIN public.sys_role r ON r.id=ur.role_id WHERE ur.user_id=u.id AND r.code='ADMIN')=1 AND (SELECT count(*) FROM public.sys_user_role ur WHERE ur.user_id=u.id)=1 RETURNING u.id) SELECT jsonb_build_object('changed',(SELECT count(*) FROM changed),'userId',(SELECT id::text FROM changed),'secureFormat',(SELECT password_hash ~ '^[{]pbkdf2-sha256-v1[}][0-9a-f]{96}$' FROM public.sys_user WHERE id='${before.userId}'::uuid))::text;`;
 const changed=JSON.parse(sql(update));assert(changed.changed===1&&changed.userId===before.userId&&changed.secureFormat===true,'SEED_ADMIN_EXACT_UPDATE_REQUIRED');
 const after=assertSeedAdminIdentity(JSON.parse(sql(identitySQL)));assert(after.userId===before.userId,'SEED_ADMIN_IDENTITY_CHANGED');
 const result={userId:before.userId,username:'admin',database:spec.database,credentialFile:spec.credentialPath,initializations:1,algorithm:spec.algorithm,mode:0o600};
 Object.defineProperty(result,'privateFilePin',{value:Object.freeze({path:spec.credentialPath,sha256:privateFileSha256,dev:stat.dev,ino:stat.ino,uid:stat.uid,mode:stat.mode,nlink:stat.nlink,size:stat.size}),enumerable:false});
 return Object.freeze(result);
}

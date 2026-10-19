// Offline source generation only. No private input, process, DB or network access.
import * as fs from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {retainedDbProbeSql,retainedCompleteSql} from './retained-db-contract.mjs';
const base=new URL('.',import.meta.url);
const prefix="BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;\nSET LOCAL search_path = pg_catalog;\nSET LOCAL statement_timeout = '15s';\nSET LOCAL lock_timeout = '5s';\n";
const pins={};
for(const [name,sql] of [['metadata',retainedDbProbeSql],['complete',retainedCompleteSql]]){
 if(!sql.startsWith(prefix)||!sql.endsWith('\nCOMMIT;\n'))throw new Error('SOURCE_WRAPPER_REFUSED');
 const body=sql.slice(prefix.length,-'\nCOMMIT;\n'.length);await fs.writeFile(new URL(name+'.sql',base),body,{flag:'wx',mode:0o600});pins[name]=createHash('sha256').update(body).digest('hex');
}
const sourceUrl=new URL('RetainedJdbcBridge.java',base);let source=await fs.readFile(sourceUrl,'utf8');
for(const [key,value] of Object.entries(pins)){const needle='REPLACE_'+key.toUpperCase()+'_HASH';if(source.split(needle).length!==2)throw new Error('SOURCE_HASH_REFUSED');source=source.replace(needle,value);}
await fs.writeFile(sourceUrl,source);console.log(JSON.stringify({publicSqlPins:pins,resourceOperations:0}));

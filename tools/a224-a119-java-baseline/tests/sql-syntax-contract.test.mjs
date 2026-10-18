import test, {after} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, writeFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import * as current from '../stage/scripts/retained-db-contract.mjs';

const taskOut = '/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-java-baseline-20261019-0518';
const parserRoot = '/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-sql-probe-20261019-0421/parser-runtime';
const provenance = JSON.parse(readFileSync(join(parserRoot, 'provenance.json'), 'utf8'));
const sha = value => createHash('sha256').update(value).digest('hex');
const newSource = readFileSync(new URL('../stage/scripts/retained-db-contract.mjs', import.meta.url), 'utf8');
const parsedResults = [];
const permittedFunctions = new Set(['count', 'current_database', 'current_setting', 'jsonb_agg', 'jsonb_array_elements', 'jsonb_build_array', 'jsonb_build_object', 'md5', 'sum', 'to_jsonb', 'pg_catalog.pg_backend_pid', 'pg_catalog.pg_get_constraintdef', 'pg_catalog.pg_get_expr']);

// Synthetic metadata only. This module has no DB/Docker/auth or credential IO.
function metadata(complete = false) {
    return {contractVersion:1,databaseMatches:true,roleMatches:true,readOnly:true,foreignClients:0,preparedTransactions:0,publicSchemaCount:1,unexpectedSchemas:0,temporaryObjects:0,plpgsqlExtensionCount:1,extensionCount:complete?2:1,unexpectedExtensions:0,cryptoExtensionCount:complete?1:0,tableCount:complete?current.EXPECTED_TABLES.length:0,missingTables:complete?0:current.EXPECTED_TABLES.length,unexpectedTables:0,unsafeTables:0,sequenceCount:complete?current.EXPECTED_SEQUENCES.length:0,unexpectedSequences:0,functionCount:complete?4:0,unexpectedFunctions:0,securityObjectMismatchCount:0,unexpectedTypes:0,otherObjects:0,applicationObjectCount:complete?500:0,flywayPresent:complete,catalogFingerprint:'a'.repeat(32)};
}
function parse(label, sql) {
    const result = spawnSync(provenance.parserBinary, [], {input:sql, encoding:'utf8', timeout:15000, maxBuffer:8*1024*1024, env:{PATH:'/usr/bin:/bin',LANG:'C'}});
    assert.equal(result.error, undefined);
    assert.equal(result.signal, null);
    assert.equal(result.stderr, '');
    const tree = JSON.parse(result.stdout);
    const record = {label,inputSha256:sha(sql),inputBytes:Buffer.byteLength(sql),exitCode:result.status,postgresVersion:tree.version ?? tree.postgresVersion,accepted:result.status===0};
    if (tree.error) Object.assign(record, {error:tree.error,cursorPosition:tree.cursorPosition});
    parsedResults.push(record);
    return {result,tree,record};
}
function constant(value) {
    assert(value?.A_Const, 'expected scalar constant');
    const c = value.A_Const;
    if (c.sval) return c.sval.sval;
    if (c.ival) return c.ival.ival ?? 0;
    assert.fail('unexpected constant type');
}
function checkReadOnly(tree, record) {
    assert.equal(tree.version, 160001);
    const statements = tree.stmts.map(entry => entry.stmt);
    const kinds = statements.map(stmt => Object.keys(stmt)[0]);
    assert.deepEqual(kinds, ['TransactionStmt','VariableSetStmt','VariableSetStmt','VariableSetStmt','SelectStmt','TransactionStmt']);
    assert.equal(statements[0].TransactionStmt.kind, 'TRANS_STMT_BEGIN');
    assert.deepEqual(Object.fromEntries(statements[0].TransactionStmt.options.map(({DefElem:d}) => [d.defname,constant(d.arg)])), {transaction_isolation:'repeatable read',transaction_read_only:1});
    for (const [index,name,value] of [[1,'search_path','pg_catalog'],[2,'statement_timeout','15s'],[3,'lock_timeout','5s']]) {
        const s = statements[index].VariableSetStmt;
        assert.equal(s.kind,'VAR_SET_VALUE'); assert.equal(s.is_local,true); assert.equal(s.name,name);
        assert.equal(s.args.length,1); assert.equal(constant(s.args[0]),value);
    }
    assert.equal(statements[5].TransactionStmt.kind,'TRANS_STMT_COMMIT');
    const functions = new Set(); let selects = 0; let ctes = 0;
    function walk(value) {
        if (!value || typeof value !== 'object') return;
        if (Array.isArray(value)) { value.forEach(walk); return; }
        for (const [key,item] of Object.entries(value)) {
            if (key.endsWith('Stmt')) assert.equal(key,'SelectStmt','nested statements must be SELECT, including CTEs');
            if (key==='SelectStmt') {
                selects++;
                assert.equal(item.intoClause,undefined,'SELECT INTO forbidden');
                assert.equal(item.lockingClause,undefined,'row locking forbidden');
            }
            if (key==='CommonTableExpr') { ctes++; assert(item.ctequery?.SelectStmt,'CTE must contain SELECT'); }
            if (key==='FuncCall') {
                const name=item.funcname.map(part=>part.String.sval).join('.');
                assert(permittedFunctions.has(name),`unexpected function: ${name}`); functions.add(name);
            }
            walk(item);
        }
    }
    walk(statements[4]);
    assert.equal(statements[4].SelectStmt.targetList.length,1,'one result JSON column');
    Object.assign(record,{statementKinds:kinds,readOnlyTransaction:true,repeatableRead:true,localSettings:{search_path:'pg_catalog',statement_timeout:'15s',lock_timeout:'5s'},selectNodes:selects,cteNodes:ctes,functionNames:[...functions].sort(),nestedWrites:false});
}

after(() => writeFileSync(join(taskOut,'evidence/sql-syntax-detail-01.json'), JSON.stringify({schemaVersion:1,scope:'new complete Java migration probes; offline grammar/AST only, no SQL or DB execution',sourceSha256:sha(newSource),parserBinary:provenance.parserBinary,parserBinarySha256:provenance.parserBinarySha256,probes:parsedResults},null,2)+'\n',{flag:'wx'}));

test('PG16 accepts new complete-migration metadata SQL as strictly read-only', () => {
 assert.equal(provenance.commit,'fce106abf41205e5d0db47bea7de44ad1e36f7a5');
 assert.equal(provenance.gitTreeVerifiedAgainstOfficialCommit,true);
 assert.equal(provenance.postgresVersionNumber,160001);
 assert.equal(sha(readFileSync(provenance.parserBinary)),provenance.parserBinarySha256);
 const {result,tree,record}=parse('JAVA_BASELINE_METADATA',current.retainedDbProbeSql);
 assert.equal(result.status,0);checkReadOnly(tree,record);
});
test('PG16 accepts seed+credential rows in one read-only consistent SELECT', () => {
 const sql=current.buildRetainedDataProbe(metadata(true)).sql;
 const {result,tree,record}=parse('JAVA_BASELINE_COMPLETE',sql);
 assert.equal(result.status,0);checkReadOnly(tree,record);
 assert(sql.includes('credentialRows'));
 assert(!sql.includes('md5(password_hash)'));
});

import test, {after} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, writeFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import * as current from '../stage/scripts/retained-db-contract.mjs';
import * as frozen from '../../a224-a119-config-recovery/stage/scripts/retained-db-contract.mjs';

const taskOut = '/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-sql-probe-20261019-0421';
const parserRoot = join(taskOut, 'parser-runtime');
const provenance = JSON.parse(readFileSync(join(parserRoot, 'provenance.json'), 'utf8'));
const sha = value => createHash('sha256').update(value).digest('hex');
const oldSource = readFileSync(new URL('../../a224-a119-config-recovery/stage/scripts/retained-db-contract.mjs', import.meta.url), 'utf8');
const newSource = readFileSync(new URL('../stage/scripts/retained-db-contract.mjs', import.meta.url), 'utf8');
const parsedResults = [];
const permittedFunctions = new Set(['count', 'current_database', 'current_setting', 'jsonb_agg', 'jsonb_array_elements', 'jsonb_build_array', 'jsonb_build_object', 'md5', 'sum', 'to_jsonb', 'pg_catalog.pg_backend_pid', 'pg_catalog.pg_get_constraintdef']);

// Synthetic metadata only. This module has no DB/Docker/auth or credential IO.
function metadata(complete = false) {
    return {contractVersion:1,databaseMatches:true,roleMatches:true,readOnly:true,foreignClients:0,preparedTransactions:0,publicSchemaCount:1,unexpectedSchemas:0,temporaryObjects:0,plpgsqlExtensionCount:1,extensionCount:complete?2:1,unexpectedExtensions:0,cryptoExtensionCount:complete?1:0,tableCount:complete?current.EXPECTED_TABLES.length:0,missingTables:complete?0:current.EXPECTED_TABLES.length,unexpectedTables:0,unsafeTables:0,sequenceCount:complete?current.EXPECTED_SEQUENCES.length:0,unexpectedSequences:0,functionCount:complete?3:0,unexpectedFunctions:0,unexpectedTypes:0,otherObjects:0,applicationObjectCount:complete?500:0,flywayPresent:complete,catalogFingerprint:'a'.repeat(32)};
}
function evidence() {
    const m = metadata(true);
    return {metadata:m,data:{contractVersion:1,metadata:structuredClone(m),flywayCount:current.EXPECTED_FLYWAY_MANIFEST.length,flywayMismatchCount:0,flywayInvalidCount:0,flywayFingerprint:'b'.repeat(32),seedUsers:3,accountSets:1,seedMismatchCounts:Object.fromEntries(Object.keys(current.EXPECTED_SEED_COUNTS).map(key=>[key,0])),seedCredentialMismatchCount:0,fixtureUsers:0,activeSessionUsers:0,businessRows:0,businessTableCount:current.EXPECTED_BUSINESS_TABLES.length,salesOrders:0,salesOrderLines:0,sessionScopes:0,documentLocks:0,accountBackups:0,sequenceMismatchCount:0,seedFingerprint:'c'.repeat(32)}};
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

after(() => writeFileSync(join(taskOut,'evidence/sql-syntax-detail-01.json'), JSON.stringify({schemaVersion:1,scope:'offline syntax and synthetic evidence only; no SQL execution',sourcePins:{frozenSha256:sha(oldSource),currentSha256:sha(newSource)},parser:provenance,probes:parsedResults,manifestSha256:current.EXPECTED_MANIFEST_SHA256,seedSha256:current.EXPECTED_SEED_SHA256,seedCounts:current.EXPECTED_SEED_COUNTS},null,2)+'\n'));

test('source delta is exactly the surplus parenthesis and authorized new-run binding', () => {
    assert.equal(sha(oldSource),'d9e163b740c87e4a43fc45980f99db6b8de8e154a83746cc0ca9c102f177bd0c');
    assert.equal(newSource,oldSource.replace("const NEW_RUN = 'f6495bc38a034a308e77a39373bbd214';","const NEW_RUN = 'ce9001a5bcd14a4e88e1b2942146a4bd';").replace('i.inhparent=c.oid)))),','i.inhparent=c.oid))),'));
    assert.equal(provenance.commit,'fce106abf41205e5d0db47bea7de44ad1e36f7a5');
    assert.equal(provenance.gitTreeVerifiedAgainstOfficialCommit,true);
    assert.equal(provenance.postgresVersionNumber,160001);
    assert.equal(sha(readFileSync(provenance.parserBinary)),provenance.parserBinarySha256);
});
test('PG16 parser rejects both frozen malformed SQL expansions', () => {
    for (const [label,sql] of [['FROZEN_METADATA',frozen.retainedDbProbeSql],['FROZEN_COMPLETE',frozen.buildRetainedDataProbe(metadata(true)).sql]]) {
        const {result,tree} = parse(label,sql);
        assert.equal(result.status,2); assert.equal(tree.error,'PG_PARSE_ERROR'); assert(tree.cursorPosition>0);
    }
});
test('PG16 parser accepts corrected metadata and its complete read-only AST', () => {
    const {result,tree,record}=parse('CURRENT_METADATA',current.retainedDbProbeSql);
    assert.equal(result.status,0); checkReadOnly(tree,record);
});
test('PG16 parser accepts corrected seed probe and all nested read-only CTEs', () => {
    const sql=current.buildRetainedDataProbe(metadata(true)).sql;
    const {result,tree,record}=parse('CURRENT_COMPLETE',sql);
    assert.equal(result.status,0); checkReadOnly(tree,record);
    for (const run of ['02a626b321de4470bc8be14029a14be3','ce9001a5bcd14a4e88e1b2942146a4bd']) for (const role of ['normal','fault']) assert(sql.includes(`r_a119_${role}_${run}`));
});
test('strict migration seeds, empty/complete states and rejection of any extra identity stay unchanged', () => {
    for (const key of ['EXPECTED_FLYWAY_MANIFEST','EXPECTED_MANIFEST_SHA256','EXPECTED_SEED_SHA256','EXPECTED_SEED_COUNTS','EXPECTED_BUSINESS_TABLES','EXPECTED_TABLES','EXPECTED_SEQUENCES']) assert.deepEqual(current[key],frozen[key]);
    assert.equal(current.validateRetainedDbEvidence({metadata:metadata(),data:null}).state,'EMPTY_PRE_FLYWAY');
    const good=evidence(); const proof=current.validateRetainedDbEvidence(good);
    assert.equal(proof.state,'COMPLETE_SEED_ONLY'); assert.equal(proof.seedUsers,3); assert.equal(proof.accountSets,1);
    assert.equal(proof.migrationSeedInventoryBalances,3); assert.equal(proof.migrationSeedSafetySettings,2);
    // fixtureUsers intentionally remains zero: an extra identity from ANY run still rejects.
    const extra=structuredClone(good); extra.data.seedUsers=4;
    assert.throws(()=>current.validateRetainedDbEvidence(extra),/RETAINED_DB_DATA_COUNTS/);
    const altered=structuredClone(good); altered.data.seedMismatchCounts.sys_user=1;
    assert.throws(()=>current.validateRetainedDbEvidence(altered),/RETAINED_DB_SEED_MISMATCH/);
    const badHash=structuredClone(good); badHash.data.seedCredentialMismatchCount=1;
    assert.throws(()=>current.validateRetainedDbEvidence(badHash),/RETAINED_DB_SEEDCREDENTIALMISMATCHCOUNT/);
    const unknown=structuredClone(good); unknown.metadata.extra='unknown';
    assert.throws(()=>current.validateRetainedDbEvidence(unknown),/RETAINED_DB_METADATA_SHAPE/);
    assert(!/password|token|session|username|select/i.test(JSON.stringify(proof)));
});

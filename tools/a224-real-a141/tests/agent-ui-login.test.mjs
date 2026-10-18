import test from 'node:test';
import assert from 'node:assert/strict';
import {constants} from 'node:fs';
import {createOwnedAgentLogin} from '../stage/scripts/helpers/agent-ui-login.mjs';

// Synthetic offline-only data. No browser, network, database or credential files are opened.
const SYNTHETIC = `Aa9!${'x'.repeat(43)}`;
const grant = {operator:'codex', normalUiPassword:true, userGrant:'user_authorized_20261018_codex_normal_ui_login'};
function fixture(options = {}) {
  const runId = '123456abcdef', runDir = `/private/tmp/a141-${runId}`;
  const plan = {task:'A141', mode:'restore_only', runId, runDir, databases:[`jdy_a141_mig_${runId}`],
    authorization:{ready:true, ...grant}, operatorScope:{...grant}, budget:{agentLogins:1}, ports:{frontend:15280}, frontend:{origin:'http://127.0.0.1:15280'},
    manualScope:{task:'A141', tenantCode:`A141-MIG-${runId.toUpperCase()}`, tenantId:'01234567-1234-1234-1234-0123456789ab'},
    manualAdminBootstrap:{kind:'initialize-existing-seed-admin-once', username:'admin', database:`jdy_a141_mig_${runId}`, credentialPath:`${runDir}/manual-admin.txt`, algorithm:'pbkdf2-sha256-v1'}};
  const events = [], buffers = [], state = {clicks:0, passwordFills:0, secretReads:0, ownerCalls:0, backendCalls:0};
  const form = {hasAttribute:name => !!options.formAttributes?.includes(name)};
  const nodes = {};
  const root = {querySelectorAll:() => options.extraForm ? [form, form] : [form], contains:node => Object.values(nodes).includes(node)};
  for (const name of ['username','password','account-set','remember','submit']) {
    nodes[name] = {tagName:name === 'account-set' ? 'SELECT' : name === 'submit' ? 'BUTTON' : 'INPUT',
      type:name === 'password' ? 'password' : name === 'remember' ? 'checkbox' : name === 'submit' ? 'submit' : 'text',
      form, hidden:false, disabled:false, readOnly:false, multiple:false, checked:name === 'remember', value:'',
      options:[{value:plan.manualScope.tenantCode, disabled:false}], getClientRects:() => [1]};
  }
  Object.defineProperty(nodes.password, 'value', {get(){ state.secretReads++; throw new Error('PASSWORD_VALUE_MUST_NOT_BE_READ'); }});
  const document = {querySelectorAll(selector) {
    const id = selector.slice('[data-testid="'.length, -2), name = id.slice('login-'.length);
    if (options.missing === name) return [];
    const node = id === 'login-page' ? root : nodes[name];
    return !node ? [] : options.duplicate === name ? [node,node] : [node];
  }};
  const page = {
    url:() => state.url ?? 'http://127.0.0.1:15280/',
    async evaluate(fn, args) {
      if (options.evaluateError) throw new Error(SYNTHETIC);
      const previous = globalThis.document;
      globalThis.document = document;
      try { return fn(args); } finally { if (previous === undefined) delete globalThis.document; else globalThis.document = previous; }
    },
    getByTestId(id) {
      const name = id.slice('login-'.length), node = nodes[name];
      return {
        async uncheck() { events.push('uncheck'); node.checked = false; },
        async selectOption(value) { events.push('select'); node.value = value; },
        async fill(value) {
          events.push(`fill:${name}`);
          if (name === 'password') {
            state.passwordFills++;
            assert.equal(value, SYNTHETIC);
            if (options.fillError) throw new Error(`fill('${SYNTHETIC}')`);
            await options.onPasswordFill?.({state, nodes, plan});
          } else node.value = value;
        },
        async click() { events.push('click'); state.clicks++; if (options.clickError) throw new Error(SYNTHETIC); }
      };
    }
  };
  const stat = (kind, override = {}) => ({dev:1, ino:kind === 'directory' ? 2 : 3, uid:process.getuid(), gid:20,
    mode:kind === 'directory' ? 0o40700 : 0o100600, nlink:1, size:kind === 'directory' ? 0 : Buffer.byteLength(`${SYNTHETIC}\n`), mtimeMs:10, ctimeMs:20,
    isDirectory:() => kind === 'directory', isFile:() => kind === 'file', isSymbolicLink:() => false, ...override});
  let fileStats = 0, fileLstats = 0, parentLstats = 0;
  const fsIO = {
    async lstat(target) { events.push('lstat'); return target === runDir ? stat('directory', {...options.parent, ...(parentLstats++ ? options.finalParent : {})}) : stat('file', {...options.file, ...(fileLstats++ ? options.finalPath : {})}); },
    async realpath(target) { return options.badRealpath === (target === runDir ? 'directory' : 'file') ? `${target}-other` : target; },
    async open(target, flags) {
      if (options.openError) throw new Error(SYNTHETIC);
      assert.ok(flags & constants.O_NOFOLLOW);
      assert.equal(flags & (constants.O_WRONLY | constants.O_RDWR | constants.O_CREAT | constants.O_TRUNC), 0);
      const isDirectory = target === runDir;
      if (isDirectory) assert.ok(flags & constants.O_DIRECTORY); else assert.ok(flags & constants.O_NONBLOCK);
      events.push(isDirectory ? 'open:directory' : 'open:file');
      return {
        async stat() { return isDirectory ? stat('directory', options.openedParent) : stat('file', fileStats++ ? options.finalFile : options.openedFile); },
        async read(buffer, offset, length, position) {
          assert.equal(length, 257); assert.equal(position, 0); buffers.push(buffer); events.push('read');
          const contents = `${options.contents ?? SYNTHETIC}\n`;
          const written = buffer.write(contents, offset, length);
          await options.onRead?.({state, nodes, plan});
          return {bytesRead:options.shortRead ? written - 1 : written};
        },
        async close() { events.push(isDirectory ? 'close:directory' : 'close:file'); }
      };
    }
  };
  const seed = {userId:'01234567-1234-1234-1234-0123456789ac', username:'admin', initializations:1, database:plan.databases[0], credentialFile:plan.manualAdminBootstrap.credentialPath, algorithm:'pbkdf2-sha256-v1', mode:0o600};
  const nativeOwner = {async assertManualAdminReady() { state.ownerCalls++; if (options.ownerError) throw new Error(SYNTHETIC); return {...seed, ...options.seed, ...(state.ownerCalls > 1 ? options.laterSeed : {})}; }};
  const beforeLogin = async () => { state.backendCalls++; if (options.backendError) throw new Error(SYNTHETIC); await options.beforeLogin?.(); };
  const input = () => { const now = Date.now(); return {page, username:'admin', expectedRole:'ADMIN', accountSetCode:plan.manualScope.tenantCode, waitMs:10000, waitStartedAt:now, waitDeadlineAt:now + 10000}; };
  return {plan, page, nodes, state, events, buffers, input, create:extra => createOwnedAgentLogin({plan, nativeOwner, beforeLogin, fsIO, ...extra})};
}
async function refused(work, expectedCode) {
  await assert.rejects(work, error => {
    assert.match(error.code, /^AGENT_LOGIN_[A-Z_]+$/);
    if (expectedCode) assert.equal(error.code, expectedCode);
    assert.equal(error.message, error.code);
    assert.equal(Object.hasOwn(error, 'cause'), false);
    assert.equal(`${error.stack}${JSON.stringify(error)}`.includes(SYNTHETIC), false);
    return true;
  });
}

test('normal form submits once, wipes read buffer and returns only an operator receipt', async () => {
  const f = fixture(), login = f.create();
  const receipt = await login(f.input());
  assert.deepEqual(receipt, {operator:'codex', method:'normal-ui-password', submitted:true, attempt:1, authenticationVerified:false});
  assert.equal(JSON.stringify(receipt).includes(SYNTHETIC), false);
  assert.equal(f.state.clicks, 1); assert.equal(f.state.passwordFills, 1); assert.equal(f.state.secretReads, 0);
  assert.equal(f.nodes.remember.checked, false); assert.equal(f.nodes.username.value, 'admin');
  assert.equal(f.nodes['account-set'].value, f.plan.manualScope.tenantCode);
  assert.ok(f.events.indexOf('uncheck') < f.events.indexOf('read'));
  assert.equal(f.state.backendCalls, 3); assert.equal(f.state.ownerCalls, 3);
  assert.ok(f.events.includes('close:file') && f.events.includes('close:directory'));
  assert.ok(f.buffers.every(buffer => buffer.every(byte => byte === 0)));
  await refused(() => login(f.input()), 'AGENT_LOGIN_SINGLE_ATTEMPT');
  assert.equal(f.state.clicks, 1);
});

for (const [name, change] of [
  ['operator', p => p.authorization.operator = 'human'], ['grant', p => p.authorization.userGrant = 'other'],
  ['password authorization', p => p.authorization.normalUiPassword = false], ['readiness', p => p.authorization.ready = false],
  ['operator scope', p => p.operatorScope.userGrant = 'other'], ['budget', p => p.budget.agentLogins = 2],
  ['task', p => p.task = 'A142'], ['mode', p => p.mode = 'data_only'], ['run path', p => p.runDir += '/..'],
  ['database', p => p.databases[0] = 'formal'], ['tenant', p => p.manualScope.tenantCode = 'BLD-TEST'],
  ['seed username', p => p.manualAdminBootstrap.username = 'other'], ['credential path', p => p.manualAdminBootstrap.credentialPath = '/tmp/other'],
  ['frontend', p => p.frontend.origin = 'http://127.0.0.1:5173'], ['port', p => p.ports.frontend = 5173]
]) test(`factory refuses changed ${name}`, () => {
  const f = fixture(); change(f.plan);
  assert.throws(() => f.create(), error => /^AGENT_LOGIN_/.test(error.code));
  assert.equal(f.events.length, 0);
});

for (const [name, change] of [
  ['username', i => i.username = 'other'], ['role', i => i.expectedRole = 'SALES'],
  ['account set', i => i.accountSetCode = 'BLD-TEST'], ['deadline', i => i.waitDeadlineAt++],
  ['expired wait', i => { i.waitStartedAt -= 20000; i.waitDeadlineAt -= 20000; }]
]) test(`callback refuses changed ${name} before touching files`, async () => {
  const f = fixture(), login = f.create(), input = f.input(); change(input);
  await refused(() => login(input)); assert.equal(f.events.length, 0);
  await refused(() => login(f.input()), 'AGENT_LOGIN_SINGLE_ATTEMPT');
});

for (const [name, options, change] of [
  ['duplicate root', {duplicate:'page'}], ['duplicate password', {duplicate:'password'}], ['missing submit', {missing:'submit'}],
  ['additional form', {extraForm:true}], ['external action', {formAttributes:['action']}],
  ['unmasked password', {}, f => f.nodes.password.type = 'text'], ['foreign form', {}, f => f.nodes.password.form = {}],
  ['hidden password', {}, f => f.nodes.password.hidden = true], ['disabled submit', {}, f => f.nodes.submit.disabled = true],
  ['readonly username', {}, f => f.nodes.username.readOnly = true], ['missing account option', {}, f => f.nodes['account-set'].options = []],
  ['duplicate account option', {}, f => f.nodes['account-set'].options.push({...f.nodes['account-set'].options[0]})]
]) test(`DOM preflight refuses ${name} without credential read`, async () => {
  const f = fixture(options); change?.(f);
  await refused(() => f.create()(f.input()), 'AGENT_LOGIN_DOM_BINDING');
  assert.equal(f.events.includes('read'), false); assert.equal(f.state.clicks, 0);
});

for (const [name, options] of [
  ['file mode', {file:{mode:0o100644}}], ['file owner', {file:{uid:process.getuid()+1}}],
  ['file symlink', {file:{isSymbolicLink:() => true}}], ['special file', {file:{isFile:() => false}}],
  ['hard link', {file:{nlink:2}}], ['oversize', {file:{size:257}}], ['empty file', {file:{size:0}}],
  ['directory mode', {parent:{mode:0o40755}}], ['directory owner', {parent:{uid:process.getuid()+1}}],
  ['directory symlink', {parent:{isSymbolicLink:() => true}}], ['file realpath', {badRealpath:'file'}], ['directory realpath', {badRealpath:'directory'}],
  ['opened inode', {openedFile:{ino:4}}], ['opened directory', {openedParent:{ino:4}}],
  ['changed inode after read', {finalFile:{ino:4}}], ['changed path after read', {finalPath:{ino:4}}],
  ['changed directory after read', {finalParent:{ino:4}}], ['changed content metadata', {finalFile:{mtimeMs:99}}],
  ['short read', {shortRead:true}], ['unexpected format', {contents:`BAD!${'x'.repeat(43)}`}]
]) test(`private file guard refuses ${name} without password fill`, async () => {
  const f = fixture(options);
  await refused(() => f.create()(f.input()));
  assert.equal(f.state.passwordFills, 0); assert.equal(f.state.clicks, 0);
  assert.ok(f.buffers.every(buffer => buffer.every(byte => byte === 0)));
  if (f.events.includes('open:file')) assert.ok(f.events.includes('close:file'));
  if (f.events.includes('open:directory')) assert.ok(f.events.includes('close:directory'));
});

for (const name of ['backendError', 'ownerError', 'evaluateError', 'openError', 'fillError', 'clickError']) test(`external ${name} is replaced by a nonsecret error and never retried`, async () => {
  const f = fixture({[name]:true}), login = f.create();
  await refused(() => login(f.input()), 'AGENT_LOGIN_OPERATION_FAILED');
  await refused(() => login(f.input()), 'AGENT_LOGIN_SINGLE_ATTEMPT');
  assert.ok(f.state.clicks <= 1); assert.ok(f.state.passwordFills <= 1);
  assert.ok(f.buffers.every(buffer => buffer.every(byte => byte === 0)));
});

test('plan drift after private read refuses before password fill', async () => {
  const f = fixture({onRead:({plan}) => { plan.manualScope.tenantId = '01234567-1234-1234-1234-0123456789ad'; }});
  await refused(() => f.create()(f.input()), 'AGENT_LOGIN_PLAN_CHANGED');
  assert.equal(f.state.passwordFills, 0); assert.ok(f.buffers.every(buffer => buffer.every(byte => byte === 0)));
});
test('DOM drift after password fill prevents submit', async () => {
  const f = fixture({onPasswordFill:({nodes}) => { nodes.remember.checked = true; }});
  await refused(() => f.create()(f.input()), 'AGENT_LOGIN_DOM_BINDING'); assert.equal(f.state.clicks, 0);
});
test('argument and origin drift prevent submit', async () => {
  let input;
  const f = fixture({onPasswordFill:() => { input.accountSetCode = 'BLD-TEST'; }}); input = f.input();
  await refused(() => f.create()(input), 'AGENT_LOGIN_ARGUMENT_CHANGED'); assert.equal(f.state.clicks, 0);
  const g = fixture({onPasswordFill:({state}) => { state.url = 'http://127.0.0.1:5173/'; }});
  await refused(() => g.create()(g.input()), 'AGENT_LOGIN_PAGE_ORIGIN'); assert.equal(g.state.clicks, 0);
});
test('seed identity changes are rejected before credential read', async () => {
  const f = fixture({laterSeed:{userId:'01234567-1234-1234-1234-0123456789ad'}});
  await refused(() => f.create()(f.input()), 'AGENT_LOGIN_SEED_CHANGED'); assert.equal(f.events.includes('read'), false);
});
test('cancelled operation cannot submit when an already pending fill later finishes', async () => {
  const controller = new AbortController(); let release, started;
  const ready = new Promise(resolve => { started = resolve; });
  const f = fixture({onPasswordFill:() => new Promise(resolve => { release = resolve; started(); })});
  const login = f.create({signal:controller.signal}), work = login(f.input());
  await ready; controller.abort(); await refused(() => work, 'AGENT_LOGIN_CANCELLED');
  release(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.state.clicks, 0); assert.ok(f.buffers.every(buffer => buffer.every(byte => byte === 0)));
});
test('bounded wait times out and a delayed owner assertion cannot resume a login', async () => {
  let release;
  const f = fixture({beforeLogin:() => new Promise(resolve => { release = resolve; })});
  const login = f.create({timeoutMs:10});
  await refused(() => login(f.input()), 'AGENT_LOGIN_TIMEOUT');
  release(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.events.length, 0); assert.equal(f.state.clicks, 0);
});
test('already aborted signal refuses all work', async () => {
  const controller = new AbortController(); controller.abort(); const f = fixture();
  await refused(() => f.create({signal:controller.signal})(f.input()), 'AGENT_LOGIN_CANCELLED');
  assert.equal(f.events.length, 0);
});

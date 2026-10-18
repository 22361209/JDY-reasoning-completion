'use strict';
// The directed simulations may use injected doubles. Real execution stays blocked.
const { syncBuiltinESMExports } = require('node:module');
let blockedAttempts = 0;
const deny = kind => () => {
  blockedAttempts += 1;
  throw Object.assign(new Error('OFFLINE_NATIVE_CALL_BLOCKED'), { code: 'OFFLINE_NATIVE_CALL_BLOCKED', kind });
};
const child = require('node:child_process');
for (const name of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) child[name] = deny(name);
for (const name of ['node:http', 'node:https']) {
  const transport = require(name);
  for (const method of ['request', 'get', 'createServer']) transport[method] = deny(name + '.' + method);
}
const net = require('node:net');
for (const method of ['createServer', 'connect', 'createConnection']) net[method] = deny('net.' + method);
globalThis.fetch = deny('fetch');
process.kill = deny('process.kill');
syncBuiltinESMExports();
process.on('exit', () => {
  process.stderr.write(JSON.stringify({ offlineGuard: true, blockedNativeAttempts: blockedAttempts }) + '\n');
  if (blockedAttempts) process.exitCode = 1;
});

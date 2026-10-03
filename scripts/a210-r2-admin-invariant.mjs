// Read-only observer for one immutable A119 incident. Invoked by the locked
// recovery driver; only digests leave this process, never credentials/rows.
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { captureUserSessionInvariant } from './helpers/regression-auth.mjs';
import { assertSharedAdminSessionInvariant } from './helpers/regression-preflight.mjs';

const grantId = '5c6e213d-e598-45f7-b677-7d43afe59bd4';
const root = '/Users/linzhenyue/Projects/JDY 推理补完';
const sha = value => createHash('sha256').update(value).digest('hex');
try {
  const input = JSON.parse(readFileSync(0, 'utf8'));
  assert.equal(input.binding?.postgres?.id, 'fe49138667130d145117696b7c76e5acb52471483e780e8324cd3be8c5a5c805');
  assert.equal(typeof input.allowOwnedGrant, 'boolean');
  const raw = readFileSync(`${root}/docs/验收报告/assets/A210-full-checkpoint/full-01-runner.json`);
  assert.equal(sha(raw), '69fbc7f9898a37e75c86ced0e2dd615eb029d53c6d50349692cdb57d83e66264');
  const preflight = JSON.parse(raw).preflight;
  for (const key of Object.keys(process.env)) if (/^(JDY_(POSTGRES|DATABASE|REDIS)|DOCKER_|PG|DYLD_)/.test(key)) delete process.env[key];
  process.env.PATH = '/Applications/Docker.app/Contents/Resources/bin:/usr/bin:/bin';
  process.env.DOCKER_HOST = `unix://${process.env.HOME}/.docker/run/docker.sock`;
  process.env.JDY_POSTGRES_CONTAINER = input.binding.postgres.id;
  const assertTargets = () => {
    for (const [name, id] of [['jdy-erp-postgres', input.binding.postgres.id],
      ['jdy-erp-redis', '27264ef79529e92116d8b7129f93b9ca8e181433b1ca528ee9556e4d44dc6189']]) {
      assert.equal(execFileSync('/Applications/Docker.app/Contents/Resources/bin/docker',
        ['--host', process.env.DOCKER_HOST, 'inspect', '--format', '{{.Id}}', name],
        { encoding: 'utf8', timeout: 45000 }).trim(), id);
    }
  };
  assertTargets();
  assert.match(preflight.user.fixtureUserId, /^[0-9a-f-]{36}$/);
  const suiteUsername = execFileSync('/Applications/Docker.app/Contents/Resources/bin/docker',
    ['--host', `unix://${process.env.HOME}/.docker/run/docker.sock`, 'exec', '-i', input.binding.postgres.id,
      '/usr/bin/psql', '-X', '-qAt', '-w', '-v', 'ON_ERROR_STOP=1', '-h', '/var/run/postgresql',
      '-p', '5432', '-U', 'jdy', '-d', 'jdy_erp'],
    { input: `BEGIN READ ONLY; SELECT username FROM public.sys_user WHERE id='${preflight.user.fixtureUserId}'::uuid; COMMIT;`,
      encoding: 'utf8', timeout: 45000 }).trim();
  const ownerDigests = [input.actorName, suiteUsername].flatMap(name => {
    assert.match(name, /^r_[a-z0-9_]{1,58}_[0-9a-f]{12,32}$/);
    const bytes = Buffer.from(name);
    return [bytes, Buffer.from(JSON.stringify(name)),
      Buffer.concat([Buffer.from([0xac, 0xed, 0, 5, 0x74, bytes.length >> 8, bytes.length & 255]), bytes])]
      .map(value => createHash('sha1').update(value).digest('hex'));
  });
  const actorRedisCount = Number(execFileSync('/Applications/Docker.app/Contents/Resources/bin/docker',
    ['--host', `unix://${process.env.HOME}/.docker/run/docker.sock`, 'exec',
      '27264ef79529e92116d8b7129f93b9ca8e181433b1ca528ee9556e4d44dc6189', 'redis-cli', '-n', '0', '--raw', 'EVAL_RO',
      `local cursor='0'; local count=0; repeat local page=redis.call('SCAN',cursor,'MATCH','*:sessions:*'); cursor=page[1];
       for _,key in ipairs(page[2]) do if string.match(key,':sessions:[^:]+$') and redis.call('TYPE',key).ok=='hash' then
         local v=redis.call('HGET',key,'sessionAttr:jdy.username'); if v then local h=redis.sha1hex(v);
           for _,expected in ipairs(ARGV) do if h==expected then count=count+1; break end end end end end
       until cursor=='0'; return count`, '0', ...ownerDigests], { encoding: 'utf8', timeout: 45000 }));
  assert.equal(actorRedisCount, 0);
  const current = captureUserSessionInvariant('admin');
  const normalized = structuredClone(current.database);
  if (input.allowOwnedGrant) {
    // Projection/order exactly match captureUserSessionInvariant's grants.
    const statement = `BEGIN READ ONLY; SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'grantId',g.id::text,'userId',g.user_id::text,'accountSetId',a.id::text,
      'accountSetCode',a.code,'roleCode',g.role_code,'isDefault',g.is_default,
      'enabled',g.enabled,'employeeCode',g.employee_code,'version',g.version,
      'createdAt',g.created_at,'updatedAt',g.updated_at) ORDER BY a.id::text),'[]'::jsonb)
      FROM public.sys_user_account_set g JOIN public.sys_account_set a ON a.id=g.account_set_id
      JOIN public.sys_user u ON u.id=g.user_id WHERE u.username='admin' AND g.id<>'${grantId}'::uuid; COMMIT;`;
    const grants = JSON.parse(execFileSync('/Applications/Docker.app/Contents/Resources/bin/docker',
      ['--host', `unix://${process.env.HOME}/.docker/run/docker.sock`, 'exec', '-i', input.binding.postgres.id,
        '/usr/bin/psql', '-X', '-qAt', '-w', '-v', 'ON_ERROR_STOP=1', '-h', '/var/run/postgresql',
        '-p', '5432', '-U', 'jdy', '-d', 'jdy_erp'],
      { input: statement, encoding: 'utf8', timeout: 45000 }));
    assert.equal(current.database.grantCount, grants.length + 1);
    normalized.grantCount = grants.length;
    normalized.grantDigest = sha(JSON.stringify(grants));
  }
  assert.deepEqual(normalized, preflight.sharedAdminSessionInvariant.database);
  // Re-capture the unchanged current database and use the original Redis
  // baseline, including the shared helper's logical expiration semantics.
  const observed = await assertSharedAdminSessionInvariant({ ...preflight,
    sharedAdminSessionInvariant: { ...preflight.sharedAdminSessionInvariant, database: current.database }
  }, 'A210-R2 incident observer');
  assertTargets();
  console.log(JSON.stringify({ ok: true, actorRedisCount, normalizedDatabase: normalized,
    currentDatabase: current.database, redis: observed.redis,
    expiredSessions: observed.naturallyExpiredRedisSessions,
    expiredKeys: observed.naturallyExpiredRelatedKeys,
    expiredMembers: observed.naturallyExpiredExpirationMembers }));
} catch {
  console.error(JSON.stringify({ ok: false, error: 'Shared administrator invariant differs beyond the exact incident grant or observation failed' }));
  process.exitCode = 1;
}

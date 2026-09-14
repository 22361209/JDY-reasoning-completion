#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { pbkdf2Sync, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { currentMigrationHead, assertPublishedMigrationHistory } from "./helpers/current-migration-head.mjs";

const root = path.resolve(import.meta.dirname, "..");
const container = process.env.JDY_POSTGRES_CONTAINER || "jdy-erp-postgres";
const user = process.env.JDY_DATABASE_USER || "jdy";
const password = process.env.JDY_DATABASE_PASSWORD;
assert(password, "migration regression requires an explicit database credential in the environment");
const port = process.env.JDY_DATABASE_PORT || "5432";
assert(/^\d{1,5}$/.test(port), "invalid database port");
const database = `jdy_a196_cli_${randomBytes(8).toString("hex")}`;
const result = { ok: false, database, assertions: [], cleanup: false };
const resultPath = path.join(root, "verification/a196-password-migration-regression.json");
const head = await currentMigrationHead(path.join(root, "backend/src/main/resources/db/migration"));
let created = false;
function check(condition, message) { assert(condition, message); result.assertions.push(message); }
function sql(statement) {
  return execFileSync("docker", ["exec", "-i", container, "psql", "-X", "-v", "ON_ERROR_STOP=1", "-qAt", "-U", user, "-d", database],
    { input: statement, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] }).trim();
}
function migrate() {
  const output = execFileSync("./scripts/backend-test.sh", ["-o", "compile", "org.flywaydb:flyway-maven-plugin:11.7.2:migrate", "-Dflyway.locations=classpath:db/migration"], {
    cwd: root, encoding: "utf8", maxBuffer: 16 * 1024 * 1024, stdio: ["pipe", "pipe", "pipe"],
    env: { ...process.env, FLYWAY_URL: `jdbc:postgresql://127.0.0.1:${port}/${database}`, FLYWAY_USER: user, FLYWAY_PASSWORD: password }
  });
  check(output.includes("BUILD SUCCESS"), "the repository Maven entrypoint executes classpath migrations");
}
try {
  execFileSync("docker", ["exec", container, "createdb", "-U", user, "-O", user, database], { stdio: ["pipe", "pipe", "pipe"] });
  created = true;
  migrate();
  const history = JSON.parse(sql("SELECT json_agg(json_build_object('version',version,'script',script,'checksum',checksum,'success',success) ORDER BY installed_rank) FROM public.flyway_schema_history"));
  assertPublishedMigrationHistory(history, "A196 CLI fresh history");
  check(JSON.stringify(history.map(row => row.script)) === JSON.stringify(head.sourceScripts), "fresh SQL and Java history exactly matches all source migrations");
  check(history.at(-1).version === head.version && history.at(-1).script === head.script, "the CLI reaches the actual repository migration head");
  const stored = sql("SELECT password_hash FROM public.sys_user WHERE username='warehouse'");
  check(/^\{pbkdf2-sha256-v1\}[0-9a-f]{96}$/.test(stored), "historical warehouse seed is stored only as a v1 hash");
  const bytes = Buffer.from(stored.slice("{pbkdf2-sha256-v1}".length), "hex");
  check(timingSafeEqual(pbkdf2Sync("warehouse123", bytes.subarray(0, 16), 600_000, 32, "sha256"), bytes.subarray(16)), "legacy seed password remains usable after CLI migration");
  const before = sql("SELECT md5(string_agg(id::text || password_hash || version::text, ',' ORDER BY id)) FROM public.sys_user");
  migrate();
  check(sql("SELECT md5(string_agg(id::text || password_hash || version::text, ',' ORDER BY id)) FROM public.sys_user") === before, "repeat CLI migration leaves hashes and versions unchanged");
  result.head = { version: head.version, script: head.script, count: history.length };
  result.ok = true;
} catch (error) {
  result.failure = String(error.message).replaceAll(password, "[redacted]");
  process.exitCode = 1;
} finally {
  if (created) {
    try {
      execFileSync("docker", ["exec", container, "dropdb", "-U", user, "--if-exists", "--force", database], { stdio: ["pipe", "pipe", "pipe"] });
      result.cleanup = true;
    } catch (error) {
      result.ok = false;
      result.cleanupFailure = String(error.message).replaceAll(password, "[redacted]");
      process.exitCode = 1;
    }
  }
  await mkdir(path.dirname(resultPath), { recursive: true });
  await writeFile(resultPath, JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result));
}

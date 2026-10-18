import * as fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';

const stage = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const manifestPath = path.join(stage, 'scripts/historical-cache-pins.json');
const manifestSha = '223155a1ddb2035a57b1932701ea8361dd1128e7c9a101aade980c2ba54ce58d';
const repositoryPrefix = '/Users/linzhenyue/.m2/repository/';
const maven = '/Users/linzhenyue/.m2/wrapper/dists/apache-maven-3.9.16/56ba1f9f/bin/mvn';
const java = '/opt/homebrew/Cellar/openjdk@21/21.0.11/libexec/openjdk.jdk/Contents/Home/bin/java';
const toolPath = '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin';
const settingsText = '<settings xmlns="http://maven.apache.org/SETTINGS/1.0.0"><offline>true</offline><interactiveMode>false</interactiveMode></settings>';
const attempted = new WeakSet();
const ownedErrors = new WeakSet();
const fail = code => { const error = Object.assign(new Error(code), {code}); ownedErrors.add(error); return error; };
const check = (value, code) => { if (!value) throw fail(code); };
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const same = (a, b) => ['dev','ino','mode','size','mtimeMs','ctimeMs'].every(key => a[key] === b[key]);
const xml = value => value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&apos;');

function identity(plan) {
  check(plan?.task === 'A151' && plan.mode === 'restore_only' && /^[a-f0-9]{12}$/.test(plan.runId), 'A151_HISTORY_SCOPE');
  const database = `jdy_a151_mig_${plan.runId}`, runDir = `/private/tmp/a151-${plan.runId}`;
  check(plan.runDir === runDir && JSON.stringify(plan.databases) === JSON.stringify([database]) && plan.sourceRoot === stage, 'A151_HISTORY_BINDING');
  check(JSON.stringify(plan.historicalTargets) === '[107]' && plan.budget?.historicalMigrationCalls === 1 && plan.budget?.nativeBackupCreateCalls === 0, 'A151_HISTORY_BUDGET');
  check(plan.pg?.user === 'jdy' && plan.pg.hostPort === 54280 && plan.historicalMaven === maven && plan.backend?.jdk21 === java && plan.backend.tmpPath === `${runDir}/tmp` && plan.toolPath === toolPath, 'A151_HISTORY_TOOLCHAIN');
  check(Array.isArray(plan.inputPins), 'A151_HISTORY_PINS');
  return {database, runDir, repository:`${runDir}/maven-repository`, settings:`${runDir}/maven-settings.xml`, cwd:`${runDir}/history-${database}-107`};
}

function specification(plan, id) {
  return {version:'11.7.2', executable:maven, cwd:id.cwd, args:['-o','--settings',id.settings,'--global-settings',id.settings,`-Dmaven.repo.local=${id.repository}`,'-f','pom.xml','org.flywaydb:flyway-maven-plugin:11.7.2:migrate']};
}

async function readRegular(file, expected, fsIO, privateFile = false) {
  const before = await fsIO.lstat(file);
  check(before.isFile() && !before.isSymbolicLink() && await fsIO.realpath(file) === file, 'A151_HISTORY_REGULAR_FILE');
  if (privateFile) check((before.mode & 0o777) === 0o600, 'A151_HISTORY_PRIVATE_FILE');
  const bytes = await fsIO.readFile(file), after = await fsIO.lstat(file);
  check(same(before, after) && after.isFile() && !after.isSymbolicLink() && await fsIO.realpath(file) === file && digest(bytes) === expected, 'A151_HISTORY_FILE_DRIFT');
  return bytes;
}

async function historicalPins(plan, fsIO) {
  const bytes = await readRegular(manifestPath, manifestSha, fsIO), pins = JSON.parse(bytes);
  check(Array.isArray(pins) && pins.length === 133 && new Set(pins.map(p => p.path)).size === 133, 'A151_HISTORY_MANIFEST');
  const declared = new Map();
  for (const pin of plan.inputPins) {
    check(pin && !declared.has(pin.path) && pin.path === pin.realpath && /^[a-f0-9]{64}$/.test(pin.sha256), 'A151_HISTORY_PINS');
    declared.set(pin.path, pin);
  }
  for (const pin of pins) check(pin.path === pin.realpath && declared.get(pin.path)?.sha256 === pin.sha256, 'A151_HISTORY_PIN_MISSING');
  check(declared.get(manifestPath)?.sha256 === manifestSha && declared.get(java)?.sha256 === '04005388bac0c272ea914210ca519ce94b2f873ea3962b9874a6859f74d7f279', 'A151_HISTORY_TOOL_PIN');
  const artifacts = pins.filter(pin => pin.path.startsWith(repositoryPrefix));
  check(artifacts.length === 36 && artifacts.filter(p => p.path.endsWith('.jar')).length === 11 && artifacts.filter(p => p.path.endsWith('.pom')).length === 25, 'A151_HISTORY_CACHE_SET');
  check([...declared.keys()].filter(file => file.startsWith(repositoryPrefix)).length === artifacts.length, 'A151_HISTORY_CACHE_EXTRA');
  for (const pin of artifacts) check(/^[a-zA-Z0-9_./-]+\.(jar|pom)$/.test(pin.path.slice(repositoryPrefix.length)) && !pin.path.slice(repositoryPrefix.length).split('/').some(part => !part || part === '.' || part === '..'), 'A151_HISTORY_CACHE_PATH');
  return {artifacts, declared};
}

async function noMavenDirectory(cwd, fsIO) {
  for (let directory = cwd;; directory = path.dirname(directory)) {
    try { await fsIO.lstat(path.join(directory, '.mvn')); throw fail('A151_HISTORY_MVN_DIRECTORY_REFUSED'); }
    catch (error) { if (error?.code !== 'ENOENT') throw error; }
    if (directory === path.dirname(directory)) break;
  }
}

/** All writes use the entry's guarded writers and are recorded in its created map. */
export async function prepareA151Historical(plan, {create, write, created, fsIO = fs} = {}) {
  try {
    const id = identity(plan);
    check(!attempted.has(plan) && !Object.hasOwn(plan, 'historical'), 'A151_HISTORY_SINGLE_PREPARATION');
    attempted.add(plan);
    check(typeof create === 'function' && typeof write === 'function' && created?.has(id.runDir), 'A151_HISTORY_GUARDED_WRITERS');
    const {artifacts, declared} = await historicalPins(plan, fsIO);
    check(typeof plan.privateInitialEnv?.POSTGRES_PASSWORD === 'string' && /^[a-f0-9]{64}$/.test(plan.privateInitialEnv.POSTGRES_PASSWORD), 'A151_HISTORY_PRIVATE_CREDENTIAL');
    await noMavenDirectory(id.cwd, fsIO);
    const privatePins = [];
    const copy = async (file, bytes, expected) => {
      check(!declared.has(file), 'A151_HISTORY_PRIVATE_PIN_EXISTS');
      await write(file, bytes);
      check(created.has(file), 'A151_HISTORY_UNTRACKED_WRITE');
      await readRegular(file, expected, fsIO, true);
      privatePins.push({path:file, realpath:file, sha256:expected});
    };
    await create(id.repository);
    check(created.has(id.repository), 'A151_HISTORY_UNTRACKED_DIRECTORY');
    for (const pin of artifacts) {
      const relative = pin.path.slice(repositoryPrefix.length);
      let directory = id.repository;
      for (const part of relative.split('/').slice(0,-1)) {
        directory += '/' + part;
        if (!created.has(directory)) await create(directory);
        check(created.has(directory), 'A151_HISTORY_UNTRACKED_DIRECTORY');
      }
      const bytes = await readRegular(pin.path, pin.sha256, fsIO);
      await copy(`${id.repository}/${relative}`, bytes, pin.sha256);
    }
    await copy(id.settings, settingsText, digest(settingsText));
    await create(id.cwd);
    check(created.has(id.cwd), 'A151_HISTORY_UNTRACKED_DIRECTORY');
    const pom = `<project xmlns="http://maven.apache.org/POM/4.0.0"><modelVersion>4.0.0</modelVersion><groupId>local.a151</groupId><artifactId>historical-backup-fixture</artifactId><version>1</version><build><plugins><plugin><groupId>org.flywaydb</groupId><artifactId>flyway-maven-plugin</artifactId><version>11.7.2</version><configuration><url>jdbc:postgresql://127.0.0.1:54280/${id.database}</url><user>jdy</user><password>${plan.privateInitialEnv.POSTGRES_PASSWORD}</password><locations><location>filesystem:${xml(plan.sourceRoot)}/backend/src/main/resources/db/migration</location></locations><target>107</target><cleanDisabled>true</cleanDisabled></configuration><dependencies><dependency><groupId>org.flywaydb</groupId><artifactId>flyway-database-postgresql</artifactId><version>11.7.2</version></dependency><dependency><groupId>org.postgresql</groupId><artifactId>postgresql</artifactId><version>42.7.11</version></dependency></dependencies></plugin></plugins></build></project>`;
    await copy(`${id.cwd}/pom.xml`, pom, digest(pom));
    await noMavenDirectory(id.cwd, fsIO);
    plan.inputPins.push(...privatePins);
    plan.historical = {[`${id.database}:107`]:specification(plan, id)};
    return {kind:'A151_HISTORICAL_PREPARED', target:107, copiedArtifacts:36, privatePins:38, offline:true};
  } catch (error) { throw ownedErrors.has(error) ? error : fail('A151_HISTORICAL_PREPARATION_FAILED'); }
}

/** No process.env inheritance, RC loading, arbitrary CLI options or ancestor .mvn. */
export async function a151HistoricalLaunchOptions(plan, spec, {fsIO = fs} = {}) {
  try {
    const id = identity(plan), {artifacts, declared} = await historicalPins(plan, fsIO);
    check(JSON.stringify(spec) === JSON.stringify(specification(plan, id)) && JSON.stringify(Object.keys(plan.historical ?? {})) === JSON.stringify([`${id.database}:107`]) && plan.historical[`${id.database}:107`] === spec, 'A151_HISTORY_SPEC_CHANGED');
    const expected = artifacts.map(pin => ({file:id.repository + '/' + pin.path.slice(repositoryPrefix.length), sha256:pin.sha256}));
    expected.push({file:id.settings, sha256:digest(settingsText)}, {file:`${id.cwd}/pom.xml`, sha256:declared.get(`${id.cwd}/pom.xml`)?.sha256});
    for (const pin of expected) check(pin.sha256 && declared.get(pin.file)?.sha256 === pin.sha256, 'A151_HISTORY_PRIVATE_PIN_MISSING');
    await noMavenDirectory(id.cwd, fsIO);
    return {cwd:id.cwd, env:{PATH:toolPath, LANG:'C.UTF-8', JAVA_HOME:path.dirname(path.dirname(java)), HOME:id.runDir, MAVEN_OPTS:`-Djava.io.tmpdir=${plan.backend.tmpPath}`, MAVEN_SKIP_RC:'1', MAVEN_BASEDIR:id.cwd}};
  } catch (error) { throw ownedErrors.has(error) ? error : fail('A151_HISTORICAL_LAUNCH_REFUSED'); }
}

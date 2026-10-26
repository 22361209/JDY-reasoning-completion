import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { requireThat, RunResources, processSnapshot, taskRootFor, digest } from "./layered-regression-resources.mjs";
import {
  assertCanonicalRegressionDockerEndpointSync, regressionDockerExecutable, regressionDockerHostArgument
} from "./regression-docker-lease.mjs";

function docker(args) {
  return execFileSync("docker", args, { encoding: "utf8", timeout: 20000, stdio: ["ignore", "pipe", "pipe"] }).trim();
}
function inspect(id) { return JSON.parse(docker(["inspect", id]))[0]; }
function absentAfterRemoveIntent(id) {
  try { inspect(id); return false; }
  catch (error) {
    const text = String(error.stderr || "").trim();
    if (!(error.status === 1 && (text.toLowerCase() === `error: no such object: ${id}` || text.toLowerCase() === `error response from daemon: no such container: ${id}`))) {
      throw Object.assign(new Error("CONTAINER_REMOVAL_OUTCOME_UNKNOWN"), { code: "CONTAINER_REMOVAL_OUTCOME_UNKNOWN", diagnostic: text.slice(0, 250) });
    }
    return true;
  }
}
function sharedIdentity(c) {
  return { id: c.Id, image: c.Image, startedAt: c.State.StartedAt, running: c.State.Running,
    restartCount: c.RestartCount, mounts: c.Mounts, ports: c.HostConfig.PortBindings };
}
export function sharedPostgresRedisBaseline() {
  // Exact pre-existing service names only locate the baseline, never authorize mutation.
  return ["jdy-erp-postgres", "jdy-erp-redis"].map((name) => sharedIdentity(inspect(name)));
}
export function assertSharedPostgresRedisBaseline(baseline) {
  requireThat(JSON.stringify(baseline.map((c) => sharedIdentity(inspect(c.id)))) === JSON.stringify(baseline), "SHARED_SERVICE_CHANGED");
}
function assertContainer(run, resource) {
  requireThat(resource.owner === run.state.runId && /^[0-9a-f]{64}$/.test(resource.id || ""), "CONTAINER_OWNER_UNPROVEN");
  const current = inspect(resource.id);
  requireThat(current.Id === resource.id && current.Image === resource.image
    && current.Config.Labels?.["jdy.a226.run"] === run.state.runId
    && JSON.stringify(current.Mounts) === JSON.stringify(resource.mounts)
    && JSON.stringify(current.HostConfig.PortBindings) === JSON.stringify(resource.ports)
    && current.HostConfig.NetworkMode === "bridge" && current.RestartCount === 0,
  "CONTAINER_IDENTITY_CHANGED");
  if (resource.startedAt) requireThat(current.State.StartedAt === resource.startedAt, "CONTAINER_RESTARTED");
  return current;
}
export async function startPostgres(run, checkCancellation = () => {}) {
  checkCancellation();
  const baseline = sharedPostgresRedisBaseline();
  run.state.sharedServices = baseline; run.save();
  const image = JSON.parse(docker(["image", "inspect", "docker.io/library/postgres:16"]))[0].Id;
  const resource = run.intent("container", "postgres", "one isolated PostgreSQL with tmpfs data, no new volume or network");
  resource.image = image;
  resource.status = "INTENT"; run.save();
  const password = randomBytes(24).toString("hex");
  const privateInput = run.fileResource("postgres.env", `POSTGRES_USER=a226\nPOSTGRES_DB=a226\nPOSTGRES_PASSWORD=${password}\n`, "ephemeral database credential; never retain");
  // An image ID forbids implicit pulls; tmpfs masks the image's declared data volume.
  const id = docker(["create", "--pull=never", "--label", `jdy.a226.run=${run.state.runId}`,
    "--env-file", run.path(privateInput), "--tmpfs", "/var/lib/postgresql/data:rw,nosuid,size=768m",
    "--publish", "127.0.0.1::5432", image]);
  requireThat(/^[0-9a-f]{64}$/.test(id), "CONTAINER_CREATE_UNKNOWN");
  resource.id = id;
  const created = inspect(id);
  resource.mounts = created.Mounts; resource.ports = created.HostConfig.PortBindings;
  resource.status = "CREATED"; run.save();
  requireThat(created.Mounts.length === 0 && Object.keys(created.HostConfig.Tmpfs || {}).join() === "/var/lib/postgresql/data", "UNEXPECTED_CONTAINER_MOUNT");
  assertContainer(run, resource);
  docker(["start", id]);
  const running = inspect(id);
  resource.startedAt = running.State.StartedAt; run.save();
  assertContainer(run, resource);
  const port = running.NetworkSettings.Ports["5432/tcp"];
  requireThat(port?.length === 1 && port[0].HostIp === "127.0.0.1" && /^\d+$/.test(port[0].HostPort), "UNSAFE_DATABASE_BINDING");
  for (let count = 0; count < 60; count++) {
    checkCancellation();
    try {
      docker(["exec", id, "pg_isready", "-U", "a226", "-d", "a226"]);
      return { resource, password, env: { JDY_DB_URL: `jdbc:postgresql://127.0.0.1:${port[0].HostPort}/a226`, JDY_DB_USERNAME: "a226", JDY_DB_PASSWORD: password } };
    } catch { await sleep(250); }
  }
  throw Object.assign(new Error("ISOLATED_DATABASE_TIMEOUT"), { code: "ISOLATED_DATABASE_TIMEOUT" });
}
export function closePostgres(run) {
  for (const r of run.state.resources.filter((x) => x.kind === "container" && x.status !== "RELEASED")) {
    try {
      requireThat(run.processesClosed(), "PROCESS_STILL_ACTIVE");
      requireThat(r.owner === run.state.runId && /^[0-9a-f]{64}$/.test(r.id || ""), "CONTAINER_OWNER_UNPROVEN");
      if (r.status === "REMOVE_INTENT" && absentAfterRemoveIntent(r.id)) {
        r.status = "RELEASED"; r.disposition = "ABSENT_AFTER_REMOVE_INTENT"; run.save(); continue;
      }
      let current = assertContainer(run, r);
      if (current.State.Running) docker(["stop", "--time", "-1", r.id]);
      current = assertContainer(run, r);
      requireThat(!current.State.Running && !current.State.Restarting, "CONTAINER_STILL_ACTIVE");
      // Persist operation intent before removal; recovery can distinguish a completed removal.
      r.status = "REMOVE_INTENT"; run.save();
      docker(["rm", r.id]);
      r.status = "RELEASED"; run.save();
    } catch (error) {
      // Unknown CLI outcomes are never retried by name or replaced with a fresh environment.
      run.state.recoveryErrors.push({ code: error.code || "CONTAINER_CLOSE_FAILED", resource: r.id || "CREATE_OUTCOME_UNKNOWN",
        ...(error.diagnostic ? { diagnostic: error.diagnostic } : {}) }); run.save();
    }
  }
  if (run.state.sharedServices) {
    try { assertSharedPostgresRedisBaseline(run.state.sharedServices); }
    catch (error) { run.state.recoveryErrors.push({ code: error.code || "SHARED_BASELINE_UNKNOWN" }); run.save(); }
  }
}

// The A227-03 owner has fixed service specifications and commands. The A226
// entry points above retain their original lifecycle and persisted format.
const ownedServiceSpecs = Object.freeze({
  postgres: Object.freeze({ reference: "docker.io/library/postgres:16", port: 5432,
    tmpfs: { "/var/lib/postgresql/data": "rw,nosuid,size=768m" }, command: ["postgres"],
    health: "pg_isready -U jdy -d jdy_erp" }),
  redis: Object.freeze({ reference: "docker.io/library/redis:7", port: 6379,
    tmpfs: { "/data": "rw,nosuid,size=64m" }, command: ["redis-server", "--save", "", "--appendonly", "no"],
    health: "redis-cli -n 0 ping" })
});
const ownedRoles = Object.keys(ownedServiceSpecs);
const containerId = (value) => typeof value === "string" && /^[0-9a-f]{64}$/.test(value) && value.length === 64;
const imageId = (value) => typeof value === "string" && /^sha256:[0-9a-f]{64}$/.test(value) && value.length === 71;
// Docker's formatted JSON sorts map keys; key order is not resource identity.
// Array order, field membership, scalar types and values remain significant.
const canonical = (value) => Array.isArray(value) ? value.map(canonical)
  : value !== null && typeof value === "object"
    ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])])) : value;
const equal = (a, b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
const ownedInspectFormat = '{"Id":{{json .Id}},"Name":{{json .Name}},"Created":{{json .Created}},"Image":{{json .Image}},"RestartCount":{{json .RestartCount}},"State":{{json .State}},"Mounts":{{json .Mounts}},"Config":{"Image":{{json .Config.Image}},"Labels":{{json .Config.Labels}},"Cmd":{{json .Config.Cmd}},"Entrypoint":{{json .Config.Entrypoint}},"User":{{json (or (index .Config "User") "")}},"Env":{{json .Config.Env}},"Healthcheck":{{json (index .Config "Healthcheck")}}},"HostConfig":{"Binds":{{json (index .HostConfig "Binds")}},"Tmpfs":{{json (index .HostConfig "Tmpfs")}},"PortBindings":{{json .HostConfig.PortBindings}},"NetworkMode":{{json .HostConfig.NetworkMode}},"Privileged":{{json (index .HostConfig "Privileged")}},"PidMode":{{json (or (index .HostConfig "PidMode") "")}},"AutoRemove":{{json (index .HostConfig "AutoRemove")}},"RestartPolicy":{{json .HostConfig.RestartPolicy}},"ReadonlyRootfs":{{json (index .HostConfig "ReadonlyRootfs")}},"CapAdd":{{json (index .HostConfig "CapAdd")}},"SecurityOpt":{{json (index .HostConfig "SecurityOpt")}}},"NetworkSettings":{"Ports":{{json .NetworkSettings.Ports}},"Networks":{{json .NetworkSettings.Networks}}}}';
const originalInspectFormat = '{"Id":{{json .Id}},"Name":{{json .Name}},"Created":{{json .Created}},"Image":{{json .Image}},"RestartCount":{{json .RestartCount}},"State":{{json .State}},"Mounts":{{json .Mounts}},"Config":{"Image":{{json .Config.Image}},"Labels":{{json (index .Config "Labels")}}},"HostConfig":{"PortBindings":{{json (index .HostConfig "PortBindings")}},"NetworkMode":{{json .HostConfig.NetworkMode}}},"NetworkSettings":{"Ports":{{json (index .NetworkSettings "Ports")}},"Networks":{{json (index .NetworkSettings "Networks")}}}}';
const ownedImageFormat = '{"Id":{{json .Id}},"Config":{"Env":{{json .Config.Env}},"Cmd":{{json .Config.Cmd}},"Entrypoint":{{json .Config.Entrypoint}},"User":{{json (or (index .Config "User") "")}}}}';

function ownedRun(run) {
  RunResources.prototype.assertRoot.call(run);
  requireThat(run.scope === "A227-03", "OWNED_SERVICE_SCOPE_REQUIRED");
}
function saveOwned(run) { RunResources.prototype.save.call(run); }
export function assertOwnedServiceCaller(run, recovery = false) {
  ownedRun(run);
  const current = processSnapshot().find((entry) => entry.pid === process.pid);
  if (!current || !equal(current, run.state.parent)) {
    requireThat(recovery, "OWNED_SERVICE_CALLER_MISMATCH");
    RunResources.prototype.assertOrphan.call(run);
    return;
  }
  requireThat(run.state.lease?.status === "CREATED", "OWNED_SERVICE_LEASE_INACTIVE");
  const file = path.join(taskRootFor("A227-03"), "active-run.json");
  const before = lstatSync(file), expected = run.state.lease.identity;
  requireThat(before.isFile() && !before.isSymbolicLink() && before.nlink === 1 && before.uid === process.getuid(), "OWNED_SERVICE_LEASE_CHANGED");
  const bytes = readFileSync(file), after = lstatSync(file);
  const observed = (s) => ({ device: s.dev, inode: s.ino, uid: s.uid, kind: "file", nlink: s.nlink,
    size: s.size, mtimeMs: s.mtimeMs, ctimeMs: s.ctimeMs, sha256: digest(bytes) });
  requireThat(equal(observed(before), expected) && equal(observed(after), expected), "OWNED_SERVICE_LEASE_CHANGED");
  const live = JSON.parse(bytes.toString("utf8"));
  requireThat(live.scope === "A227-03" && live.runId === run.state.runId && live.token === run.state.lease.token
    && equal(live.owner, run.state.parent) && equal(live.journalIdentity, run.state.lease.journalIdentity), "OWNED_SERVICE_LEASE_CHANGED");
}
function exactNoSuch(error, target) {
  const message = String(error.stderr || "").trim().toLowerCase();
  return error.status === 1 && (message === `error: no such object: ${target}`
    || message === `error response from daemon: no such container: ${target}`);
}
function ownedCli(args, absentTarget = null) {
  try {
    return execFileSync(regressionDockerExecutable, ["--host", regressionDockerHostArgument, ...args], {
      encoding: "utf8", timeout: 20000, maxBuffer: 4 * 1024 * 1024,
      env: { HOME: homedir(), PATH: "/usr/bin:/bin:/usr/sbin:/sbin", LANG: "C", LC_ALL: "C" },
      stdio: ["ignore", "pipe", "pipe"]
    }).trim();
  } catch (error) {
    if (absentTarget && exactNoSuch(error, absentTarget)) return null;
    throw Object.assign(new Error("OWNED_SERVICE_DOCKER_COMMAND_FAILED"), {
      code: "OWNED_SERVICE_DOCKER_COMMAND_FAILED", operation: args[0],
      ...(Number.isInteger(error.status) ? { exitCode: error.status } : {})
    });
  }
}
function parseOwnedJson(raw) {
  try { return JSON.parse(raw); }
  catch { throw Object.assign(new Error("OWNED_SERVICE_INSPECTION_UNKNOWN"), { code: "OWNED_SERVICE_INSPECTION_UNKNOWN" }); }
}
function endpointProof(expected = null) {
  try { return assertCanonicalRegressionDockerEndpointSync(expected); }
  catch { throw Object.assign(new Error("OWNED_SERVICE_ENDPOINT_CHANGED"), { code: "OWNED_SERVICE_ENDPOINT_CHANGED" }); }
}
function captureOwnedDocker() {
  const endpoint = endpointProof();
  const daemonId = parseOwnedJson(ownedCli(["info", "--format", "{{json .ID}}"]));
  requireThat(typeof daemonId === "string" && daemonId.length === 36
    && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(daemonId), "OWNED_SERVICE_DAEMON_CHANGED");
  endpointProof(endpoint);
  return { endpoint, daemonId };
}
function runtimeState(run) {
  ownedRun(run);
  const state = run.state.ownedRuntimeServices;
  requireThat(state?.version === 1 && state.scope === "A227-03" && state.runId === run.state.runId,
    "OWNED_SERVICE_RUNTIME_UNREGISTERED");
  return state;
}
function assertOwnedDocker(run) {
  const state = runtimeState(run);
  endpointProof(state.docker.endpoint);
  requireThat(parseOwnedJson(ownedCli(["info", "--format", "{{json .ID}}"])) === state.docker.daemonId,
    "OWNED_SERVICE_DAEMON_CHANGED");
  endpointProof(state.docker.endpoint);
}
function ownedMutation(run, args, recovery = false) {
  assertOwnedServiceCaller(run, recovery);
  assertOwnedDocker(run);
  return ownedCli(args);
}
function inspectOwned(target, allowAbsent = false, original = false) {
  const raw = ownedCli(["inspect", "--format", original ? originalInspectFormat : ownedInspectFormat, target], allowAbsent ? target : null);
  return raw === null ? null : parseOwnedJson(raw);
}
function originalServiceSnapshot(name) {
  const item = inspectOwned(name, true, true);
  if (!item) return { name, absent: true };
  requireThat(item.Name === `/${name}` && containerId(item.Id) && imageId(item.Image)
    && ["running", "exited", "created"].includes(item.State?.Status)
    && item.State.Running === (item.State.Status === "running")
    && !item.State.Paused && !item.State.Restarting && !item.State.Dead, "OWNED_SERVICE_BASELINE_UNKNOWN");
  return { name, id: item.Id, created: item.Created, image: item.Image,
    status: item.State.Status, startedAt: item.State.StartedAt, finishedAt: item.State.FinishedAt,
    running: item.State.Running, restartCount: item.RestartCount, mounts: item.Mounts,
    ports: item.HostConfig.PortBindings, networkMode: item.HostConfig.NetworkMode,
    runtimePorts: item.NetworkSettings?.Ports, networks: item.NetworkSettings?.Networks,
    labels: item.Config.Labels, configImage: item.Config.Image };
}
function assertOriginalServices(run) {
  const state = runtimeState(run);
  requireThat(Array.isArray(state.sharedServices) && state.sharedServices.length === 2, "OWNED_SERVICE_BASELINE_UNKNOWN");
  requireThat(equal(state.sharedServices, ["jdy-erp-postgres", "jdy-erp-redis"].map(originalServiceSnapshot)),
    "OWNED_SERVICE_BASELINE_CHANGED");
}
function environmentDigest(values) {
  requireThat(Array.isArray(values) && values.every((value) => typeof value === "string"), "OWNED_SERVICE_ENVIRONMENT_UNKNOWN");
  return digest(JSON.stringify([...values].sort()));
}
function serviceLabels(run, role) {
  return { "jdy.regression.scope": "A227-03", "jdy.regression.run": run.state.runId, "jdy.regression.role": role };
}
function registeredService(run, resource) {
  runtimeState(run);
  requireThat(run.state.resources.includes(resource) && resource.kind === "container" && resource.scope === "A227-03"
    && resource.owner === run.state.runId && ownedRoles.includes(resource.role)
    && resource.relative === `runtime-${resource.role}` && resource.name === `jdy-a22703-${run.state.runId}-${resource.role}`
    && resource.imageReference === ownedServiceSpecs[resource.role].reference && imageId(resource.image)
    && containerId(resource.id), "CONTAINER_OWNER_UNPROVEN");
  requireThat(run.state.resources.filter((entry) => entry.kind === "container" && entry.role === resource.role).length === 1,
    "CONTAINER_OWNER_UNPROVEN");
}
function safeContainerShape(run, resource, item) {
  registeredService(run, resource);
  requireThat(item && typeof item === "object" && !Array.isArray(item), "CONTAINER_IDENTITY_CHANGED");
  const spec = ownedServiceSpecs[resource.role], host = item.HostConfig, config = item.Config;
  requireThat(item.Id === resource.id && item.Name === `/${resource.name}` && typeof item.Created === "string" && item.Created.length > 0
    && item.Image === resource.image && config?.Image === resource.image
    && equal(config.Labels, serviceLabels(run, resource.role)) && equal(config.Cmd, spec.command)
    && equal(config.Entrypoint, ["docker-entrypoint.sh"]) && config.User === ""
    && environmentDigest(config.Env) === resource.environmentSha256
    && equal(config.Healthcheck?.Test, ["CMD-SHELL", spec.health])
    && config.Healthcheck.Interval === 1_000_000_000 && config.Healthcheck.Timeout === 3_000_000_000
    && config.Healthcheck.Retries === 30
    && host && Array.isArray(item.Mounts) && item.Mounts.length === 0
    && (host.Binds === null || equal(host.Binds, [])) && equal(host.Tmpfs, spec.tmpfs)
    && equal(host.PortBindings, { [`${spec.port}/tcp`]: [{ HostIp: "127.0.0.1", HostPort: "" }] })
    && host.NetworkMode === "bridge" && !host.Privileged && host.PidMode === "" && !host.AutoRemove
    && !host.ReadonlyRootfs && (host.CapAdd === null || equal(host.CapAdd, []))
    && (host.SecurityOpt === null || equal(host.SecurityOpt, []))
    && equal(host.RestartPolicy, { Name: "no", MaximumRetryCount: 0 })
    && item.RestartCount === 0 && equal(Object.keys(item.NetworkSettings?.Networks || {}), ["bridge"]),
  "CONTAINER_IDENTITY_CHANGED");
  requireThat(["created", "running", "exited"].includes(item.State?.Status)
    && item.State.Running === (item.State.Status === "running")
    && !item.State.Paused && !item.State.Restarting && !item.State.Dead, "CONTAINER_STATE_UNKNOWN");
  if (resource.startedAt) requireThat(item.State.StartedAt === resource.startedAt, "CONTAINER_RESTARTED");
  else requireThat(item.State.Status === "created" || ["START", "START_INSPECT"].includes(resource.pending), "CONTAINER_START_UNPROVEN");
  return { id: item.Id, name: item.Name, created: item.Created, image: item.Image,
    config: { image: config.Image, labels: config.Labels, command: config.Cmd, entrypoint: config.Entrypoint,
      user: config.User, environmentSha256: resource.environmentSha256, healthcheck: config.Healthcheck },
    host, mounts: item.Mounts };
}
function observedServicePort(run, resource, item) {
  const binding = item.NetworkSettings?.Ports, expectedKey = `${ownedServiceSpecs[resource.role].port}/tcp`;
  requireThat(binding && equal(Object.keys(binding), [expectedKey]) && binding[expectedKey]?.length === 1
    && binding[expectedKey][0].HostIp === "127.0.0.1" && /^[0-9]+$/.test(binding[expectedKey][0].HostPort), "UNSAFE_DATABASE_BINDING");
  const port = Number(binding[expectedKey][0].HostPort);
  requireThat(typeof binding[expectedKey][0].HostPort === "string" && String(port) === binding[expectedKey][0].HostPort
    && Number.isInteger(port) && port >= 1024 && port <= 65535 && ![5432, 6379, 8080, 5173].includes(port)
    && !run.state.resources.some((entry) => entry !== resource && entry.kind === "container" && entry.port === port)
    && (resource.port === undefined || resource.port === port), "UNSAFE_DATABASE_BINDING");
  return port;
}
function verifyServiceContainer(run, resource, capture = false) {
  registeredService(run, resource);
  const item = inspectOwned(resource.id);
  const shape = safeContainerShape(run, resource, item);
  if (!resource.createdSnapshot) {
    requireThat(capture && resource.pending === "CREATE_INSPECT" && item.State.Status === "created", "CONTAINER_IDENTITY_UNPROVEN");
    resource.createdSnapshot = shape; resource.pending = null; saveOwned(run);
  } else requireThat(equal(shape, resource.createdSnapshot), "CONTAINER_IDENTITY_CHANGED");
  if (item.State.Running) observedServicePort(run, resource, item);
  return item;
}

export async function startOwnedRuntimeServices(run, checkCancellation = () => {}) {
  assertOwnedServiceCaller(run);
  requireThat(!run.state.ownedRuntimeServices && !run.state.resources.some((entry) => entry.kind === "container"), "OWNED_SERVICES_ALREADY_REGISTERED");
  checkCancellation();
  const dockerIdentity = captureOwnedDocker();
  const sharedServices = ["jdy-erp-postgres", "jdy-erp-redis"].map(originalServiceSnapshot);
  run.state.ownedRuntimeServices = { version: 1, scope: "A227-03", runId: run.state.runId,
    docker: dockerIdentity, sharedServices, phase: "PREPARING" };
  saveOwned(run);
  const images = {};
  for (const role of ownedRoles) {
    checkCancellation(); assertOwnedDocker(run);
    const image = parseOwnedJson(ownedCli(["image", "inspect", "--format", ownedImageFormat, ownedServiceSpecs[role].reference]));
    requireThat(imageId(image.Id) && equal(image.Config?.Entrypoint, ["docker-entrypoint.sh"])
      && image.Config.User === "" && equal(image.Config.Cmd, [role === "postgres" ? "postgres" : "redis-server"]), "OWNED_SERVICE_IMAGE_UNPROVEN");
    environmentDigest(image.Config.Env); images[role] = image;
  }
  const password = randomBytes(24).toString("hex");
  const privateInput = RunResources.prototype.fileResource.call(run, "runtime-postgres.env",
    `POSTGRES_USER=jdy\nPOSTGRES_DB=jdy_erp\nPOSTGRES_PASSWORD=${password}\n`, "ephemeral A227-03 database credential; never retain");
  for (const role of ownedRoles) {
    checkCancellation();
    const spec = ownedServiceSpecs[role];
    const resource = RunResources.prototype.intent.call(run, "container", `runtime-${role}`, "A227-03 owned service with tmpfs and dynamic loopback port");
    const environment = role === "postgres" ? [...images[role].Config.Env.filter((value) => !/^POSTGRES_(USER|DB|PASSWORD)=/.test(value)),
      "POSTGRES_USER=jdy", "POSTGRES_DB=jdy_erp", `POSTGRES_PASSWORD=${password}`] : images[role].Config.Env;
    Object.assign(resource, { role, name: `jdy-a22703-${run.state.runId}-${role}`, imageReference: spec.reference,
      image: images[role].Id, environmentSha256: environmentDigest(environment), pending: "CREATE" }); saveOwned(run);
    const args = ["create", "--pull=never", "--name", resource.name,
      ...Object.entries(serviceLabels(run, role)).flatMap(([key, value]) => ["--label", `${key}=${value}`]),
      "--network", "bridge", "--restart=no", "--tmpfs", `${Object.keys(spec.tmpfs)[0]}:${Object.values(spec.tmpfs)[0]}`,
      "--publish", `127.0.0.1::${spec.port}`, "--health-cmd", spec.health,
      "--health-interval", "1s", "--health-timeout", "3s", "--health-retries", "30",
      ...(role === "postgres" ? ["--env-file", RunResources.prototype.path.call(run, privateInput)] : []),
      resource.image, ...(role === "redis" ? spec.command : [])];
    const id = ownedMutation(run, args);
    requireThat(containerId(id), "CONTAINER_CREATE_UNKNOWN");
    resource.id = id; resource.status = "CREATED"; resource.pending = "CREATE_INSPECT"; saveOwned(run);
    verifyServiceContainer(run, resource, true);
    checkCancellation(); resource.pending = "START"; saveOwned(run);
    ownedMutation(run, ["start", id]);
    resource.pending = "START_INSPECT"; saveOwned(run);
    const started = verifyServiceContainer(run, resource);
    requireThat(started.State.Running && typeof started.State.StartedAt === "string" && started.State.StartedAt.length > 0, "CONTAINER_STATE_UNKNOWN");
    resource.startedAt = started.State.StartedAt; resource.port = observedServicePort(run, resource, started);
    resource.pending = null; saveOwned(run);
    let ready = false;
    for (let attempt = 0; attempt < 120; attempt++) {
      checkCancellation();
      const current = verifyServiceContainer(run, resource);
      requireThat(current.State.Running && current.State.Health?.Status !== "unhealthy", "OWNED_SERVICE_READINESS_FAILED");
      if (current.State.Health?.Status === "healthy") { ready = true; break; }
      await sleep(250);
    }
    requireThat(ready, "OWNED_SERVICE_READINESS_TIMEOUT");
  }
  checkCancellation();
  run.state.ownedRuntimeServices.phase = "READY"; saveOwned(run);
  const targets = verifyOwnedRuntimeServices(run);
  return { ...targets, env: { JDY_DB_URL: `jdbc:postgresql://127.0.0.1:${targets.postgres.port}/jdy_erp`,
    JDY_DB_USERNAME: "jdy", JDY_DB_PASSWORD: password, JDY_REDIS_HOST: "127.0.0.1", JDY_REDIS_PORT: String(targets.redis.port) } };
}

export function verifyOwnedRuntimeServices(run) {
  const state = runtimeState(run);
  requireThat(state.phase === "READY", "OWNED_SERVICE_RUNTIME_NOT_READY");
  assertOwnedDocker(run); assertOriginalServices(run);
  const resources = run.state.resources.filter((entry) => entry.kind === "container");
  requireThat(resources.length === 2, "OWNED_SERVICE_SET_INCOMPLETE");
  const result = {};
  for (const role of ownedRoles) {
    const resource = resources.find((entry) => entry.role === role);
    requireThat(resource && resource.status === "CREATED" && resource.pending === null, "OWNED_SERVICE_RUNTIME_NOT_READY");
    const current = verifyServiceContainer(run, resource);
    requireThat(current.State.Running && current.State.Health?.Status === "healthy", "OWNED_SERVICE_READINESS_FAILED");
    result[role] = { resource, port: observedServicePort(run, resource, current) };
  }
  return result;
}

export function closeOwnedRuntimeServices(run) {
  ownedRun(run);
  if (!run.state.ownedRuntimeServices) {
    requireThat(!run.state.resources.some((entry) => entry.kind === "container"), "OWNED_SERVICE_RUNTIME_UNREGISTERED");
    return { phase: "NOT_STARTED" };
  }
  runtimeState(run);
  assertOwnedServiceCaller(run, true);
  const resources = run.state.resources.filter((entry) => entry.kind === "container");
  const recoveryFailure = (error, resource = null) => {
    run.state.recoveryErrors.push({ code: typeof error.code === "string" ? error.code : "OWNED_SERVICE_CLOSE_FAILED",
      ...(resource ? { resource: containerId(resource.id) ? resource.id : "CREATE_OUTCOME_UNKNOWN" } : {}) });
    try { saveOwned(run); }
    catch (receiptError) {
      // A failed receipt must not prevent another independently proven resource
      // from receiving its own close attempt. Its pre-mutation save still applies.
      run.state.recoveryErrors.push({ code: "OWNED_SERVICE_RECEIPT_FAILED",
        cause: typeof receiptError.code === "string" ? receiptError.code : "SAVE_FAILED",
        ...(resource ? { resource: containerId(resource.id) ? resource.id : "CREATE_OUTCOME_UNKNOWN" } : {}) });
    }
  };
  for (const resource of resources) {
    try {
      assertOwnedServiceCaller(run, true); assertOwnedDocker(run);
      requireThat(RunResources.prototype.processesClosed.call(run), "PROCESS_STILL_ACTIVE");
      registeredService(run, resource);
      if (["REMOVE_INTENT", "RELEASED"].includes(resource.status) && inspectOwned(resource.id, true) === null) {
        resource.status = "RELEASED"; resource.disposition = "ABSENT_AFTER_REMOVE_INTENT"; resource.pending = null; saveOwned(run); continue;
      }
      requireThat(resource.status !== "RELEASED", "CONTAINER_REAPPEARED");
      let current = verifyServiceContainer(run, resource, true);
      if (current.State.Running) {
        resource.startedAt ??= current.State.StartedAt;
        resource.port ??= observedServicePort(run, resource, current);
        resource.pending = "STOP"; saveOwned(run);
        ownedMutation(run, ["stop", "--time", "-1", resource.id], true);
        current = verifyServiceContainer(run, resource);
      }
      requireThat(!current.State.Running && !current.State.Restarting, "CONTAINER_STILL_ACTIVE");
      resource.status = "REMOVE_INTENT"; resource.pending = "REMOVE"; saveOwned(run);
      ownedMutation(run, ["rm", resource.id], true);
      requireThat(inspectOwned(resource.id, true) === null, "CONTAINER_REMOVAL_OUTCOME_UNKNOWN");
      resource.status = "RELEASED"; resource.pending = null; resource.disposition = "ABSENT_AFTER_REMOVE_INTENT"; saveOwned(run);
    } catch (error) {
      recoveryFailure(error, resource);
    }
  }
  try { assertOwnedDocker(run); assertOriginalServices(run); }
  catch (error) {
    recoveryFailure(error);
  }
  const closed = resources.every((resource) => resource.status === "RELEASED");
  run.state.ownedRuntimeServices.phase = closed && run.state.recoveryErrors.length === 0 ? "CLOSED" : "CLEANUP_PENDING";
  try { saveOwned(run); }
  catch {
    run.state.ownedRuntimeServices.phase = "CLEANUP_PENDING";
    throw Object.assign(new Error("OWNED_SERVICE_RECEIPT_FAILED"), { code: "OWNED_SERVICE_RECEIPT_FAILED" });
  }
  return { phase: run.state.ownedRuntimeServices.phase };
}

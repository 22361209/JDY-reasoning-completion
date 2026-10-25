import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { requireThat } from "./layered-regression-resources.mjs";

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

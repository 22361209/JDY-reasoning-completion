import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const root = new URL("../../", import.meta.url);
const read = (path) => readFile(new URL(path, root), "utf8");

const [compose, localConfig, frontendDockerfile, backendDockerfile, backendEntrypoint, pom, up, down, localUp, identity] = await Promise.all([
  read("infra/docker-compose.yml"),
  read("backend/src/main/resources/application-local.yml"),
  read("frontend/Dockerfile"),
  read("backend/Dockerfile"),
  read("backend/container-dev.sh"),
  read("backend/pom.xml"),
  read("scripts/dev-container-up.sh"),
  read("scripts/dev-container-down.sh"),
  read("scripts/dev-up.sh"),
  read("scripts/dev-process-identity.sh")
]);

test("Compose exposes only the four development services and their health checks", () => {
  for (const service of ["postgres:", "redis:", "backend:", "frontend:"]) assert(compose.includes(`  ${service}`));
  assert.equal((compose.match(/healthcheck:/g) ?? []).length, 4);
  assert(compose.includes("condition: service_healthy"));
  assert(!compose.includes("kubernetes", "production deploy is out of scope"));
});

test("only the container backend listens on all interfaces and host ports stay local", () => {
  const backend = compose.match(/^  backend:\n(?:^    .*\n)+/m)?.[0] ?? "";
  const environment = backend.match(/^    environment:\n(?:^      .*\n)+/m)?.[0] ?? "";
  assert.match(environment, /^      SERVER_ADDRESS: "0\.0\.0\.0"$/m);
  assert.match(localConfig, /^server:\n  address: 127\.0\.0\.1$/m);

  const ports = [...compose.matchAll(/^    ports:\n((?:^      .*\n)+)/gm)];
  assert.deepEqual(ports.map(([, entries]) => entries.trim()).sort(),
    [5173, 5432, 6379, 8080].map((port) => `- "127.0.0.1:${port}:${port}"`));
});

test("container development preserves source mounts and dependency caches", () => {
  assert(compose.includes("../frontend/src:/app/src:ro"));
  assert(compose.includes("../backend/src:/workspace/src:ro"));
  assert.equal(compose.match(/profiles: \["apps"\]/g)?.length, 2);
  assert.equal(compose.match(/: \$\{BLD_DB_PASSWORD:-\$\{JDY_DB_PASSWORD:\?/g)?.length, 2);
  for (const key of ["BLD_INIT_DB_PASSWORD", "BLD_MAINTENANCE_DB_PASSWORD", "BLD_TENANT_CREDENTIAL_KEY"])
    assert(compose.includes(key + ":-${" + key.replace("BLD_", "JDY_") + ":?"));
  assert(compose.includes("BLD_DB_USERNAME: erp_platform_runtime"));
  assert(compose.includes("BLD_MAINTENANCE_DB_USERNAME: erp_maintenance"));
  assert(compose.includes("postgres:5432/erp_platform"));
  for (const script of [up, down, backendEntrypoint]) assert(script.includes("Set BLD_DB_PASSWORD"));
  assert(frontendDockerfile.includes("--mount=type=cache,target=/root/.npm npm ci"));
  assert(backendDockerfile.includes("--mount=type=cache,target=/root/.m2"));
  assert(backendDockerfile.includes("-DskipTests test-compile"));
  assert(backendDockerfile.includes("cp -a /root/.m2/repository /root/.m2/wrapper /opt/bld-maven"));
  assert(backendEntrypoint.includes("cp -an /opt/bld-maven/. /root/.m2/"));
});

test("backend hot reload is scoped to the container profile", () => {
  assert(pom.includes("<id>container-dev</id>"));
  assert(pom.includes("<artifactId>spring-boot-devtools</artifactId>"));
  assert(!pom.includes("plexus-compiler-eclipse"));
  assert(backendEntrypoint.includes("./mvnw -Pcontainer-dev spring-boot:run"));
  assert(backendEntrypoint.includes("find src/main -type f -newer"));
  assert(backendEntrypoint.includes("./mvnw -q -Pcontainer-dev compile"));
  assert(backendDockerfile.includes('CMD ["./container-dev.sh"]'));
  assert(backendDockerfile.startsWith("FROM eclipse-temurin:21-jdk-noble\n"));
  assert(backendDockerfile.includes("postgresql-client-16"));
  assert(frontendDockerfile.startsWith("FROM node:22-bookworm-slim\n"));
});

test("container startup injects build identity and cleanup preserves volumes", () => {
  assert(up.includes("bld_backend_build_fingerprint"));
  assert(up.includes("export BLD_DEV_BUILD_FINGERPRINT="));
  assert(up.includes("up --build -d postgres redis backend frontend"));
  assert(up.includes("testInventoryAdjustmentApi"));
  assert(down.includes("docker compose -f \"$COMPOSE_FILE\" --profile apps down\n"));
  assert(!down.includes("--volumes"));
});

test("local fallback only starts infrastructure through Compose", () => {
  assert(localUp.includes("docker compose -f \"$ROOT_DIR/infra/docker-compose.yml\" up -d postgres redis"));
  assert(localUp.includes("refusing to reuse it"));
  assert(identity.includes("backend/Dockerfile"));
  assert(identity.includes("backend/container-dev.sh"));
});

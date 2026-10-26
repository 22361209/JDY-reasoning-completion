import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, openSync, readFileSync, readSync } from "node:fs";
import path from "node:path";
import { parseRegressionScriptSelection, selectRegressionScripts } from "./regression-script-selection.mjs";

export const preparationMatrixPath = "docs/plans/assets/A224-full-preparation-20261010/matrix-172.json";
export const preparationMatrixSha256 = "b9c5242d122cab07fa8b58a05b958e2fdde18e499100f8868879895ec7024471";
const executionFlags = new Set(["--continue", "--continue-on-failure", "--list", "--help", "-h"]);
const protectedPorts = new Set([5432, 6379, 8080, 5173, 25432]);
const protectedContainers = new Set(["jdy-erp-postgres", "jdy-erp-redis"]);
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
function reject(code) {
  const error = new Error(code);
  error.code = code;
  throw error;
}
function expect(value, code) { if (!value) reject(code); }
// The historical matrix remains immutable. Only exact reviewed additive
// manifests are compatible; every legacy field and all source guards still apply.
export function assertPreparationManifestCompatibility(bytes, expectedDigest) {
  if (sha(bytes) === expectedDigest) return;
  expect(expectedDigest === "d1b5c8d4886bef6a6d9a91d3bc9ad9e51913e09bd6541a4cdeb86a86e43f3395"
    && [
      "4354b007c232bfc98dad5f28bc09bf8da4e4311e1f10560502030b386c3dbe04", // A226 exact additive layers
      "a96f43be8f2cfec4ddd7707f3b907d1e503be710c22917c086cd3645919f1de8", // A227-02 adds only db:a86
      "48cc1b1f2f51b9ff68fe7395a83238ea75d4a60d984dd14bf70a831471c4528d", // A227-04 expands only fast to 28 existing JUnit classes
      "dabc350196d906ecb87cefa8dcafb501b93a5a86059b96e94e5eccd9598c0632", // A227-04 adds 11 reviewed rule classes to fast
      "a8f326f3ce06bd43b262f1a5d82ace51695b1c7bdb1ccf69f0f1c886d70b32e2", // A227-04 adds the reviewed transactional DB batch
    ].includes(sha(bytes)), "PREPARATION_MANIFEST_DIGEST_CHANGED");
  const projected = JSON.parse(bytes.toString("utf8"));
  delete projected.layers;
  expect(projected.exemptions.at(-1)?.script === "scripts/run-layered-regression.mjs", "PREPARATION_MANIFEST_DIGEST_CHANGED");
  projected.exemptions.pop();
  expect(sha(JSON.stringify(projected, null, 2) + "\n") === expectedDigest, "PREPARATION_MANIFEST_DIGEST_CHANGED");
}

// A143's shared-navigation assertions were independently accepted on 2026-10-14
// (569 static checks; no dynamic coverage), then committed by fc391fb0. The
// immutable inventory remains tied to its OLD source/line references. This exact
// compatibility admits no other edit and grants no runtime execution authority.
export function preparationSourceBinding(entry, bytes) {
  const sourceSha256 = sha(bytes);
  const exact = sourceSha256 === entry.sourceSha256;
  const a105Ui = entry.ordinal === 93 && entry.script === "scripts/a105-bill-lifecycle-regression.mjs"
    && entry.sourceSha256 === "eb8297fc2c295a0ea35ea7113870467031bc5934840ae75fc53593a00dec80fc"
    && sourceSha256 === "078cf47145a78fad48d56910f38a9874300e5cc230383a8254e801158c899b34";
  const a86Owned = entry.ordinal === 71 && entry.script === "scripts/a86-other-stock-in-regression.mjs"
    && entry.sourceSha256 === "9dfd6abc3a5683844ca7f3131e9f5d827e5d07ffc08ffc92456c49398175a84e"
    && sourceSha256 === "09f355f1e42a76087c8018e50301711e6c8c41cd9340a936a5f192608f9e8f1f";
  expect(exact || a105Ui || a86Owned || (entry.ordinal === 123
    && entry.script === "scripts/a143-master-data-import-regression.mjs"
    && entry.sourceSha256 === "7af10386687985f9b285d783fb1fb7092f18b2380bfd92bc864c2f650db9d668"
    && sourceSha256 === "4203faf956547a58f67eb4482f23fd64963883a5c07a8bb36917beee947faae0"),
  "PREPARATION_SOURCE_DIGEST_CHANGED");
  return { sourceSha256, inventorySourceSha256: entry.sourceSha256,
    compatibility: exact ? null : a105Ui ? { id: "A226_A105_OWNED_UI_20261024",
      adaptedFrom: "A224_A105_SIMPLE_PATH_R5_CODEX_UI",
      change: "EXACT_ONE_IMPORT_ALIAS_ONLY_BUSINESS_ASSERTIONS_UNCHANGED",
      executionRequires: "OWNED_SMOKE_RUNTIME_AND_SCOPED_CREDENTIAL_CAPABILITY",
      inventoryReferences: "HISTORICAL_SOURCE_LINES_NOT_CURRENT_LOCATIONS" } : a86Owned ? { id: "A227_A86_OWNED_TARGETS_20261026",
      change: "EXACT_OWNED_TARGETS_BATCHED_READ_ONLY_SQL_AND_PRIVATE_REPORT_BUSINESS_ASSERTIONS_PRESERVED",
      executionRequires: "OWNED_A86_RUNTIME_AND_SCOPED_CREDENTIAL_CAPABILITY",
      inventoryReferences: "HISTORICAL_SOURCE_LINES_NOT_CURRENT_LOCATIONS" } : { id: "A143_SHARED_NAVIGATION_ASSERTIONS_20261014",
      acceptedCommit: "fc391fb0a47e9c2bf6897230c6b2442c1b0dbd5a",
      historicalStaticResultSha256: "f6cca9b35a30ee7db1eb192666e54dbeb2b7207f6a9a3456769550e23210a74c",
      inventoryReferences: "HISTORICAL_SOURCE_LINES_NOT_CURRENT_LOCATIONS" } };
}
function readPublicJson(file) {
  let descriptor;
  try { descriptor = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); }
  catch { reject("PREPARATION_FILE_UNREADABLE"); }
  try {
    const before = fstatSync(descriptor);
    expect(before.isFile(), "PREPARATION_FILE_NOT_REGULAR");
    expect(before.size <= 8 * 1024 * 1024, "PREPARATION_JSON_TOO_LARGE");
    const buffer = Buffer.alloc(before.size + 1);
    let length = 0;
    while (length < buffer.length) {
      const count = readSync(descriptor, buffer, length, buffer.length - length, length);
      if (count === 0) break;
      length += count;
    }
    const after = fstatSync(descriptor);
    expect(length === before.size && after.size === before.size
      && after.mtimeMs === before.mtimeMs && after.ctimeMs === before.ctimeMs,
      "PREPARATION_FILE_CHANGED");
    const bytes = buffer.subarray(0, length);
    try { return { value: JSON.parse(bytes.toString("utf8")), bytes }; }
    catch { reject("PREPARATION_JSON_INVALID"); }
  } finally { closeSync(descriptor); }
}

// This parser does not import execution helpers, open a target or create a lock.
export function parseFullPreparationArguments(rawArgs) {
  let prepareOnly = false;
  let ownedSmoke = false;
  let ownedA86 = false;
  let ownedA86Boundary = null;
  let targetProposalFile = null;
  const remainingArgs = [];
  for (let i = 0; i < rawArgs.length; i += 1) {
    const arg = rawArgs[i];
    if (arg === "--owned-a86-boundary") {
      expect(ownedA86Boundary === null, "PREPARATION_DUPLICATE_FLAG");
      const boundary = rawArgs[++i];
      expect(["before-start-cancel", "reject-child-binding"].includes(boundary), "OWNED_A86_BOUNDARY_INVALID");
      ownedA86Boundary = boundary;
    } else if (arg === "--owned-a86") {
      expect(!ownedA86, "PREPARATION_DUPLICATE_FLAG");
      ownedA86 = true;
    } else if (arg === "--owned-smoke") {
      expect(!ownedSmoke, "PREPARATION_DUPLICATE_FLAG");
      ownedSmoke = true;
    } else if (arg === "--prepare-only") {
      expect(!prepareOnly, "PREPARATION_DUPLICATE_FLAG");
      prepareOnly = true;
    } else if (arg === "--target") {
      expect(targetProposalFile === null, "PREPARATION_DUPLICATE_TARGET");
      const file = rawArgs[++i];
      expect(file && !file.startsWith("-"), "PREPARATION_TARGET_FILE_REQUIRED");
      targetProposalFile = file;
    } else if (arg === "--only") {
      const script = rawArgs[++i];
      expect(script && /^scripts\/[a-zA-Z0-9_/-]+\.mjs$/.test(script), "PREPARATION_SCRIPT_REQUIRED");
      remainingArgs.push(arg, script);
    } else {
      expect(!arg.startsWith("-") || executionFlags.has(arg), "PREPARATION_UNKNOWN_FLAG");
      remainingArgs.push(arg);
    }
  }
  const { onlyScripts, remainingArgs: tierArgs } = parseRegressionScriptSelection(remainingArgs);
  const positional = tierArgs.filter((arg) => !arg.startsWith("-"));
  expect(positional.length <= 1, "PREPARATION_MULTIPLE_TIERS");
  const requestedTier = positional[0] ?? "smoke";
  const tier = requestedTier.endsWith(":continue") ? requestedTier.slice(0, -9) : requestedTier;
  expect(tier === "smoke" || tier === "full" || /^area:[a-z0-9_-]+$/.test(tier), "PREPARATION_UNKNOWN_TIER");
  if (ownedA86) expect(!ownedSmoke && !targetProposalFile && requestedTier === "area:inventory"
    && onlyScripts.length === 1 && onlyScripts[0] === "scripts/a86-other-stock-in-regression.mjs"
    && !tierArgs.some(arg => arg === "--continue" || arg === "--continue-on-failure"), "OWNED_A86_ONLY");
  if (ownedA86Boundary !== null) expect(ownedA86 && !prepareOnly
    && !tierArgs.some(arg => executionFlags.has(arg)), "OWNED_A86_BOUNDARY_EXECUTION_ONLY");
  return { prepareOnly, ownedSmoke, ownedA86, ownedA86Boundary, targetProposalFile, remainingArgs, onlyScripts, requestedTier, tier,
    readOnlyListing: tierArgs.some((arg) => ["--help", "-h", "--list"].includes(arg)) };
}

export function loadFullPreparationMatrix(rootDir) {
  const manifestFile = path.join(rootDir, "config/regression-manifest.json");
  const { value: manifest, bytes } = readPublicJson(manifestFile);
  const { value: matrix, bytes: matrixBytes } = readPublicJson(path.join(rootDir, preparationMatrixPath));
  expect(sha(matrixBytes) === preparationMatrixSha256, "PREPARATION_MATRIX_DIGEST_CHANGED");
  expect(matrix.schemaVersion === 1 && matrix.preparationOnly === true && matrix.fullExecutionAllowed === false,
    "PREPARATION_MATRIX_NOT_OFFLINE");
  expect(Array.isArray(manifest.full) && manifest.full.length === 172 && new Set(manifest.full).size === 172,
    "PREPARATION_MANIFEST_CHANGED");
  assertPreparationManifestCompatibility(bytes, matrix.manifestSha256);
  expect(Array.isArray(matrix.entries) && matrix.entries.length === manifest.full.length,
    "PREPARATION_MATRIX_INCOMPLETE");
  const sourceBindings = {};
  for (let i = 0; i < manifest.full.length; i += 1) {
    const entry = matrix.entries[i];
    const script = manifest.full[i];
    expect(/^scripts\/[a-zA-Z0-9_/-]+\.mjs$/.test(script) && !script.includes(".."), "PREPARATION_SCRIPT_PATH_INVALID");
    expect(entry.script === script && typeof entry.manualStopRequired === "boolean" && entry.resources,
      "PREPARATION_MATRIX_ORDER_OR_CLASSIFICATION_CHANGED");
    sourceBindings[script] = preparationSourceBinding(entry, readFileSync(path.join(rootDir, script)));
  }
  const adapter = matrix.manualPageAdapter;
  expect(adapter?.leafImplemented === true && adapter.originalScriptsIntegrated === 0
    && adapter.realBrowserVerified === false && adapter.runtimeAuthorizationProvenByAdapter === false,
    "PREPARATION_MANUAL_ADAPTER_SCOPE_CHANGED");
  expect(adapter.modulePath === "scripts/helpers/regression-manual-password-step.mjs"
    && adapter.mappingPath === "docs/plans/assets/A224-full-preparation-20261010/manual-continuation-map.json",
    "PREPARATION_MANUAL_ADAPTER_PATH_CHANGED");
  expect(sha(readFileSync(path.join(rootDir, adapter.modulePath))) === adapter.moduleSha256
    && sha(readFileSync(path.join(rootDir, adapter.mappingPath))) === adapter.mappingSha256,
    "PREPARATION_MANUAL_ADAPTER_DIGEST_CHANGED");
  return { manifest, matrix, sourceBindings };
}

export function selectFullPreparation(loaded, parsed) {
  const available = parsed.tier === "full" ? loaded.manifest.full
    : parsed.tier === "smoke" ? loaded.manifest.smoke
    : loaded.manifest.areas[parsed.tier.slice(5)];
  expect(Array.isArray(available), "PREPARATION_UNKNOWN_AREA");
  const scripts = selectRegressionScripts(available, parsed.onlyScripts, parsed.tier);
  expect(scripts.every((script) => loaded.manifest.full.includes(script)), "PREPARATION_UNCLASSIFIED_SCRIPT");
  const byScript = new Map(loaded.matrix.entries.map((entry) => [entry.script, entry]));
  return scripts.map((script) => byScript.get(script));
}

function rejectSecretFields(value) {
  if (!value || typeof value !== "object") return;
  for (const [key, item] of Object.entries(value)) {
    expect(!/password|secret|token|cookie|authorization|credential|private.?key/i.test(key), "PREPARATION_SECRET_FIELD_REFUSED");
    rejectSecretFields(item);
  }
}
function exactKeys(value, allowed) {
  expect(value && typeof value === "object" && !Array.isArray(value), "PREPARATION_PROPOSAL_SHAPE_INVALID");
  expect(Object.keys(value).every((key) => allowed.includes(key)) && allowed.every((key) => Object.hasOwn(value, key)),
    "PREPARATION_PROPOSAL_FIELDS_INVALID");
}
function loopbackOrigin(value) {
  let url;
  try { url = new URL(value); } catch { reject("PREPARATION_ORIGIN_INVALID"); }
  expect(url.protocol === "http:" && url.hostname === "127.0.0.1" && !url.username && !url.password
    && url.pathname === "/" && !url.search && !url.hash, "PREPARATION_ORIGIN_INVALID");
  const port = Number(url.port);
  expect(Number.isInteger(port) && port >= 1024 && port <= 65535 && !protectedPorts.has(port), "PREPARATION_PROTECTED_ORIGIN_REFUSED");
  expect(value === url.origin, "PREPARATION_ORIGIN_NOT_CANONICAL");
  return { origin: url.origin, port };
}

// A proposal is an explicit public plan, NEVER a runtime ownership capability.
export function inspectExclusiveTargetProposal(proposal, expectedBaseline) {
  rejectSecretFields(proposal);
  exactKeys(proposal, ["schemaVersion", "kind", "baseline", "apiOrigin", "frontendOrigin", "postgres", "redis", "networkName", "runtimeOwnershipVerified"]);
  expect(proposal.schemaVersion === 1 && proposal.kind === "exclusive-regression-target-proposal"
    && proposal.baseline === expectedBaseline && proposal.runtimeOwnershipVerified === false,
    "PREPARATION_PROPOSAL_IDENTITY_INVALID");
  const api = loopbackOrigin(proposal.apiOrigin);
  const frontend = loopbackOrigin(proposal.frontendOrigin);
  exactKeys(proposal.postgres, ["containerName", "image", "hostPort", "user", "database"]);
  exactKeys(proposal.redis, ["containerName", "image", "hostPort", "database"]);
  const names = [proposal.postgres.containerName, proposal.redis.containerName];
  expect(names.every((name) => /^jdy-a224-full-[A-Za-z0-9_-]+$/.test(name) && !protectedContainers.has(name))
    && names[0] !== names[1] && /^jdy-a224-full-[A-Za-z0-9_-]+$/.test(proposal.networkName),
    "PREPARATION_PROTECTED_RESOURCE_REFUSED");
  expect(proposal.postgres.image === "postgres:16" && proposal.redis.image === "redis:7", "PREPARATION_IMAGE_INVALID");
  expect(/^[a-z][a-z0-9_]{0,62}$/.test(proposal.postgres.user) && /^[a-z][a-z0-9_]{0,62}$/.test(proposal.postgres.database),
    "PREPARATION_DATABASE_IDENTIFIER_INVALID");
  expect(Number.isInteger(proposal.redis.database) && proposal.redis.database >= 0 && proposal.redis.database <= 15,
    "PREPARATION_REDIS_DATABASE_INVALID");
  const ports = [api.port, frontend.port, proposal.postgres.hostPort, proposal.redis.hostPort];
  expect(ports.every((port) => Number.isInteger(port) && port >= 1024 && port <= 65535 && !protectedPorts.has(port))
    && new Set(ports).size === 4, "PREPARATION_PORTS_INVALID");
  return { ...proposal, runtimeOwnershipVerified: false, readyToExecute: false,
    note: "Public proposal validation does not inspect or prove any running resource. No target is rebound." };
}

export function readExclusiveTargetProposal(file, baseline) {
  const { value } = readPublicJson(file);
  return inspectExclusiveTargetProposal(value, baseline);
}

export function fullPreparationReport(loaded, parsed, entries, proposal = null) {
  return {
    mode: "prepare-only", status: "PREPARATION_PARTIAL_EXECUTION_BLOCKED",
    baseline: loaded.matrix.baseline, manifestSha256: loaded.matrix.manifestSha256,
    manifestCount: loaded.manifest.full.length, tier: parsed.tier,
    selectionMode: parsed.onlyScripts.length ? "selected" : "tier",
    selectedCount: entries.length,
    manualScripts: entries.filter((entry) => entry.manualStopRequired).map((entry) => entry.script),
    runtimeOwnershipVerified: false, targetBindingImplemented: false,
    resourceUpperBoundsVerified: false, readyToExecute: false,
    manualPageAdapter: loaded.matrix.manualPageAdapter,
    servicesContacted: 0, credentialsCreated: 0, resourcesCreated: 0, testsExecuted: 0,
    proposal, matrixPath: preparationMatrixPath,
    requiredBeforeExecution: loaded.matrix.remainingGaps,
    scripts: entries.map((entry) => ({ script: entry.script, ...loaded.sourceBindings[entry.script],
      manualStopRequired: entry.manualStopRequired, manualActions: entry.password.passwordActions,
      resourceState: "STATIC_INVENTORY_NOT_AN_APPROVED_CEILING", notAnExecutionPass: true }))
  };
}

// No acknowledgement/timeout/skip option can resume an automatic password script.
// The original script body remains unchanged and is never represented as PASS.
export function assertFullPreparationExecutionBoundary(parsed, entries) {
  if (parsed.prepareOnly || parsed.readOnlyListing) return;
  if (entries.some((entry) => entry.manualStopRequired)) reject("REGRESSION_MANUAL_PASSWORD_REQUIRED");
  if (parsed.tier === "full" || parsed.targetProposalFile) reject("REGRESSION_EXCLUSIVE_TARGET_BINDING_NOT_READY");
}

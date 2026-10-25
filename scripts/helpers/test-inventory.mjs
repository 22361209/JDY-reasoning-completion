import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat as fsLstat, open, realpath as fsRealpath } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const SOURCE_KINDS = new Map([
  ...[".js", ".mjs", ".cjs", ".jsx", ".ts", ".tsx", ".mts", ".cts", ".vue"].map(extension => [extension, "node"]),
  [".java", "java"], [".py", "python"],
  ...[".sh", ".bash", ".zsh", ".ksh", ".ps1", ".bat", ".cmd"].map(extension => [extension, "shell"]),
]);
const OTHER_SOURCE = /\.(?:go|rs|rb|kt|kts|scala|c|cc|cpp|h|hpp|cs|fs|swift|php|pl|r|R)$/;
const RESOURCE = /\.(?:json|jsonl|ya?ml|xml|toml|ini|cfg|conf|properties|sql|csv|tsv|txt|md|html|css|scss|less|svg|png|jpe?g|gif|webp|ico|pdf|xlsx?|docx?|pptx?|zip|gz|tgz|tar|class|jar|lock|map|snap|tap|log|stdout|stderr|sha256)$/i;
const TEST_DIRECTORY = /(?:^|\/)(?:__tests__|tests?|specs?|e2e|integration-tests|contract-tests)(?:\/|$)/;
const TEST_NAME = /(?:^|[-_.])(?:tests?|specs?|contracts?|regression|smoke|acceptance|benchmarks?)(?:[-_.]|$)/i;
const GATE_NAME = /(?:^|[-_.])(?:check|scan|gate|verify|validate|lint|typecheck|audit)(?:[-_.]|$)/i;
const BUILD_NAME = /(?:^|[-_.])build(?:[-_.]|$)/i;
const BUILD_MANIFEST = /(?:^|\/)(?:package\.json|pom\.xml|build\.gradle(?:\.kts)?|settings\.gradle(?:\.kts)?|gradlew(?:\.bat)?|mvnw(?:\.cmd)?|(?:GNU)?[Mm]akefile|CMakeLists\.txt|build\.ninja|meson\.build|Cargo\.toml|go\.mod|pyproject\.toml|tox\.ini)$/;
const TEST_CONFIGURATION = /(?:^|\/)(?:(?:playwright|vitest|jest|cypress|eslint)\.config\.[^/]+|pytest\.ini|\.eslintrc(?:\.[^/]+)?|tsconfig(?:\.[^/]+)?\.json)$/;
const CI_CONFIGURATION = /^(?:\.github\/workflows\/[^/]+\.ya?ml|\.gitlab-ci\.ya?ml|\.circleci\/config\.ya?ml|azure-pipelines\.ya?ml|Jenkinsfile)$/;

function failure(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function compare(left, right) { return left < right ? -1 : left > right ? 1 : 0; }

function safeRelativePath(value) {
  if (typeof value !== "string" || !value || value.includes("\0") || value.includes("\\") ||
      path.posix.isAbsolute(value) || /^[a-z]:/i.test(value) ||
      value.split("/").some(segment => !segment || segment === "." || segment === "..")) {
    throw failure("INVENTORY_UNSAFE_PATH", `Expected a canonical repository-relative path: ${JSON.stringify(value)}`);
  }
  return value;
}

function supportReason(relativePath) {
  if (/(?:^|\/)(?:helpers?|fixtures?|__fixtures__|test-support|test-utils)(?:\/|$)/.test(relativePath) ||
      /(?:^|[-_.])fixture(?:[-_.]|$)/i.test(path.posix.basename(relativePath))) {
    return "test helper or fixture; no independent test declaration detected";
  }
  if (/(?:^|\/)src\/test\/resources\//.test(relativePath)) return "test resource, not an executable entry";
  return null;
}

function sourceMarkers(source, kind) {
  // An assertion utility alone is deliberately insufficient to turn a helper into a test.
  if (kind === "java" && /(?:@(?:Test|ParameterizedTest|RepeatedTest|TestFactory|TestTemplate)\b|import\s+(?:org\.junit|org\.testng)\.)/.test(source)) {
    return "Java test annotation or framework import";
  }
  if (kind === "node" && /(?:\bfrom\s*|\brequire\s*\(\s*|\bimport\s*)["'](?:node:test|@playwright\/test|vitest|(?:@jest\/globals)|mocha)["']/.test(source)) {
    return "Node/browser test framework import";
  }
  if (kind === "node" && /^\s*(?:describe|it|test)(?:\.(?:only|skip|todo|concurrent))?\s*\(\s*['"`]/m.test(source)) {
    return "Node/browser global test declaration";
  }
  if (kind === "python" && /(?:^\s*(?:from\s+(?:unittest|pytest)\b|import\s+(?:unittest|pytest)\b)|^\s*(?:async\s+)?def\s+test_[\w]+\s*\(|\bunittest\.TestCase\b)/m.test(source)) {
    return "Python test declaration or framework import";
  }
  if (kind === "shell" && /(?:\bbats\b|\bshunit2\b|^\s*@test\s|^\s*(?:function\s+)?test_[\w]+\s*\(\s*\))/m.test(source)) {
    return "shell test framework or test function";
  }
  return null;
}

function assertionMarker(source, kind) {
  if (kind === "node" && /(?:\bfrom\s*|\brequire\s*\(\s*)["'](?:node:)?assert(?:\/strict)?["']/.test(source)) {
    return "standalone source imports an assertion library";
  }
  if (kind === "python" && /^\s*assert\s+\S/m.test(source)) return "standalone Python source contains assertions";
  return null;
}

function namedReason(relativePath) {
  const basename = path.posix.basename(relativePath);
  if (/\.(?:test|spec)\.[^.]+$/.test(basename) || /(?:Test|Tests|IT)\.java$/.test(basename) || TEST_NAME.test(basename)) {
    return "test/contract/regression entry filename";
  }
  if (GATE_NAME.test(basename)) return "static check/scan/gate entry filename";
  if (BUILD_NAME.test(basename)) return "build entry filename";
  return null;
}

function productionSource(relativePath) {
  return /^(?:backend\/src\/main\/|frontend\/src\/|app\/)/.test(relativePath);
}

function sameIdentity(left, right) {
  return left.dev === right.dev && left.ino === right.ino && left.size === right.size && left.mtimeMs === right.mtimeMs;
}

function sourceHints(source) {
  return {
    usesDatabase: /(?:@(?:SpringBootTest|DataJpaTest|JdbcTest|DataJdbcTest)\b|\bJdbcTemplate\b|\bDataSource\b|\bTestcontainers?\b|\bPostgreSQLContainer\b|org\.testcontainers\.|java\.sql\.|(?:from\s*|require\s*\(\s*)["'](?:pg|postgres)["']|\b(?:JDBC_URL|DATABASE_URL|JDY_DB_URL)\b|\b(?:psycopg2?|asyncpg)\b)/.test(source),
    usesBrowser: /(?:\bplaywright\b|\bpuppeteer\b|\bchromium\b|\bselenium\b|\bwebdriver\b)/i.test(source),
  };
}

/**
 * Read-only discovery, never execution or import of a discovered entry.
 * All injected filesystem functions receive absolute paths. Tests can inject
 * paths + readFile + lstat + realpath and keep the entire fixture in memory.
 * Unknown entries require an explicit human disposition in the calling policy.
 * Frozen evidence is opt-in and binds an exact path to its raw byte digest;
 * directory names never grant an exemption to new or modified source.
 */
export async function discoverTestInventory({
  root = process.cwd(), paths, readFile, lstat = fsLstat, realpath = fsRealpath,
  maxSourceBytes = 1024 * 1024, frozenSources = [],
} = {}) {
  if (!Number.isSafeInteger(maxSourceBytes) || maxSourceBytes < 1) {
    throw failure("INVENTORY_INVALID_LIMIT", "maxSourceBytes must be a positive safe integer");
  }
  if (!Array.isArray(frozenSources)) throw failure("INVENTORY_INVALID_FROZEN_SOURCES", "frozenSources must be an array");
  const frozenByPath = new Map();
  for (const record of frozenSources) {
    if (!record || typeof record !== "object" || Array.isArray(record) ||
        !/^[a-f0-9]{64}$/.test(record.sourceSha256 ?? "") || typeof record.reason !== "string" || !record.reason.trim()) {
      throw failure("INVENTORY_INVALID_FROZEN_SOURCES", "Each frozen source needs an exact path, raw SHA-256 and review reason");
    }
    const relativePath = safeRelativePath(record.path);
    if (frozenByPath.has(relativePath)) throw failure("INVENTORY_INVALID_FROZEN_SOURCES", `Duplicate frozen source: ${relativePath}`);
    frozenByPath.set(relativePath, record);
  }
  const absoluteRoot = path.resolve(root);
  const rootStat = await lstat(absoluteRoot);
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory() || await realpath(absoluteRoot) !== absoluteRoot) {
    throw failure("INVENTORY_UNSAFE_ROOT", "Inventory root must be a canonical, non-symlink directory");
  }
  const suppliedPaths = paths !== undefined;
  if (!suppliedPaths) {
    const result = await execFileAsync("git", ["ls-files", "-co", "--exclude-standard", "-z"], {
      cwd: absoluteRoot, encoding: "utf8", maxBuffer: 64 * 1024 * 1024,
    });
    paths = result.stdout.split("\0").filter(Boolean);
  }
  if (!Array.isArray(paths)) throw failure("INVENTORY_INVALID_PATHS", "paths must be an array");
  const sortedPaths = [...new Set(paths.map(safeRelativePath))].sort(compare);
  const listedPaths = new Set(sortedPaths);
  for (const relativePath of frozenByPath.keys()) {
    if (!listedPaths.has(relativePath)) throw failure("INVENTORY_STALE_FROZEN_SOURCE", `Frozen source is no longer listed: ${relativePath}`);
  }
  const entries = [], exclusions = [], unknown = [], staleFrozenSources = [];
  const sourceFacts = new Map();
  const exclude = (relativePath, classification, reason) => exclusions.push({ id: relativePath, path: relativePath, classification, reason, ...sourceFacts.get(relativePath) });
  const unresolved = (relativePath, reason, code = "UNCLASSIFIED_EXECUTABLE") => unknown.push({ id: relativePath, path: relativePath, reason, code, ...sourceFacts.get(relativePath) });
  const add = (relativePath, kind, discoveryReason, extra = {}) => entries.push({ id: relativePath, path: relativePath, kind, discoveryReason, ...sourceFacts.get(relativePath), ...extra });

  async function inspect(relativePath) {
    const segments = relativePath.split("/");
    let current = absoluteRoot;
    // Recheck every ancestor: a cached directory identity could hide replacement
    // by a symlink later in the same checkout scan.
    for (let index = 0; index < segments.length; index += 1) {
      current = path.join(current, segments[index]);
      const stat = await lstat(current);
      if (stat.isSymbolicLink()) throw failure("INVENTORY_SYMLINK", `Inventory refuses symlink: ${relativePath}`);
      if (index < segments.length - 1 && !stat.isDirectory()) {
        throw failure("INVENTORY_UNSAFE_PATH", `Non-directory ancestor: ${relativePath}`);
      }
      if (index === segments.length - 1) {
        if (await realpath(current) !== current) throw failure("INVENTORY_ROOT_ESCAPE", `Non-canonical source path: ${relativePath}`);
        return { absolutePath: current, stat };
      }
    }
  }

  async function readSource(relativePath, inspected) {
    if (inspected.stat.size > maxSourceBytes) throw failure("SOURCE_TOO_LARGE", "source exceeds maxSourceBytes; manual classification required");
    let source;
    if (readFile) {
      source = await readFile(inspected.absolutePath, "utf8");
    } else {
      const handle = await open(inspected.absolutePath, constants.O_RDONLY | constants.O_NOFOLLOW);
      try {
        if (!sameIdentity(inspected.stat, await handle.stat())) throw failure("SOURCE_CHANGED", "source identity changed before reading");
        // A bounded read also protects against a file growing after its stat.
        const buffer = Buffer.alloc(Math.min(maxSourceBytes + 1, inspected.stat.size + 1));
        let length = 0;
        while (length < buffer.length) {
          const { bytesRead } = await handle.read(buffer, length, buffer.length - length, length);
          if (!bytesRead) break;
          length += bytesRead;
        }
        if (length > maxSourceBytes) throw failure("SOURCE_TOO_LARGE", "source exceeds maxSourceBytes; manual classification required");
        if (!sameIdentity(inspected.stat, await handle.stat())) throw failure("SOURCE_CHANGED", "source changed while reading");
        source = buffer.subarray(0, length);
      } finally { await handle.close(); }
    }
    if (typeof source !== "string" && !Buffer.isBuffer(source)) throw failure("INVALID_SOURCE", "readFile must return text or a Buffer");
    const bytes = Buffer.isBuffer(source) ? source : Buffer.from(source, "utf8");
    if (bytes.length > maxSourceBytes) throw failure("SOURCE_TOO_LARGE", "source exceeds maxSourceBytes; manual classification required");
    const after = await inspect(relativePath);
    if (!sameIdentity(inspected.stat, after.stat)) throw failure("SOURCE_CHANGED", "source identity changed during discovery");
    const text = bytes.toString("utf8");
    sourceFacts.set(relativePath, {
      sourceSha256: createHash("sha256").update(bytes).digest("hex"),
      sourceHints: sourceHints(text),
    });
    return text;
  }

  for (const relativePath of sortedPaths) {
    const frozen = frozenByPath.get(relativePath);
    let inspected;
    try { inspected = await inspect(relativePath); }
    catch (error) {
      if (/^INVENTORY_/.test(error.code ?? "")) throw error;
      throw failure("INVENTORY_METADATA_UNAVAILABLE", `File metadata could not be safely inspected: ${relativePath}`);
    }
    if (!inspected.stat.isFile()) {
      if (frozen) throw failure("INVENTORY_INVALID_FROZEN_SOURCE", `Frozen source is not a regular file: ${relativePath}`);
      unresolved(relativePath, "listed path is not a regular file", "NON_REGULAR_FILE");
      continue;
    }
    const basename = path.posix.basename(relativePath);
    const kind = SOURCE_KINDS.get(path.posix.extname(relativePath));
    const named = namedReason(relativePath);
    const ci = CI_CONFIGURATION.test(relativePath);
    const build = BUILD_MANIFEST.test(relativePath);
    const configuration = TEST_CONFIGURATION.test(relativePath);
    const executable = (inspected.stat.mode & 0o111) !== 0;
    const unknownTestFormat = (named || TEST_DIRECTORY.test(relativePath)) && !RESOURCE.test(relativePath);
    if (!kind && !OTHER_SOURCE.test(relativePath) && !ci && !build && !configuration && !executable && !(frozen && unknownTestFormat)) {
      if (frozen) throw failure("INVENTORY_INVALID_FROZEN_SOURCE", `Frozen baseline targets a non-source asset: ${relativePath}`);
      if ((named || TEST_DIRECTORY.test(relativePath)) && !RESOURCE.test(relativePath)) {
        unresolved(relativePath, "possible test uses an unsupported source format", "UNKNOWN_TEST_FORMAT");
      } else {
        exclude(relativePath, TEST_DIRECTORY.test(relativePath) ? "support" : "non-test", TEST_DIRECTORY.test(relativePath) ? "non-executable test resource" : "non-executable document/data/asset");
      }
      continue;
    }
    let source;
    try { source = await readSource(relativePath, inspected); }
    catch (error) {
      if (/^INVENTORY_/.test(error.code ?? "")) throw error;
      if (error.code === "SOURCE_TOO_LARGE" && !frozen) {
        unresolved(relativePath, error.message, error.code);
        continue;
      }
      throw failure(error.code === "SOURCE_CHANGED" ? "INVENTORY_SOURCE_CHANGED" : "INVENTORY_SOURCE_UNREADABLE", `Source could not be safely read and classified: ${relativePath}`);
    }
    if (frozen) {
      const actualSourceSha256 = sourceFacts.get(relativePath).sourceSha256;
      if (frozen.sourceSha256 === actualSourceSha256) {
        exclude(relativePath, "frozen-evidence", frozen.reason);
        continue;
      }
      staleFrozenSources.push({
        path: relativePath, expectedSourceSha256: frozen.sourceSha256, actualSourceSha256,
        reason: "source changed; frozen disposition requires renewed review",
      });
    }
    if (source.includes("\0")) {
      unresolved(relativePath, "executable/source is binary; manual classification required", "BINARY_SOURCE");
      continue;
    }
    if (ci) { add(relativePath, "ci", "CI workflow entry"); continue; }
    if (basename === "package.json") {
      let manifest;
      try { manifest = JSON.parse(source); }
      catch { unresolved(relativePath, "package manifest is invalid JSON", "INVALID_PACKAGE_MANIFEST"); continue; }
      if (!manifest || typeof manifest !== "object" || Array.isArray(manifest) ||
          (manifest.scripts !== undefined && (!manifest.scripts || typeof manifest.scripts !== "object" || Array.isArray(manifest.scripts)))) {
        unresolved(relativePath, "package scripts must be an object", "INVALID_PACKAGE_MANIFEST");
        continue;
      }
      add(relativePath, "build", "package manifest; all named scripts discovered separately");
      for (const scriptName of Object.keys(manifest.scripts ?? {}).sort(compare)) {
        const command = manifest.scripts[scriptName];
        const id = `${relativePath}#scripts:${scriptName}`;
        if (typeof command !== "string" || !command.trim()) {
          unknown.push({ id, path: relativePath, scriptName, reason: "package script must contain a command string", code: "INVALID_PACKAGE_SCRIPT", ...sourceFacts.get(relativePath) });
        } else {
          add(relativePath, "package", "declared package script (classification required, including operational scripts)", { id, scriptName, command });
        }
      }
      continue;
    }
    if (build) { add(relativePath, "build", "build/test manifest or launcher"); continue; }
    if (configuration) { add(relativePath, "static", "test/static-check configuration"); continue; }
    const framework = sourceMarkers(source, kind);
    const support = supportReason(relativePath);
    // Actual test declarations and test filenames take priority over support
    // locations. A helper merely named regression-* remains support.
    const explicitTestName = /\.(?:test|spec)\.[^.]+$/.test(basename) || /(?:Test|Tests|IT)\.java$/.test(basename) ||
      /(?:^|[-_.])(?:tests?|specs?|contracts?|check|scan|gate)(?:[-_.]|$)/i.test(basename);
    if (framework || explicitTestName) {
      if (kind) add(relativePath, kind, framework ?? "explicit test filename");
      else unresolved(relativePath, "test declaration/filename uses an unsupported language", "UNKNOWN_TEST_FORMAT");
    } else if (support) {
      exclude(relativePath, "support", support);
    } else if (named || TEST_DIRECTORY.test(relativePath)) {
      if (kind) add(relativePath, BUILD_NAME.test(basename) ? "build" : kind, named ?? "test directory source");
      else unresolved(relativePath, "test/gate source uses an unsupported language", "UNKNOWN_TEST_FORMAT");
    } else if (assertionMarker(source, kind)) {
      add(relativePath, kind, assertionMarker(source, kind));
    } else if (productionSource(relativePath)) {
      exclude(relativePath, "non-test", "production source without test declarations");
    } else {
      unresolved(relativePath, "executable/source has no recognized test, support, or production role; explicit disposition required");
    }
  }
  entries.sort((left, right) => compare(left.id, right.id));
  exclusions.sort((left, right) => compare(left.id, right.id));
  unknown.sort((left, right) => compare(left.id, right.id));
  const allIds = [...entries, ...exclusions, ...unknown].map(item => item.id);
  if (new Set(allIds).size !== allIds.length) {
    throw failure("INVENTORY_DUPLICATE_ID", "A package script ID collides with a repository file ID");
  }
  const kinds = {}, historicalByReason = Object.create(null);
  for (const entry of entries) kinds[entry.kind] = (kinds[entry.kind] ?? 0) + 1;
  for (const item of exclusions.filter(item => item.classification === "frozen-evidence")) {
    historicalByReason[item.reason] = (historicalByReason[item.reason] ?? 0) + 1;
  }
  return {
    version: 1,
    discovery: { method: suppliedPaths ? "provided-paths" : "git ls-files -co --exclude-standard -z", maxSourceBytes, frozenSources: frozenByPath.size },
    entries, exclusions, unknown, staleFrozenSources,
    stats: {
      files: sortedPaths.length, entries: entries.length, excluded: exclusions.length,
      historical: exclusions.filter(item => item.classification === "frozen-evidence").length,
      support: exclusions.filter(item => item.classification === "support").length,
      nonTest: exclusions.filter(item => item.classification === "non-test").length,
      unknown: unknown.length, staleFrozenSources: staleFrozenSources.length, kinds, historicalByReason,
    },
  };
}

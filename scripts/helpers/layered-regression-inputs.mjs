import { accessSync, constants, lstatSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import path from "node:path";
import { digest, repoRoot, requireThat } from "./layered-regression-resources.mjs";

export function sourceTreeDigest(root, fixedFiles, directories) {
  const visit = (relative) => {
    const file = path.join(root, relative), info = lstatSync(file);
    requireThat(!info.isSymbolicLink(), "SOURCE_LINK_UNSUPPORTED");
    if (info.isDirectory()) return readdirSync(file).sort().flatMap((name) => visit(path.join(relative, name)));
    requireThat(info.isFile(), "SOURCE_TYPE_UNSUPPORTED");
    return [relative];
  };
  // Re-enumerate on EVERY observation, including newly added paths.
  const files = [...new Set([...fixedFiles.flatMap(visit), ...directories.flatMap(visit)])].sort();
  return { sourceSha256: digest(files.map((s) => `${s}:${digest(readFileSync(path.join(root, s)))}`).join("\n")),
    sourceFilesSha256: digest(files.join("\n")), sourceFileCount: files.length };
}

export function captureLayerSourceBinding(root = repoRoot) {
  return { manifestSha256: digest(readFileSync(path.join(root, "config/regression-manifest.json"))),
    ...sourceTreeDigest(root, ["backend/pom.xml", "backend/mvnw", "scripts/backend-test.sh", "scripts/java-env.sh",
      "scripts/run-layered-regression.mjs", "scripts/run-regression-tier.mjs", "scripts/validate-regression-manifest.mjs",
      "scripts/helpers/regression-process-tree.mjs", "scripts/helpers/regression-safe-unlink.py",
      "scripts/helpers/layered-regression-resources.mjs", "scripts/helpers/layered-regression-postgres.mjs",
      "scripts/helpers/layered-regression-inputs.mjs", "scripts/helpers/layered-regression-junit.py", "scripts/helpers/layered-regression-unlink.py",
      "scripts/helpers/layered-closed-history.mjs", "scripts/helpers/password-hash.mjs", "config/layered-closed-history.json"],
    ["backend/src", "backend/.mvn"]) };
}

export function resolveCachedMaven({ root = repoRoot, mavenUserHome = path.join(process.env.HOME, ".m2") } = {}) {
  const properties = readFileSync(path.join(root, "backend/.mvn/wrapper/maven-wrapper.properties"), "utf8");
  const urls = properties.split(/\r?\n/).flatMap((line) => {
    const [key, ...value] = line.split("="); return key === "distributionUrl" ? [value.join("=").replace(/\s/g, "")] : [];
  });
  requireThat(urls.length === 1, "MAVEN_DISTRIBUTION_UNSUPPORTED");
  const url = urls[0], filename = url.split("/").at(-1);
  // Match this repository's only-script wrapper; unsupported formats fail closed.
  requireThat(/^https:\/\/[^\s?#]+\/apache-maven-[0-9.]+-bin\.zip$/.test(url), "MAVEN_DISTRIBUTION_UNSUPPORTED");
  let hash = 0;
  for (const char of Buffer.from(url)) hash = (Math.imul(hash, 31) + char) >>> 0;
  const mavenHome = path.resolve(mavenUserHome, "wrapper/dists", filename.slice(0, -8), hash.toString(16));
  const executable = path.join(mavenHome, "bin/mvn");
  try {
    requireThat(realpathSync(mavenHome) === mavenHome && lstatSync(mavenHome).isDirectory(), "MAVEN_CACHE_UNPROVEN");
    requireThat(lstatSync(executable).isFile() && !lstatSync(executable).isSymbolicLink(), "MAVEN_CACHE_UNPROVEN");
    requireThat(readFileSync(path.join(mavenHome, "mvnw.url"), "utf8").trim() === url, "MAVEN_CACHE_UNPROVEN");
    accessSync(executable, constants.X_OK);
  } catch (error) {
    if (error.code === "ENOENT") throw Object.assign(new Error("MAVEN_DISTRIBUTION_NOT_CACHED"), { code: "MAVEN_DISTRIBUTION_NOT_CACHED" });
    throw error;
  }
  return { executable, distributionUrl: url };
}

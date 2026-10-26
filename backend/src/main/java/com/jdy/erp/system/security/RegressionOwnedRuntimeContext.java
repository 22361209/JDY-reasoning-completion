package com.jdy.erp.system.security;

import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.security.auth.module.UnixSystem;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.nio.file.attribute.FileTime;
import java.security.MessageDigest;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

/** A read-only view of one already launched A227-03 runtime, never a launch capability. */
final class RegressionOwnedRuntimeContext {
    private static final String SCOPE = "A227-03";
    private static final String REJECTED = "OWNED_RUNTIME_CONTEXT_UNPROVEN";
    private static final Pattern UUID = Pattern.compile("[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}");
    private static final Pattern DIGEST = Pattern.compile("[0-9a-f]{64}");
    private static final DateTimeFormatter LSTART = DateTimeFormatter.ofPattern("EEE MMM d HH:mm:ss uuuu", Locale.ENGLISH);
    private static final ObjectMapper JSON = new ObjectMapper()
        .enable(JsonParser.Feature.STRICT_DUPLICATE_DETECTION)
        .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS);
    private static final List<String> SOURCES = List.of(
        "scripts/helpers/regression-owned-app-processes.mjs", "scripts/isolated-app-process.py",
        "scripts/helpers/regression-owned-vite.mjs", "scripts/helpers/regression-owned-runtime-context.mjs",
        "scripts/helpers/layered-regression-resources.mjs", "scripts/helpers/regression-process-tree.mjs",
        "scripts/helpers/layered-regression-postgres.mjs", "frontend/vite.config.ts", "frontend/package-lock.json",
        "frontend/node_modules/vite/package.json", "frontend/node_modules/vite/dist/node/index.js"
    );
    private final Path workingDirectory;
    private final Path temporaryDirectory;
    private final Path codeSource;
    private final long currentPid;
    private final long currentUid;
    private final ZoneId zone;
    private final ProcessLookup processes;
    private final boolean candidate;
    private String approvedBinding;
    private Snapshot approvedLock;

    @FunctionalInterface
    interface ProcessLookup { ProcessIdentity read(long pid); }

    record ProcessIdentity(long pid, long parentPid, Instant startedAt, String command, List<String> arguments) {
        ProcessIdentity { arguments = arguments == null ? null : List.copyOf(arguments); }
    }

    record Verified(String runId, String suiteRunId, int apiPort, Path suiteLockDirectory, long parentPid) { }

    static RegressionOwnedRuntimeContext capture() {
        Path source = null;
        try { source = Path.of(RegressionOwnedRuntimeContext.class.getProtectionDomain().getCodeSource().getLocation().toURI()); }
        catch (Exception ignored) { /* An owned tmp candidate still fails closed when its code source is unavailable. */ }
        Path cwd = Path.of(System.getProperty("user.dir")), tmp = Path.of(System.getProperty("java.io.tmpdir"));
        var unproven = new RegressionOwnedRuntimeContext(cwd, tmp, source, 0, -1, ZoneId.of("UTC"), pid -> null);
        if (!unproven.isCandidate()) return null;
        try {
            return new RegressionOwnedRuntimeContext(cwd, tmp, source, ProcessHandle.current().pid(),
                new UnixSystem().getUid(), ZoneId.systemDefault(), RegressionOwnedRuntimeContext::nativeProcess);
        } catch (RuntimeException | LinkageError exception) {
            // Failure to obtain native observations cannot turn an owned candidate into legacy mode.
            return unproven;
        }
    }

    // The package-private seam supplies observations for pure fixture tests; production has no env/path override.
    RegressionOwnedRuntimeContext(Path workingDirectory, Path temporaryDirectory, Path codeSource,
        long currentPid, long currentUid, ZoneId zone, ProcessLookup processes) {
        this.workingDirectory = workingDirectory.toAbsolutePath().normalize();
        this.temporaryDirectory = temporaryDirectory.isAbsolute() ? temporaryDirectory.normalize()
            : this.workingDirectory.resolve(temporaryDirectory).normalize();
        this.codeSource = codeSource == null ? null : codeSource.toAbsolutePath().normalize();
        this.currentPid = currentPid;
        this.currentUid = currentUid;
        this.zone = zone;
        this.processes = processes;
        this.candidate = containsScope(temporaryDirectory) || containsScope(this.temporaryDirectory)
            || containsScope(codeSource) || containsScope(this.codeSource);
    }

    boolean isCandidate() { return candidate; }

    Verified verify(int localPort) {
        try { return verifyChecked(localPort); }
        catch (Exception exception) { throw new IllegalStateException(REJECTED); }
    }

    void verifySuiteOwner(JsonNode owner, Verified verified) {
        var current = verify(verified.apiPort());
        require(current.equals(verified) && owner.path("runId").isTextual()
            && owner.path("runId").textValue().equals(current.suiteRunId())
            && integer(owner.path("pid")) == current.parentPid());
    }

    private Verified verifyChecked(int localPort) throws IOException {
        require(candidate && currentPid > 1 && currentUid >= 0 && workingDirectory.getFileName().toString().equals("backend"));
        Path workspace = workingDirectory.getParent(), scopeRoot = workspace.resolve("verification/runs/" + SCOPE);
        require(temporaryDirectory.getFileName().toString().equals("tmp"));
        Path root = temporaryDirectory.getParent();
        String runId = root.getFileName().toString();
        require(UUID.matcher(runId).matches() && root.equals(scopeRoot.resolve(runId))
            && codeSource != null && codeSource.equals(root.resolve("build/classes")));
        directory(root, null, true);
        JsonNode state = json(read(root.resolve("resources.json"), null, 1024 * 1024, true));
        require(number(state, "version") == 1 && text(state, "owner").equals(SCOPE)
            && text(state, "scope").equals(SCOPE) && text(state, "runId").equals(runId)
            && text(state, "root").equals(root.toString()));
        directory(root, object(state, "rootIdentity"), true);
        JsonNode parent = object(state, "parent"), lease = object(state, "lease");
        validateParent(parent);
        require(text(lease, "status").equals("CREATED") && text(lease, "scope").equals(SCOPE)
            && text(lease, "runId").equals(runId) && object(lease, "owner").equals(parent)
            && UUID.matcher(text(lease, "token")).matches());
        directory(scopeRoot, object(lease, "rootIdentity"), false);
        Path livePath = scopeRoot.resolve("active-run.json");
        byte[] liveBytes = read(livePath, object(lease, "identity"), 1024 * 1024, true);
        JsonNode live = json(liveBytes);
        keys(live, Set.of("token", "runId", "owner", "scope", "journalIdentity"));
        for (String key : List.of("token", "runId", "owner", "scope", "journalIdentity")) require(live.get(key).equals(lease.get(key)));
        var journal = read(scopeRoot.resolve("run-intents.ndjson"), object(lease, "journalIdentity"), 8 * 1024 * 1024, true);
        int creations = 0, leases = 0;
        for (String line : new String(journal, StandardCharsets.UTF_8).split("\\n")) {
            if (line.isBlank()) continue;
            JsonNode entry = json(line.getBytes(StandardCharsets.UTF_8));
            require(entry.isObject());
            String event = text(entry, "event");
            if (runId.equals(entry.path("runId").asText()) && event.equals("created")) {
                creations++;
                require(text(entry, "scope").equals(SCOPE) && entry.path("rootIdentity").equals(state.get("rootIdentity")));
            }
            if (runId.equals(entry.path("runId").asText()) && event.equals("lease-created")) {
                leases++;
                for (String key : List.of("token", "runId", "owner", "scope", "identity", "rootIdentity", "journalIdentity")) {
                    require(entry.path(key).equals(lease.path(key)));
                }
            }
            require(!(text(lease, "token").equals(entry.path("token").asText())
                && Set.of("lease-release-intent", "lease-released").contains(event)));
        }
        require(creations == 1 && leases == 1);
        JsonNode resources = array(state, "resources"), apps = object(state, "ownedApplications");
        require(number(apps, "version") == 1 && text(apps, "scope").equals(SCOPE) && text(apps, "runId").equals(runId));
        JsonNode descriptor = object(apps, "descriptor");
        int apiPort = descriptor(descriptor, runId);
        require(apiPort == localPort && DIGEST.matcher(text(apps, "backendFingerprint")).matches());
        JsonNode toolchain = object(apps, "toolchain");
        keys(toolchain, Set.of("home", "javaHome", "cachedMaven", "nodeExecutable"));
        for (String key : List.of("home", "javaHome", "cachedMaven", "nodeExecutable")) absolute(text(toolchain, key));
        List<JsonNode> directoryIdentities = new ArrayList<>();
        for (String name : List.of("private", "tmp", "build")) {
            JsonNode resource = unique(resources, "relative", name);
            resource(resource, "tree", runId);
            directory(root.resolve(name), object(resource, "identity"), true);
            directoryIdentities.add(resource.get("identity"));
        }
        directory(codeSource, null, false);
        JsonNode sources = array(apps, "sourceBinding");
        require(sources.size() == SOURCES.size());
        for (int index = 0; index < SOURCES.size(); index++) {
            JsonNode source = sources.get(index);
            keys(source, Set.of("path", "sha256"));
            require(text(source, "path").equals(SOURCES.get(index)) && DIGEST.matcher(text(source, "sha256")).matches()
                && sha256(read(workspace.resolve(SOURCES.get(index)), null, 8 * 1024 * 1024, false)).equals(text(source, "sha256")));
        }
        JsonNode backend = unique(resources, "relative", "application-backend");
        resource(backend, "process", runId);
        require(text(backend, "role").equals("backend") && backend.path("launchIntent").isBoolean()
            && backend.path("launchIntent").booleanValue() && text(backend, "nonce").matches("[0-9a-f]{32}")
            && DIGEST.matcher(text(backend, "launchPayloadSha256")).matches());
        validateProcesses(parent, backend, toolchain, workspace, runId);
        JsonNode services = object(state, "ownedRuntimeServices");
        require(number(services, "version") == 1 && text(services, "scope").equals(SCOPE)
            && text(services, "runId").equals(runId) && text(services, "phase").equals("READY"));
        for (String role : List.of("postgres", "redis")) {
            JsonNode service = unique(resources, "role", role);
            resource(service, "container", runId);
            require(service.has("pending") && service.get("pending").isNull()
                && text(service, "id").equals(text(descriptor.get("containers"), role))
                && number(service, "port") == number(descriptor.get("ports"), role));
        }
        // Recheck immutable external anchors after the bounded source reads. The running owner
        // may append process observations to resources.json, so its whole mutable file is not pinned.
        directory(root, state.get("rootIdentity"), true);
        directory(scopeRoot, lease.get("rootIdentity"), false);
        require(MessageDigest.isEqual(liveBytes, read(livePath, lease.get("identity"), 1024 * 1024, true)));
        requireIdentity(snapshot(scopeRoot.resolve("run-intents.ndjson")), lease.get("journalIdentity"));
        validateProcesses(parent, backend, toolchain, workspace, runId);
        Path lock = root.resolve("private/suite.lock");
        Snapshot lockIdentity = null;
        try { lockIdentity = directory(lock, null, true); }
        catch (java.nio.file.NoSuchFileException absent) { /* Before suite publication the normal login drain barrier applies. */ }
        for (String name : List.of("private", "tmp", "build")) {
            directory(root.resolve(name), unique(resources, "relative", name).get("identity"), true);
        }
        String binding = JSON.writeValueAsString(List.of(state.get("rootIdentity"), parent, lease, descriptor,
            directoryIdentities, sources, toolchain, backend.get("groupId"), backend.get("nonce"), backend.get("launchPayloadSha256")));
        synchronized (this) {
            require(approvedBinding == null || approvedBinding.equals(binding));
            if (approvedLock != null) require(lockIdentity != null && approvedLock.sameIdentity(lockIdentity));
            approvedBinding = binding;
            if (lockIdentity != null) approvedLock = lockIdentity;
        }
        return new Verified(runId, runId.replace("-", ""), apiPort, lock, integer(parent.get("pid")));
    }

    private void validateProcesses(JsonNode parent, JsonNode backend, JsonNode tools, Path workspace, String runId) throws IOException {
        long supervisorPid = number(backend, "groupId"), ownerPid = number(parent, "pid");
        ProcessIdentity app = process(currentPid), maven = process(app.parentPid()), supervisor = process(maven.parentPid()), owner = process(ownerPid);
        require(supervisor.pid() == supervisorPid && supervisor.parentPid() == ownerPid
            && Set.of(app.pid(), maven.pid(), supervisor.pid(), owner.pid()).size() == 4);
        Path java = absolute(text(tools, "javaHome")).resolve("bin/java").toRealPath();
        require(executable(app.command()).equals(java) && executable(maven.command()).equals(java));
        require(executable(owner.command()).equals(absolute(text(tools, "nodeExecutable")).toRealPath()));
        // Darwin ps may report the Node owner's comm as just "node". Accept that spelling
        // only after the native executable is proven to be the registered Node binary.
        match(owner, parent, "parentPid", true);
        require(supervisor.arguments().equals(List.of("-B", workspace.resolve("scripts/isolated-app-process.py").toString(),
            "_owned-supervise", "backend", runId, text(backend, "nonce"))));
        JsonNode ledger = array(backend, "ledger");
        require(ledger.size() > 0 && ledger.size() <= 4096);
        Set<Long> pids = new HashSet<>();
        for (JsonNode row : ledger) require(pids.add(number(row, "pid")));
        for (ProcessIdentity observed : List.of(app, maven, supervisor)) {
            JsonNode row = uniquePid(ledger, observed.pid());
            require(number(row, "pgidAtProof") == supervisorPid
                && text(row, "proof").equals(observed.pid() == supervisorPid ? "root" : "descendant"));
            match(observed, row, "parentPidAtProof", false);
        }
    }

    private ProcessIdentity process(long pid) {
        ProcessIdentity value = processes.read(pid);
        require(value != null && value.pid() == pid && pid > 1 && value.parentPid() > 0
            && value.startedAt() != null && value.command() != null && value.arguments() != null);
        return value;
    }

    private void match(ProcessIdentity observed, JsonNode expected, String parentKey, boolean ownerBasename) throws IOException {
        require(number(expected, "pid") == observed.pid() && number(expected, parentKey) == observed.parentPid());
        // ps lstart contains local wall time at one-second precision; retain the full native
        // Instant for observation and compare only its epoch second to that exact local value.
        LocalDateTime local = LocalDateTime.parse(text(expected, "lstart"), LSTART);
        var offsets = zone.getRules().getValidOffsets(local);
        require(offsets.size() == 1 && local.toEpochSecond(offsets.getFirst()) == observed.startedAt().getEpochSecond());
        String command = observed.command();
        Path real = executable(command);
        String fingerprint = text(expected, "commandFingerprint");
        require(DIGEST.matcher(fingerprint).matches()
            && (sha256(command.getBytes(StandardCharsets.UTF_8)).equals(fingerprint)
                || sha256(real.toString().getBytes(StandardCharsets.UTF_8)).equals(fingerprint)
                || (ownerBasename && sha256(real.getFileName().toString().getBytes(StandardCharsets.UTF_8)).equals(fingerprint))));
    }

    private static ProcessIdentity nativeProcess(long pid) {
        return ProcessHandle.of(pid).filter(ProcessHandle::isAlive).map(handle -> {
            var info = handle.info();
            return new ProcessIdentity(pid, handle.parent().map(ProcessHandle::pid).orElse(0L),
                info.startInstant().orElse(null), info.command().orElse(null),
                info.arguments().map(List::of).orElse(null));
        }).orElse(null);
    }

    private void validateParent(JsonNode parent) {
        keys(parent, Set.of("pid", "parentPid", "pgid", "lstart", "commandFingerprint"));
        require(number(parent, "pid") > 1 && number(parent, "parentPid") > 0 && number(parent, "pgid") > 1
            && DIGEST.matcher(text(parent, "commandFingerprint")).matches());
        text(parent, "lstart");
    }

    private int descriptor(JsonNode value, String runId) {
        keys(value, Set.of("version", "kind", "taskId", "runId", "ports", "containers"));
        require(number(value, "version") == 1 && text(value, "kind").equals("jdy-regression-owned-http-ui")
            && text(value, "taskId").equals(SCOPE) && text(value, "runId").equals(runId));
        JsonNode ports = object(value, "ports"), containers = object(value, "containers");
        keys(ports, Set.of("api", "frontend", "postgres", "redis"));
        keys(containers, Set.of("postgres", "redis"));
        Set<Long> used = new HashSet<>();
        for (String name : List.of("api", "frontend", "postgres", "redis")) {
            long port = number(ports, name);
            require(port >= 1024 && port <= 65535 && !Set.of(8080L, 5173L, 5432L, 6379L).contains(port) && used.add(port));
        }
        String pg = text(containers, "postgres"), redis = text(containers, "redis");
        require(DIGEST.matcher(pg).matches() && DIGEST.matcher(redis).matches() && !pg.equals(redis));
        return Math.toIntExact(number(ports, "api"));
    }

    private void resource(JsonNode resource, String kind, String runId) {
        require(text(resource, "kind").equals(kind) && text(resource, "status").equals("CREATED")
            && text(resource, "scope").equals(SCOPE) && text(resource, "owner").equals(runId));
    }

    private Snapshot directory(Path path, JsonNode expected, boolean privateDirectory) throws IOException {
        ancestors(path);
        Snapshot value = snapshot(path);
        require(value.kind().equals("directory") && value.uid() == currentUid && (!privateDirectory || value.mode() == 0700));
        if (expected != null) requireIdentity(value, expected);
        return value;
    }

    private byte[] read(Path path, JsonNode expected, int maximum, boolean privateFile) throws IOException {
        ancestors(path.getParent());
        Snapshot before = snapshot(path);
        require(before.kind().equals("file") && before.uid() == currentUid && before.links() == 1
            && before.size() >= 2 && before.size() <= maximum && (!privateFile || before.mode() == 0600));
        if (expected != null) requireIdentity(before, expected);
        byte[] bytes;
        try (var channel = FileChannel.open(path, StandardOpenOption.READ, LinkOption.NOFOLLOW_LINKS)) {
            require(channel.size() == before.size());
            ByteBuffer buffer = ByteBuffer.allocate(Math.toIntExact(before.size()));
            while (buffer.hasRemaining()) require(channel.read(buffer) > 0);
            require(channel.size() == before.size());
            bytes = buffer.array();
        }
        require(before.equals(snapshot(path)));
        if (expected != null && expected.has("sha256")) {
            require(text(expected, "sha256").equals(sha256(bytes)) && number(expected, "nlink") == before.links()
                && number(expected, "size") == before.size());
            exactTime(expected, "mtimeMs", before.modified());
            exactTime(expected, "ctimeMs", before.changed());
        }
        return bytes;
    }

    private void ancestors(Path path) throws IOException {
        require(path.isAbsolute() && path.equals(path.normalize()));
        Path current = path.getRoot();
        for (Path part : path) {
            current = current.resolve(part);
            require(snapshot(current).kind().equals("directory"));
        }
    }

    private Snapshot snapshot(Path path) throws IOException {
        Map<String, Object> attributes = Files.readAttributes(path, "unix:*", LinkOption.NOFOLLOW_LINKS);
        String kind = Boolean.TRUE.equals(attributes.get("isSymbolicLink")) ? "link"
            : Boolean.TRUE.equals(attributes.get("isRegularFile")) ? "file"
            : Boolean.TRUE.equals(attributes.get("isDirectory")) ? "directory" : "other";
        return new Snapshot(((Number) attributes.get("dev")).longValue(), ((Number) attributes.get("ino")).longValue(),
            ((Number) attributes.get("uid")).longValue(), ((Number) attributes.get("nlink")).longValue(),
            ((Number) attributes.get("mode")).intValue() & 0777, ((Number) attributes.get("size")).longValue(),
            (FileTime) attributes.get("lastModifiedTime"), (FileTime) attributes.get("ctime"), kind);
    }

    private record Snapshot(long device, long inode, long uid, long links, int mode, long size,
        FileTime modified, FileTime changed, String kind) {
        boolean sameIdentity(Snapshot other) {
            return device == other.device && inode == other.inode && uid == other.uid && kind.equals(other.kind);
        }
    }

    private static void requireIdentity(Snapshot observed, JsonNode expected) {
        require(observed.device() == number(expected, "device") && observed.inode() == number(expected, "inode")
            && observed.uid() == number(expected, "uid") && observed.kind().equals(text(expected, "kind")));
    }

    private static void exactTime(JsonNode expected, String key, FileTime observed) {
        require(expected.path(key).isNumber());
        Instant instant = observed.toInstant();
        double millis = instant.getEpochSecond() * 1000.0 + instant.getNano() / 1_000_000.0;
        double recorded = expected.get(key).doubleValue();
        // Both formats represent nanosecond timestamps as binary64 milliseconds.
        require(Double.isFinite(recorded) && Math.abs(recorded - millis) <= Math.ulp(millis));
    }

    private static Path executable(String value) throws IOException {
        Path path = absolute(value), real = path.toRealPath();
        require(Files.isRegularFile(real, LinkOption.NOFOLLOW_LINKS));
        return real;
    }

    private static Path absolute(String value) {
        require(value != null && !value.chars().anyMatch(c -> c < 32 || c == 127));
        Path path = Path.of(value);
        require(path.isAbsolute() && path.equals(path.normalize()));
        return path;
    }

    private static boolean containsScope(Path path) {
        if (path == null) return false;
        for (Path part : path) if (part.toString().equals(SCOPE)) return true;
        return false;
    }

    private static JsonNode json(byte[] bytes) throws IOException { return JSON.readTree(bytes); }
    private static JsonNode object(JsonNode node, String key) { JsonNode value = node.path(key); require(value.isObject()); return value; }
    private static JsonNode array(JsonNode node, String key) { JsonNode value = node.path(key); require(value.isArray()); return value; }
    private static long number(JsonNode node, String key) { return integer(node.path(key)); }
    private static long integer(JsonNode value) { require(value.isIntegralNumber() && value.canConvertToLong()); return value.longValue(); }
    private static String text(JsonNode node, String key) { JsonNode value = node.path(key); require(value.isTextual()); return value.textValue(); }
    private static void keys(JsonNode node, Set<String> expected) {
        require(node.isObject());
        Set<String> actual = new HashSet<>(); node.fieldNames().forEachRemaining(actual::add);
        require(actual.equals(expected));
    }
    private static JsonNode unique(JsonNode array, String key, String value) {
        JsonNode found = null;
        for (JsonNode row : array) {
            require(row.isObject());
            if (row.path(key).isTextual() && row.get(key).textValue().equals(value)) { require(found == null); found = row; }
        }
        require(found != null); return found;
    }
    private static JsonNode uniquePid(JsonNode ledger, long pid) {
        JsonNode found = null;
        for (JsonNode row : ledger) if (number(row, "pid") == pid) { require(found == null); found = row; }
        require(found != null); return found;
    }
    private static String sha256(byte[] value) {
        try { return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(value)); }
        catch (java.security.NoSuchAlgorithmException exception) { throw new IllegalStateException(REJECTED); }
    }
    private static void require(boolean condition) { if (!condition) throw new IllegalStateException(REJECTED); }
}

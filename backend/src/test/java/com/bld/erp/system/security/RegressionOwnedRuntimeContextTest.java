package com.bld.erp.system.security;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.nio.file.attribute.FileTime;
import java.nio.file.attribute.PosixFilePermissions;
import java.security.MessageDigest;
import java.time.Instant;
import java.time.ZoneId;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class RegressionOwnedRuntimeContextTest {
    @TempDir
    Path tempDirectory;

    @Test
    void provesOneOwnedRuntimeFromItsFilesAndLiveAncestorChain() throws Exception {
        var fixture = new Fixture(tempDirectory);
        var context = fixture.context();

        assertThat(context.isCandidate()).isTrue();
        var verified = context.verify(Fixture.API_PORT);
        assertThat(verified.runId()).isEqualTo(Fixture.RUN_ID);
        assertThat(verified.suiteRunId()).isEqualTo(Fixture.RUN_ID.replace("-", ""));
        assertThat(verified.apiPort()).isEqualTo(Fixture.API_PORT);
        assertThat(verified.parentPid()).isEqualTo(Fixture.OWNER_PID);
        assertThat(verified.suiteLockDirectory()).isEqualTo(fixture.root.resolve("private/suite.lock"));
        assertThat(Files.readString(fixture.stateFile)).isEqualTo(fixture.state.toString());
    }

    @Test
    void ordinaryPathsAreNotCandidatesButBrokenOwnedPathsStayCandidates() throws Exception {
        var fixture = new Fixture(tempDirectory);
        var ordinary = new RegressionOwnedRuntimeContext(Path.of("/ordinary/backend"), Path.of("/ordinary/tmp"),
            Path.of("/ordinary/backend/target/classes"), Fixture.JAVA_PID, fixture.uid, ZoneId.of("UTC"), fixture.processes::get);
        assertThat(ordinary.isCandidate()).isFalse();

        for (var context : List.of(
            fixture.context(fixture.root.resolve("tmp"), fixture.workspace.resolve("backend/target/classes")),
            fixture.context(fixture.workspace.resolve("ordinary-tmp"), fixture.root.resolve("build/classes")),
            fixture.context(fixture.root.resolve("tmp"), fixture.root.resolve("build/other-classes")))) {
            assertThat(context.isCandidate()).isTrue();
            assertRefused(context);
        }
    }

    @Test
    void rejectsMixedDescriptorLeaseServiceAndRootIdentities() throws Exception {
        List<Consumer<Fixture>> changes = List.of(
            f -> f.state.put("scope", "A226"),
            f -> f.state.put("runId", "b801c3f0-f67c-44e9-a618-c55355c0ee61"),
            f -> f.descriptor().withObject("/ports").put("api", 8080),
            f -> f.descriptor().withObject("/ports").put("redis", Fixture.API_PORT),
            f -> f.descriptor().put("ready", true),
            f -> f.descriptor().withObject("/containers").put("postgres", "9".repeat(64)),
            f -> f.state.withObject("/rootIdentity").put("inode", -1),
            f -> f.state.withObject("/lease").put("status", "RELEASED"),
            f -> f.state.withObject("/lease").put("token", "d49ebc46-0ae8-494b-b3bd-a7146b3d17b5"),
            f -> f.state.withObject("/ownedRuntimeServices").put("phase", "CLOSED"),
            f -> f.backend.put("launchIntent", false),
            f -> ((ArrayNode) f.backend.get("ledger")).remove(2)
        );
        for (int index = 0; index < changes.size(); index++) {
            var fixture = new Fixture(tempDirectory.resolve("case-" + index));
            changes.get(index).accept(fixture);
            fixture.save();
            assertRefused(fixture.context());
        }
    }

    @Test
    void requiresEveryLivePidStartCommandAndParentWithoutPidOnlyFallback() throws Exception {
        for (var field : List.of("missing-pid", "missing-start", "missing-command", "wrong-start", "wrong-parent", "wrong-command")) {
            var fixture = new Fixture(tempDirectory.resolve(field));
            var previous = fixture.processes.get(Fixture.MAVEN_PID);
            switch (field) {
                case "missing-pid" -> fixture.processes.remove(Fixture.MAVEN_PID);
                case "missing-start" -> fixture.processes.put(Fixture.MAVEN_PID,
                    fixture.process(previous, previous.parentPid(), null, previous.command()));
                case "missing-command" -> fixture.processes.put(Fixture.MAVEN_PID,
                    fixture.process(previous, previous.parentPid(), previous.startedAt(), null));
                case "wrong-start" -> fixture.processes.put(Fixture.MAVEN_PID,
                    fixture.process(previous, previous.parentPid(), previous.startedAt().plusSeconds(1), previous.command()));
                case "wrong-parent" -> fixture.processes.put(Fixture.MAVEN_PID,
                    fixture.process(previous, Fixture.OWNER_PID, previous.startedAt(), previous.command()));
                case "wrong-command" -> fixture.processes.put(Fixture.MAVEN_PID,
                    fixture.process(previous, previous.parentPid(), previous.startedAt(), fixture.node.toString()));
                default -> throw new AssertionError(field);
            }
            assertRefused(fixture.context());
        }
    }

    @Test
    void acceptsExecutableAliasesOnlyThroughTheSameRealFileAndSecondPrecisionStart() throws Exception {
        var fixture = new Fixture(tempDirectory);
        var alias = fixture.java.resolveSibling("java-alias");
        Files.createSymbolicLink(alias, fixture.java);
        var app = fixture.processes.get(Fixture.JAVA_PID);
        fixture.processes.put(Fixture.JAVA_PID,
            fixture.process(app, app.parentPid(), app.startedAt().plusNanos(123_456_789), alias.toString()));
        assertThat(fixture.context().verify(Fixture.API_PORT).parentPid()).isEqualTo(Fixture.OWNER_PID);

        Files.delete(alias);
        Files.createSymbolicLink(alias, fixture.node);
        assertRefused(fixture.context());
        ownerBasenameReceiptStillRequiresTheExactRegisteredExecutable(tempDirectory.resolve("basename"));
    }

    private void ownerBasenameReceiptStillRequiresTheExactRegisteredExecutable(Path directory) throws Exception {
        var fixture = new Fixture(directory, true);
        var context = fixture.context();
        assertThat(context.verify(Fixture.API_PORT).parentPid()).isEqualTo(Fixture.OWNER_PID);

        var differentNode = fixture.workspace.resolve("other/node");
        fixture.write(differentNode, "different executable with the same basename");
        var owner = fixture.processes.get(Fixture.OWNER_PID);
        fixture.processes.put(Fixture.OWNER_PID,
            fixture.process(owner, owner.parentPid(), owner.startedAt(), differentNode.toString()));
        assertRefused(context);
    }

    @Test
    void rechecksTheOwnerSupervisorArgumentsAndSourceBeforeEachUse() throws Exception {
        var fixture = new Fixture(tempDirectory);
        var context = fixture.context();
        context.verify(Fixture.API_PORT);
        var supervisor = fixture.processes.get(Fixture.SUPERVISOR_PID);
        fixture.processes.put(Fixture.SUPERVISOR_PID, new RegressionOwnedRuntimeContext.ProcessIdentity(
            supervisor.pid(), supervisor.parentPid(), supervisor.startedAt(), supervisor.command(),
            List.of("-B", fixture.workspace.resolve("scripts/isolated-app-process.py").toString(),
                "_owned-supervise", "backend", Fixture.RUN_ID, "0".repeat(32))));
        assertRefused(context);
        fixture.processes.put(Fixture.SUPERVISOR_PID, supervisor);

        Files.writeString(fixture.workspace.resolve("frontend/vite.config.ts"), "changed source");
        assertRefused(context);
        Files.writeString(fixture.workspace.resolve("frontend/vite.config.ts"), "fixture:frontend/vite.config.ts");
        fixture.processes.remove(Fixture.OWNER_PID);
        assertRefused(context);
    }

    @Test
    void rejectsSameContentJournalReplacementAndLinkedControlFiles() throws Exception {
        for (var kind : List.of("inode", "symbolic", "hard")) {
            var fixture = new Fixture(tempDirectory.resolve(kind));
            var context = fixture.context();
            context.verify(Fixture.API_PORT);
            var original = Files.readAllBytes(fixture.journal);
            var retained = fixture.journal.resolveSibling("original-journal");
            Files.move(fixture.journal, retained);
            if (kind.equals("symbolic")) Files.createSymbolicLink(fixture.journal, retained);
            else if (kind.equals("hard")) Files.createLink(fixture.journal, retained);
            else fixture.write(fixture.journal, new String(original, StandardCharsets.UTF_8));
            assertRefused(context);
            assertThat(Files.readAllBytes(retained)).isEqualTo(original);
        }
    }

    @Test
    void refusesDuplicateCreationOrLiveLeaseReplacementEvenWithUnchangedJson() throws Exception {
        var duplicate = new Fixture(tempDirectory.resolve("duplicate"));
        var journalBytes = Files.readString(duplicate.journal);
        Files.writeString(duplicate.journal, journalBytes + duplicate.created + "\n");
        assertRefused(duplicate.context());

        var replacement = new Fixture(tempDirectory.resolve("lease"));
        var context = replacement.context();
        context.verify(Fixture.API_PORT);
        var next = replacement.liveFile.resolveSibling("next-active-run.json");
        replacement.write(next, Files.readString(replacement.liveFile));
        Files.move(next, replacement.liveFile, StandardCopyOption.REPLACE_EXISTING);
        assertRefused(context);
    }

    @Test
    void rechecksRegisteredDirectoriesAndRequiresTheExactListenerPort() throws Exception {
        var fixture = new Fixture(tempDirectory);
        var context = fixture.context();
        assertThatThrownBy(() -> context.verify(Fixture.API_PORT + 1)).isInstanceOf(IllegalStateException.class);
        context.verify(Fixture.API_PORT);
        Files.move(fixture.root.resolve("private"), fixture.root.resolve("private-retained"));
        fixture.directory(fixture.root.resolve("private"));
        assertRefused(context);
    }

    private static void assertRefused(RegressionOwnedRuntimeContext context) {
        assertThatThrownBy(() -> context.verify(Fixture.API_PORT))
            .isInstanceOf(IllegalStateException.class)
            .hasMessage("OWNED_RUNTIME_CONTEXT_UNPROVEN");
    }

    /** A finite on-disk RunResources receipt; only OS process observation is doubled. */
    static final class Fixture {
        static final String RUN_ID = "41ecdd37-706e-4dbe-81e6-8956622ac1b2";
        static final long OWNER_PID = 12345, SUPERVISOR_PID = 12346, MAVEN_PID = 12347, JAVA_PID = 12348;
        static final int API_PORT = 18080;
        static final String NONCE = "a".repeat(32);
        static final Instant STARTED_AT = Instant.parse("2026-10-26T01:02:03Z");
        static final String LSTART = "Mon Oct 26 01:02:03 2026";
        private static final ObjectMapper JSON = new ObjectMapper();
        private static final List<String> SOURCES = List.of(
            "scripts/helpers/regression-owned-app-processes.mjs", "scripts/isolated-app-process.py",
            "scripts/helpers/regression-owned-vite.mjs", "scripts/helpers/regression-owned-runtime-context.mjs",
            "scripts/helpers/layered-regression-resources.mjs", "scripts/helpers/regression-process-tree.mjs",
            "scripts/helpers/layered-regression-postgres.mjs", "frontend/vite.config.ts", "frontend/package-lock.json",
            "frontend/node_modules/vite/package.json", "frontend/node_modules/vite/dist/node/index.js");
        final Path workspace, root, stateFile, journal, liveFile, node, java;
        final long uid;
        final ObjectNode state = JSON.createObjectNode(), backend = JSON.createObjectNode();
        final ObjectNode created;
        final Map<Long, RegressionOwnedRuntimeContext.ProcessIdentity> processes = new HashMap<>();

        Fixture(Path base) throws Exception {
            this(base, false);
        }

        Fixture(Path base, boolean ownerBasename) throws Exception {
            directory(base);
            workspace = base.toRealPath().resolve("工作区 with spaces");
            directory(workspace);
            directory(workspace.resolve("backend"));
            root = workspace.resolve("verification/runs/A227-03/" + RUN_ID);
            directory(root);
            for (var name : List.of("tmp", "private", "build/classes", "vite-cache")) directory(root.resolve(name));
            stateFile = root.resolve("resources.json");
            journal = root.getParent().resolve("run-intents.ndjson");
            liveFile = root.getParent().resolve("active-run.json");
            write(journal, "");
            node = workspace.resolve("tools/node");
            java = workspace.resolve("tools/jdk/bin/java");
            write(node, "fixture node");
            write(java, "fixture java");
            var maven = workspace.resolve("home/.m2/wrapper/dists/apache-maven/bin/mvn");
            write(maven, "fixture maven");
            uid = ((Number) Files.getAttribute(root, "unix:uid", LinkOption.NOFOLLOW_LINKS)).longValue();
            var sourceBinding = JSON.createArrayNode();
            for (var name : SOURCES) {
                write(workspace.resolve(name), "fixture:" + name);
                sourceBinding.add(JSON.createObjectNode().put("path", name).put("sha256", sha("fixture:" + name)));
            }
            var owner = row(OWNER_PID, 100, 100, ownerBasename ? "node" : node.toString());
            var journalIdentity = identity(journal, false);
            var leaseRoot = identity(root.getParent(), true);
            var live = JSON.createObjectNode().put("scope", "A227-03").put("runId", RUN_ID)
                .put("token", "f3683acf-245c-45f4-a3c5-971a60e88642");
            live.set("owner", owner.deepCopy());
            live.set("journalIdentity", journalIdentity.deepCopy());
            write(liveFile, live.toString());
            var lease = live.deepCopy().put("status", "CREATED");
            lease.set("identity", metadata(liveFile));
            lease.set("rootIdentity", leaseRoot.deepCopy());
            var rootIdentity = metadata(root);
            created = JSON.createObjectNode().put("event", "created").put("scope", "A227-03").put("runId", RUN_ID);
            created.set("rootIdentity", rootIdentity.deepCopy());
            var leaseCreated = live.deepCopy().put("event", "lease-created");
            leaseCreated.set("identity", lease.get("identity").deepCopy());
            leaseCreated.set("rootIdentity", leaseRoot.deepCopy());
            write(journal, leaseCreated + "\n" + created + "\n");
            state.put("version", 1).put("owner", "A227-03").put("scope", "A227-03").put("runId", RUN_ID)
                .put("root", root.toString());
            state.set("rootIdentity", rootIdentity);
            state.set("parent", owner);
            state.set("lease", lease);
            var resources = state.putArray("resources");
            for (var name : List.of("tmp", "private", "build", "vite-cache")) {
                var tree = resource("tree", name).put("status", "CREATED");
                tree.set("identity", metadata(root.resolve(name)));
                resources.add(tree);
            }
            var descriptor = JSON.createObjectNode().put("version", 1).put("kind", "jdy-regression-owned-http-ui")
                .put("taskId", "A227-03").put("runId", RUN_ID);
            descriptor.putObject("ports").put("api", API_PORT).put("frontend", 15173).put("postgres", 15432).put("redis", 16379);
            descriptor.putObject("containers").put("postgres", "1".repeat(64)).put("redis", "2".repeat(64));
            for (var role : List.of("postgres", "redis")) {
                resources.add(resource("container", "runtime-" + role).put("role", role).put("status", "CREATED")
                    .put("id", descriptor.path("containers").path(role).asText())
                    .put("port", descriptor.path("ports").path(role).asInt()).putNull("pending"));
            }
            state.putObject("ownedRuntimeServices").put("version", 1).put("scope", "A227-03").put("runId", RUN_ID).put("phase", "READY");
            var applications = state.putObject("ownedApplications").put("version", 1).put("scope", "A227-03").put("runId", RUN_ID)
                .put("backendFingerprint", "b".repeat(64));
            applications.set("descriptor", descriptor);
            applications.set("sourceBinding", sourceBinding);
            applications.putObject("toolchain").put("home", workspace.resolve("home").toString())
                .put("javaHome", java.getParent().getParent().toString()).put("cachedMaven", maven.toString())
                .put("nodeExecutable", node.toString());
            backend.setAll(resource("process", "application-backend"));
            backend.put("role", "backend").put("status", "CREATED").put("nonce", NONCE).put("groupId", SUPERVISOR_PID)
                .put("launchIntent", true).put("launchPayloadSha256", "c".repeat(64));
            var ledger = backend.putArray("ledger");
            ledger.add(proof(SUPERVISOR_PID, OWNER_PID, "/usr/bin/python3", "root"));
            ledger.add(proof(MAVEN_PID, SUPERVISOR_PID, java.toString(), "descendant"));
            ledger.add(proof(JAVA_PID, MAVEN_PID, java.toString(), "descendant"));
            resources.add(backend);
            processes.put(OWNER_PID, new RegressionOwnedRuntimeContext.ProcessIdentity(OWNER_PID, 100, STARTED_AT, node.toString(), List.of()));
            processes.put(SUPERVISOR_PID, new RegressionOwnedRuntimeContext.ProcessIdentity(SUPERVISOR_PID, OWNER_PID, STARTED_AT,
                "/usr/bin/python3", List.of("-B", workspace.resolve("scripts/isolated-app-process.py").toString(),
                    "_owned-supervise", "backend", RUN_ID, NONCE)));
            processes.put(MAVEN_PID, new RegressionOwnedRuntimeContext.ProcessIdentity(MAVEN_PID, SUPERVISOR_PID, STARTED_AT, java.toString(), List.of()));
            processes.put(JAVA_PID, new RegressionOwnedRuntimeContext.ProcessIdentity(JAVA_PID, MAVEN_PID, STARTED_AT, java.toString(), List.of()));
            save();
        }

        RegressionOwnedRuntimeContext context() {
            return context(root.resolve("tmp"), root.resolve("build/classes"));
        }

        RegressionOwnedRuntimeContext context(Path temporaryDirectory, Path codeSource) {
            return new RegressionOwnedRuntimeContext(workspace.resolve("backend"), temporaryDirectory, codeSource,
                JAVA_PID, uid, ZoneId.of("UTC"), processes::get);
        }

        RegressionOwnedRuntimeContext.ProcessIdentity process(RegressionOwnedRuntimeContext.ProcessIdentity previous,
                long parentPid, Instant startedAt, String command) {
            return new RegressionOwnedRuntimeContext.ProcessIdentity(previous.pid(), parentPid, startedAt, command, previous.arguments());
        }

        ObjectNode descriptor() { return (ObjectNode) state.path("ownedApplications").path("descriptor"); }
        void save() throws Exception { write(stateFile, state.toString()); }

        private ObjectNode resource(String kind, String relative) {
            return JSON.createObjectNode().put("kind", kind).put("relative", relative).put("owner", RUN_ID).put("scope", "A227-03");
        }

        private ObjectNode row(long pid, long parentPid, long pgid, String command) throws Exception {
            return JSON.createObjectNode().put("pid", pid).put("parentPid", parentPid).put("pgid", pgid)
                .put("lstart", LSTART).put("commandFingerprint", sha(command));
        }

        private ObjectNode proof(long pid, long parentPid, String command, String proof) throws Exception {
            return JSON.createObjectNode().put("pid", pid).put("parentPidAtProof", parentPid).put("pgidAtProof", SUPERVISOR_PID)
                .put("lstart", LSTART).put("commandFingerprint", sha(command)).put("proof", proof);
        }

        private ObjectNode identity(Path file, boolean directory) throws Exception {
            var attributes = Files.readAttributes(file, "unix:dev,ino,uid", LinkOption.NOFOLLOW_LINKS);
            return JSON.createObjectNode().put("device", ((Number) attributes.get("dev")).longValue())
                .put("inode", ((Number) attributes.get("ino")).longValue()).put("uid", ((Number) attributes.get("uid")).longValue())
                .put("kind", directory ? "directory" : "file");
        }

        private ObjectNode metadata(Path file) throws Exception {
            var directory = Files.isDirectory(file, LinkOption.NOFOLLOW_LINKS);
            var result = identity(file, directory);
            var attributes = Files.readAttributes(file, "unix:nlink,size,lastModifiedTime,ctime", LinkOption.NOFOLLOW_LINKS);
            result.put("nlink", ((Number) attributes.get("nlink")).longValue()).put("size", ((Number) attributes.get("size")).longValue())
                .put("mtimeMs", epochMillis((FileTime) attributes.get("lastModifiedTime")))
                .put("ctimeMs", epochMillis((FileTime) attributes.get("ctime")));
            if (!directory) result.put("sha256", sha(Files.readString(file)));
            return result;
        }

        private static double epochMillis(FileTime value) {
            var instant = value.toInstant();
            return instant.getEpochSecond() * 1000.0 + instant.getNano() / 1_000_000.0;
        }

        void directory(Path path) throws Exception {
            if (Files.exists(path)) return;
            directory(path.getParent());
            Files.createDirectory(path);
            Files.setPosixFilePermissions(path, PosixFilePermissions.fromString("rwx------"));
        }

        void write(Path path, String value) throws Exception {
            directory(path.getParent());
            Files.writeString(path, value);
            Files.setPosixFilePermissions(path, PosixFilePermissions.fromString("rw-------"));
        }

        static String sha(String value) throws Exception {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8)));
        }
    }
}

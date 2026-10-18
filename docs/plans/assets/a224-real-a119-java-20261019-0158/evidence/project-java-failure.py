"""Read fixed private logs only after reviewed closed-exit proof; emit allowlists.

No XML, POM, environment, credential, journal, command, or network access.
Importing this module performs no reads. Only root may execute the explicit CLI.
"""
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import sys

RUN_ID = "ce81d7bc90e54ab387bb1dfa79ffeb67"
OWNED = Path("/private/tmp/a119-agent." + RUN_ID)
EVIDENCE = Path("/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-real-a119-java-20261019-0158/evidence")
EXIT_PROJECTION = EVIDENCE / "maven-exit-public-v2.json"
EXIT_PROJECTION_SHA = "a6172ddecfd372eccc728915282fd276fe561dc326b8ab3c2a3cb661b94295e8"
RAW_EXIT_SHA = "0dd63e6e76deb3e0eef3fc4671e4eef26bd6c6e8c8502ffe3c9e2037f59ef758"
REPO = Path("/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository")
PUBLIC_INPUTS = (
    (REPO / "tools/a224-real-a119-java106/inputs/CLOSURE.json", "501df01a93ad9ccf6647ad138d9c46f6fd61fe27c20273eb04fbfe49bc5b3744"),
    (REPO / "tools/a224-real-a119-java106/inputs/ORIGINAL-SOURCES.json", "3ad36c0c7242c6afd26925d0c7142e086995b8d919df5c0e9ab6e15d8a85f029"),
    (REPO / "docs/plans/assets/a224-real-a151-20261019-0133/evidence/next-java106-execution-readiness.json", "e50c147702851c4761588e927e163f164109e254555c750b96e137ac186b5b8e"),
)
LOG_NAMES = ("maven.stdout.log", "maven.stderr.log")
MAX_LOG_BYTES = 16 * 1024 * 1024
MARKERS = (
    ("BUILD_FAILURE", r"\bBUILD FAILURE\b"),
    ("DEPENDENCY_RESOLUTION", r"Could not resolve dependencies|Failed to collect dependencies|Could not find artifact|DependencyResolutionException|ArtifactResolutionException"),
    ("OFFLINE_ARTIFACT_UNAVAILABLE", r"Cannot access[^\r\n]{0,2048}offline|has not been downloaded|Cannot resolve[^\r\n]{0,2048}offline"),
    ("PLUGIN_EXECUTION", r"Failed to execute goal|PluginExecutionException|PluginResolutionException|NoPluginFoundForPrefixException"),
    ("COMPILATION_FAILURE", r"COMPILATION ERROR|Compilation failure|CompilationFailureException"),
    ("TEST_FAILURE", r"There are test failures|Tests run:\s*\d+,\s*Failures:\s*[1-9]|Tests run:[^\r\n]{0,128}Errors:\s*[1-9]"),
    ("PROVIDER_MARKER", r"JUnitPlatformProvider|SurefireExecutionException|Failed to execute tests"),
    ("FORK_FAILURE", r"forked VM terminated|Error occurred in starting fork|SurefireBooterForkException|There was an error in the forked process|Could not start fork"),
    ("CONNECTION_FAILURE", r"Connection refused|Connection reset|ConnectException|UnknownHostException|SQLNonTransientConnectionException|could not connect|Connection timed out"),
    ("NO_TESTS_MARKER", r"No tests were executed|No tests matching pattern"),
)


class _Refused(Exception):
    pass


def _check(value):
    if not value:
        raise _Refused()


def _identity(info):
    return tuple(getattr(info, k) for k in ("st_dev", "st_ino", "st_uid", "st_gid", "st_mode", "st_nlink", "st_size", "st_mtime_ns", "st_ctime_ns"))


def _canonical(path, exists=True):
    _check(path.is_absolute() and path.resolve(strict=exists) == path)
    for part in (path, *path.parents):
        try:
            _check(not stat.S_ISLNK(os.lstat(part).st_mode))
        except FileNotFoundError:
            _check(not exists)


def _private_directory(path):
    _canonical(path)
    info = os.lstat(path)
    _check(stat.S_ISDIR(info.st_mode) and info.st_uid == os.getuid() and stat.S_IMODE(info.st_mode) == 0o700)
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        _check(_identity(info) == _identity(os.fstat(fd)))
    finally:
        os.close(fd)
    _check(_identity(info) == _identity(os.lstat(path)))
    return _identity(info)


def _read(path, *, private, maximum):
    _canonical(path)
    before = os.lstat(path)
    _check(stat.S_ISREG(before.st_mode) and before.st_uid == os.getuid() and before.st_nlink == 1
           and 0 <= before.st_size <= maximum
           and (stat.S_IMODE(before.st_mode) == 0o600 if private else before.st_mode & 0o022 == 0))
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    try:
        with os.fdopen(fd, "rb") as handle:
            fd = None
            _check(_identity(before) == _identity(os.fstat(handle.fileno())))
            data = handle.read(maximum + 1)
            _check(len(data) == before.st_size and len(data) <= maximum)
            _check(_identity(before) == _identity(os.fstat(handle.fileno())))
    finally:
        if fd is not None:
            os.close(fd)
    _canonical(path)
    _check(_identity(before) == _identity(os.lstat(path)))
    return data, _identity(before), {"path": str(path), "sha256": hashlib.sha256(data).hexdigest(), "bytes": len(data)}


def _public_json(path, digest):
    data, identity, pin = _read(path, private=False, maximum=2 * 1024 * 1024)
    _check(pin["sha256"] == digest)
    return json.loads(data), (identity, pin)


def _allowlists():
    loaded = [_public_json(path, digest)[0] for path, digest in PUBLIC_INPUTS]
    closure, original, readiness = loaded
    _check(len(closure["backend"]) == 406 and len(original["methods"]) == 8
           and sum(map(len, original["methods"].values())) == 34)
    backend = Path(closure["backendRoot"])
    sources = {str(Path(row["path"]).relative_to(backend)) for row in closure["backend"] if row["path"].endswith(".java")}
    repository = Path(closure["repositoryRoot"])
    coordinates = set()
    for row in closure["repository"]:
        parts = Path(row["path"]).relative_to(repository).parts
        if len(parts) >= 4:
            group, artifact, version, file = ".".join(parts[:-3]), *parts[-3:]
            if file in (artifact + "-" + version + ".jar", artifact + "-" + version + ".pom"):
                coordinates.add(":".join((group, artifact, version)))
    graph = readiness["dependencyReadiness"]
    for root in graph["publishedPomGraph"]["roots"]:
        coordinates.update(root["coordinates"])
    coordinates.update(graph["shadeCorrection"]["coordinates"])
    return sources, original["methods"], coordinates


def _classify(text, sources, methods, coordinates):
    # Every emitted string is selected from a fixed or pinned public allowlist.
    markers = [name for name, pattern in MARKERS if re.search(pattern, text, re.IGNORECASE)]
    known, unknown = set(), False
    for match in re.finditer(r"(?<![A-Za-z0-9_.-])[A-Za-z0-9_.-]+(?::[A-Za-z0-9_.-]+){2,5}(?![A-Za-z0-9_.-])", text):
        parts = match.group().split(":")
        candidates = [":".join(parts[:3])]
        if len(parts) >= 4 and parts[2] in ("jar", "pom", "maven-plugin", "test-jar"):
            candidates.append(":".join((parts[0], parts[1], parts[3])))
        allowed = coordinates.intersection(candidates)
        known.update(allowed)
        unknown |= not bool(allowed)
    locations = set()
    for match in re.finditer(r"(?<![A-Za-z0-9_./-])(?P<path>(?:/[^:\r\n]+/)?src/(?:main|test)/java/[A-Za-z0-9_/$.-]+\.java):\[(?P<line>[1-9][0-9]{0,6})(?:,[0-9]{1,7})?\]", text):
        candidate = match.group("path")
        prefix = str(OWNED / "backend") + "/"
        if candidate.startswith(prefix):
            candidate = candidate[len(prefix):]
        if candidate in sources:
            locations.add((candidate, int(match.group("line"))))
    classes, cases = [], []
    for name, names in methods.items():
        if re.search(r"(?<![A-Za-z0-9_.$])" + re.escape(name) + r"(?![A-Za-z0-9_$])", text):
            classes.append(name)
        for method in names:
            if re.search(r"(?<![A-Za-z0-9_.$])" + re.escape(name) + r"[.#]" + re.escape(method) + r"(?![A-Za-z0-9_$])", text):
                cases.append({"className": name, "methodName": method})
    return {"markers": markers or ["UNCLASSIFIED_FAILURE"], "knownCoordinates": sorted(known),
            "unknownCoordinateObserved": unknown,
            "sourceLocations": [{"path": path, "line": line} for path, line in sorted(locations)],
            "mentionedClasses": classes, "mentionedMethods": cases}


def _directory_present(path):
    _canonical(path, exists=False)
    try:
        _private_directory(path)
        return True
    except FileNotFoundError:
        return False


def _metadata(methods):
    target = OWNED / "backend/target"
    result = {"classesDirectoryPresent": _directory_present(target / "classes"),
              "testClassesDirectoryPresent": _directory_present(target / "test-classes")}
    directory = target / "a119-surefire-reports"
    present = _directory_present(directory)
    before = _private_directory(directory) if present else None
    expected = {"TEST-" + name + ".xml" for name in methods}
    names = set(os.listdir(directory)) if present else set()
    rows = []
    for name in methods:
        file = directory / ("TEST-" + name + ".xml")
        exists = file.name in names
        if exists:
            info = os.lstat(file)
            _check(stat.S_ISREG(info.st_mode) and not stat.S_ISLNK(info.st_mode)
                   and info.st_uid == os.getuid() and stat.S_IMODE(info.st_mode) == 0o600)
        rows.append({"className": name, "present": exists})
    if present:
        _check(before == _private_directory(directory))
    result.update({"expectedReports": rows, "unknownReportDirectoryEntryCount": len(names - expected)})
    return result


def _project():
    proof, proof_pin = _public_json(EXIT_PROJECTION, EXIT_PROJECTION_SHA)
    _check(proof["runId"] == RUN_ID and proof["metadataProjectionComplete"] is True)
    record = proof["exit"]
    _check(record["exitCode"] == 1 and record["signal"] is None
           and all(record[k] is True for k in ("childWaitCompleted", "processGroupEmpty", "outputDescriptorsClosed", "originalBatchInvoked"))
           and record["cancelledOrTimedOut"] is False)
    _check(proof["exitReceiptPin"] == {"path": str(OWNED / "exit.json"), "sha256": RAW_EXIT_SHA, "size": 292})
    owned_before = _private_directory(OWNED)
    sources, methods, coordinates = _allowlists()
    logs = [_read(OWNED / name, private=True, maximum=MAX_LOG_BYTES) for name in LOG_NAMES]
    result = _classify("\n".join(data.decode("utf-8", errors="replace") for data, _, _ in logs), sources, methods, coordinates)
    metadata = _metadata(methods)
    for name, (_, identity, pin) in zip(LOG_NAMES, logs):
        _, after_identity, after_pin = _read(OWNED / name, private=True, maximum=MAX_LOG_BYTES)
        _check(identity == after_identity and pin == after_pin)
    _check(owned_before == _private_directory(OWNED))
    _check(proof_pin == _public_json(EXIT_PROJECTION, EXIT_PROJECTION_SHA)[1])
    return {"kind": "ALLOWLISTED_PRIVATE_MAVEN_FAILURE_DIAGNOSTIC", "runId": RUN_ID,
            "exitProjection": proof_pin[1], "rawExitReceiptSha256": RAW_EXIT_SHA,
            "logPins": [pin for _, _, pin in logs], "diagnostic": result, "metadata": metadata,
            "methodExecutionCountInferred": False, "rawContentPublished": False,
            "actualBusinessRerun": False, "xmlContentRead": False}


def project_fixed_run():
    try:
        return _project()
    except Exception:
        pass
    raise ValueError("A119_FAILURE_DIAGNOSTIC_REFUSED") from None


if __name__ == "__main__":
    if sys.argv[1:] != ["--project-fixed-run"]:
        raise SystemExit("A119_EXPLICIT_FIXED_DIAGNOSTIC_MODE_REQUIRED")
    try:
        print(json.dumps(project_fixed_run(), sort_keys=True))
    except Exception:
        print(json.dumps({"kind": "A119_FAILURE_DIAGNOSTIC_REFUSED"}))
        raise SystemExit(1)

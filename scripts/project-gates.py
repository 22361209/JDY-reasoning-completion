#!/usr/bin/env python3
"""Supervised project gates. Persist only allowlisted counters and receipts."""
import argparse
import contextlib
from concurrent.futures import ThreadPoolExecutor, as_completed
import base64
from contextlib import contextmanager
import hashlib
import json
import os
from pathlib import Path
import platform
import re
import secrets
import shutil
import signal
import subprocess as sp
import sys
sys.dont_write_bytecode = True
import tempfile
import time

import dbpt_runtime as db
import gate_receipts
import test_filter
from dbpt_runtime import require

ROOT = db.ROOT
BACK = ROOT / "backend"
CFG = db.runtime()
EXPECTED = CFG["expected"]
MIB = 1024**2


def output(*args, cwd=ROOT):
    return sp.check_output(args, cwd=cwd, text=True, stderr=sp.DEVNULL).strip()


def head():
    return output("git", "rev-parse", "HEAD")


def credentials():
    return dict(BLD_DB_PASSWORD=secrets.token_hex(32), BLD_MAINTENANCE_DB_PASSWORD=secrets.token_hex(32),
                BLD_BOOTSTRAP_ADMIN="owner_"+secrets.token_hex(6), BLD_BOOTSTRAP_PASSWORD=secrets.token_urlsafe(32),
                BLD_TENANT_CREDENTIAL_KEY=base64.b64encode(secrets.token_bytes(32)).decode(),
                BLD_PRODUCTION_PREVIEW_KEY=base64.b64encode(secrets.token_bytes(32)).decode())


def check_credentials(values):
    for name in ("BLD_PRODUCTION_PREVIEW_KEY", "BLD_TENANT_CREDENTIAL_KEY"):
        require(len(base64.b64decode(values.get(name, ""), validate=True)) == 32, "Invalid signing material")
    for name in ("BLD_BOOTSTRAP_ADMIN", "BLD_BOOTSTRAP_PASSWORD", "BLD_MAINTENANCE_DB_PASSWORD", "BLD_DB_PASSWORD"):
        require(bool(values.get(name)), "Missing temporary credentials")


deferred_signals = db.deferred_signals


def stop_group(proc):
    db.stop_group(proc, 15, 5)


@contextmanager
def child(cmd, *, receipt=None, **options):
    proc = None
    try:
        with deferred_signals():
            proc = sp.Popen(cmd, start_new_session=True, **options)
            db.event("group", proc.pid)
        yield proc
    finally:
        primary = sys.exc_info()[1]
        if proc is None:
            raise
        done = False
        try:
            with deferred_signals():
                stop_group(proc)
                db.event("gone", proc.pid)
                done = True
                if receipt is not None:
                    receipt.append(True)
        except BaseException as error:
            if not done and receipt is not None:
                receipt.append(False)
            if primary is None:
                raise
            primary.add_note("Process cleanup: " + type(error).__name__)
        finally:
            for pipe in (proc.stdin, proc.stdout, proc.stderr):
                if pipe is not None:
                    with contextlib.suppress(OSError):
                        pipe.close()


def chrome(summary, work, values):
    import io
    logs = io.StringIO()
    summary["chromeResources"] = []
    reaped = []
    try:
        with contextlib.redirect_stdout(logs):
            chrome_stack(summary, work, values, reaped)
    finally:
        summary["processesReaped"] = all(reaped)
        text = logs.getvalue()
        summary["chromeResources"] = [dict(id=i, volume=v) for i, v in
                                      re.findall(r"^Removed ([a-f0-9]{64}) ([a-f0-9]{64})$", text, re.M)]
    summary["chromeResources"] = receipts(text, ["pg", "redis"])
    require(summary["processesReaped"], "Process cleanup failed")


def chrome_stack(summary, work, values, reaped):
    check_credentials(values)
    cp = work / "cp"
    target = work / "target"
    output("./mvnw", "-o", "-q", "compile", "dependency:build-classpath", f"-Dmdep.outputFile={cp}",
           f"-Dbld.build.directory={target}", cwd=BACK)
    bootstrap = {k: values[k] for k in ("BLD_DB_PASSWORD", "BLD_MAINTENANCE_DB_PASSWORD")}
    with db.postgres(secrets.token_hex(32), bootstrap):
        with db.service("redis", os.environ["DBPT_RUN_ID"]) as (_, port, _):
            env = dict(os.environ, **bootstrap)
            env.update(values)
            env.update(BLD_DB_USERNAME="erp_platform_runtime", BLD_MAINTENANCE_DB_USERNAME="erp_maintenance",
                       BLD_SERVER_PORT="0", BLD_REDIS_HOST="127.0.0.1", BLD_REDIS_PORT=port,
                       SERVER_ADDRESS="127.0.0.1", GATE_SHA=summary["sha"])
            cmd = ["java", "-Xmx"+str(CFG["limitsMiB"]["jvm"])+"m", "-cp",
                   str(target/"classes")+os.pathsep+cp.read_text().strip(), "com.bld.erp.BldErpApplication"]
            log = work / "startup"
            with log.open("w") as stream, child(cmd, receipt=reaped, env=env, cwd=work, stdout=stream, stderr=sp.STDOUT) as java:
                summary["javaPid"] = java.pid
                for _ in range(360):
                    text = log.read_text()
                    match = re.search(r"Tomcat started on port (\d+)", text)
                    if match and "Started BldErpApplication" in text:
                        break
                    require(java.poll() is None, "JVM startup failed")
                    time.sleep(.25)
                else:
                    raise RuntimeError("JVM startup timeout")
                node_env = {k: env[k] for k in ("PATH", "HOME", "TMPDIR", "DBPT_RUN_ID", "DBPT_PG_ID",
                            "DBPT_PG_VOLUME", "GATE_SHA", "BLD_BOOTSTRAP_ADMIN", "BLD_BOOTSTRAP_PASSWORD") if k in env}
                node_env.update(GATE_PORT=db.port_number(match[1]), GATE_WORK_DIR=str(work),
                                GATE_DIST_DIR=str(work/"dist"))
                with child(["node", "scripts/chrome-write.mjs"], receipt=reaped, env=node_env, stdout=sp.PIPE,
                           stderr=sp.PIPE, text=True) as node:
                    summary["nodePid"] = node.pid
                    summary["chrome"] = chrome_result(node, summary["sha"], summary)


def chrome_result(node, sha, summary=None):
    result, stderr = node.communicate(timeout=150)
    if summary is not None:
        detail = failure("chrome", node.returncode)
        match = re.search(r"^Chrome failure ([a-z-]+) ", (stderr or "")[:8192], re.M)
        detail["step"] = match[1] if match and match[1] in CHROME_STEPS else "UNKNOWN"
        summary["failure"] = detail
    require(node.returncode == 0, "Chrome write failed")
    receipt = json.loads(result)
    require(receipt["sha"] == sha, "Chrome SHA drift")
    states = [dict(status=status, version=i, txns=i, net=qty, reversals=int(i==2), balance=qty)
              for i, (status, qty) in enumerate(zip(("DRAFT", "AUDITED", "DRAFT"), (0, 2, 0)))]
    expected = dict(sha=sha, login=True, account="FIRST", reload=True, lock=True, states=states,
                    denied=403, writeDenied=403, stale=409, consoleErrors=0, pageErrors=0,
                    serverErrors=0, requestFailed=0)
    require(json.dumps(receipt, sort_keys=True) == json.dumps(expected, sort_keys=True), "Incomplete Chrome receipt")
    if summary is not None:
        summary.pop("failure")
    return expected


def versions(actual, ci):
    for key in ("node", "npm", "jdk", "maven", "playwright", "chromium"):
        require(actual[key] == CFG[key], key + " version drift")
    require(actual["python"] >= CFG["python"], "Python version drift")
    vendors = CFG["vendors"]["ci" if ci or sys.platform != "darwin" else "macOS"]
    require(actual["vendor"] in vendors, "JDK distribution drift")
    if ci:
        require(actual["runner"] == CFG["runner"], "Runner drift")


def resources(host_disk, docker_disk, host_ram, docker_ram, command="all"):
    limits = CFG["limitsMiB"]
    containers = sum(CFG[n]["memoryMiB"] for n in ("pg", "redis"))
    require(host_disk >= limits["hostDisk"] and docker_disk >= limits["dockerDisk"], "Insufficient disk")
    # Four Surefire heaps plus Maven launchers. Drill and Chrome may each own a PG.
    extra_pg = CFG["pg"]["memoryMiB"] if command in ("all", "preflight") else 0
    shards = 4 * (1024 + 256) if command in ("all", "preflight", "backend", "module") else 0
    require(docker_ram >= containers + extra_pg and
            host_ram >= max(limits["node"], shards + containers, 2 * limits["jvm"] + containers,
                            limits["jvm"] + limits["chrome"] + containers + extra_pg), "Insufficient memory")


def host_memory():
    if sys.platform == "darwin":
        stats = output("vm_stat")
        size = int(re.search(r"page size of (\d+)", stats)[1])
        return sum(int(re.search("Pages "+key+r":\s+(\d+)", stats)[1])
                   for key in ("free", "inactive", "speculative")) * size // MIB
    memory = int(re.search(r"MemAvailable:\s+(\d+)", Path("/proc/meminfo").read_text())[1])*1024
    for filename in ("/sys/fs/cgroup/memory.max", "/sys/fs/cgroup/memory/memory.limit_in_bytes"):
        path = Path(filename)
        if path.exists():
            limit = path.read_text().strip()
            if limit.isdecimal():
                usage = path.with_name("memory.current" if path.name == "memory.max" else "memory.usage_in_bytes")
                memory = min(memory, int(limit) - int(usage.read_text()))
    return memory // MIB


@deferred_signals()
def disk_probe(summary):
    # Ask the daemon's data filesystem, including on Docker Desktop.
    image, _, memory, _ = db.service_spec("redis")
    run = secrets.token_hex(16)
    cid = db.docker("create", "--label", db.LABEL+"="+run, "--network", "none",
                    "--memory", f"{memory}m", "--entrypoint", "sh", image, "-ec",
                    "df -Pk /data; grep ^MemAvailable: /proc/meminfo")
    require(re.fullmatch("[a-f0-9]{64}", cid), "Probe identity")
    try:
        lines = db.docker("start", "-a", cid).splitlines()
        free = int(lines[-2].split()[3]) // 1024
        available = int(lines[-1].split()[1]) // 1024
    finally:
        _, volume = db.inspect_owned(cid, run, "redis")
        db.remove(cid, run, "redis", volume)
        summary["probe"] = [cid, volume]
    return free, available


def preflight(summary):
    ci = any(k in os.environ for k in test_filter.CI)
    runtime = ROOT/"node_modules/playwright-core"
    lock = json.loads((ROOT/"package-lock.json").read_text())["packages"]["node_modules/playwright-core"]
    require(lock["version"] == CFG["playwright"], "Playwright lock drift")
    tools = gate_receipts.tool_versions()
    java = tools["java"][2]
    osinfo = platform.freedesktop_os_release() if sys.platform == "linux" else {}
    actual = dict(node=tools["node"][2].removeprefix("v"), npm=output("npm", "-v"),
                  toolDigest=gate_receipts.tool_digest(tools),
                  python=list(sys.version_info[:2]), jdk=int(re.search(r'version "(\d+)', java)[1]),
                  maven=re.search(r"^Apache Maven (\d+\.\d+\.\d+)\b", output("./mvnw", "-v", cwd=BACK))[1],
                  playwright=lock["version"], chromium=CFG["chromium"],
                  vendor=next((v for v in ("Homebrew", "Temurin") if v in java), "unknown"),
                  runner=osinfo.get("ID", "")+"-"+osinfo.get("VERSION_ID", "") if osinfo else platform.system())
    versions(actual, ci)
    if not runtime.exists():
        output("npm", "ci", "--ignore-scripts")
    browsers = json.loads((runtime/"browsers.json").read_text())["browsers"]
    actual.update(playwright=json.loads((runtime/"package.json").read_text())["version"],
                  chromium=next(x["revision"] for x in browsers if x["name"] == "chromium"))
    versions(actual, ci)
    summary["versions"] = actual
    summary["images"] = {k: CFG[k] for k in ("pg", "redis")}
    exe = Path(output("node", "-p", "require('playwright-core').chromium.executablePath()"))
    require(exe == exe.resolve(strict=True) and os.access(exe, os.X_OK)
            and "chromium-"+CFG["chromium"] in exe.parts, "Browser drift")
    revision = next(x["revision"] for x in browsers if x["name"] == "chromium-headless-shell")
    require(revision == CFG["chromium"], "Shell revision drift")
    mac = sys.platform == "darwin"
    arch = "arm64" if platform.machine() in ("arm64", "aarch64") else "x64"
    cache = Path.home() / ("Library/Caches" if mac else ".cache") / "ms-playwright"
    folders = ["mac-"+arch] if mac else ["linux-"+arch, "linux64"]
    shells = [cache/("chromium_headless_shell-"+revision)/("chrome-headless-shell-"+folder)/
              "chrome-headless-shell" for folder in folders]
    require(any(f.is_file() and f.resolve() == f and os.access(f, os.X_OK) for f in shells), "Shell drift")
    docker_ram = int(db.docker("info", "--format", "{{.MemTotal}}")) // MIB
    disk, ram = shutil.disk_usage(ROOT).free // MIB, host_memory()
    resources(disk, float("inf"), ram, docker_ram, summary["command"])
    require(set(CFG["platforms"]) == {"linux/amd64", "linux/arm64"}, "Platform drift")
    for kind in ("pg", "redis"):
        image = CFG[kind]["image"]
        require(re.fullmatch(r"(?:postgres:16|redis:7)@sha256:[0-9a-f]{64}", image), "Image pin")
        info, = json.loads(db.docker("image", "inspect", image))
        require(info["Os"]+"/"+info["Architecture"] in CFG["platforms"] and
                any(ref.endswith("@"+image.split("@")[1]) for ref in info["RepoDigests"]), "Image drift")
    free, available = disk_probe(summary)
    docker_ram = min(docker_ram, available)
    resources(disk, free, ram, docker_ram, summary["command"])
    summary["capacityMiB"] = dict(hostDisk=disk, hostMemory=ram, dockerDisk=free, dockerMemory=docker_ram)


def digest(work):
    dist = work/"dist"
    require(dist.resolve() == dist, "External asset")
    require((dist/"index.html").is_file(), "Missing frontend")
    h = hashlib.sha256()
    for file in sorted(dist.rglob("*")):
        require(not file.is_symlink(), "External asset")
        if file.is_file():
            h.update(str(file.relative_to(dist)).encode()+b"\0"+hashlib.sha256(file.read_bytes()).digest())
    return h.hexdigest()


def checkout(sha):
    require(re.fullmatch("[0-9a-f]{40}", sha) and head() == sha and
            not output("git", "status", "--porcelain", "--untracked-files=all", "--ignore-submodules=none"), "Checkout drift")


def stage_boundary(summary, prefix):
    if prefix:
        prefix.verify_inputs()  # Includes checkout, actual working bytes, modes and selection.
    else:
        checkout(summary["sha"])
        digest = summary.get("versions", {}).get("toolDigest")
        if digest:
            require(digest == gate_receipts.tool_digest(gate_receipts.tool_versions()), "Gate tools changed")


def base_ref():
    base = os.getenv("BASE_SHA")
    if base and base.strip("0"):
        require(re.fullmatch("[a-f0-9]{40}", base), "Invalid base SHA")
    elif os.getenv("GITHUB_ACTIONS"):
        base = "refs/remotes/origin/" + os.environ["DEFAULT_BRANCH"]
    else:
        base = "main"
    return output("git", "rev-parse", "--verify", base+"^{commit}")


def base_sha():
    base = base_ref()
    fork = sp.run(["git", "merge-base", base, "HEAD"], capture_output=True, text=True)
    if fork.returncode == 1 and output("git", "rev-parse", "--is-shallow-repository") == "false":
        return output("git", "hash-object", "-t", "tree", "/dev/null")
    fork.check_returncode()
    return fork.stdout.strip()


def timed(summary, key, action):
    start = time.monotonic()
    summary["stage"] = key
    try:
        return action()
    except Exception as error:
        if key in ("node", "python", "slice1", "slice3a", "drill", "chrome"):
            summary.setdefault("failure", failure(key, getattr(error, "returncode", None)))
        raise
    finally:
        summary["seconds"][key] = round(time.monotonic()-start, 3)


# Node emits per-file summaries for node:test, but a bare script is a single
# wrapper pass. For that one script require its own 17 checks as well.
HEALTH = "scripts/tests/a220-health-request.test.mjs"
REPORTER = r"""
import {resolve} from "node:path";
export default async function* (events) {
  const health = "scripts/tests/a220-health-request.test.mjs";
  let log = "";
  for await (const {type, data} of events) {
    if (type === "test:fail") {
      const error = data.details?.error;
      yield JSON.stringify({type, file:data.file, line:data.line, code:error?.cause?.code ?? error?.code}) + "\n";
    } else if (type === "test:summary" && data.file) {
      yield JSON.stringify(data) + "\n";
    } else if (data.file && resolve(data.file) === resolve(health) && type === "test:stdout") {
      log += data.message;
    } else if (data.file && resolve(data.file) === resolve(health) && type === "test:pass" && data.name === health) {
      const report = JSON.parse(log.slice(log.indexOf("{\n")));
      const success = !data.skip && !data.todo && report.ok && report.failed === 0 &&
        report.passed === 17 && report.count === 17 && report.unhandledRejections.length === 0 &&
        report.cases.length === 17 && report.cases.every(c => c.ok === true);
      yield JSON.stringify({file:health, success, scriptChecks:report.passed}) + "\n";
    }
  }
}
"""


def node_result(tap, events, files):
    total = EXPECTED["nodeTests"]
    names = {str(Path(f).relative_to(ROOT) if Path(f).is_absolute() else f) for f in files}
    require(len(names) == len(files) == EXPECTED["nodeFiles"], "Node files")
    footer = re.search(r"^1\.\.(\d+)\n# tests (\d+)\n# suites 0\n# pass (\d+)\n# fail 0\n"
                       r"# cancelled 0\n# skipped 0\n# todo 0\n# duration_ms \d+(?:\.\d+)?\n?\Z", tap, re.M)
    require(tap.startswith("TAP version 13\n") and footer and int(footer[2]) == int(footer[3]) == total
            and len(re.findall(r"^# tests ", tap, re.M)) == 1 and not re.search(r"^not ok ", tap, re.M),
            "Node TAP summary")
    per_file = {}
    plan = 0
    for line in events.splitlines():
        row = json.loads(line)
        require(row.get("type") != "test:fail", "Node failure event")
        file = Path(row["file"])
        name = str(file.relative_to(ROOT) if file.is_absolute() else file)
        require(name in names and name not in per_file and row["success"] is True, "Node file result")
        if name == HEALTH:
            require(row.get("scriptChecks") == 17, "Health script checks")
            plan += 1
            per_file[name] = 1
        else:
            counts = row["counts"]
            n = counts["tests"]
            require(all(type(counts[k]) is int for k in ("tests", "passed", "topLevel", "failed", "cancelled", "skipped", "todo"))
                    and n > 0 and n == counts["passed"] and n >= counts["topLevel"] > 0
                    and all(counts[k] == 0 for k in ("failed", "cancelled", "skipped", "todo")), "Node cases")
            plan += counts["topLevel"]
            per_file[name] = n
    require(set(per_file) == names and sum(per_file.values()) == total and plan == int(footer[1]),
            "Node file accounting")
    return dict(files=len(names), tests=total, passed=total, fail=0, skipped=0, cancelled=0, todo=0, perFile=per_file)


def build(summary, work):
    for tool, args in (("vue-tsc", ["--noEmit"]), ("vite", ["build", "--outDir", str(work/"dist")])):
        timed(summary, tool, lambda: output("node_modules/.bin/"+tool, *args, cwd=ROOT/"frontend"))
    summary["dist"] = digest(work)


def python_result(result):
    match = re.search(r"^Ran (\d+) tests? in [0-9.]+s\s+OK\s*\Z", result.stderr, re.M)
    require(result.returncode == 0 and match and int(match[1]) > 0, "Python tests failed")
    return int(match[1])


PY_TESTS = tuple("scripts/tests/test_" + n + ".py" for n in
                 ("catalog", "erp_backup", "dbpt_runtime", "filter", "edge_mutations", "project_gates", "gate_upgrade", "action_bar", "global_button", "search_tags", "form_controls", "overlays", "table_display", "status_display", "output_pipeline", "permission_ux"))
CHROME_STEPS = ("setup", "launch", "login", "draft", "reload", "lock", "audit", "stale",
                "reverse", "permission", "browser-errors")


def failure(stage, status):
    return dict(stage=stage, exitCode=status if type(status) is int else None, failedFiles=[], failedTests=[])


def bounded_lines(path, tail=False, limit=32768):
    # Never parse fragments of oversize/truncated records.
    try:
        with path.open("rb") as stream:
            if tail and stream.seek(0, os.SEEK_END) > limit:
                stream.seek(-limit, os.SEEK_END)
            else:
                stream.seek(0)
            partial = stream.tell() != 0
            for line in stream.read(limit).splitlines(keepends=True):
                if not partial and len(line) <= 8192 and line.endswith(b"\n"):
                    yield line.decode("utf-8", errors="replace").rstrip()
                partial = False
    except OSError:
        return


def node_failure(work, files, status):
    result = failure("node", status)
    names = {key: str(f) for f in files for key in (str(f), str(ROOT/f))
             if re.fullmatch(r"scripts/tests/[\w.-]+\.test\.mjs", str(f), re.ASCII) and len(str(f)) <= 96}

    def add(path, line=None, code=None):
        name = names.get(path) if isinstance(path, str) else None
        if not name or len(result["failedTests"]) >= 20:
            return
        if name not in result["failedFiles"]:
            result["failedFiles"].append(name)
        if type(line) is not int or not 0 < line <= 999999:
            line = None
        if code not in ("ENOENT", "ERR_ASSERTION", "ERR_TEST_FAILURE"):
            code = "UNKNOWN"
        item = dict(file=name, line=line, code=code)
        if item not in result["failedTests"] and (line or not any(
                row["file"] == name for row in result["failedTests"])):
            result["failedTests"].append(item)

    for text in bounded_lines(work/"node.jsonl", limit=16384):
        try:
            row = json.loads(text)
        except (ValueError, RecursionError):
            continue
        if isinstance(row, dict) and (row.get("type") == "test:fail" or row.get("success") is False):
            add(row.get("file"), row.get("line"), row.get("code"))
    # TAP fallback for a missing or truncated event stream.
    location = None
    for text in bounded_lines(work/"node.tap", tail=True, limit=16384):
        if re.match(r"^\s*not ok \d+ ", text):
            location = None
        match = re.fullmatch(r"""\s*location: ['"]?([^'"]+):(\d{1,6}):\d+['"]?""", text)
        if match:
            location = match.groups()
        if location and text.strip() == "...":
            add(location[0], int(location[1]))
            location = None
    return result


def run_node(work, files):
    tap, events, reporter = (work/name for name in ("node.tap", "node.jsonl", "reporter.mjs"))
    reporter.write_text(REPORTER)
    return sp.run(["node", "--experimental-vm-modules", "--test", "--test-reporter=tap",
                   "--test-reporter-destination="+str(tap), "--test-reporter="+str(reporter),
                   "--test-reporter-destination="+str(events), *files],
                  cwd=ROOT, check=False, stdout=sp.DEVNULL, stderr=sp.DEVNULL).returncode


def node_tests(summary, work, files):
    tap, events = work/"node.tap", work/"node.jsonl"
    status = None
    try:
        status = run_node(work, files)
        if status:
            raise sp.CalledProcessError(status, "node")
        result = node_result(tap.read_text(), events.read_text(), files)
        registered = test_filter.read(ROOT, "test-catalog")["nodeFileTests"]
        require(result["perFile"] == {name: row["count"] for name, row in registered.items()},
                "Node per-file count drift")
        summary["node"] = result
    except Exception:
        summary["failure"] = failure("node", status)
        with contextlib.suppress(Exception):  # Diagnostics must never replace the runner exception.
            summary["failure"] = node_failure(work, files, status)
        raise


def backend_failure(stage, status, log):
    result = failure(stage, status)
    result["category"] = {"slice1": "migration", "slice3a": "suite", "drill": "restore"}[stage]
    if stage == "slice3a":
        lines = [line for line in bounded_lines(log, tail=True) if "[ERROR]" in line]
        for entry in test_filter.read(ROOT, "test-catalog")["classes"]:
            name = entry["fqcn"].split(".")[-1]
            for case in entry["cases"]:
                if any(re.search(r"\b"+re.escape(name+"."+case["method"])+r"\b", line) for line in lines):
                    if name not in result["failedFiles"]:
                        result["failedFiles"].append(name)
                    result["failedTests"].append(case["caseId"][:96])
                    if len(result["failedTests"]) == 20:
                        return result
    return result


PYTHON_TIMEOUT = 240
PYTHON_RUNNER = """
import os, signal, sys, unittest
from scripts import tests
signal.signal(signal.SIGTERM, signal.default_int_handler)
tests.group_fd = int(os.environ.pop("DBPT_TEST_GROUP_FD"))
os.set_inheritable(tests.group_fd, False)
class Result(unittest.TextTestResult):
    def addSuccess(self, test):
        super().addSuccess(test)
        self.stream.writeln("\\nPASS " + test.id())
unittest.main(module=None, testRunner=unittest.TextTestRunner(resultclass=Result))
"""


def python_plan():
    import unittest

    def ids(items):
        for item in items:
            if isinstance(item, unittest.TestSuite):
                yield from ids(item)
            else:
                yield item.id()

    loader = unittest.TestLoader()
    modules = {}
    sys.path.insert(0, str(ROOT))
    try:
        for path in PY_TESTS:
            module = path[:-3].replace("/", ".")
            names = list(ids(loader.loadTestsFromName(module)))
            require(not loader.errors and names and all(n.startswith(module + ".") for n in names),
                    "Python file discovery failed: " + path)
            modules[path] = names
    finally:
        sys.path.pop(0)
    mutations = modules.pop("scripts/tests/test_edge_mutations.py")
    main = [name for names in modules.values() for name in names]
    require(len(modules) == len(PY_TESTS) - 1 and len(mutations) >= 3 and len(set(main + mutations)) == len(main + mutations),
            "Python partition drift")
    lanes = [mutations[i::3] for i in range(3)]
    return [(list(modules), main), *((lane, lane) for lane in lanes)]


def python_receipt(result, expected):
    count = python_result(result)
    actual = re.findall(r"^PASS (.+)$", result.stderr, re.M)
    require(count == len(expected) and sorted(actual) == sorted(expected), "Python lane identity drift")
    return actual


@contextmanager
def fixture_groups():
    # A separate anonymous ledger for real sessions created by cancellation
    # tests. Never expose the stage's owner channel to a unittest process.
    with tempfile.TemporaryFile() as journal:
        try:
            yield journal.fileno()
        finally:
            primary = sys.exc_info()[1]
            try:
                with deferred_signals():
                    report = {}
                    db.audit_owner(journal, None, report, groups_only=True)
                    require(report["clean"], f"Unconfirmed Python fixture groups: {report}")
            except BaseException as error:
                # Even if a sibling already failed, forbid reuse of a prior prefix.
                if not isinstance(error, SystemExit):
                    db.event("fixture-cleanup-failed")
                if primary is None:
                    raise
                primary.add_note("Fixture cleanup: " + str(error))


def python_tests(summary, timeout=PYTHON_TIMEOUT, *, term_timeout=15.0):
    def execute(proc, start, expected):
        stdout, stderr = proc.communicate(timeout=max(0, start + timeout - time.monotonic()))
        result = sp.CompletedProcess(proc.args, proc.returncode, stdout, stderr)
        try:
            names = python_receipt(result, expected)
        except RuntimeError as error:
            detail = failure("python", result.returncode)
            for name in PY_TESTS:
                module = re.escape(name[:-3].replace("/", "."))
                if re.search(r"^(?:ERROR|FAIL): .*?\("+module+r"[.)]", stderr[-32768:], re.M):
                    detail["failedFiles"].append(name)
            error.detail = detail
            raise
        return names, round(time.monotonic() - start, 3)

    plan = python_plan()
    actual = []
    children = []
    with (fixture_groups() as fd, contextlib.ExitStack() as pipes, ThreadPoolExecutor(max_workers=len(plan)) as pool,
          contextlib.ExitStack() as cleanup):
        futures = {}
        # ExitStack runs before the executor joins any communicate() waiter.
        # Leave the unittest owner time for inner TERM + KILL + group audit.
        cleanup.callback(db.reap_registered, children, term_timeout, 2.0)
        for index, (args, expected) in enumerate(plan):
            with deferred_signals():
                start = time.monotonic()
                proc = sp.Popen([sys.executable, "-B", "-c", PYTHON_RUNNER, *args],
                                env=dict(os.environ, DBPT_TEST_GROUP_FD=str(fd)), pass_fds=(fd,),
                                stdout=sp.PIPE, stderr=sp.PIPE, text=True, start_new_session=True)
                children.append(proc)
                db.event("group", proc.pid)
                pipes.enter_context(proc.stdout)
                pipes.enter_context(proc.stderr)
            futures[pool.submit(execute, proc, start, expected)] = index
        for future in as_completed(futures):
            try:
                names, seconds = future.result()
            except Exception as error:
                summary["failure"] = getattr(error, "detail", failure("python", None))
                raise
            actual.extend(names)
            summary["seconds"]["pythonLane" + str(futures[future])] = seconds
    require(sorted(actual) == sorted(name for _, names in plan for name in names), "Python union drift")
    summary["pythonTests"] = len(actual)


def frontend(summary, work):
    def run(key, *cmd, cwd=ROOT):
        return timed(summary, key, lambda: output(*cmd, cwd=cwd))
    run("rootInstall", "npm", "ci", "--ignore-scripts")
    run("frontendInstall", "npm", "ci", "--prefix", "frontend")
    if not summary.get("tier"):
        timed(summary, "python", lambda: python_tests(summary))
    summary["static"] = json.loads(run("static", sys.executable, "-B", "scripts/test_filter.py"))
    # Regenerate in isolation so a stale checkout fails without rewriting inputs.
    for name in ("generate-frontend-scope.mjs", "scripts/helpers/effective-feature-scope.mjs",
                 "config/approved-feature-scope.json", "config/implementation-overrides.json"):
        (work/name).parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(ROOT/name, work/name)
    (work/"frontend/src/app").mkdir(parents=True)
    run("scopeGenerate", "node", "generate-frontend-scope.mjs", cwd=work)
    paths = ["config/effective-feature-scope.json", "frontend/src/app/featureScope.ts"]
    output("git", "ls-files", "--error-unmatch", *paths)
    require(all((work/p).read_bytes() == (ROOT/p).read_bytes() for p in paths), "Scope drift")
    run("scope", "node", "scripts/effective-scope-contract-check.mjs")
    run("delivery", "node", "scripts/feature-delivery-status-scan.mjs")
    run("whitespace", sys.executable, "scripts/check-whitespace.py", base_sha(), "HEAD")
    files = sorted(Path("scripts/tests").glob("*.test.mjs"))
    require(len(files) == EXPECTED["nodeFiles"] and
            output("git", "ls-files", "--error-unmatch", *files).splitlines() == list(map(str, files)),
            "Node file count")
    timed(summary, "node", lambda: node_tests(summary, work, files))
    build(summary, work)


def receipts(text, pairs):
    ids = re.findall(r"^Created (pg|redis) ([a-f0-9]{64})$", text, re.M)
    volumes = re.findall(r"^Volume ([a-f0-9]{64})$", text, re.M)
    removed = re.findall(r"^Removed ([a-f0-9]{64}) ([a-f0-9]{64})$", text, re.M)
    require([kind for kind, cid in ids] == pairs and len(volumes) == len(removed) == len(ids)
            and set(zip([cid for kind, cid in ids], volumes)) == set(removed)
            and len(set(volumes)) == len(volumes), "Resource accounting failed")
    require(text.count("PG16 SHOW "+str(CFG["postgres"])) == pairs.count("pg"), "PG persistence drift")
    if pairs == ["pg", "pg"]:
        require(text.index("Removed "+ids[0][1]) < text.index("Created pg "+ids[1][1]), "Parallel drill")
    return [dict(service=kind, id=cid, volume=volume) for (kind, cid), volume in zip(ids, volumes)]


def verify_suites(text, suites, tests, sha):
    require(f"Verified {suites} suites, {tests} cases, zero failures/errors/skips/reruns" in text
            and re.search(r"^DBPT [0-9a-f]{32} "+sha+" ", text, re.M), "Suite drift")


def verify_backend(summary, stage, log, samples=None, suites=None, tests=None):
    text = log.read_text()
    kinds = {"slice1": ["pg"], "slice3a": ["pg", "redis"], "drill": ["pg", "pg"]}
    summary[stage] = receipts(text, kinds[stage])
    if stage == "slice1":
        summary["migrationChecks"] = [line for line in text.splitlines()
            if "catalog and seeds OK" in line or line.startswith(("V25 -> V26", "V26 -> V27", "V27 -> V28", "V28 -> V29", "V29 -> V30"))]
    if stage == "drill":
        results = [json.loads(line) for line in text.splitlines() if line.startswith("{")]
        require(len(results) == 4 and all(item["ok"] is True for item in results), "Drill verification")
        summary["restoredTables"] = [item["tables"] for item in results if "restoreSeconds" in item]
        require(len(summary["restoredTables"]) == 2, "Restore count")
    if stage == "slice3a":
        verify_suites(text, suites, tests, summary["sha"])
        summary["backend"] = dict(classes=suites, cases=tests, created=text.count("Spring context create "),
                                  reused=text.count("Spring context reuse "), a143=text.count("A143 import expiry sweep failed"),
                                  peak=max(map(int, re.findall(r"^\d+$", samples.read_text(), re.M))))
        require(not summary["backend"]["a143"], "Sweep warning")


def backend(summary, work, selection, *, migration_only=False, prefix=None, stages=None):
    suites, tests = EXPECTED["classes"], EXPECTED["cases"]
    if selection:
        chosen, _ = test_filter.guard(selection, os.environ)
        data = test_filter.read(ROOT, "test-catalog")
        suites = len(chosen)
        tests = sum(n in chosen for n, _ in test_filter.cases(data))
    if stages is None:
        stages = ["slice1"] if migration_only else (["slice3a"] if selection else ["slice1", "slice3a", "drill"])
    for stage in stages:
        stage_boundary(summary, prefix)
        if prefix and prefix.skip(stage, summary):
            continue
        command = [sys.executable, "-B", "scripts/verify-db-per-tenant-" +
                   ("slice1" if stage == "slice1" else "slice3a") + ".py"]
        log = work / (stage + ".log")
        samples = work / "samples"
        reaped = []

        def execute():
            with samples.open("w") as sink, contextlib.ExitStack() as cleanup:
                monitor = None

                def tick():
                    nonlocal monitor
                    if stage != "slice3a" or monitor is not None:
                        return
                    text = log.read_text()
                    match = re.search(r"^Created pg ([a-f0-9]{64})$", text, re.M)
                    if not match or "PG16 SHOW" not in text:
                        return
                    with deferred_signals():
                        monitor = cleanup.enter_context(child(
                            ["docker", "exec", "-i", match[1], "psql", "-XqAt", "-U", "postgres", "postgres"],
                            receipt=reaped, stdin=sp.PIPE, stdout=sink, stderr=sp.DEVNULL, text=True))
                    monitor.stdin.write("select count(*)-1 from pg_stat_activity "
                                        "where backend_type='client backend'\n\\watch 0.2\n")
                    monitor.stdin.flush()

                def verify(name, status, elapsed):
                    if status:
                        summary["failure"] = failure(stage, status)
                        with contextlib.suppress(Exception):
                            summary["failure"] = backend_failure(stage, status, log)
                        raise RuntimeError("Backend command failed")

                args = ["--drill"] if stage == "drill" else selection
                supervised(summary, prefix, {stage: command + args}, work, verify, tick=tick)

        try:
            timed(summary, stage, execute)
        finally:
            if False in reaped:
                summary["cleanup"][stage]["clean"] = False
                if prefix:
                    prefix.invalidate()
        summary["failure"] = dict(failure(stage, 0), category="verification")
        verify_backend(summary, stage, log, samples, suites, tests)
        stage_boundary(summary, prefix)
        summary.pop("failure")
        if prefix:
            prefix.passed(stage, summary)


def ui_worker(stage, sha, folder):
    """Internal process entry. No public CLI option and no receipt signing authority."""
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(143))
    with db.resource_owner():
        run_ui(stage, sha, Path(folder))


def run_ui(stage, sha, work):
    summary = dict(sha=sha, seconds={})
    try:
        checkout(sha)
        if stage == "frontend":
            frontend(summary, work)
        elif stage == "chrome":
            chrome(summary, work, credentials())
        else:
            raise RuntimeError("Unknown UI stage")
        checkout(sha)
        summary["ok"] = True
    finally:
        print(json.dumps(summary), flush=True)


def peer_commands(ui, database, sha, work):
    launch = ("import runpy,sys; sys.path.insert(0,'scripts'); "
              "runpy.run_path('scripts/project-gates.py')['ui_worker'](*sys.argv[1:])")
    return {
        ui: [sys.executable, "-B", "-c", launch, ui, sha, str(work)],
        database: [sys.executable, "-B", "scripts/verify-db-per-tenant-slice1.py"] if database == "slice1"
                  else [sys.executable, "-B", "scripts/verify-db-per-tenant-slice3a.py", "--drill"],
    }


STAGE_TIMEOUT = {"frontend": 480, "slice1": 360, "slice3a": 1200, "drill": 360, "chrome": 360}


def finish_owners(owners, reports, grace=60, *, registered=False):
    # Signal the owners first. Group-wide TERM can interrupt docker create/rm
    # even when the Python service context defers signals.
    deadline = time.monotonic() + grace
    for stage, (proc, journal) in owners.items():
        try:
            if proc.poll() is None:
                proc.terminate()
        except OSError:
            reports[stage]["signalFailed"] = True
    for stage, (proc, journal) in owners.items():
        try:
            proc.wait(timeout=max(0, deadline - time.monotonic()))
        except sp.TimeoutExpired:
            pass  # Do not skip any owner's grace period or replace the first error.
        except OSError:
            reports[stage]["waitFailed"] = True
    try:
        db.stop_groups([proc for proc, _ in owners.values()])
        if registered:
            for proc, _ in owners.values():
                db.event("gone", proc.pid)
    except Exception:
        for stage in owners:
            reports[stage]["groupFailed"] = True
    for stage, (proc, journal) in owners.items():
        row = reports[stage]
        try:
            db.audit_owner(journal, proc.pid, row)
            if any(key in row for key in ("groupFailed", "waitFailed", "signalFailed")):
                row["clean"] = False
        except Exception as error:
            row.update(clean=False, auditError=type(error).__name__)


def supervise_pair(commands, work, verify, *, reports=None, tick=None, grace=60):
    reports = {} if reports is None else reports
    owners, running = {}, {}
    with contextlib.ExitStack() as cleanup:
        try:
            for stage, command in commands.items():
                temp = work / (stage + "-tmp")
                temp.mkdir(mode=0o700)
                stream = cleanup.enter_context((work / (stage + ".log")).open("x"))
                journal = cleanup.enter_context(tempfile.TemporaryFile(dir=work))
                fd = journal.fileno()
                reports[stage] = dict(clean=False)
                with deferred_signals():
                    running[stage] = time.monotonic()
                    proc = sp.Popen(command, cwd=ROOT, start_new_session=True, stdout=stream,
                                    stderr=sp.DEVNULL if stage in ("frontend", "chrome") else sp.STDOUT,
                                    pass_fds=(fd,), env=dict(os.environ, DBPT_OWNER_FD=str(fd),
                                                           TMPDIR=str(temp), GIT_OPTIONAL_LOCKS="0"))
                    owners[stage] = (proc, journal)
                    reports[stage]["pid"] = proc.pid
                    db.event("group", proc.pid)
            while running:
                for stage, start in list(running.items()):
                    proc, _ = owners[stage]
                    status = proc.poll()
                    elapsed = time.monotonic() - start
                    if elapsed >= STAGE_TIMEOUT[stage]:
                        reports[stage]["timedOut"] = True
                        raise sp.TimeoutExpired(stage, STAGE_TIMEOUT[stage])
                    if status is not None:
                        del running[stage]
                        verify(stage, status, round(elapsed, 3))
                if running:
                    if tick:
                        tick()
                    time.sleep(.05)
        finally:
            primary = sys.exc_info()[1]
            try:
                with deferred_signals():
                    finish_owners(owners, reports, grace, registered=True)
            except BaseException as error:
                if primary is None:
                    raise
                primary.add_note("Stage cleanup: " + type(error).__name__)


def supervised(summary, prefix, commands, work, verify, **options):
    reports = summary.setdefault("cleanup", {})
    try:
        supervise_pair(commands, work, verify, reports=reports, **options)
    except sp.TimeoutExpired as error:
        stage = error.cmd if isinstance(error.cmd, str) and error.cmd in commands else "verification"
        summary["stage"] = stage
        summary["failure"] = dict(failure(stage, None), category="timeout")
        raise
    finally:
        clean = all(reports.get(name, {}).get("clean") is True for name in commands)
        if not clean and prefix:
            prefix.invalidate()
    require(clean, "Unconfirmed stage cleanup")


def pair(summary, work, prefix, ui, database):
    sha = summary["sha"]
    summary["stage"] = ui + "+" + database
    stage_boundary(summary, prefix)

    def verify(stage, status, seconds):
        summary["stage"] = stage
        summary["seconds"][stage] = seconds
        summary["failure"] = failure(stage, status)
        log = work / (stage + ".log")
        if stage == ui:
            result = json.loads(log.read_text())
            require(result["sha"] == sha, "UI SHA drift")
            if "failure" in result:
                summary["failure"] = result["failure"]
            require(status == 0 and result.get("ok") is True and "failure" not in result, "UI stage failed")
            keys = ("static", "dist", "node", "pythonTests") if ui == "frontend" else (
                "chrome", "chromeResources", "processesReaped", "javaPid", "nodePid")
            summary.update({key: result[key] for key in keys})
            summary["seconds"].update(result["seconds"])
            verify_dist(summary, work)
        else:
            if status:
                summary["failure"] = backend_failure(stage, status, log)
                raise RuntimeError("Backend command failed")
            verify_backend(summary, stage, log)
        stage_boundary(summary, prefix)
        summary.pop("failure")

    supervised(summary, prefix, peer_commands(ui, database, sha, work), work, verify)
    verify_dist(summary, work)
    stage_boundary(summary, prefix)
    if prefix:
        if ui == "frontend":
            prefix.passed_pair(summary)
        else:
            prefix.passed(database, summary)


def all_stages(summary, work, prefix):
    sha = summary["sha"]
    stage_boundary(summary, prefix)
    if prefix and prefix.skip("frontend", summary):
        require(prefix.skip("slice1", summary), "Incomplete opening pair")
    else:
        pair(summary, work, prefix, "frontend", "slice1")
    backend(summary, work, [], prefix=prefix, stages=["slice3a"])
    stage_boundary(summary, prefix)
    if "dist" not in summary:
        timed(summary, "rootInstall", lambda: output("npm", "ci", "--ignore-scripts"))
        timed(summary, "frontendInstall", lambda: output("npm", "ci", "--prefix", "frontend"))
        build(summary, work)
        if summary["dist"] != prefix.dist:
            prefix.invalidate()
            raise RuntimeError("Resumed asset drift")
    verify_dist(summary, work)
    stage_boundary(summary, prefix)
    if prefix and prefix.skip("drill", summary):
        timed(summary, "chrome", lambda: chrome(summary, work, credentials()))
        verify_dist(summary, work)
        stage_boundary(summary, prefix)
    else:
        pair(summary, work, prefix, "chrome", "drill")


def selection_args(command, values, env):
    require(not values or (command == "backend" and len(values) == 1), "Local backend selection only")
    args = ["--test-filter", values[0]] if values else []
    test_filter.arguments(args, env)
    return args


def run(args, summary):
    import fcntl
    if args.tier:
        summary["tier"] = args.tier
    ci = any(key in os.environ for key in test_filter.CI)
    require(not ci or (not args.resume and not args.tier), "CI forbids local tiers or resume")
    selection = selection_args("backend" if args.command == "module" else args.command, args.test_filter, os.environ)
    if selection:
        test_filter.guard(selection, os.environ)
    sha = summary["sha"]
    checkout(sha)
    require(os.environ.get("GITHUB_SHA", sha) == sha, "CI SHA drift")
    db.clean_options()
    quality_python = os.environ.get("BLD_QUALITY_PYTHON")
    for key in tuple(os.environ):
        if key.startswith(("JDY_", "BLD_", "DBPT_", "SERVER_", "REDIS_", "PLAYWRIGHT_")) or key.upper() in (
                "NODE_OPTIONS", "NODE_PATH", "PYTHONPATH", "PYTHONINSPECT", "PYTHONUSERBASE",
                "PYTHONSTARTUP", "PYTHONNOUSERSITE", "PLAYWRIGHT_BROWSERS_PATH",
                "PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH", "NODE_USE_ENV_PROXY", "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY"):
            del os.environ[key]
    if quality_python and args.command in ("backend", "module", "all"):
        require(Path(quality_python).is_absolute() and os.access(quality_python, os.X_OK), "Invalid renderer")
        os.environ["BLD_QUALITY_PYTHON"] = quality_python
    if args.command != "frontend":
        java = output("bash", "-ec", 'source scripts/java-env.sh; ensure_project_java; echo "$JAVA_HOME"')
        os.environ.update(JAVA_HOME=java, PATH=java+"/bin:"+os.environ["PATH"])
    os.environ.update(PYTHONDONTWRITEBYTECODE="1",
                      NODE_OPTIONS="--max-old-space-size="+str(CFG["limitsMiB"]["node"]))
    def current_binding():
        checkout(sha)
        scope = dict(command=args.command, filter=selection, python=PY_TESTS)
        return gate_receipts.binding(ROOT, sha, base_ref(), summary["versions"], scope)

    phases = {"all": [],
              "module": ["frontend", "backend"]}.get(args.command, [args.command])
    values = credentials() if "chrome" in phases else None
    if "chrome" in phases:
        check_credentials(values)
    parent = ROOT/"verification/runs"
    parent.mkdir(parents=True, exist_ok=True)
    with Path(__file__).open() as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        prefix = error = None
        with tempfile.TemporaryDirectory(dir=parent) as folder:
            work = Path(folder)
            if args.command == "slice1":
                backend(summary, work, [], migration_only=True)
                return
            if args.command == "frontend":
                actual = dict(node=output("node", "-v").removeprefix("v"), npm=output("npm", "-v"))
                require(all(v == CFG[k] for k, v in actual.items()) and list(sys.version_info[:2]) >= CFG["python"],
                        "Frontend tool drift")
                summary["versions"] = actual
            else:
                timed(summary, "preflight", lambda: preflight(summary))
                summary["postgres"] = CFG["postgres"]
            if args.command == "all" and not ci:
                prefix = gate_receipts.Prefix(output("git", "rev-parse", "--absolute-git-dir"), current_binding, args.resume)
            try:
                if args.command == "all":
                    try:
                        all_stages(summary, work, prefix)
                    finally:
                        measured = [summary["seconds"][key] for key in ("slice1", "slice3a", "drill")
                                    if key in summary["seconds"]]
                        if measured:
                            summary["seconds"]["backend"] = round(sum(measured), 3)
                for phase in phases:
                    stage_boundary(summary, prefix)
                    if phase == "frontend":
                        timed(summary, phase, lambda: frontend(summary, work))
                    elif phase == "backend":
                        timed(summary, phase, lambda: backend(summary, work, selection, prefix=prefix))
                    elif phase == "chrome":
                        if "dist" not in summary:
                            timed(summary, "frontendInstall", lambda: output("npm", "ci", "--prefix", "frontend"))
                            build(summary, work)
                        verify_dist(summary, work)
                        timed(summary, phase, lambda: chrome(summary, work, values))
                    if "dist" in summary:
                        verify_dist(summary, work)
                    stage_boundary(summary, prefix)
            except Exception as exc:
                error = exc
        # Publish only after successful temporary workspace cleanup. A completed
        # all run consumes its prefix and is never reusable as a new gate.
        if prefix and not prefix.invalid:
            prefix.verify_inputs()
        if error:
            if prefix:
                prefix.save()
            raise error


def verify_dist(summary, work):
    require(summary["dist"] == digest(work), "Asset drift")


def summary_path(path):
    if path:
        path = path.absolute()
        require(not path.is_symlink() and not path.exists() and path.parent.is_dir()
                and path.parent.resolve() == path.parent, "Unsafe summary path")
    return path


def arguments(argv):
    parser = argparse.ArgumentParser(allow_abbrev=False)
    parser.add_argument("--tier", choices=["frontend", "module"])
    parser.add_argument("--resume", action="store_true")
    parser.add_argument("command", nargs="?", choices=["preflight", "frontend", "backend", "chrome", "slice1", "all"])
    parser.add_argument("--summary-out", type=Path)
    parser.add_argument("--test-filter", action="append")
    args = parser.parse_args(argv)
    if bool(args.command) == bool(args.tier):
        parser.error("choose one gate command or --tier")
    args.command = args.command or args.tier
    if args.command == "module" and len(args.test_filter or []) != 1:
        parser.error("--tier module requires one --test-filter")
    if args.test_filter and args.command not in ("module", "backend"):
        parser.error("filter requires --tier module or backend")
    if args.resume and args.command != "all":
        parser.error("--resume requires all")
    return args


def main(argv=None):
    os.chdir(ROOT)
    args = arguments(argv)
    summary = dict(sha=head(), command=args.command, ok=False, seconds={}, stage="checkout")
    target = None
    try:
        target = summary_path(args.summary_out)
        run(args, summary)
        summary.update(ok=True, stage="complete")
    except Exception as error:
        summary["error"] = type(error).__name__
    finally:
        payload = json.dumps(summary, sort_keys=True)
        try:
            print(payload)
            if target:
                with summary_path(target).open("x") as stream:
                    stream.write(payload+"\n")
        except Exception:
            if summary["ok"]:
                raise
    return 0 if summary["ok"] else 2


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(143))
    sys.exit(main())

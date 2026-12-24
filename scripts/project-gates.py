#!/usr/bin/env python3
"""Serial project gates. Persist only allowlisted counters and receipts."""
import argparse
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
import tempfile
import time

import dbpt_runtime as db
import test_filter
from dbpt_runtime import require

ROOT = db.ROOT
BACK = ROOT / "backend"
DIST = ROOT / "frontend/dist"
CFG = db.runtime()
EXPECTED = CFG["expected"]
MIB = 1024**2


def output(*args, cwd=ROOT):
    return sp.check_output(args, cwd=cwd, text=True, stderr=sp.DEVNULL).strip()


def head():
    return output("git", "rev-parse", "HEAD")


def credentials():
    return dict(JDY_DB_PASSWORD=secrets.token_hex(32), JDY_MAINTENANCE_DB_PASSWORD=secrets.token_hex(32),
                JDY_BOOTSTRAP_ADMIN="owner_"+secrets.token_hex(6), JDY_BOOTSTRAP_PASSWORD=secrets.token_urlsafe(32),
                JDY_TENANT_CREDENTIAL_KEY=base64.b64encode(secrets.token_bytes(32)).decode(),
                JDY_PRODUCTION_PREVIEW_KEY=base64.b64encode(secrets.token_bytes(32)).decode())


def check_credentials(values):
    for name in ("JDY_PRODUCTION_PREVIEW_KEY", "JDY_TENANT_CREDENTIAL_KEY"):
        require(len(base64.b64decode(values.get(name, ""), validate=True)) == 32, "Invalid signing material")
    for name in ("JDY_BOOTSTRAP_ADMIN", "JDY_BOOTSTRAP_PASSWORD", "JDY_MAINTENANCE_DB_PASSWORD", "JDY_DB_PASSWORD"):
        require(bool(values.get(name)), "Missing temporary credentials")


@contextmanager
def child(cmd, **options):
    proc = sp.Popen(cmd, start_new_session=True, **options)
    try:
        yield proc
    finally:
        for sig in (signal.SIGTERM, signal.SIGKILL):
            try:
                os.killpg(proc.pid, sig)
            except ProcessLookupError:
                break
            try:
                proc.wait(timeout=15)
            except sp.TimeoutExpired:
                continue
            break
        proc.wait(timeout=5)


def chrome(summary, work, values):
    check_credentials(values)
    cp = work / "cp"
    target = work / "target"
    output("./mvnw", "-o", "-q", "compile", "dependency:build-classpath", f"-Dmdep.outputFile={cp}",
           f"-Djdy.build.directory={target}", cwd=BACK)
    bootstrap = {k: values[k] for k in ("JDY_DB_PASSWORD", "JDY_MAINTENANCE_DB_PASSWORD")}
    with db.postgres(secrets.token_hex(32), bootstrap):
        with db.service("redis", os.environ["DBPT_RUN_ID"]) as (_, port, _):
            env = dict(os.environ, **bootstrap)
            env.update(values)
            env.update(JDY_DB_USERNAME="erp_platform_runtime", JDY_MAINTENANCE_DB_USERNAME="erp_maintenance",
                       JDY_SERVER_PORT="0", JDY_REDIS_HOST="127.0.0.1", JDY_REDIS_PORT=port,
                       SERVER_ADDRESS="127.0.0.1", GATE_SHA=summary["sha"])
            cmd = ["java", "-Xmx"+str(CFG["limitsMiB"]["jvm"])+"m", "-cp",
                   str(target/"classes")+os.pathsep+cp.read_text().strip(), "com.jdy.erp.JdyErpApplication"]
            log = work / "startup"
            with log.open("w") as stream, child(cmd, env=env, cwd=work, stdout=stream, stderr=sp.STDOUT) as java:
                for _ in range(360):
                    text = log.read_text()
                    match = re.search(r"Tomcat started on port (\d+)", text)
                    if match and "Started JdyErpApplication" in text:
                        break
                    require(java.poll() is None, "JVM startup failed")
                    time.sleep(.25)
                else:
                    raise RuntimeError("JVM startup timeout")
                env["GATE_PORT"] = match[1]
                summary["javaPid"] = java.pid
                with child(["node", "scripts/chrome-write.mjs"], env=env, stdout=sp.PIPE, text=True) as node:
                    summary["nodePid"] = node.pid
                    summary["chrome"] = chrome_result(node, summary["sha"])
    summary["processesReaped"] = java.poll() is not None and node.poll() is not None
    require(summary["processesReaped"], "Process cleanup failed")


def chrome_result(node, sha):
    result, _ = node.communicate(timeout=150)
    require(node.returncode == 0, "Chrome write failed")
    receipt = json.loads(result)
    require(receipt["sha"] == sha, "Chrome SHA drift")
    require(receipt["denied"] == 403 and receipt["account"] == "FIRST" and
            all(receipt[k] is True for k in ("login", "lock", "reload")) and
            all(receipt[k] == 0 for k in ("consoleErrors", "pageErrors", "serverErrors")) and
            [row["status"] for row in receipt["states"]] == ["DRAFT", "AUDITED", "DRAFT"],
            "Incomplete Chrome receipt")
    return receipt


def versions(actual, ci):
    for key in ("node", "npm", "jdk", "maven", "playwright", "chromium"):
        require(actual[key] == CFG[key], key + " version drift")
    require(actual["python"] >= CFG["python"], "Python version drift")
    vendors = CFG["vendors"]["ci" if ci or sys.platform != "darwin" else "macOS"]
    require(actual["vendor"] in vendors, "JDK distribution drift")
    if ci:
        require(actual["runner"] == CFG["runner"], "Runner drift")


def resources(host_disk, docker_disk, host_ram, docker_ram):
    limits = CFG["limitsMiB"]
    containers = sum(CFG[n]["memoryMiB"] for n in ("pg", "redis"))
    require(host_disk >= limits["hostDisk"] and docker_disk >= limits["dockerDisk"], "Insufficient disk")
    require(docker_ram >= containers and host_ram >= max(limits["node"], limits["jvm"] +
            limits["chrome"] + containers), "Insufficient memory")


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
    if not runtime.exists():
        output("npm", "ci", "--ignore-scripts")
    browsers = json.loads((runtime/"browsers.json").read_text())["browsers"]
    java = sp.check_output(
        ["java", "-version"], stderr=sp.STDOUT, text=True)
    osinfo = platform.freedesktop_os_release() if sys.platform == "linux" else {}
    actual = dict(node=output("node", "-v").removeprefix("v"), npm=output("npm", "-v"),
                  python=list(sys.version_info[:2]), jdk=int(re.search(r'version "(\d+)', java)[1]),
                  maven=output("./mvnw", "-v", cwd=BACK).split()[2],
                  playwright=json.loads((runtime/"package.json").read_text())["version"],
                  chromium=next(x["revision"] for x in browsers if x["name"] == "chromium"),
                  vendor=next((v for v in ("Homebrew", "Temurin") if v in java), "unknown"),
                  runner=osinfo.get("ID", "")+"-"+osinfo.get("VERSION_ID", "") if osinfo else platform.system())
    versions(actual, ci)
    summary["versions"] = actual
    summary["images"] = {k: CFG[k] for k in ("pg", "redis")}
    exe = Path(output("node", "-p", "require('playwright-core').chromium.executablePath()"))
    require(exe == exe.resolve(strict=True) and os.access(exe, os.X_OK)
            and "chromium-"+CFG["chromium"] in exe.parts, "Browser drift")
    docker_ram = int(db.docker("info", "--format", "{{.MemTotal}}")) // MIB
    disk, ram = shutil.disk_usage(ROOT).free // MIB, host_memory()
    resources(disk, float("inf"), ram, docker_ram)
    require(set(CFG["platforms"]) == {"linux/amd64", "linux/arm64"}, "Platform drift")
    for kind in ("pg", "redis"):
        image = CFG[kind]["image"]
        require(re.fullmatch(r"(?:postgres:16|redis:7)@sha256:[0-9a-f]{64}", image), "Image pin")
        info, = json.loads(db.docker("image", "inspect", image))
        require(info["Os"]+"/"+info["Architecture"] in CFG["platforms"] and
                any(ref.endswith("@"+image.split("@")[1]) for ref in info["RepoDigests"]), "Image drift")
    free, available = disk_probe(summary)
    docker_ram = min(docker_ram, available)
    resources(disk, free, ram, docker_ram)
    summary["capacityMiB"] = dict(hostDisk=disk, hostMemory=ram, dockerDisk=free, dockerMemory=docker_ram)


def digest():
    require((DIST/"index.html").is_file(), "Missing frontend")
    h = hashlib.sha256()
    for file in sorted(DIST.rglob("*")):
        require(not file.is_symlink(), "External asset")
        if file.is_file():
            h.update(str(file.relative_to(DIST)).encode()+b"\0"+hashlib.sha256(file.read_bytes()).digest())
    return h.hexdigest()


def checkout(sha):
    require(re.fullmatch("[0-9a-f]{40}", sha) and head() == sha and
            not output("git", "status", "--porcelain"), "Checkout drift")


def base_sha():
    base = os.getenv("BASE_SHA")
    if base and base.strip("0"):
        require(re.fullmatch("[a-f0-9]{40}", base), "Invalid base SHA")
    elif os.getenv("GITHUB_ACTIONS"):
        base = "refs/remotes/origin/" + os.environ["DEFAULT_BRANCH"]
    else:
        base = "main"
    output("git", "rev-parse", "--verify", base+"^{commit}")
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
    finally:
        summary["seconds"][key] = round(time.monotonic()-start, 3)


def frontend(summary, work):
    def run(key, *cmd, cwd=ROOT):
        return timed(summary, key, lambda: output(*cmd, cwd=cwd))
    run("rootInstall", "npm", "ci", "--ignore-scripts")
    run("frontendInstall", "npm", "ci", "--prefix", "frontend")
    tests = ["scripts/tests/test_"+n+".py" for n in
             ("catalog", "dbpt_runtime", "filter", "edge_mutations", "project_gates")]
    def python_tests():
        result = sp.run([sys.executable, "-B", "-m", "unittest", *tests], capture_output=True, text=True)
        match = re.search(r"Ran (\d+) tests", result.stderr)
        require(result.returncode == 0 and match and result.stderr.strip().endswith("OK"), "Python tests failed")
        summary["pythonTests"] = int(match[1])
    timed(summary, "python", python_tests)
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
    require(len(files) == EXPECTED["nodeFiles"], "Node file count")
    log = run("node", "node", "--experimental-vm-modules", "--test", "--test-reporter=tap", *files)
    counts = {k: int(v) for k, v in re.findall(r"^# (\w+) (\d+)$", log, re.M)}
    for key in ("tests", "pass", "fail", "skipped", "cancelled", "todo"):
        require(counts.get(key) == (EXPECTED["nodeTests"] if key in ("tests", "pass") else 0), "Node count")
    summary["node"] = dict(counts, files=len(files))
    for tool, arg in (("vue-tsc", "-b"), ("vite", "build")):
        run(tool, "node_modules/.bin/"+tool, arg, cwd=ROOT/"frontend")
    summary["dist"] = digest()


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


def backend(summary, work, selection):
    suites, tests = EXPECTED["classes"], EXPECTED["cases"]
    if selection:
        chosen, _ = test_filter.guard(selection, os.environ)
        data = test_filter.read(ROOT, "test-catalog")
        suites = len(chosen)
        tests = sum(n in chosen for n, _ in test_filter.cases(data))
    stages = ["slice3a"] if selection else ["slice1", "slice3a", "drill"]
    for stage in stages:
        command = [sys.executable, "-B", "scripts/verify-db-per-tenant-" +
                   ("slice1" if stage == "slice1" else "slice3a") + ".py"]
        log = work / stage
        samples = work / "samples"

        def execute():
            with log.open("w") as stream, samples.open("w") as sink, child(
                    command + (["--drill"] if stage == "drill" else selection),
                    stdout=stream, stderr=sp.STDOUT) as proc:
                monitor = None
                try:
                    while stage == "slice3a" and proc.poll() is None:
                        text = log.read_text()
                        match = re.search(r"^Created pg ([a-f0-9]{64})$", text, re.M)
                        if match and "PG16 SHOW" in text:
                            monitor = sp.Popen(["docker", "exec", "-i", match[1], "psql", "-XqAt",
                                                "-U", "postgres", "postgres"], stdin=sp.PIPE, stdout=sink,
                                               stderr=sp.DEVNULL, text=True)
                            monitor.stdin.write("select count(*)-1 from pg_stat_activity "
                                                "where backend_type='client backend'\n\\watch 0.2\n")
                            monitor.stdin.flush()
                            break
                        time.sleep(.25)
                    require(proc.wait() == 0, "Backend command failed")
                finally:
                    if monitor:
                        monitor.stdin.close()
                        try:
                            monitor.wait(timeout=5)
                        except sp.TimeoutExpired:
                            monitor.kill()
                            monitor.wait()

        timed(summary, stage, execute)
        text = log.read_text()
        kinds = {"slice1": ["pg"], "slice3a": ["pg", "redis"], "drill": ["pg", "pg"]}
        summary[stage] = receipts(text, kinds[stage])
        if stage == "drill":
            results = [json.loads(line) for line in text.splitlines() if line.startswith("{")]
            require(len(results) == 4 and all(item["ok"] is True for item in results), "Drill verification")
            summary["restoredTables"] = [item["tables"] for item in results if "restoreSeconds" in item]
            require(len(summary["restoredTables"]) == 2, "Restore count")
        if stage == "slice3a":
            require(f"Verified {suites} suites, {tests} cases, zero failures/errors/skips/reruns" in text
                    and re.search(r"^DBPT [0-9a-f]{32} "+summary["sha"]+" ", text, re.M), "Suite drift")
            summary["backend"] = dict(classes=suites, cases=tests, created=text.count("Spring context create "),
                                      reused=text.count("Spring context reuse "), a143=text.count("A143 import expiry sweep failed"),
                                      peak=max(map(int, re.findall(r"^\d+$", samples.read_text(), re.M))))
            require(not summary["backend"]["a143"], "Sweep warning")
        checkout(summary["sha"])


def selection_args(command, values, env):
    require(not values or (command == "backend" and len(values) == 1), "Local backend selection only")
    args = ["--test-filter", values[0]] if values else []
    test_filter.arguments(args, env)
    return args


def run(args, summary):
    import contextlib
    import fcntl
    import io
    selection = selection_args(args.command, args.test_filter, os.environ)
    if selection:
        test_filter.guard(selection, os.environ)
    sha = summary["sha"]
    checkout(sha)
    require(not os.getenv("GITHUB_SHA") or sha == os.environ["GITHUB_SHA"], "CI SHA drift")
    db.clean_options()
    for key in tuple(os.environ):
        if key.startswith(("JDY_", "DBPT_", "SERVER_", "REDIS_")) or key in ("NODE_OPTIONS", "NODE_PATH"):
            del os.environ[key]
    java = output("bash", "-ec", 'source scripts/java-env.sh; ensure_project_java; echo "$JAVA_HOME"')
    os.environ.update(JAVA_HOME=java, PATH=java+"/bin:"+os.environ["PATH"], PYTHONDONTWRITEBYTECODE="1",
                      NODE_OPTIONS="--max-old-space-size="+str(CFG["limitsMiB"]["node"]))
    phases = ["frontend", "backend", "chrome"] if args.command == "all" else [args.command]
    values = credentials() if "chrome" in phases else None
    if "chrome" in phases:
        check_credentials(values)
    parent = ROOT/"verification/runs"
    parent.mkdir(parents=True, exist_ok=True)
    with Path(__file__).open() as lock, tempfile.TemporaryDirectory(dir=parent) as folder:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        work = Path(folder)
        timed(summary, "preflight", lambda: preflight(summary))
        summary["postgres"] = CFG["postgres"]
        for phase in phases:
            checkout(sha)
            if phase == "frontend":
                timed(summary, phase, lambda: frontend(summary, work))
            elif phase == "backend":
                timed(summary, phase, lambda: backend(summary, work, selection))
            elif phase == "chrome":
                if "dist" not in summary:
                    timed(summary, "frontendInstall", lambda: output("npm", "ci", "--prefix", "frontend"))
                    timed(summary, "rebuild", lambda: output("npm", "--prefix", "frontend", "run", "build"))
                    summary["dist"] = digest()
                logs = io.StringIO()
                with contextlib.redirect_stdout(logs):
                    timed(summary, phase, lambda: chrome(summary, work, values))
                summary["chromeResources"] = receipts(logs.getvalue(), ["pg", "redis"])
            checkout(sha)
            if "dist" in summary:
                require(summary["dist"] == digest(), "Asset drift")


def main():
    os.chdir(ROOT)
    parser = argparse.ArgumentParser(allow_abbrev=False)
    parser.add_argument("command", choices=["preflight", "frontend", "backend", "chrome", "all"])
    parser.add_argument("--summary-out", type=Path)
    parser.add_argument("--test-filter", action="append")
    args = parser.parse_args()
    summary = dict(sha=head(), command=args.command, ok=False, seconds={}, stage="checkout")
    try:
        run(args, summary)
        summary.update(ok=True, stage="complete")
    except Exception as error:
        summary["error"] = type(error).__name__
        if isinstance(error, RuntimeError) and re.fullmatch(r"[a-zA-Z ]+", str(error)):
            summary["reason"] = str(error)
        return 2
    finally:
        payload = json.dumps(summary, sort_keys=True)
        print(payload)
        if args.summary_out:
            with args.summary_out.open("x") as stream:
                stream.write(payload+"\n")
    return 0


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(143))
    sys.exit(main())

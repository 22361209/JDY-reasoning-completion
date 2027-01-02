"""One exact DBPT suite. No caller-provided Maven arguments."""
from collections import Counter
import json
import os
from pathlib import Path
import re
import subprocess
import shutil
import time
from concurrent.futures import FIRST_EXCEPTION, ThreadPoolExecutor, wait
from contextlib import ExitStack
import signal
import sys
import xml.etree.ElementTree as ET

if __package__:
    from . import dbpt_runtime as runtime, test_filter
else:
    import dbpt_runtime as runtime
    import test_filter

require = runtime.require
ROOT = runtime.ROOT
BACKEND = ROOT / "backend"
CATALOG = ROOT / "config/test-catalog.json"

# Preserve published case IDs when the executable suite changes.
CASE_ORIGIN = {
    "com.bld.erp.BldErpApplicationTests": "JdyErpApplicationTests",
    "com.bld.erp.VendorPoolTest": "OutsourcingHardeningTest",
    "com.bld.erp.OutsourcingSettlementTest": "OutsourcingHardeningTest",
    "com.bld.erp.OutsourcingConsumptionTest": "OutsourcingHardeningTest",
    "com.bld.erp.TradeHttpTest": "DbPerTenantHttpSecurityTest",
    "com.bld.erp.ImportHttpTest": "DbPerTenantHttpSecurityTest",
    "com.bld.erp.ProductionHttpTest": "DbPerTenantHttpSecurityTest",
    "com.bld.erp.PurchaseHttpTest": "DbPerTenantHttpSecurityTest",
}


def load_catalog(path=None, root=None):
    root = ROOT if root is None else root
    path = root / "config/test-catalog.json" if path is None else path
    try:
        data = json.loads(path.read_text())
    except json.JSONDecodeError as error:
        raise RuntimeError("Invalid catalog JSON") from error
    return validate_catalog(data, test_filter.read(root, "test-edges"), runtime.runtime()["expected"], root)


def validate_catalog(data, graph, expected, root):
    require(isinstance(data, dict) and isinstance(data.get("classes"), list), "Invalid catalog structure")
    require(type(data.get("expectedClasses")) is int and type(data.get("expectedTests")) is int,
            "Invalid catalog counts")
    classes = {}
    ids = set()
    for entry in data["classes"]:
        require(isinstance(entry, dict) and isinstance(entry.get("cases"), list), "Invalid class entry")
        require(type(entry.get("expectedTests")) is int, "Invalid class count")
        name = entry.get("fqcn")
        require(isinstance(name, str) and re.fullmatch(r"com\.bld\.erp(?:\.[A-Za-z_]\w*)+", name)
                and name not in classes, "Invalid or duplicate FQCN")
        cases = {}
        for case in entry["cases"]:
            require(isinstance(case, dict), "Invalid case entry")
            key, method, count = case.get("caseId"), case.get("method"), case.get("invocation")
            require(isinstance(key, str) and key.strip() and key not in ids, "Invalid or duplicate caseId")
            require(isinstance(method, str) and re.fullmatch(r"[A-Za-z_]\w*", method)
                    and type(count) is int and count == cases.get(method, 0) + 1, "Invalid method or expansion")
            cases[method] = count
            ids.add(key)
        require(cases and sum(cases.values()) == entry["expectedTests"], "Wrong class count")
        origin = CASE_ORIGIN.get(name, name.split(".")[-1])
        for case in entry["cases"]:
            method = case["method"]
            suffix = f"[{case['invocation']}]" if cases[method] > 1 else ""
            require(case["caseId"] == f"{origin}.{method}{suffix}", "Inconsistent caseId")
        classes[name] = cases
    require(len(classes) == data["expectedClasses"] == expected["classes"] and
            sum(sum(c.values()) for c in classes.values()) == data["expectedTests"] == expected["cases"],
            f"Expected the complete {expected['classes']}-class / {expected['cases']}-case catalog")
    test_filter.tags(data, graph, root)
    return classes


# Load without initialization. JUnit's annotation utility also finds composed
# annotations, and ReflectionSupport includes inherited/interface methods.
SCANNER = """
import java.nio.file.*;
import java.lang.reflect.Modifier;
import org.junit.platform.commons.annotation.Testable;
import org.junit.platform.commons.support.*;
class ScanTests {
    public static void main(String[] args) throws Exception {
        Path root = Path.of(args[0]);
        try (var files = Files.walk(root)) {
            for (Path file : files.filter(f -> f.toString().endsWith(".class")).toList()) {
                String name = root.relativize(file).toString().replace('/', '.');
                name = name.substring(0, name.length()-6);
                Class<?> c = Class.forName(name, false, ScanTests.class.getClassLoader());
                if (Modifier.isAbstract(c.getModifiers())) continue;
                var methods = ReflectionSupport.findMethods(c,
                    m -> AnnotationSupport.isAnnotated(m, Testable.class),
                    HierarchyTraversalMode.TOP_DOWN);
                if (!methods.isEmpty() || name.endsWith("Test") || name.endsWith("IT")
                        || name.endsWith("Tests")) {
                    System.out.println(name + ":" + String.join(",",
                        methods.stream().map(m -> m.getName()).toList()));
                }
            }
        }
    }
}
"""


def check_discovery(classes, discovered):
    require(set(classes) == set(discovered),
            f"Compiled class drift: {sorted(set(classes) ^ set(discovered))}")
    for name, methods in discovered.items():
        require(Counter(methods) == Counter(classes[name].keys()), f"Method drift: {name}")


def discover(work, target, classes):
    classpath = work / "classpath"
    require(classpath.resolve() == classpath and not classpath.is_symlink() and classpath.is_file(), "Unsafe classpath")
    source = work / "ScanTests.java"
    source.write_text(SCANNER)
    compiled = target / "test-classes"
    cp = os.pathsep.join([str(compiled), str(target / "classes"), classpath.read_text().strip()])
    output = subprocess.check_output(["java", "-cp", cp, source, compiled], text=True)
    discovered = {}
    for line in output.splitlines():
        name, methods = line.split(":", 1)
        discovered[name] = methods.split(",")
    check_discovery(classes, discovered)


def create_reports(directory, run_id, sha):
    require(re.fullmatch("[a-f0-9]{32}", run_id) and re.fullmatch("[a-f0-9]{40}", sha),
            "Invalid run identity")
    require(directory.resolve() == directory and not directory.is_symlink(), "Unsafe reports path")
    directory.mkdir(mode=0o700)
    marker = directory / ".identity"
    marker.write_text(run_id + " " + sha)
    return directory.stat().st_ino, marker.stat().st_mtime_ns


def verify_reports(directory, identity, run_id, sha, classes, status):
    require(status == 0, f"Maven failed ({status})")
    marker = directory / ".identity"
    require(directory.resolve() == directory and directory.stat().st_ino == identity[0]
            and not marker.is_symlink() and marker.stat().st_mtime_ns == identity[1]
            and marker.read_text() == run_id + " " + sha, "Report identity changed")
    files = list(directory.iterdir())
    require(all(f.is_file() and not f.is_symlink() and f.stat().st_nlink == 1 for f in files),
            "Unexpected directory, link or non-file")
    require({f.name for f in files if f.suffix.lower() == ".xml"} ==
            {f"TEST-{name}.xml" for name in classes}, "Missing or extra Surefire XML")
    for name, expected in classes.items():
        path = directory / f"TEST-{name}.xml"
        require(path.stat().st_mtime_ns >= identity[1], "Stale XML")
        suite = ET.parse(path).getroot()
        require(suite.tag == "testsuite" and suite.get("name") == name, "Wrong suite")
        for key, value in (("dbpt.run", run_id), ("dbpt.sha", sha)):
            require([p.get("value") for p in suite.findall("properties/property")
                     if p.get("name") == key] == [value], "Foreign Surefire XML")
        require(all(suite.get(k) == "0" for k in ("failures", "errors", "skipped"))
                and all(suite.get(k, "0") == "0" for k in ("flakes", "reruns"))
                and not any(e.tag in {"failure", "error", "skipped"} or
                            e.tag.startswith(("rerun", "flaky")) for e in suite.iter()),
                f"Unclean result: {name}")
        seen = Counter()
        for case in suite.findall("testcase"):
            match = re.fullmatch(r"(\w+)(?:\([^()]*\))?(?:\[(\d+)\])?", case.get("name", ""))
            require(match and case.get("classname") == name, "Unexpected case identity")
            method, index = match.groups()
            require((index is not None) == (expected.get(method, 0) > 1), "Wrong parameter index")
            seen[method, int(index or 1)] += 1
        wanted = Counter((method, i) for method, n in expected.items() for i in range(1, n + 1))
        require(seen == wanted and suite.get("tests") == str(sum(expected.values())),
                f"Wrong case expansion: {name}")
        print("Verified", name, suite.get("tests"), flush=True)


# Reviewed physical partitions. Never assign an unknown suite by complement.
# Shard zero alone owns the two fixed isolation databases and outsourcing_baseline.
PARALLEL = tuple(frozenset("com.bld.erp." + name for name in names.split()) for names in (
    """
    AccountSetModernizationTest ArapCutTest OpenApiTest ArchitectureTest BldErpApplicationTests BomQuantityPolicyTest
    ContextClassOrdererTest ControlArmKitHttpTest DbPerTenantIsolationTest DocumentPermissionPolicyTest FixturePasswordHashTest
    ImportDrainRaceTest ImportHttpTest Item401And405BackendUnitTest OutsourcingBaselineIT
    PrintRoleOptionsTest ProductionHttpTest ProductionPreviewTest quality.InspectionDeletionTest StockSnapshotQueryTest
    inventory.planttransfer.InTransitTransferPolicyTest inventory.planttransfer.TransferBillsTest
    inventory.planttransfer.PlantRelayKanbanCalculatorTest masterdata.application.MasterDataFieldsTest
    masterdata.application.PartnerPriceWriterTest masterdata.application.ProductFitmentTest
    masterdata.application.UnitDeletionTest production.application.WorkshopNettingTest
    sales.application.QuoteWarehouseTest system.tenant.NewTenantTest
    masterdata.costing.CostMathTest production.multiparent.MultiParentTaskEngineTest
    production.weldingsopcore.WeldingSopPolicyTest reports.application.PrintLayoutValidatorTest
    sales.catalogcore.CatalogExcelExporterTest
    sales.catalog.SearchTermsTest sales.catalogcore.CatalogMatchEngineTest sales.catalogcore.InquiryExcelEngineTest
    sales.exportdoccore.ExportDocCoreTest sales.kitcore.KitEngineTest
    sales.lean3doc.AllocationStageCalculatorTest sales.lean3doc.ConsolidationPolicyTest
    sales.lean3doc.ShortShipAndReturnPolicyTest shipmentphoto.ShipmentPhotosTest
    system.api.SystemHealthControllerTest system.application.AccountTargetTest
    system.security.RegressionOwnedRuntimeContextTest system.tenant.BackupFileTest workbench.WorkbenchTest
    """,
    """
    BomConcurrencyTest BomHardeningTest BomPurchaseFlowTest BomUpgradeTest ReportConsistencyTest
    SpecConsistencyTest BomPhase2QueryDiffTest BomWorkbookTest ProductPresetGovernanceTest
    Item401And405HttpTest TransferLifecycleTest
    """,
    """
    OutsourcingConsumptionTest OutsourcingSettlementTest VendorPoolTest ErpTestRebuildTest
    ProductionPostingTest WeldLossTest SalesLeanThreeDocTest OutsourcingHardeningTest ExportDocHttpTest OpenApiHttpTest
    """,
    """
    SalesCatalogAndInquiryTest QualityPhase7aTest TradeHttpTest PurchaseHttpTest BusinessParamsTest
    MultiPlantTransferAndRelayTest Item411SecurityAndInventoryHardeningTest DbPerTenantHttpSecurityTest
    CollaborationTest RoutingHttpTest WeldingSopHttpTest ShipmentPhotoHttpTest CostHttpTest WorkbenchHttpTest
    """,
))

# Independent opt-in: moving suites between JVMs must never enable a clone.
CLONABLE = {"com.bld.erp." + name for name in (
    "BomConcurrencyTest", "BomHardeningTest", "BomPurchaseFlowTest", "BomUpgradeTest",
    "ReportConsistencyTest", "SpecConsistencyTest", "OutsourcingConsumptionTest",
    "OutsourcingSettlementTest", "VendorPoolTest", "ErpTestRebuildTest", "ProductionPostingTest", "WeldLossTest",
    "BomPhase2QueryDiffTest", "BomWorkbookTest", "ProductPresetGovernanceTest",
    "OutsourcingHardeningTest", "TransferLifecycleTest", "BusinessParamsTest",
    "Item411SecurityAndInventoryHardeningTest", "MultiPlantTransferAndRelayTest",
    "CollaborationTest", "QualityPhase7aTest", "ProductionPreviewTest", "ControlArmKitHttpTest",
    "WeldingSopHttpTest", "ShipmentPhotoHttpTest", "ExportDocHttpTest", "CostHttpTest",
    "Item401And405HttpTest", "ProductionHttpTest", "PurchaseHttpTest", "TradeHttpTest", "ArapCutTest")}


def check_partition(classes, groups):
    require(Counter(name for group in groups for name in group) == Counter(classes.keys())
            and all(classes[name] == cases for group in groups for name, cases in group.items()),
            "Missing, duplicate or altered shard cases")


def shardable(selected):
    # Every physical platform must boot FIRST. The base lane also contains
    # pure unit tests, so a unit-only intersection cannot enable it.
    return selected is None or (bool(selected & {"com.bld.erp." + n for n in (
        "BldErpApplicationTests", "AccountSetModernizationTest", "ImportHttpTest", "ProductionPreviewTest",
        "ImportDrainRaceTest", "DbPerTenantIsolationTest")}) and
        all(group.intersection(selected) for group in PARALLEL))


def partition(classes, parallel):
    if not parallel:
        return [classes]
    groups = [{n: v for n, v in classes.items() if n in names} for names in PARALLEL]
    check_partition(classes, groups)
    require(all(groups), "Empty shard")
    return groups


SHARD_TIMEOUT = 600


def supervise_shards(jobs, timeout=SHARD_TIMEOUT):
    """Start and register children on the main thread. Reap before joining waiters."""
    pending = []
    handlers = {}

    def interrupted():
        if pending:
            raise SystemExit(128 + pending[0])

    def finish(child, verify):
        return verify(child.wait(timeout=timeout))

    try:
        # A signal between Popen and registration must not lose a child.
        for sig in (signal.SIGINT, signal.SIGTERM):
            handlers[sig] = signal.signal(sig, lambda num, _: pending.append(num))
        with ThreadPoolExecutor(max_workers=len(jobs)) as pool, ExitStack() as cleanup:
            children = []
            cleanup.callback(runtime.reap_registered, children)
            futures = []
            for command, env, verify in jobs:
                interrupted()
                child = subprocess.Popen(command, env=env, cwd=BACKEND, start_new_session=True)
                children.append(child)
                runtime.event("group", child.pid)
                futures.append(pool.submit(finish, child, verify))
            while True:
                interrupted()
                done, active = wait(futures, timeout=.1, return_when=FIRST_EXCEPTION)
                for future in done:
                    future.result()  # Includes XML verification failures.
                if not active:
                    break
    finally:
        for sig, handler in handlers.items():
            signal.signal(sig, handler)
    interrupted()
    return [future.result() for future in futures]


def run_groups(work, target, classes, run_id, sha, parallel):
    groups = partition(classes, parallel)

    def prepare(index):
        started = time.monotonic()
        group = groups[index]
        dest = target
        env = os.environ.copy()
        env.pop("DBPT_SHARD_PLATFORM", None)
        env["DBPT_CLONE_SUITES"] = ",".join(sorted(CLONABLE.intersection(group)))
        if index:
            dest = work / f"target-{index}"
            # Never concurrently compile or share Surefire temp files.
            for folder in ("classes", "test-classes"):
                shutil.copytree(target / folder, dest / folder)
            env["DBPT_SHARD_PLATFORM"] = f"bld_platform_{run_id}_{index}"
            for key in ("DBPT_A", "DBPT_B"):
                env.pop(key, None)
        options = []
        if parallel:
            private = work / f"shard-{index}"
            private.mkdir(mode=0o700)
            media = private / "media"
            media.mkdir(mode=0o700)
            temp = private / "tmp"
            temp.mkdir(mode=0o700)
            env.update(BLD_PRIVATE_ROOT=str(media), DBPT_WORK=str(private), TMPDIR=str(temp),
                       DBPT_SHARD_INDEX=str(index), MAVEN_OPTS="-Xmx256m")
            # Surefire forks do not consistently inherit the OS temp path on Linux.
            require('"' not in str(temp), "Unsafe JVM temporary directory")
            options.append(f'-DargLine=-Xmx1024m "-Djava.io.tmpdir={temp}"')
        else:
            env.pop("DBPT_SHARD_INDEX", None)
        reports = work / ("reports-" + run_id + (f"-{index}" if index else ""))
        identity = create_reports(reports, run_id, sha)
        runtime.verify_environment(env)
        if index:
            env.pop("DBPT_OUTSOURCING_URL", None)
        print("DBPT", run_id, sha, reports, flush=True)
        command = [str(BACKEND / "mvnw"), "-o", "-q", f"-Dbld.build.directory={dest}",
                   "-Dtest=" + ",".join(group), "-Dspring.test.context.cache.maxSize=2",
                   f"-Dbld.reports.directory={reports}", f"-Dbld.test.run={run_id}",
                   f"-Dbld.test.sha={sha}", *options, "surefire:test" if index else "test"]

        def verify(status):
            verify_reports(reports, identity, run_id, sha, group, status)
            print(f"Shard {index}: {len(group)} suites, {sum(sum(m.values()) for m in group.values())} "
                  f"cases, {time.monotonic()-started:.3f}s", flush=True)
            return reports

        return command, env, verify

    if parallel:
        directories = supervise_shards([prepare(i) for i in range(len(groups))])
    else:
        command, env, verify = prepare(0)
        directories = [verify(subprocess.run(command, cwd=BACKEND, env=env).returncode)]
    require(Counter(p.name for folder in directories for p in folder.glob("TEST-*.xml"))
            == Counter(f"TEST-{name}.xml" for name in classes), "Shard XML union drift")
    return directories


def main():
    selected, _ = test_filter.guard(sys.argv[1:], os.environ)
    runtime.clean_options()
    classes = load_catalog()
    runtime.verify_environment(os.environ)
    run_id = os.environ["DBPT_RUN_ID"]
    sha = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip()
    work = Path(os.environ["DBPT_WORK"])
    require(work.resolve() == work and work.parent == ROOT / "verification/runs/dbpt/s3a",
            "Unexpected DBPT workspace")
    target = work / "target"
    target.mkdir(mode=0o700)
    maven = [str(BACKEND / "mvnw"), "-o", "-q", f"-Dbld.build.directory={target}"]
    subprocess.run([*maven, "test-compile"], cwd=BACKEND, check=True)
    discover(work, target, classes)
    parallel = "DBPT_SHARDS" in os.environ
    if parallel:
        require(os.environ["DBPT_SHARDS"] == str(len(PARALLEL)) == "4", "Shard count drift")
        partition(classes, True)
    if selected is not None:
        classes = {name: methods for name, methods in classes.items() if name in selected}
        require(classes and set(classes) == selected, "Incomplete subset")
    directories = run_groups(work, target, classes, run_id, sha, parallel)
    count = sum(sum(methods.values()) for methods in classes.values())
    print(f"Verified {len(classes)} suites, {count} cases, zero failures/errors/skips/reruns", flush=True)
    # Legacy project-gates.yml reads counters here after --drill. Never use
    # these summaries as input to verification or export properties/logs.
    if selected is None and os.environ.get("GITHUB_ACTIONS") == "true":
        summary = BACKEND / "target/surefire-reports"
        require(not summary.is_symlink() and summary.resolve() == summary, "Unsafe CI output")
        summary.mkdir(parents=True, exist_ok=True)
        for old in summary.glob("TEST-*.xml"):
            old.unlink()
        for path in (file for folder in directories for file in folder.glob("TEST-*.xml")):
            suite = ET.parse(path).getroot()
            fields = {key: suite.attrib[key] for key in ("name", "tests", "errors", "failures", "skipped")}
            with (summary / path.name).open("xb") as output:
                ET.ElementTree(ET.Element("testsuite", fields)).write(output)


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, signal.default_int_handler)
    with runtime.resource_owner():
        main()

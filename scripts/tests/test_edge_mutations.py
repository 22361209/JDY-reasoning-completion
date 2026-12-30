"""Mutate real sources only in private copies. Run the real Slice3a dispatch."""
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

from scripts import test_filter as filters


class Mutations(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        for tree in (*filters.SOURCES, filters.TEST):
            shutil.copytree(filters.ROOT / tree, self.root / tree)
        for name in ("scripts", "config"):
            (self.root / name).mkdir()
        for script in ("test_filter", "test_catalog", "dbpt_runtime", "verify-db-per-tenant-slice1",
                       "verify-db-per-tenant-slice3a"):
            shutil.copy(filters.ROOT / "scripts" / (script + ".py"), self.root / "scripts")
        for name in ("test-runtime", "test-catalog", "test-edges", "effective-feature-scope", "feature-delivery-status"):
            shutil.copy(filters.ROOT / "config" / (name + ".json"), self.root / "config")
        self.graph = self.root / "config/test-edges.json"

    def reject(self, reason):
        # No Docker/Maven on PATH. Reaching the workspace mkdir is itself a failure.
        result = subprocess.run([sys.executable, "-B", "scripts/verify-db-per-tenant-slice3a.py",
                                 "--test-filter", "testbase"], cwd=self.root, env={"PATH": ""},
                                capture_output=True, text=True)
        self.assertEqual(result.returncode, 2, result.stderr[:500])
        error = json.loads(result.stderr)
        self.assertIs(error["fallback_to_full"], True)
        self.assertIn(reason, error["reason"])
        self.assertFalse((self.root / "verification").exists())
        self.assertEqual(result.stdout, "")

    def append(self, path, expression):
        with (self.root / path).open("a") as out:
            out.write("\n" + expression + "\n")

    def test_unregistered_test(self):
        self.append(filters.TEST + "SurpriseTest.java", "class SurpriseTest { @Test void added() {} }")
        self.reject("Unregistered test source")

    def test_empty(self):
        graph = json.loads(self.graph.read_text())
        graph["filters"]["testbase"] = []
        self.graph.write_text(json.dumps(graph))
        self.reject("Empty or invalid filter testbase")

    def test_unowned(self):
        self.append(filters.FRONT + "new.ts", "export const value = 1")
        self.reject("Unowned or renamed path")

    def test_rename(self):
        path = self.root / filters.JAVA / "BldErpApplication.java"
        path.rename(path.with_name("Renamed.java"))
        self.reject("Unowned or renamed path")

    def test_java_import(self):
        path = self.root / filters.JAVA / "BldErpApplication.java"
        path.write_text(path.read_text().replace("package com.bld.erp;",
                        "package com.bld.erp;\nimport com.bld.erp.purchase.api.PurchaseOrderController;"))
        self.reject("java:com.bld.erp.purchase.api.PurchaseOrderController")

    def test_java_call(self):
        self.append(filters.JAVA + "BldErpApplication.java",
                    "class Probe { String type = com.bld.erp.sales.api.SalesOrderController.class.getName(); }")
        self.reject("java:com.bld.erp.sales.api.SalesOrderController.class")

    def test_ts(self):
        self.append(filters.FRONT + "main.ts", 'import "./services/purchaseOrderApi";')
        self.reject("ts:./services/purchaseOrderApi")

    def test_sql(self):
        self.append(filters.JAVA + "BldErpApplication.java", 'class Probe { String sql="SELECT * FROM md_product"; }')
        self.reject("sql:md_product")

    def test_api(self):
        self.append(filters.FRONT + "main.ts", 'fetch("/api/sales-orders/new");')
        self.reject("api:/api/sales-orders/new")

    def test_new_dynamic(self):
        self.append(filters.FRONT + "main.ts", "fetch(routeFromRuntime());")
        self.reject("UNKNOWN dynamic site")

    def test_changed_dynamic(self):
        path = self.root / "frontend/src/services/outputPipeline.ts"
        path.write_text(path.read_text().replace("fetch(url,", "fetch(changedUrl,"))
        self.reject("UNKNOWN dynamic site")

    def test_stale_dynamic(self):
        path = self.root / "frontend/src/services/outputPipeline.ts"
        path.write_text(path.read_text().replace("fetch(url,", 'fetch("fixed",'))
        self.reject("UNKNOWN dynamic site")

    def test_invalid_dynamic_edges(self):
        graph = json.loads(self.graph.read_text())
        # Keep both live and stored sites identical but remove a dynamic-only
        # contract from the registry and its reverse case links.
        edge = next(e for e in graph["edges"] if all(c.startswith("dynamic:") for _, c in e["contractFields"]))
        graph["edges"].remove(edge)
        path = self.root / "config/test-catalog.json"
        data = json.loads(path.read_text())
        for _, item in filters.cases(data):
            if edge["edgeId"] in item["edges"]:
                item["edges"].remove(edge["edgeId"])
        path.write_text(json.dumps(data))
        self.graph.write_text(json.dumps(graph))
        self.reject("UNKNOWN dynamic edge orphan")

    def test_comments_do_not_change_dynamic_sites(self):
        path = self.root / "frontend/src/services/outputPipeline.ts"
        path.write_text("// fetch(unrelatedComment)\n\n" + path.read_text().replace(
            "const response = await fetch", "/* unrelated */\n\n  const response = await fetch"))
        result = subprocess.run([sys.executable, "-B", "scripts/test_filter.py"],
                                cwd=self.root, capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout)["unregistered"], 0)

    def test_duplicate_site_count(self):
        graph = json.loads(self.graph.read_text())
        site = next(x for x in graph["dynamicSites"] if x["occurrence"] > 1)
        site["occurrence"] -= 1
        self.graph.write_text(json.dumps(graph))
        self.reject("UNKNOWN dynamic occurrence")

    def test_same_package(self):
        self.append(filters.JAVA + "production/application/ProductInAppService.java",
                    "class Probe { BomQuantityPolicy extra; }")
        self.reject("java:com.bld.erp.production.application.BomQuantityPolicy")

    def test_missing_field(self):
        path = self.root / "config/test-catalog.json"
        data = json.loads(path.read_text())
        del data["classes"][0]["cases"][0]["capability"]
        path.write_text(json.dumps(data))
        self.reject("Unknown capability")

    def test_new_table(self):
        self.append("backend/src/main/resources/db/tenant/migration/V1__tenant_baseline.sql",
                    "CREATE TABLE new_business_table (id int);")
        self.reject("UNKNOWN migration tables")

    def test_unknown_write(self):
        self.append(filters.JAVA + "BldErpApplication.java", 'class Probe { String sql="UPDATE unknown_table SET n=1"; }')
        self.reject("UNKNOWN SQL write")

    def test_unregistered_write(self):
        self.append(filters.JAVA + "BldErpApplication.java", 'class Probe { String sql="UPDATE prod_bom SET n=1"; }')
        self.reject("sql-write:prod_bom")

    def test_formatted(self):
        self.append(filters.JAVA + "BldErpApplication.java",
                    'class Probe { String sql="SELECT * FROM (%s)".formatted(query); }')
        self.reject("UNKNOWN dynamic site")

    def test_dynamic_fetch(self):
        self.append(filters.FRONT + "main.ts", "fetch(`/files/${name}`);")
        self.reject("UNKNOWN dynamic site")

    def test_proxy(self):
        self.append(filters.JAVA + "BldErpApplication.java", "class Probe { Object p = Proxy.newProxyInstance(a,b,c); }")
        self.reject("UNKNOWN dynamic site")

    def test_invoke(self):
        self.append(filters.JAVA + "BldErpApplication.java", "class Probe { Object p = method.invoke(target); }")
        self.reject("UNKNOWN dynamic site")

    def test_local_change(self):
        self.append(filters.FRONT + "main.ts", "const localChange = /[{};]/g.test('local');")
        self.append(filters.JAVA + "production/application/ProductInAppService.java",
                    "class LocalProbe { ProductionTaskAppService task; }")
        selected, _ = filters.preflight(["--test-filter", "testbase"], {}, root=self.root)
        self.assertEqual(len(selected), 3)

    def test_unmatched_route(self):
        self.append(filters.FRONT + "main.ts", 'fetch("/api/no-such-controller/new");')
        self.reject("UNKNOWN api:/api/no-such-controller/new")

    def test_scope_contract(self):
        path = self.root / "config/effective-feature-scope.json"
        for rows, reason in (([], "Invalid features"), ([{"id": "F01"}], "Invalid feature ID"),
                             ([{"id": "F001", "decision": "later"}], "Empty feature intersection")):
            with self.subTest(rows=rows):
                path.write_text(json.dumps({"features": rows}))
                self.reject(reason)

    def test_after_write_evidence(self):
        graph = json.loads(self.graph.read_text())
        edge, pair = next((e, pair) for e in graph["edges"] for pair in e["contractFields"]
                          if pair[1].startswith("sql-after-write:prod_bom:"))
        edge["contractFields"].remove(pair)
        self.graph.write_text(json.dumps(graph))
        self.reject(pair[1])

    def test_alter(self):
        self.append(filters.JAVA + "BldErpApplication.java", 'class Probe { String q="ALTER TABLE prod_bom ADD n int"; }')
        self.reject("sql-write:prod_bom")

    def test_truncate_second(self):
        self.append(filters.JAVA + "BldErpApplication.java",
                    'class Probe { String q="TRUNCATE TABLE sys_account_set, prod_bom"; }')
        self.reject("sql-write:prod_bom")

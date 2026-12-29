from pathlib import Path
import tempfile
import unittest

from scripts import test_filter as filters


class FilterTest(unittest.TestCase):
    split_suites = (
        "OutsourcingHardeningTest", "VendorPoolTest", "OutsourcingSettlementTest",
        "OutsourcingConsumptionTest", "DbPerTenantHttpSecurityTest", "TradeHttpTest",
        "ImportHttpTest", "ProductionHttpTest", "PurchaseHttpTest",
    )

    def test_only_exact_args(self):
        for invalid in ("-Dtest=Foo", "a,b", "*", "../", ";id", "a\n", "éé", "a", "x" * 65, ""):
            for args in ([invalid], ["--test-filter", invalid]):
                with self.subTest(args=args), self.assertRaisesRegex(RuntimeError, "No test arguments"):
                    filters.arguments(args, {})
        for args in (["--test-filter", "bom"] * 2, ["--test-filter", "bom", "--drill"],
                     ["--drill", "--test-filter", "bom"], ["--drill", "--drill"]):
            with self.assertRaisesRegex(RuntimeError, "No test arguments"):
                filters.arguments(args, {}, drill=True)
        with self.assertRaisesRegex(RuntimeError, "No test arguments"):
            filters.arguments(["--drill"], {})

    def test_ci_only_full_or_drill(self):
        for flag in filters.CI:
            for value in ("", "true"):
                env = {flag: value}
                self.assertIsNone(filters.arguments([], env))
                self.assertIsNone(filters.arguments(["--drill"], env, drill=True))
                with self.assertRaisesRegex(RuntimeError, "CI forbids"):
                    filters.arguments(["--test-filter", "bom"], env)
                with self.assertRaisesRegex(RuntimeError, "CI forbids"):
                    filters.arguments(["--test-filter", "F009"], env)

    def test_injection(self):
        for key in ("TEST_FILTER", "BLD_TEST_FILTER", "JDY_TEST_FILTER"):
            for args in ([], ["--drill"], ["--test-filter", "bom"]):
                with self.assertRaisesRegex(RuntimeError, "environment injection"):
                    filters.arguments(args, {key: "testbase"}, drill=True)

    def test_local_and_unknown(self):
        data = filters.read(filters.ROOT, "test-catalog")
        graph = filters.read(filters.ROOT, "test-edges")
        self.assertEqual(filters.select(data, graph, "testbase"), {
            "com.bld.erp.ContextClassOrdererTest", "com.bld.erp.system.api.SystemHealthControllerTest",
            "com.bld.erp.BldErpApplicationTests"})
        with self.assertRaisesRegex(RuntimeError, "Unknown filter"):
            filters.select(data, graph, "not-listed")

    def test_only_forward_and_no_sibling_producer(self):
        graph = {"filters": {"seed": ["b"]}, "edges": [
            {"producer": "a", "consumer": "b"}, {"producer": "b", "consumer": "c"},
            {"producer": "c", "consumer": "report"}, {"producer": "other", "consumer": "report"}]}
        data = {"classes": [{"fqcn": k, "cases": [
            {"capability": k, "risk": ["lock"]}]} for k in ("a", "b", "c", "report", "other")]}
        self.assertEqual(filters.select(data, graph, "seed"),
                         {"b", "c", "report", "com.bld.erp.BldErpApplicationTests"})

    def test_real_capabilities(self):
        data = filters.read(filters.ROOT, "test-catalog")
        graph = filters.read(filters.ROOT, "test-edges")
        suites = {key: filters.select(data, graph, key) for key in graph["filters"]}
        def names(text):
            return {"com.bld.erp." + short for short in text.split()}

        reporting = names("""
            WorkbenchHttpTest workbench.WorkbenchTest OpenApiHttpTest
            ArapCutTest ArchitectureTest BomConcurrencyTest BomHardeningTest BomPhase2QueryDiffTest
            BomPurchaseFlowTest BomUpgradeTest BomWorkbookTest DbPerTenantHttpSecurityTest
            DbPerTenantIsolationTest ErpTestRebuildTest BldErpApplicationTests OutsourcingBaselineIT
            OutsourcingHardeningTest ProductPresetGovernanceTest ProductionPostingTest ProductionPreviewTest
            OutsourcingConsumptionTest OutsourcingSettlementTest VendorPoolTest MultiPlantTransferAndRelayTest
            ProductionHttpTest PurchaseHttpTest TradeHttpTest ImportHttpTest BusinessParamsTest
            ControlArmKitHttpTest ExportDocHttpTest ShipmentPhotoHttpTest WeldingSopHttpTest ReportConsistencyTest SpecConsistencyTest TransferLifecycleTest WeldLossTest SalesLeanThreeDocTest SalesCatalogAndInquiryTest
            Item401And405BackendUnitTest Item401And405HttpTest Item411SecurityAndInventoryHardeningTest
        """)
        security = reporting | names("""
            RoutingHttpTest StockSnapshotQueryTest OpenApiTest
            AccountSetModernizationTest QualityPhase7aTest quality.InspectionDeletionTest CollaborationTest CostHttpTest FixturePasswordHashTest ImportDrainRaceTest
            masterdata.application.MasterDataFieldsTest masterdata.application.PartnerPriceWriterTest
            masterdata.application.ProductFitmentTest system.api.SystemHealthControllerTest
            system.application.AccountTargetTest system.security.RegressionOwnedRuntimeContextTest
            system.tenant.BackupFileTest PrintRoleOptionsTest reports.application.PrintLayoutValidatorTest
            inventory.planttransfer.TransferBillsTest
        """)
        transaction_rules = names("""
            production.multiparent.MultiParentTaskEngineTest production.weldingsopcore.WeldingSopPolicyTest
            inventory.planttransfer.InTransitTransferPolicyTest inventory.planttransfer.PlantRelayKanbanCalculatorTest
            sales.kitcore.KitEngineTest sales.exportdoccore.ExportDocCoreTest shipmentphoto.ShipmentPhotosTest sales.lean3doc.AllocationStageCalculatorTest sales.lean3doc.ConsolidationPolicyTest
            sales.lean3doc.ShortShipAndReturnPolicyTest
            sales.catalogcore.CatalogExcelExporterTest sales.catalogcore.CatalogMatchEngineTest
            sales.catalogcore.InquiryExcelEngineTest
        """)
        # Shared attachment validation is exercised by the real catalogue workbook export.
        home = security - names("FixturePasswordHashTest system.security.RegressionOwnedRuntimeContextTest") | names(
            "shipmentphoto.ShipmentPhotosTest sales.catalogcore.CatalogExcelExporterTest")
        self.assertEqual(suites, {
            "testbase": names("ContextClassOrdererTest BldErpApplicationTests system.api.SystemHealthControllerTest"),
            "architecture": names("ArchitectureTest BldErpApplicationTests"),
            "workbench": home,
            "F009": home,
            # PrivatePhotoStore.Unavailable now reaches global exception advice from F005.
            "collaboration": security | transaction_rules,
            "routing": names("""
                AccountSetModernizationTest BldErpApplicationTests BomPurchaseFlowTest BomUpgradeTest
                BomWorkbookTest DbPerTenantIsolationTest ErpTestRebuildTest ImportHttpTest
                Item401And405HttpTest Item411SecurityAndInventoryHardeningTest MultiPlantTransferAndRelayTest ProductPresetGovernanceTest
                ProductionHttpTest ProductionPostingTest ProductionPreviewTest RoutingHttpTest
                SpecConsistencyTest TradeHttpTest WeldLossTest WeldingSopHttpTest
            """),
            "costing": reporting - names("workbench.WorkbenchTest ArchitectureTest BusinessParamsTest Item401And405BackendUnitTest") | names(
                "AccountSetModernizationTest CollaborationTest QualityPhase7aTest RoutingHttpTest CostHttpTest masterdata.costing.CostMathTest"),
            # SalesAnalytics consumes the shared F029 signed sales fact via the open API.
            "reporting": home, "bom": security | transaction_rules | names("BomQuantityPolicyTest"),
            "pricing": security | transaction_rules, "purchase": security | transaction_rules, "posting": security | transaction_rules,
            "dbpt": security | transaction_rules, "security": security | transaction_rules, "migration": security | transaction_rules,
        })
        # Both closures reach global security advice, including indirect producers.
        self.assertEqual(suites["pricing"], suites["purchase"])
        pg = {name for name, c in filters.cases(data) if filters.at_least(c, "pg")}
        for key in ("security", "migration", "dbpt"):
            self.assertLessEqual(pg, suites[key])
        for name in ("ProductionPreviewTest", "OutsourcingHardeningTest", "ReportConsistencyTest"):
            self.assertIn("com.bld.erp." + name, suites["bom"])
        self.assertNotIn("com.bld.erp.BomQuantityPolicyTest", suites["reporting"])
        for suite in ("DbPerTenantHttpSecurityTest", "ProductPresetGovernanceTest", "ArapCutTest",
                      "DbPerTenantIsolationTest"):
            self.assertIn("com.bld.erp." + suite, suites["reporting"])
        for key, seeds in graph["filters"].items():
            direct = {test for edge in graph["edges"] if edge["producer"] in seeds
                      for test in edge["upstreamTestIds"] + edge["downstreamTestIds"]}
            self.assertLessEqual({n for n, c in filters.cases(data) if c["caseId"] in direct}, suites[key])

    def test_propagated_risk_and_layers(self):
        graph = {"filters": {"seed": ["a"]}, "edges": [
            {"producer": "a", "consumer": "infra.security"}, {"producer": "a", "consumer": "F041"}]}
        data = {"classes": [{"fqcn": layer, "cases": [
            {"capability": layer, "layer": layer, "risk": ["lock" if layer == "spring" else "basic"]}]}
            for layer in filters.LAYERS] + [{"fqcn": "seed", "cases": [{"capability": "a", "layer": "pure", "risk": ["basic"]}]}]}
        selected = filters.select(data, graph, "seed")
        self.assertLessEqual({"spring", "pg", "chrome"}, selected)
        self.assertNotIn("pure", selected)

    def test_lexical_boundaries(self):
        self.assertEqual(filters.normalized("SELECT 'it''s -- text' -- FROM fake", ".sql"), "SELECT 'it''s -- text'")
        self.assertEqual(filters.normalized("const re = /[;{}]/g; fetch(url);", ".ts"), "const re = ; fetch(url);")
        for expr in ('"TRUNCATE " + table', 'sql.append(" FROM ").append(table)',
                     '"SELECT * FROM (" + source', '"SELECT * FROM %s".formatted(name)'):
            self.assertRegex(expr, filters.DYNAMIC_SQL)
        for expr in ("new Request(variable)", "fetch(url)", "require(variable)", "import(variable)"):
            self.assertRegex(expr, filters.DYNAMIC_WEB)

    def test_contract_indexes(self):
        graph = filters.read(filters.ROOT, "test-edges")
        self.assertEqual(graph["ownership"][filters.JAVA + "reports/application/PrintRegistry.java"], "F009")
        self.assertEqual(graph["tables"]["sys_print_template_revision"], "F009")
        self.assertEqual(graph["ownership"][filters.JAVA + "reports/application/PrintLayoutValidator.java"], "F009")
        for route in ("/api/documents/print-capabilities", "/api/documents/{}/{}/print-data",
                      "/api/documents/{}/print-sample-data", "/api/documents/{}/print-templates/clone",
                      "/api/documents/{}/print-templates/{}/draft", "/api/documents/{}/print-templates/{}/publish",
                      "/api/documents/{}/print-templates/{}/rename", "/api/documents/{}/print-templates/{}/archive",
                      "/api/documents/{}/print-templates/default", "/api/documents/{}/print-templates/{}/revisions"):
            self.assertEqual(graph["routes"][route], ["F009"])
        self.assertEqual(graph["tables"]["prod_bom_line"], "F011")
        self.assertTrue(all(caps == ["F011"] for route, caps in graph["routes"].items()
                            if route.startswith("/api/production/boms")))
        self.assertTrue(any("sql-after-write:prod_bom:" in c and c.endswith("/ProductionTaskAppService.java")
                            for edge in graph["edges"] for _, c in edge["contractFields"]))
        self.assertEqual(sum(x["path"].endswith("/TenantRoutingDataSource.java")
                             for x in graph["dynamicSites"]), 2)

    def test_security_advice_after_multiple_hops(self):
        graph = {"filters": {"seed": ["a"]}, "edges": [
            {"producer": "c", "consumer": "reader.infra.security",
             "contractFields": [["GlobalAdvice.java", "java:com.bld.erp.Type"]]},
            {"producer": "b", "consumer": "c"}, {"producer": "a", "consumer": "b"}]}
        data = {"classes": [{"fqcn": cap, "cases": [{"capability": cap, "layer": "pure", "risk": ["basic"]}]}
                            for cap in ["a", "b", "c", "infra.security"]]}
        self.assertIn("infra.security", filters.select(data, graph, "seed"))

    def test_sql_boundaries(self):
        sql = 'ALTER TABLE public.prod_bom ADD id uuid REFERENCES md_product(id); TRUNCATE TABLE a,\n b, "c";'
        self.assertEqual(list(filters.sql_writes(sql)), ["prod_bom", "a", "b", "c"])
        self.assertEqual(filters.SQL_READ.findall(sql), ["md_product"])
        self.assertEqual(list(filters.sql_writes("please update your profile")), [])
        self.assertEqual(list(filters.sql_writes("UPDATE md_product AS p SET quantity = 1")), ["md_product"])

    def test_item411_inventory_selection(self):
        graph = filters.read(filters.ROOT, "test-edges")
        data = filters.read(filters.ROOT, "test-catalog")
        self.assertIn("com.bld.erp.Item411SecurityAndInventoryHardeningTest", filters.select(data, graph, "posting"))

    def test_repository_evidence(self):
        graph = filters.read(filters.ROOT, "test-edges")
        self.assertEqual(graph["ownership"]["frontend/src/modules/master-data/import/importRegistry.ts"], "F008")
        fields = [(p, c) for edge in graph["edges"] for p, c in edge["contractFields"]]
        hooks = {c for _, c in fields if c.startswith("mvc:")}
        self.assertEqual(len(hooks), 13)
        self.assertIn("mvc:backend/src/main/java/com/bld/erp/system/security/OpenTokenFilter.java", hooks)
        self.assertTrue(any(c.endswith("/TenantContextInterceptor.java") for c in hooks))
        path = next(p for p in graph["ownership"] if p.endswith("/AccountSetInitializationService.java"))
        names = set(filters.truncated_tables((filters.ROOT / path).read_text()))
        self.assertIn("production_task_parent_line", names)
        self.assertLessEqual({"document_print_event", "sales_order_attachment", "sales_order_attachment_request"}, names)
        self.assertIn("sys_user_workbench_pref", names)
        self.assertIn("sys_user_workbench_pref_request", names)
        self.assertEqual(len(names), 77)
        self.assertLessEqual({"sql-write:" + name for name in names}, {c for p, c in fields if p == path})

    def test_lexical_extensions(self):
        for prefix in ("return ", "x ? ", "[", "() => "):
            self.assertNotIn("fake", filters.normalized(prefix + "/fake[{};]/g", ".ts"))
        for token in ("%I", "%L"):
            self.assertRegex("EXECUTE format($ddl$ALTER TABLE " + token, filters.DYNAMIC_SQL)
        self.assertRegex('fetch("/x/" + y)', filters.DYNAMIC_WEB)
        self.assertNotRegex("void invoke(String x)", filters.DYNAMIC_JAVA)
        self.assertRegex("method.invoke(target)", filters.DYNAMIC_JAVA)
        src = ('@RestController @RequestMapping(produces="json", path="/api") class X {'
               '@PostMapping(consumes="json", value="/x") void go() {} }')
        self.assertIn("/api/x", list(filters.controller_routes(src)))

    def test_layer_inference(self):
        for code, layer in [("// @SpringBootTest\n/* @JdbcTest */", "pure"),
                            ("@WebMvcTest", "spring"), ("@JdbcTest", "pg"),
                            ("new org.springframework.jdbc.datasource.DriverManagerDataSource()", "pg")]:
            self.assertEqual(filters.required_layer(code), layer)

    def test_subjects_follow_ancestors_only(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            tree = root / filters.TEST
            (tree / "suite").mkdir(parents=True)
            (tree / "common").mkdir()
            (tree / "common/Base.java").write_text("package common; class Base { PostingService service; }")
            parent = tree / "suite/Parent.java"
            parent.write_text("package suite; import common.Base; abstract class Parent extends Base {}")
            (tree / "suite/Child.java").write_text("package suite; class Child extends Parent {}")
            (tree / "suite/Other.java").write_text("package suite; class Other extends Parent { Pricing price; }")
            data = {"classes": [{"fqcn": "suite.Child"}, {"fqcn": "suite.Other"}]}
            owners = ["PostingService.java", "Pricing.java"]
            self.assertEqual(filters.test_subjects(root, data, owners), {
                "PostingService.java": ["suite.Child", "suite.Other"], "Pricing.java": ["suite.Other"]})
            parent.write_text("package suite; class Parent extends Child {}")
            with self.assertRaisesRegex(RuntimeError, "Cyclic test inheritance"):
                filters.test_subjects(root, data, owners)

    def test_http_subjects_and_project_implementations(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            files = {
                "Lists": '''@RestController @RequestMapping("/api/lists") class Lists {
                    Query query; Rows rows; Runnable external;
                    @GetMapping("/{key}") void get() { query.run(rows); external.run(); }
                }''',
                "Query": "class Query {}",
                "Rows": "interface Rows {}",
                "Provider": "class Provider implements Rows {}",
                "External": "class External implements java.lang.Runnable {}",
                "Boms": '@RestController class Boms { @GetMapping("/api/production/boms/{id}") void get() {} }',
                "Export": '@RestController class Export { @GetMapping("/api/lists/{key}/export.csv") void get() {} }',
                "Other": '@RestController class Other { @GetMapping("/api/other") void get() {} }',
            }
            for name, src in files.items():
                (root / (name + ".java")).write_text("package app; " + src)
            suites = {"classes": [{"fqcn": "t.Direct"}, {"fqcn": "t.Delegate"}]}
            sources = {
                "t.Direct": '''package t; class Direct {
                    void test() { get("/api/lists/products?q=x"); get("/api/production/boms/" + id);
                        get("/api/lists/" + key + "/export.csv"); get("/api/"); get("/api/not-real"); }
                }''',
                "t.Delegate": "package t; import checks.Workbook; class Delegate { Workbook checks; }",
                "checks.Workbook": '''package checks; import more.*; class Workbook {
                    Cycle next; void test() { get("/api/lists/sales#detail"); }
                }''',
                "more.Cycle": "package more; class Cycle { checks.Workbook back; }",
            }
            subjects = filters.test_subjects(root, suites, [n + ".java" for n in files], sources)
            expected = {n + ".java": ["t.Delegate", "t.Direct"] for n in ("Lists", "Query", "Rows", "Provider")}
            self.assertEqual(subjects, dict(expected, **{"Boms.java": ["t.Direct"], "Export.java": ["t.Direct"]}))
            self.assertEqual(set(filters.test_routes('get("/api/%s/%d#x"); get("/api/");')),
                             {"/api/{*}/{*}"})

    def test_helper_boundaries(self):
        sources = {
            "t.A": '''package t; import x.Unused; class A {
                B sibling; OtherBase unrelated; Class<?> meta = Metadata.class;
                String fake = "Unused"; /* Unused ignored; */
            }''',
            "t.B": "package t; class B { Service service; }",
            "t.OtherBase": "package t; @JdbcTest abstract class OtherBase {}",
            "t.Metadata": "package t; class Metadata {}",
            "x.Unused": "package x; class Unused {}",
        }
        suites = {"t.A", "t.B"}
        self.assertEqual(list(filters.subject_sources("t.A", sources, suites)), [("t.A", sources["t.A"])])
        sources.update({"t.A": "package t; import x.*; import y.*; class A { Unused ref; }",
                        "y.Unused": "package y; class Unused {}"})
        with self.assertRaisesRegex(RuntimeError, "Ambiguous test helper Unused"):
            list(filters.subject_sources("t.A", sources, suites))

    def test_inherited_layers(self):
        sources = filters.test_sources(filters.ROOT)

        def layer(name):
            return max((filters.required_layer(src) for src in filters.ancestors(name, sources)),
                       key=filters.LAYERS.index)

        for name in ("ErpTestRebuildTest", "WeldLossTest", "ProductionPostingTest", "TransferLifecycleTest",
                     "BomHardeningTest", "BomPurchaseFlowTest", "BomConcurrencyTest", "BomWorkbookTest",
                     "BomUpgradeTest", "BomPhase2QueryDiffTest", "ProductPresetGovernanceTest", *self.split_suites):
            self.assertEqual(layer("com.bld.erp." + name), "pg", name)
        for annotation, expected in (("JdbcTest", "pg"), ("SpringBootTest", "pg"), ("WebMvcTest", "spring")):
            sources["base.Base"] = "@" + annotation + " abstract class Base<T> {}"
            sources["model.Mid"] = "abstract class Mid<T> extends base.Base<T> {}"
            sources["suite.Child"] = "import model.*; class Child extends Mid<String> {}"
            self.assertEqual(layer("suite.Child"), expected)
        sources["other.Mid"] = "class Mid {}"
        sources["suite.Child"] = "import other.*; import model.*; class Child extends Mid<String> {}"
        with self.assertRaisesRegex(RuntimeError, "Ambiguous test superclass"):
            layer("suite.Child")
        sources["suite.Child"] = ('// class Child extends base.Base\nclass Child /* extends base.Base */'
                                  ' { String text = "class Child extends base.Base"; }')
        self.assertEqual(layer("suite.Child"), "pure")

    def test_inherited_downgrade_rejected(self):
        data = filters.read(filters.ROOT, "test-catalog")
        graph = filters.read(filters.ROOT, "test-edges")
        for suite in ("WeldLossTest", *self.split_suites):
            item = next(case for name, case in filters.cases(data) if name.endswith("." + suite))
            self.assertEqual(item["layer"], "pg")
            item["layer"] = "pure"
            with self.subTest(suite=suite), self.assertRaisesRegex(RuntimeError, "PG layer required .*" + suite):
                filters.validate(filters.ROOT, data, graph)
            item["layer"] = "pg"

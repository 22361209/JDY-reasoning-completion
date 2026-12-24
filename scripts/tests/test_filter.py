import unittest

from scripts import test_filter as filters


class FilterTest(unittest.TestCase):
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

    def test_injection(self):
        for key in ("TEST_FILTER", "JDY_TEST_FILTER"):
            for args in ([], ["--drill"], ["--test-filter", "bom"]):
                with self.assertRaisesRegex(RuntimeError, "environment injection"):
                    filters.arguments(args, {key: "testbase"}, drill=True)

    def test_local_and_unknown(self):
        data = filters.read(filters.ROOT, "test-catalog")
        graph = filters.read(filters.ROOT, "test-edges")
        self.assertEqual(filters.select(data, graph, "testbase"), {
            "com.jdy.erp.ContextClassOrdererTest", "com.jdy.erp.system.api.SystemHealthControllerTest",
            "com.jdy.erp.JdyErpApplicationTests"})
        with self.assertRaisesRegex(RuntimeError, "Unknown filter"):
            filters.select(data, graph, "not-listed")

    def test_only_forward_and_no_sibling_producer(self):
        graph = {"filters": {"seed": ["b"]}, "edges": [
            {"producer": "a", "consumer": "b"}, {"producer": "b", "consumer": "c"},
            {"producer": "c", "consumer": "report"}, {"producer": "other", "consumer": "report"}]}
        data = {"classes": [{"fqcn": k, "cases": [
            {"capability": k, "risk": ["lock"]}]} for k in ("a", "b", "c", "report", "other")]}
        self.assertEqual(filters.select(data, graph, "seed"),
                         {"b", "c", "report", "com.jdy.erp.JdyErpApplicationTests"})

    def test_real_capabilities(self):
        data = filters.read(filters.ROOT, "test-catalog")
        graph = filters.read(filters.ROOT, "test-edges")
        suites = {key: filters.select(data, graph, key) for key in graph["filters"]}
        small = ("reporting", "pricing", "bom", "purchase", "architecture", "testbase")
        self.assertEqual(len({frozenset(suites[k]) for k in small}), len(small))
        pg = {name for name, c in filters.cases(data) if c["layer"] == "pg"}
        for key in ("security", "migration", "dbpt"):
            self.assertLessEqual(pg, suites[key])
        for name in ("ProductionPreviewTest", "OutsourcingHardeningTest", "ReportConsistencyTest"):
            self.assertIn("com.jdy.erp." + name, suites["bom"])
        self.assertNotIn("com.jdy.erp.BomQuantityPolicyTest", suites["reporting"])
        for suite in ("DbPerTenantHttpSecurityTest", "ProductPresetGovernanceTest", "ArapCutTest",
                      "DbPerTenantIsolationTest"):
            self.assertIn("com.jdy.erp." + suite, suites["reporting"])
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
        self.assertEqual(graph["tables"]["prod_bom_line"], "F011")
        self.assertTrue(all(caps == ["F011"] for route, caps in graph["routes"].items()
                            if route.startswith("/api/production/boms")))
        self.assertTrue(any("sql-after-write:prod_bom:" in c and c.endswith("/ProductionTaskAppService.java")
                            for edge in graph["edges"] for _, c in edge["contractFields"]))
        self.assertEqual(sum(x["path"].endswith("/TenantRoutingDataSource.java")
                             for x in graph["dynamicSites"]), 2)

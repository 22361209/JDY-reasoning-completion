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
            env = {flag: "true"}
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

    def test_both_directions_and_risk(self):
        graph = {"filters": {"seed": ["b"]}, "edges": [
            {"producer": "a", "consumer": "b"}, {"producer": "b", "consumer": "c"},
            {"producer": "d", "consumer": "e"}]}
        data = {"classes": [{"fqcn": k, "cases": [
            {"capability": k, "risk": ["lock" if k in "cd" else "basic"]}]} for k in "abcdef"]}
        self.assertEqual(filters.select(data, graph, "seed"),
                         set("abcde") | {"com.jdy.erp.JdyErpApplicationTests"})

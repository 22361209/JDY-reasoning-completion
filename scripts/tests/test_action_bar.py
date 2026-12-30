"""Use the same Vue AST, CSS rules and approved IDs in Python and Node."""
from pathlib import Path
import subprocess
import unittest

ROOT = Path(__file__).resolve().parents[2]


class ActionBarContract(unittest.TestCase):
    def test_print_header_reserves_available_width(self):
        # A content-sized host shrinks each time another action moves to More.
        css = (ROOT / "frontend/src/modules/print/printControls.css").read_text()
        rule = css.split(".pt-settings .document-command-actions {", 1)[1].split("}", 1)[0]
        self.assertRegex(rule, r"flex:\s*1\s+1\s+(?:0|auto)\s*;")
        self.assertRegex(rule, r"min-width:\s*0\s*;")
        self.assertRegex(rule, r"justify-content:\s*flex-end\s*;")

    def test_all_desktop_commands(self):
        guard = ROOT / "scripts/tests/action-bar.test.mjs"
        result = subprocess.run(
            ["node", str(guard)], cwd=ROOT, capture_output=True, text=True, check=False
        )
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("注册集锁定", result.stdout, "动作条门禁没有执行")

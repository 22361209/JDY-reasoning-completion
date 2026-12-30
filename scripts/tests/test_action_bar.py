"""Use the same Vue AST, CSS rules and approved IDs in Python and Node."""
from pathlib import Path
import subprocess
import unittest

ROOT = Path(__file__).resolve().parents[2]


class ActionBarContract(unittest.TestCase):
    def test_all_desktop_commands(self):
        guard = ROOT / "frontend/src/components/actions/actionBar.test.mjs"
        result = subprocess.run(
            ["node", str(guard)], cwd=ROOT, capture_output=True, text=True, check=False
        )
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("注册集锁定", result.stdout, "动作条门禁没有执行")

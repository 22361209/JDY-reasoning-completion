"""Run the same site-wide table display contract from the fixed offline gate."""
from pathlib import Path
import subprocess
import unittest


class TableDisplayContract(unittest.TestCase):
    def test_site_table_display(self):
        result = subprocess.run(
            ["node", "scripts/tests/table-display.test.mjs"], cwd=Path(__file__).resolve().parents[2],
            capture_output=True, text=True, check=False,
        )
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("全站表格格式与状态只减不增", result.stdout)

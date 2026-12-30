"""Run the same site-wide status display contract from the fixed offline gate."""
from pathlib import Path
import subprocess
import unittest


class StatusDisplayContract(unittest.TestCase):
    def test_site_status_display(self):
        result = subprocess.run(
            ["node", "scripts/tests/status-display.test.mjs"], cwd=Path(__file__).resolve().parents[2],
            capture_output=True, text=True, check=False,
        )
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("全站状态展示零例外", result.stdout)

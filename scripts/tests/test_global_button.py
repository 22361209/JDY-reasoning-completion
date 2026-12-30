"""Run the shared site-wide button contract in the fixed offline gate."""
from pathlib import Path
import subprocess
import unittest

ROOT = Path(__file__).resolve().parents[2]


class GlobalButtonContract(unittest.TestCase):
    def test_site_buttons(self):
        result = subprocess.run(
            ["node", "scripts/tests/global-button.test.mjs"], cwd=ROOT,
            capture_output=True, text=True, check=False,
        )
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("全局按钮存量只减不增", result.stdout)

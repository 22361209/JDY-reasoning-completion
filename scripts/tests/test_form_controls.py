"""Run the same site-wide form contract from the fixed offline gate."""
from pathlib import Path
import subprocess
import unittest


class FormContract(unittest.TestCase):
    def test_site_forms(self):
        result = subprocess.run(
            ["node", "scripts/tests/form-controls.test.mjs"], cwd=Path(__file__).resolve().parents[2],
            capture_output=True, text=True, check=False,
        )
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("全站表单控件只减不增", result.stdout)

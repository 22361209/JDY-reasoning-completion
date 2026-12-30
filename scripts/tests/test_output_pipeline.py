"""Use the same zero-tolerance output inventory from the serial Python gate."""
from pathlib import Path
import subprocess
import unittest


class OutputContract(unittest.TestCase):
    def test_site_output(self):
        result = subprocess.run(
            ["node", "scripts/tests/output-pipeline.test.mjs"], cwd=Path(__file__).resolve().parents[2],
            capture_output=True, text=True, check=False,
        )
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("全站输出零例外", result.stdout)

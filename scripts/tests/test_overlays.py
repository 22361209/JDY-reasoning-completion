"""Run the same site-wide overlay contract from the fixed offline gate."""
from pathlib import Path
import subprocess
import unittest


class OverlayContract(unittest.TestCase):
    def test_site_overlays(self):
        result = subprocess.run(
            ["node", "scripts/tests/overlays.test.mjs"], cwd=Path(__file__).resolve().parents[2],
            capture_output=True, text=True, check=False,
        )
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("全站弹窗与提示只减不增", result.stdout)

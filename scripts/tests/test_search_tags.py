"""Run the same site-wide search contract from the fixed offline gate."""
from pathlib import Path
import subprocess
import unittest


class SearchContract(unittest.TestCase):
    def test_site_search(self):
        result = subprocess.run(
            ["node", "scripts/tests/search-tags.test.mjs"], cwd=Path(__file__).resolve().parents[2],
            capture_output=True, text=True, check=False,
        )
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("全站搜索框例外只减不增", result.stdout)

"""Run the same site-wide permission UX contract from the fixed offline gate."""
from pathlib import Path
import subprocess
import unittest


class PermissionUXContract(unittest.TestCase):
    def test_site_permission_ux(self):
        result = subprocess.run(
            ["node", "scripts/tests/permission-ux.test.mjs"], cwd=Path(__file__).resolve().parents[2],
            capture_output=True, text=True, check=False,
        )
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("全站权限零新增", result.stdout)

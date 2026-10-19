"""Only the new config edit guard; no compiler, build, copy or dependency import."""
from pathlib import Path
from types import ModuleType
import unittest

p=Path(__file__).with_name('prepare.py')
c=ModuleType('frontend_edit_contract');c.__file__=str(p)
exec(compile(p.read_bytes(),str(p),'exec'),c.__dict__)

class ConfigEdit(unittest.TestCase):
    def test_only_the_single_plugin_call_changes(self):
        source=b'import vue from "@vitejs/plugin-vue";\nplugins:[vue(),other()]\n'
        expected=b'import vue from "@vitejs/plugin-vue";\nplugins:[vue({features:{prodDevtools:true}}),other()]\n'
        self.assertEqual(c.changed_config(source),expected)

    def test_absent_or_ambiguous_plugin_call_refuses(self):
        for source in (b'plugins:[]',b'plugins:[vue(),vue()]'):
            with self.subTest(source=source):
                with self.assertRaisesRegex(RuntimeError,c.CODE):c.changed_config(source)

if __name__=='__main__':unittest.main(verbosity=2)

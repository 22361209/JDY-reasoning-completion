"""Only the new actual-output count/reference contract; no build or compiler."""
from pathlib import Path
from types import ModuleType
import unittest
p=Path(__file__).with_name('prepare.py');c=ModuleType('output_contract');c.__file__=str(p)
exec(compile(p.read_bytes(),str(p),'exec'),c.__dict__)

def example():
    files=[{'relative':'index.html'},{'relative':'assets/main.js'}]
    meta={'kind':'VITE_ACTUAL_OUTPUT_META','fileCount':2,'outputs':[{'relative':'index.html','type':'asset','references':[]},{'relative':'assets/main.js','type':'chunk','references':[]}]}
    return files,meta

class OutputManifest(unittest.TestCase):
    def test_actual_count_is_bound_to_complete_manifest_not_historical375(self):
        files,meta=example();r=c.validate_output_contract(files,meta);self.assertEqual(r['fileCount'],2);self.assertTrue(r['resourceClosureReviewRequired'])
        meta['fileCount']=375
        with self.assertRaisesRegex(RuntimeError,c.CODE):c.validate_output_contract(files,meta)

    def test_missing_declared_chunk_reference_refuses(self):
        files,meta=example();meta['outputs'][1]['references']=['assets/missing.js']
        with self.assertRaisesRegex(RuntimeError,c.CODE):c.validate_output_contract(files,meta)

if __name__=='__main__':unittest.main(verbosity=2)

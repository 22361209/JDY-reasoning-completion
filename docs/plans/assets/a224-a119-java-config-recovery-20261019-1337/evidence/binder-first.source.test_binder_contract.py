"""Three focused fake-I/O groups. Does not launch javac, Java or private reads."""
import base64
import copy
import hashlib
import importlib.util
import json
from pathlib import Path
import unittest

SPEC = importlib.util.spec_from_file_location('binder_contract', Path(__file__).parent / 'binder_contract.py')
C = importlib.util.module_from_spec(SPEC); SPEC.loader.exec_module(C)
SECRET = 'SYNTHETIC_PRIVATE_SENTINEL_5827'


class Rig:
    def __init__(self):
        self.manifest = {'schemaVersion': 1, 'diagnosticRunId': C.RUN_ID,
            'className': C.CLASS_NAME, 'protocol': C.HEADER, 'pins': {}}
        for key, path in C.PIN_PATHS.items():
            self.manifest['pins'][key] = {'path': str(path), 'realpath': str(path),
                'sha256': C.FIXED_SHA.get(key, 'a' * 64), 'bytes': 1024}
        self.reads = []
        self.inventory = set(C.CLASSES)
        self.drift_key = None
        self.drift_manifest_last = False

    def data(self):
        return json.dumps(self.manifest).encode()

    def manifest_pin(self):
        data = self.data()
        return {'path': str(C.MANIFEST), 'realpath': str(C.MANIFEST),
                'sha256': hashlib.sha256(data).hexdigest(), 'bytes': len(data)}

    def pin(self, path):
        self.reads.append(path)
        if path == C.MANIFEST:
            result = self.manifest_pin()
            if self.drift_manifest_last and self.reads.count(path) > 1: result['sha256'] = 'b' * 64
            return result
        key = next(key for key, value in C.PIN_PATHS.items() if value == path)
        value = dict(self.manifest['pins'][key])
        if key == self.drift_key: value['sha256'] = 'c' * 64
        return value

    def kwargs(self):
        return {'pin_fn': self.pin, 'manifest_bytes_fn': self.data, 'inventory_fn': lambda: self.inventory}


class BinderContracts(unittest.TestCase):
    def test_01_bounded_exact_mapping_protocol_without_plaintext_or_substitution(self):
        mapping = {key: '1' for key in C.KEYS}
        mapping[C.PREFIX + 'redis-key-prefix'] = '{synthetic}'
        mapping[C.PREFIX + 'cleanup-initial-delay-ms'] = '0'
        payload = C.encode_input(mapping)
        self.assertTrue(payload.startswith(b'A119_BINDER_PROOF_V1\n'))
        self.assertEqual(len(payload.splitlines()), 18)
        decoded = {key: base64.b64decode(value).decode() for key, value in
                   (line.split('\t') for line in payload.decode().splitlines()[1:])}
        self.assertEqual(decoded, mapping)
        self.assertEqual(decoded[C.PREFIX + 'cleanup-initial-delay-ms'], '0')
        self.assertNotIn(b'{synthetic}', payload)
        variants = []
        for value in [None, True, '', '${UNRESOLVED}', SECRET + '\n', '\x00', 'x' * 513, '\ud800']:
            altered = dict(mapping); altered[C.KEYS[0]] = value; variants.append(altered)
        variants.extend([{**mapping, 'spring.datasource.password': SECRET}, {key: value for key, value in mapping.items() if key != C.KEYS[0]}])
        for altered in variants:
            with self.subTest(kind=str(type(altered.get(C.KEYS[0])))):
                with self.assertRaisesRegex(ValueError, '^BINDER_INPUT_REFUSED$') as raised:
                    C.encode_input(altered)
                self.assertIsNone(raised.exception.__context__)
                self.assertNotIn(SECRET, str(raised.exception))
        mapping[C.KEYS[0]] = 'x' * 512
        self.assertLessEqual(len(C.encode_input(mapping)), 16384)

    def test_02_actual_dispatch_plan_verifies_exact_closure_and_final_cut(self):
        rig = Rig(); pins = C.verify_inputs(rig.manifest_pin(), **rig.kwargs())
        self.assertEqual(set(pins), set(C.PIN_PATHS))
        argv = C.invocation(rig.manifest_pin(), **rig.kwargs())
        self.assertEqual(argv[0], str(C.JAVA_HOME / 'bin/java'))
        self.assertEqual(argv[-1], C.CLASS_NAME)
        self.assertNotIn('*', ''.join(argv))
        self.assertNotIn(SECRET, ''.join(argv))
        self.assertEqual(len(argv[argv.index('-cp') + 1].split(':')), 8)
        for key in ('originalSource', 'helperSource', 'class0', 'springBoot', 'java'):
            rig = Rig(); rig.drift_key = key
            with self.assertRaises(ValueError): C.invocation(rig.manifest_pin(), **rig.kwargs())
        rig = Rig(); rig.drift_manifest_last = True
        with self.assertRaises(ValueError): C.invocation(rig.manifest_pin(), **rig.kwargs())
        rig = Rig(); rig.inventory.add('unowned.class')
        with self.assertRaises(ValueError): C.invocation(rig.manifest_pin(), **rig.kwargs())
        for mutate in ('extra', 'path', 'known-sha', 'bool-bytes'):
            rig = Rig()
            if mutate == 'extra': rig.manifest['extra'] = SECRET
            if mutate == 'path': rig.manifest['pins']['originalSource']['path'] = '/synthetic/private'
            if mutate == 'known-sha': rig.manifest['pins']['springBoot']['sha256'] = 'd' * 64
            if mutate == 'bool-bytes': rig.manifest['pins']['class0']['bytes'] = True
            with self.assertRaises(ValueError): C.invocation(rig.manifest_pin(), **rig.kwargs())

    def test_03_finite_positive_receipt_requires_constructor_and_real_guard(self):
        good = {'schemaVersion': 1, 'diagnosticRunId': C.RUN_ID, 'status': 'VERIFIED', 'code': 'OK',
            'keyCount': 17, 'bound': True, 'originalConstructorCompleted': True, 'profileGuardCompleted': True,
            'strictEmptyProfiles': True, 'applicationContextStarted': False, 'databaseConnections': 0, 'networkConnections': 0}
        data = json.dumps(good).encode()
        self.assertEqual(C.validate_output(data, b'', 0), good)
        for field in ('bound', 'originalConstructorCompleted', 'profileGuardCompleted', 'strictEmptyProfiles'):
            value = dict(good); value[field] = False
            with self.assertRaisesRegex(ValueError, '^BINDER_RESULT_REFUSED$'):
                C.validate_output(json.dumps(value).encode(), b'', 0)
        for field, item in [('databaseConnections', True), ('networkConnections', 1), ('keyCount', True),
                            ('applicationContextStarted', True), ('extra', SECRET), ('status', 'REFUSED')]:
            value = dict(good); value[field] = item
            with self.assertRaisesRegex(ValueError, '^BINDER_RESULT_REFUSED$'):
                C.validate_output(json.dumps(value).encode(), b'', 0)
        for stdout, stderr, code in [(data, SECRET.encode(), 0), (data, b'', True), (data, b'', 1),
                (SECRET.encode(), b'', 0), (data + b'x' * 4096, b'', 0), (data[:-1] + b',"keyCount":17}', b'', 0)]:
            with self.assertRaisesRegex(ValueError, '^BINDER_RESULT_REFUSED$') as raised:
                C.validate_output(stdout, stderr, code)
            self.assertIsNone(raised.exception.__context__)
            self.assertNotIn(SECRET, str(raised.exception))


if __name__ == '__main__':
    unittest.main(verbosity=2)

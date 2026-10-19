"""Real launcher AST functions; all execution, signal and fixed paths replaced.

No launcher import/main execution against its actual globals. Only new disposable
fixture files are read/written. Popen and signal registration are pure fakes.
"""
import ast
import contextlib
import datetime
import hashlib
import io
import json
import os
import pathlib
import signal
import stat
import subprocess
import tempfile
import time
import types
import unittest

SOURCE = pathlib.Path(__file__).resolve().parents[1] / 'launch.py'
TREE = ast.parse(SOURCE.read_bytes(), filename=str(SOURCE))
FUNCTIONS = ast.Module(body=[n for n in TREE.body if isinstance(n, ast.FunctionDef)], type_ignores=[])
DOCKER = '/opt/homebrew/Cellar/docker/29.6.0/bin/docker'
DOCKER_SHA = '7c1371ad997710754e73b97ba7f57c25fd4299eb7a75a8d2e668899cf225b9c0'


class LauncherContract(unittest.TestCase):
    def fixture(self, mode):
        with tempfile.TemporaryDirectory(prefix='a105-launcher-fake-') as temp:
            root = pathlib.Path(temp).resolve() / 'tool'
            out = pathlib.Path(temp).resolve() / 'out'
            evidence = out / 'evidence'
            for p in [root, out, evidence, out / 'actual', out / 'actual/project']:
                p.mkdir(mode=0o700)
            (root / 'launch.py').write_text('synthetic pin only\n')
            (root / 'EXTERNAL-INPUTS.json').write_text('{"runtimeAliases":[]}')
            node = root / 'never-executed-node'
            node.write_text('not executable\n')
            run = '1faf049c385b40108a643647e7a562a1'
            def sha(p):
                if str(p) == DOCKER:
                    return DOCKER_SHA  # fixed external binary boundary is fake
                self.assertTrue(pathlib.Path(p).is_relative_to(pathlib.Path(temp).resolve()))
                return hashlib.sha256(pathlib.Path(p).read_bytes()).hexdigest()
            pin = {'path': str(root / 'launch.py'), 'realpath': str(root / 'launch.py'), 'sha256': sha(root / 'launch.py')}
            freeze = out / 'SOURCE-FREEZE.json'
            freeze.write_text(json.dumps({'runId': run, 'packageRoot': str(root), 'files': [pin]}))
            (evidence / 'FINAL-PREFLIGHT-REVIEW.json').write_text(json.dumps({'actualRunApproved': True, 'sourceFreezeSha256': sha(freeze), 'runId': run, 'inputPins': [pin]}))
            manifest_path=evidence/'A105-MANIFEST.json'
            manifest_path.write_text(json.dumps({'runId':run,'files':[pin],'projectCopies':[]}))
            (evidence / 'A105-PLAN.json').write_text(json.dumps({'runId': run, 'manifestPath':str(manifest_path), 'manifestSha256':sha(manifest_path), 'inputPins': [], 'artifactPins': [], 'operatorAuthorization': pin, 'runDir': str(out / 'absent-run'), 'privateRoot': str(out / 'absent-private')}))
            if mode == 'changed-manifest':
                manifest_path.write_text('{}')
            if mode == 'changed-runtime':
                runtime_file=root/'synthetic-browser-runtime'
                runtime_file.write_text('accepted public runtime code')
                plan_path=evidence/'A105-PLAN.json'
                plan=json.loads(plan_path.read_text())
                plan['inputPins']=[{'path':str(runtime_file),'realpath':str(runtime_file),'sha256':sha(runtime_file)}]
                plan_path.write_text(json.dumps(plan))
                runtime_file.write_text('changed public runtime code')
            handlers, starts, signals, waits = {}, [], [], []
            def set_signal(sig, handler):
                old = handlers.get(sig, signal.SIG_DFL)
                handlers[sig] = handler
                if mode == 'early' and sig == signal.SIGHUP and callable(handler):
                    handler(sig, None)
                return old
            class Child:
                returncode = None
                def poll(self): return self.returncode
                def send_signal(self, sig): signals.append(sig)
                def kill(self): signals.append(signal.SIGKILL)
                def wait(self, timeout):
                    waits.append(timeout)
                    if mode == 'unclosed':
                        raise subprocess.TimeoutExpired('synthetic', timeout)
                    if mode == 'live':
                        handlers[signal.SIGTERM](signal.SIGTERM, None)
                    result = evidence / 'A105-EXECUTION-RESULT.json'
                    result.write_text('{truncated' if mode == 'invalid' else json.dumps({'runId': run, 'status': 'A105_PASS', 'retainData': False, 'outerClosedExitRequired': True}))
                    self.returncode = 0
                    return 0
            def popen(args, **options):
                self.assertEqual(args, [str(node),'--experimental-vm-modules',str(root/'entry.mjs')])
                self.assertTrue(options['start_new_session'])
                self.assertTrue(all(s in handlers for s in [signal.SIGHUP, signal.SIGINT, signal.SIGTERM]))
                self.assertFalse({'NODE_OPTIONS', 'NODE_PATH', 'PYTHONPATH'} & set(options['env']))
                starts.append(args)
                return Child()
            os_fake = types.SimpleNamespace(**{name: getattr(os, name) for name in dir(os)})
            os_fake.sys = types.SimpleNamespace(argv=['synthetic-launch.py'])
            os_fake.environ = {'HOME': str(out), 'TMPDIR': str(out), 'NODE_OPTIONS': '--forbidden', 'NODE_PATH': '/forbidden', 'PYTHONPATH': '/forbidden'}
            os_fake.path = types.SimpleNamespace(**{name: getattr(os.path, name) for name in dir(os.path)})
            os_fake.path.realpath = lambda p: DOCKER if str(p) == '/opt/homebrew/bin/docker' else os.path.realpath(p)
            namespace = dict(datetime=datetime, hashlib=hashlib, json=json, os=os_fake, pathlib=pathlib, stat=stat, time=time,
                             signal=types.SimpleNamespace(signal=set_signal, Signals=signal.Signals, SIGHUP=signal.SIGHUP, SIGINT=signal.SIGINT, SIGTERM=signal.SIGTERM),
                             subprocess=types.SimpleNamespace(Popen=popen, TimeoutExpired=subprocess.TimeoutExpired),
                             ROOT=root, OUT=out, EVIDENCE=evidence, NODE=str(node), NODE_SHA=sha(node), RUN=run)
            exec(compile(FUNCTIONS, str(SOURCE), 'exec'), namespace)
            namespace['sha'] = sha
            if mode in ['changed-manifest','changed-runtime']:
                with self.assertRaises(AssertionError), contextlib.redirect_stdout(io.StringIO()):
                    namespace['main']()
                self.assertEqual(starts, [])
                self.assertFalse((evidence / 'A105-OUTER-ATTEMPT.json').exists())
                self.assertFalse((out / '.private-a105-stdout').exists())
                return
            with contextlib.redirect_stdout(io.StringIO()):
                code = namespace['main']()
            receipt = json.loads((evidence / 'A105-OUTER-EXECUTION.json').read_text())
            claim = json.loads((evidence / 'A105-OUTER-ATTEMPT.json').read_text())
            self.assertEqual(claim['attempts'], 1)
            self.assertFalse(claim['automaticRetry'])
            self.assertLessEqual(len(starts), 1)
            self.assertFalse(receipt['actualAcceptanceClaim'])
            self.assertTrue(all(v == signal.SIG_DFL for v in handlers.values()))
            return code, receipt, starts, signals, waits

    def test_normal_closed_envelope_requires_wait_and_omits_preload_environment(self):
        code, receipt, starts, signals, waits = self.fixture('normal')
        self.assertEqual(code, 0)
        self.assertTrue(receipt['childClosed'])
        self.assertEqual(receipt['executionResultState'], 'PARSED_FIXED_ENVELOPE')
        self.assertEqual(waits, [1900])
        self.assertEqual(signals, [])
        self.assertEqual(len(starts), 1)

    def test_changed_public_manifest_rejected_before_attempt_or_process(self):
        self.fixture('changed-manifest')

    def test_changed_runtime_dependency_rejected_before_process_can_import_it(self):
        self.fixture('changed-runtime')

    def test_early_and_live_signal_are_sticky_and_direct_child_is_waited(self):
        for mode in ['early', 'live']:
            with self.subTest(mode=mode):
                code, receipt, starts, signals, waits = self.fixture(mode)
                self.assertEqual(code, 1)
                self.assertTrue(receipt['outerCancelled'])
                if mode == 'early':
                    self.assertEqual(starts, [])
                    self.assertFalse(receipt['childClosed'])
                else:
                    self.assertEqual(signals, [signal.SIGTERM])
                    self.assertTrue(receipt['childClosed'])
                    self.assertEqual(waits, [1900])

    def test_invalid_result_preserves_known_exit_and_closure_receipt(self):
        code, receipt, *_ = self.fixture('invalid')
        self.assertEqual(code, 1)
        self.assertEqual(receipt['childExitCode'], 0)
        self.assertTrue(receipt['childClosed'])
        self.assertEqual(receipt['executionResultState'], 'INVALID_FIXED_ENVELOPE')
        self.assertIsNone(receipt['executionResult'])

    def test_unreaped_child_is_never_claimed_closed_or_passed(self):
        code, receipt, starts, signals, waits = self.fixture('unclosed')
        self.assertEqual(code, 1)
        self.assertFalse(receipt['childClosed'])
        self.assertTrue(receipt['watchdogTimedOut'])
        self.assertTrue(receipt['waitError'])
        self.assertIsNone(receipt['childExitCode'])
        self.assertIn(signal.SIGTERM, signals)
        self.assertIn(signal.SIGKILL, signals)
        self.assertEqual(len(starts), 1)
        self.assertEqual(waits, [1900, 30, 15, 30, 15])


if __name__ == '__main__':
    unittest.main(verbosity=2)

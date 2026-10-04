"""Root-only recorded offline phase; run only after source review."""
import datetime, hashlib, json, os, subprocess, time
from pathlib import Path

ROOT = Path('/Users/linzhenyue/Projects/JDY 推理补完')
BASE = ROOT / 'verification/a210-r17/offline-01'
RECEIPT = ROOT / 'verification/a210-r17/offline-contracts.json'
SOURCES = [
 'scripts/helpers/regression-child-process-guard.mjs',
 'scripts/helpers/regression-auth.mjs',
 'scripts/helpers/regression-owned-account-set-fixture.mjs',
 'scripts/helpers/regression-detached-spawn-ledger.mjs',
 'scripts/run-regression-tier.mjs',
 'scripts/regression-owned-account-set-fixture-contract.mjs',
 'scripts/regression-child-process-guard-contract.mjs',
 'scripts/regression-detached-spawn-ledger-contract.mjs',
 'scripts/a210-r17-cleanup-diagnostics-contract.mjs',
 'scripts/a141-formal-settlement-regression.mjs',
]
CONTRACTS = [
 'scripts/a210-r17-cleanup-diagnostics-contract.mjs',
 'scripts/regression-owned-account-set-fixture-contract.mjs',
 'scripts/regression-child-process-guard-contract.mjs',
 'scripts/regression-detached-spawn-ledger-contract.mjs',
]
NOW = lambda: datetime.datetime.now(datetime.timezone.utc).isoformat()
SHA = lambda b: hashlib.sha256(b).hexdigest()

def pins():
 return [{'path': p, 'sha256': SHA((ROOT / p).read_bytes())} for p in SOURCES]

def main():
 os.umask(0o077)
 review = json.loads(Path('/tmp/a210-r17-source-review.json').read_text())
 assert review['verdict'] == 'PASS', 'Source review has not passed'
 before = pins()
 # Root checks the independent review source bindings before invoking this tool.
 BASE.mkdir(parents=True, exist_ok=False)
 results = []
 started = NOW()
 for index, script in enumerate(CONTRACTS, 1):
  assert pins() == before, 'Frozen sources changed before a contract'
  stdout = BASE / f'{index:02d}.stdout.log'
  stderr = BASE / f'{index:02d}.stderr.log'
  mark = time.monotonic()
  with stdout.open('xb') as out, stderr.open('xb') as err:
   child = subprocess.run(['node', script], cwd=ROOT, stdout=out, stderr=err)
  row = {'command': ['node', script], 'exitCode': child.returncode,
   'durationMs': round((time.monotonic() - mark) * 1000),
   'stdoutPath': str(stdout.relative_to(ROOT)), 'stdoutSha256': SHA(stdout.read_bytes()),
   'stderrPath': str(stderr.relative_to(ROOT)), 'stderrSha256': SHA(stderr.read_bytes())}
  results.append(row)
  print(json.dumps(row), flush=True)
  if child.returncode or pins() != before:
   break
 unchanged = pins() == before
 result = {'taskId': 'A210-R17', 'startedAt': started, 'finishedAt': NOW(),
  'scope': 'Offline contracts; does not certify A141 business acceptance',
  'ok': unchanged and len(results) == len(CONTRACTS) and all(r['exitCode'] == 0 for r in results),
  'sourcesUnchanged': unchanged, 'sources': before, 'results': results,
  'sourceReviewSha256': SHA(Path('/tmp/a210-r17-source-review.json').read_bytes())}
 with RECEIPT.open('x') as f:
  json.dump(result, f, ensure_ascii=False, indent=2); f.write('\n')
 print(json.dumps({'ok': result['ok'], 'executedContracts': len(results), 'receipt': str(RECEIPT)}), flush=True)
 return 0 if result['ok'] else 1

if __name__ == '__main__':
 raise SystemExit(main())

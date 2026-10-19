"""R2 closure proof; protects the complete old retained UNKNOWN identity."""
import datetime
import importlib.util
import json
import os
import pathlib
import stat
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parents[1]
_spec = importlib.util.spec_from_file_location('a105_r2_post_retained', ROOT / 'retained-state.py')
retained = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(retained)
OUT, RUN = retained.OUT, retained.RUN
OWNER = retained.NEW_OWNER
RUN_DIR = pathlib.Path('/private/tmp') / OWNER
E = OUT / 'evidence'
FROZEN_RELATIVE = (
    'entry.mjs', 'evidence/A105-REVIEWED-TABLES.json', 'launch.py', 'native-build-plan.mjs',
    'postflight/verify-protection.py', 'preflight.py', 'retained-state.py',
    'stage/control/classes/FenceControl.class', 'stage/control/FenceControl.java',
    'stage/project/scripts/a105-bill-lifecycle-regression.mjs', 'stage/project/scripts/helpers/a105-owned-restore.mjs',
    'stage/scripts/a105-control.mjs', 'stage/scripts/a105-human-void.mjs', 'stage/scripts/a105-initializer.mjs',
    'stage/scripts/a105-native-driver.mjs', 'stage/scripts/a105-operator.mjs', 'stage/scripts/a105-owner.mjs',
    'stage/scripts/a105-pg-credential-proof.mjs', 'stage/scripts/assembly-substrate-ready.mjs',
    'stage/scripts/helpers/a105-owned-fixture.mjs', 'stage/scripts/helpers/agent-ui-login.mjs',
    'stage/scripts/helpers/login-dom-contract.mjs', 'stage/scripts/helpers/manual-browser-runtime.mjs',
    'stage/scripts/helpers/manual-original-form.mjs', 'stage/scripts/helpers/owned-frontend.mjs',
    'stage/scripts/local-runtime.mjs', 'EXTERNAL-INPUTS.json',
)

def verify_frozen(frozen, hash_file=retained.sha):
    retained.require(frozen['runId'] == RUN and frozen['packageRoot'] == str(ROOT), 'PUBLIC_PIN_CHANGED')
    pins = frozen['files']
    allowed = {str(ROOT / rel) for rel in FROZEN_RELATIVE}
    retained.require(type(pins) is list and len(pins) == 27
        and all(type(pin) is dict and type(pin.get('path')) is str for pin in pins)
        and {pin['path'] for pin in pins} == allowed, 'PUBLIC_PIN_CHANGED')
    # Validate the entire public path set and realpaths before reading any file.
    for pin in pins:
        path = pathlib.Path(pin['path'])
        retained.require(pin.get('realpath') == str(path) and str(path.resolve(strict=True)) == str(path)
            and type(pin.get('bytes')) is int and pin['bytes'] >= 0
            and type(pin.get('sha256')) is str and bool(retained.re.fullmatch('[0-9a-f]{64}', pin['sha256'])), 'PUBLIC_PIN_CHANGED')
    for pin in pins:
        retained.require(pathlib.Path(pin['path']).lstat().st_size == pin['bytes']
            and hash_file(pin['path']) == pin['sha256'], 'PUBLIC_PIN_CHANGED')
    return len(pins)

def metadata(path):
    """New-run files only; final status retains the original success checks."""
    if not os.path.lexists(path):
        return {'path': str(path), 'exists': False}
    s = path.lstat()
    return {'path': str(path), 'exists': True, 'regularFile': stat.S_ISREG(s.st_mode),
            'directory': stat.S_ISDIR(s.st_mode), 'symlink': stat.S_ISLNK(s.st_mode),
            'uid': s.st_uid, 'mode': oct(stat.S_IMODE(s.st_mode)), 'bytes': s.st_size}

def check_retained_postflight(io, preflight):
    retained.require(preflight['runId'] == RUN and preflight['counts'] == {'containers': 16, 'volumes': 19, 'networks': 10}
        and preflight['oldBusinessState'] == 'UNKNOWN' and preflight['oldReusable'] is False, 'RECEIPT_REFUSED')
    prior = preflight['retainedState']
    retained.validate_receipt(prior, io)
    retained.require(preflight['inventory'] == prior['state']['inventory'], 'RECEIPT_REFUSED')
    proof, inventory = retained.verify_retained(io, expected=prior, allow_new_owned=True)
    baseline = preflight['inventory']
    added = {k: sorted(set(inventory[k]) - set(baseline[k])) for k in inventory}
    return proof, inventory, added

def main(argv=None):
    try:
        retained.require((sys.argv[1:] if argv is None else argv) == [], 'ARGUMENTS_REFUSED')
        io = retained.RealIO()
        frozen = retained.parse_json(retained.read_public(OUT / 'SOURCE-FREEZE.json'))
        verify_frozen(frozen)
        preflight = retained.parse_json(retained.read_public(E / 'READONLY-PREFLIGHT.json'))
        current, inventory, added = check_retained_postflight(io, preflight)
        prior_raw = retained.read_public(E / 'retained-state.json')
        retained.require(retained.digest(prior_raw) == preflight['retainedStateEvidenceFileSha256']
            and retained.parse_json(prior_raw) == preflight['retainedState'], 'RECEIPT_REFUSED')
        ports = []
        for port in [54274, 63274, 18274, 15274]:
            io.active()
            r = subprocess.run(retained.fixed_commands()['port-' + str(port)], capture_output=True, timeout=10,
                               env={'PATH': '/usr/bin:/bin:/usr/sbin:/sbin', 'LC_ALL': 'C'})
            retained.require(r.returncode in [0, 1] and not r.stderr, 'COMMAND_FAILED')
            ports.append({'port': port, 'closed': r.returncode == 1 and not r.stdout})
        result_path = E / 'A105-EXECUTION-RESULT.json'
        result_raw = retained.read_public(result_path)
        result = retained.parse_json(result_raw)
        outer = retained.parse_json(retained.read_public(E / 'A105-OUTER-EXECUTION.json'))
        retained.require(result['runId'] == outer['runId'] == RUN
            and outer['executionResult']['sha256'] == retained.digest(result_raw) and outer['childClosed'] is True, 'RECEIPT_REFUSED')
        credentials = pathlib.Path(str(RUN_DIR) + '-credentials')
        private = [metadata(x) for x in [credentials, credentials / 'login-credentials.json', credentials / 'database.password',
            RUN_DIR / 'private/a105-initial-hash.json', RUN_DIR / 'a105/backend.properties']]
        audit = [metadata(x) for x in [RUN_DIR / 'journal', RUN_DIR / 'private', pathlib.Path(str(RUN_DIR) + '-approval'),
            pathlib.Path(str(RUN_DIR) + '-approval/claim.json')]]
        passed = result['status'] == 'A105_PASS' and result['retainData'] is False
        if passed:
            retained.require(outer['childExitCode'] == 0 and not outer['watchdogTimedOut'] and not outer['outerCancelled']
                and not outer['waitError'] and not any(added.values()) and all(x['closed'] for x in ports), 'RECEIPT_REFUSED')
            retained.require(not any(x['exists'] for x in private)
                and all(x['exists'] and not x['symlink'] and x['uid'] == 501 for x in audit), 'PRIVATE_METADATA_CHANGED')
        retained.require(retained.inventory(io) == inventory and io.run('daemon').strip() == retained.DAEMON, 'INVENTORY_CHANGED')
        # Close the interval containing new-run closure checks with the same old identity.
        final_retained, final_inventory = retained.verify_retained(io, expected=current, allow_new_owned=True)
        retained.require(final_inventory == inventory, 'INVENTORY_CHANGED')
        proof = {'createdAt': datetime.datetime.now(datetime.timezone.utc).isoformat(), 'runId': RUN,
            **current['state']['originalProtection'], 'frozenProductionFilesUnchanged': len(frozen['files']),
            'daemonPreserved': True, 'inventory': inventory, 'counts': {k: len(v) for k, v in inventory.items()},
            'oldResourcesPreserved': True, 'oldRetainedStateUnchanged': True, 'oldBusinessState': 'UNKNOWN', 'oldReusable': False,
            'retainedState': final_retained, 'remainingNewOwnedResources': added, 'priorInventoryUnchanged': not any(added.values()),
            'ports': ports, 'privateFileMetadata': private, 'retainedAuditMetadata': audit, 'childClosed': True,
            'childExitCode': outer['childExitCode'], 'outerResultHashBound': True, 'candidatePass': passed,
            'wholeOrdinalAccepted': False, 'databaseContentsRead': False, 'privateContentsRead': False, 'cleanupAttempted': False}
        retained.write_exclusive(E / 'INDEPENDENT-POSTFLIGHT.json', proof)
        print(json.dumps({k: proof[k] for k in ['runId', 'counts', 'oldRetainedStateUnchanged', 'oldBusinessState', 'oldReusable', 'candidatePass', 'childClosed']}))
        return 0
    except BaseException as error:
        code = str(error) if isinstance(error, retained.Refused) and str(error) in retained.ERRORS else 'OUTPUT_EXISTS' if isinstance(error, FileExistsError) else 'UNCLASSIFIED_FAILURE'
        print(json.dumps({'status': 'REFUSED', 'code': code, 'runId': RUN, 'oldBusinessState': 'UNKNOWN', 'oldReusable': False}))
        return 1

if __name__ == '__main__':
    sys.exit(main())

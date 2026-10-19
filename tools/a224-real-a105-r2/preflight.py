#!/usr/bin/env python3
"""R2 preflight: require the independently observed retained UNKNOWN baseline."""
import datetime
import importlib.util
import json
import os
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parent
_spec = importlib.util.spec_from_file_location('a105_r2_retained', ROOT / 'retained-state.py')
retained = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(retained)
OUT, DOCKER, SOCKET, DAEMON, MANIFEST = retained.OUT, retained.DOCKER, retained.SOCKET, retained.DAEMON, retained.MANIFEST
OLD = retained.OLD_POST
sha = retained.sha

def build_preflight(io, prior):
    retained.validate_receipt(prior, io)
    current, observed = retained.verify_retained(io, expected=prior)
    retained.verify_fresh(io)
    retained.require(retained.inventory(io) == observed and io.run('daemon').strip() == DAEMON, 'INVENTORY_CHANGED')
    result = {'createdAt': datetime.datetime.now(datetime.timezone.utc).isoformat(), 'runId': retained.RUN,
        **current['state']['originalProtection'], 'daemonPreserved': True, 'inventory': observed,
        'counts': {k: len(v) for k, v in observed.items()}, 'priorInventoryUnchanged': True,
        'cachedImagesPresent': True, 'portsFree': [54274, 63274, 18274, 15274], 'freshRunPathsAbsent': True,
        'retainedState': current, 'retainedStateEvidenceSha256': retained.digest(json.dumps(prior, sort_keys=True, separators=(',', ':')).encode()),
        'oldBusinessState': 'UNKNOWN', 'oldReusable': False, 'databaseContentsRead': False,
        'privateContentsRead': False, 'cleanupAttempted': False, 'actualRuns': 0}
    return result

def main(argv=None):
    try:
        retained.require((sys.argv[1:] if argv is None else argv) == [], 'ARGUMENTS_REFUSED')
        path = OUT / 'evidence/retained-state.json'
        raw = retained.read_public(path)
        result = build_preflight(retained.RealIO(), retained.parse_json(raw))
        result['retainedStateEvidenceFileSha256'] = retained.digest(raw)
        retained.write_exclusive(OUT / 'evidence/READONLY-PREFLIGHT.json', result)
        print(json.dumps({k: result[k] for k in ['runId', 'sourceFilesVerified', 'counts', 'portsFree', 'oldBusinessState', 'oldReusable', 'actualRuns']}))
        return 0
    except BaseException as error:
        code = str(error) if isinstance(error, retained.Refused) and str(error) in retained.ERRORS else 'OUTPUT_EXISTS' if isinstance(error, FileExistsError) else 'UNCLASSIFIED_FAILURE'
        print(json.dumps({'status': 'REFUSED', 'code': code, 'runId': retained.RUN, 'oldBusinessState': 'UNKNOWN', 'oldReusable': False}))
        return 1

if __name__ == '__main__':
    sys.exit(main())

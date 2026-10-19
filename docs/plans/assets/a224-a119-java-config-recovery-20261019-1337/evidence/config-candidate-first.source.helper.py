"""Fixed-run finite configuration diagnosis and private candidate construction.

No raw configuration, passwords, property values or exception text are printed.
This does not start Spring, connect to a database, or accept original tests.
The root runner owns the durable one-use claim and closed execution receipt.
"""
from pathlib import Path
import hashlib
import json
import os
import re
import stat
import sys

RUN = 'f3a5836281174bf3a3a56bf54c65ddea'
OWNER = '1e70b110ef0647d08584a0a24a46facd'
ROOT = Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/tools/a224-a119-java-config-recovery')
OUT = Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-java-config-recovery-20261019-1337')
E = OUT / 'evidence'
SOURCE = ROOT / 'candidate/project.py'
INPUTS = ROOT / 'inputs/CONFIG-INPUTS.json'
INPUT_SHA = '820977cdd52cfa35586e951106eba15727de2afe6e40b38d5e8efcc0f09f7136'
READER = Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-java-fresh-20261019-1221/evidence/a119-maven-failure-projector.py')
READER_SHA = 'f7fe31e1b5e6065898a07ed05b5864e023a2e4dbb025d2fbc4b7aea9e920bac0'
CANDIDATE_DIR = Path('/private/tmp/a119-config.' + RUN)
BASELINE_TASK_SHA = '570809f115a7ec099835d21581e9ef994f512b2db7d5b2ba70f7ab460d7b6cda'
BASELINE_AUTH_SHA = '27bfe89f0b2137f36f6b266057752a9f68f605baf398f92ac0216ee797ebef1c'
PUBLIC_EVIDENCE_SHA = '025fb09de896bf6c83b983850081974465810badd577262228d610fbfa0203ae'
CANDIDATE_PUBLIC = {
    'firstProjectionPin': E / 'CONFIG-PROJECTION.json',
    'firstExecutionPin': E / 'CONFIG-EXECUTION.json',
    'firstOuterAttestationPin': E / 'ROOT-CONFIG-EXIT-ATTESTATION.json',
    'compatProjectionPin': E / 'CONFIG-COMPAT-PROJECTION.json',
    'compatExecutionPin': E / 'CONFIG-COMPAT-EXECUTION.json',
    'compatOuterAttestationPin': E / 'ROOT-CONFIG-COMPAT-EXIT-ATTESTATION.json',
    'keysProjectionPin': E / 'CONFIG-KEYS-PROJECTION.json',
    'keysExecutionPin': E / 'CONFIG-KEYS-EXECUTION.json',
    'keysOuterAttestationPin': E / 'ROOT-CONFIG-KEYS-EXIT-ATTESTATION.json',
    'publicEvidencePin': E / 'config-candidate-public-contract.json',
}
EXTRA_KEYS = frozenset(('jdy.dev-auth.enabled', 'spring.application.name'))
PREFIX = 'jdy.security.password-reset.'
DEFAULTS = {
    'redis-connect-timeout': '200ms', 'redis-read-timeout': '200ms',
    'global-window': '1m', 'global-max-attempts': '100',
    'source-window': '10m', 'source-max-attempts': '10',
    'account-cooldown': '15m', 'account-max-attempts': '1',
    'max-pending': '50', 'pending-expiry': '72h',
    'history-retention': '90d', 'cleanup-batch-size': '500',
}
BINDINGS = {
    'redis-key-prefix': 'jdy:a224:{' + OWNER + '-reset}',
    'redis-host': '127.0.0.1', 'redis-port': '63273',
    'cleanup-fixed-delay-ms': '3600000', 'cleanup-initial-delay-ms': '3600000',
}
EXPECTED = {PREFIX + k: v for k, v in {**DEFAULTS, **BINDINGS}.items()}
PLACEHOLDERS = {
    'spring.datasource.url': '${JDY_DB_URL}',
    'spring.datasource.username': '${JDY_DB_USERNAME}',
    'spring.datasource.password': '${JDY_DB_PASSWORD}',
    'spring.data.redis.host': '${JDY_REDIS_HOST}',
    'spring.data.redis.port': '${JDY_REDIS_PORT}',
}
KNOWN_OTHER = frozenset((
    'spring.datasource.driver-class-name', 'spring.datasource.hikari.maximum-pool-size',
    'spring.datasource.hikari.minimum-idle', 'spring.datasource.hikari.connection-timeout',
    'spring.datasource.hikari.validation-timeout', 'spring.datasource.hikari.idle-timeout',
    'spring.datasource.hikari.max-lifetime', 'spring.datasource.hikari.pool-name',
    'spring.datasource.hikari.schema', 'spring.flyway.enabled', 'spring.flyway.locations',
    'spring.flyway.schemas', 'spring.flyway.default-schema', 'spring.flyway.create-schemas',
    'spring.session.store-type', 'spring.session.redis.namespace', 'spring.session.timeout',
    'spring.profiles.active', 'spring.main.banner-mode', 'spring.main.web-application-type',
    'server.port', 'logging.level.root', 'jdy.security.dev-open-api',
))
ENDPOINT_OVERRIDES = frozenset((
    'spring.datasource.hikari.jdbc-url', 'spring.datasource.hikari.username',
    'spring.datasource.hikari.password', 'spring.datasource.jndi-name',
    'spring.flyway.url', 'spring.flyway.user', 'spring.flyway.password',
    'spring.data.redis.url', 'spring.data.redis.username', 'spring.data.redis.password',
    'spring.config.import', 'spring.config.location', 'spring.config.additional-location',
    'spring.profiles.include', 'spring.profiles.default',
))
CODES = frozenset(('ADMISSION_REFUSED', 'PUBLIC_PIN_CHANGED', 'CLOSURE_UNPROVEN',
    'INPUT_UNSAFE', 'INPUT_CHANGED', 'CONFIG_FORMAT_UNSUPPORTED', 'CONFIG_IDENTITY_MISMATCH',
    'CANDIDATE_EXISTS', 'PRIVATE_OUTPUT_UNSAFE', 'GENERIC_UNKNOWN'))

class Refused(Exception):
    pass

def require(ok, code):
    if not ok:
        raise Refused(code)

def sha(data):
    return hashlib.sha256(data).hexdigest()

def obj(data):
    def unique(pairs):
        result = {}
        for key, value in pairs:
            require(key not in result, 'INPUT_UNSAFE')
            result[key] = value
        return result
    value = json.loads(data.decode('utf-8'), object_pairs_hook=unique,
        parse_constant=lambda _: (_ for _ in ()).throw(Refused('INPUT_UNSAFE')))
    require(type(value) is dict, 'INPUT_UNSAFE')
    return value

def parse_properties(data):
    require(type(data) is bytes and 1 <= len(data) <= 4096 and b'\x00' not in data
            and b'\\' not in data and not data.startswith(b'\xef\xbb\xbf'), 'CONFIG_FORMAT_UNSUPPORTED')
    text = data.decode('utf-8', errors='strict')
    require(all(c in '\r\n\t\f' or (ord(c) >= 32 and not 127 <= ord(c) <= 159
                and c not in '\u2028\u2029') for c in text), 'CONFIG_FORMAT_UNSUPPORTED')
    lines = [line for line in re.findall(r'[^\r\n]*(?:\r\n|\r|\n|$)', text) if line]
    require(len(lines) <= 64 and text.endswith(('\n', '\r')), 'CONFIG_FORMAT_UNSUPPORTED')
    values, keyed = {}, []
    for line in lines:
        raw = line.rstrip('\r\n')
        require('\r' not in raw and '\n' not in raw and len(raw.encode()) <= 512,
                'CONFIG_FORMAT_UNSUPPORTED')
        if not raw.strip(' \t\f') or raw.lstrip(' \t\f').startswith(('#', '!')):
            keyed.append((None, line))
            continue
        require('=' in raw, 'CONFIG_FORMAT_UNSUPPORTED')
        left, right = raw.split('=', 1)
        key, value = left.strip(' \t\f'), right.lstrip(' \t\f')
        require(re.fullmatch(r'[A-Za-z0-9._-]+', key) is not None and key not in values
                and not any(ord(c) < 32 for c in value), 'CONFIG_FORMAT_UNSUPPORTED')
        values[key] = value
        keyed.append((key, line))
    return values, keyed

def analyze(data):
    """Pure. Private candidate bytes and mapping stay inside the trusted caller."""
    values, lines = parse_properties(data)
    present = sorted(key for key in EXPECTED if key in values)
    missing = sorted(set(EXPECTED) - set(values))
    extra_target = sum(key.startswith(PREFIX) and key not in EXPECTED for key in values)
    conflicting = sorted(key for key in present if key.removeprefix(PREFIX) in DEFAULTS
                         and values[key] != EXPECTED[key])
    extra_missing = sorted(EXTRA_KEYS - set(values))
    legacy_exact = values.get('jdy.dev-auth.enabled') == 'false'
    name_safe = re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._-]{0,127}', values.get('spring.application.name', '')) is not None
    extra_conflicting = sorted(key for key, valid in (
        ('jdy.dev-auth.enabled', legacy_exact), ('spring.application.name', name_safe))
        if key in values and not valid)
    extra_known = sorted(EXTRA_KEYS - set(extra_missing) - set(extra_conflicting))
    placeholder_ok = all(values.get(key) == value for key, value in PLACEHOLDERS.items())
    overrides = any(key in ENDPOINT_OVERRIDES or key.startswith(('spring.datasource.hikari.data-source-properties.',
        'spring.datasource.hikari.data-source.', 'spring.redis.', 'spring.profiles.group.')) for key in values)
    bypass = values.get('jdy.security.dev-open-api', 'false').lower() != 'false'
    flyway = (values.get('spring.flyway.enabled', 'true').lower() == 'true'
        and values.get('spring.flyway.locations', 'classpath:db/migration') == 'classpath:db/migration'
        and values.get('spring.flyway.schemas', 'public') == 'public'
        and values.get('spring.flyway.default-schema', 'public') == 'public')
    schema_ok = values.get('spring.datasource.hikari.schema', 'public') == 'public'
    driver_ok = values.get('spring.datasource.driver-class-name', 'org.postgresql.Driver') == 'org.postgresql.Driver'
    profile = values.get('spring.profiles.active', '')
    profile_ok = (not profile or all(x.strip() in ('local', 'test', 'regression', 'prod', 'production')
                                    for x in profile.split(',')))
    unknown = sum(key not in EXPECTED and key not in PLACEHOLDERS and key not in KNOWN_OTHER
                  and key not in ENDPOINT_OVERRIDES and key not in EXTRA_KEYS for key in values)
    # Only five non-secret operational bindings may be rebound to this retained
    # owner; conservative security limits already present may never be relaxed.
    rebound = sorted(PREFIX + key for key in BINDINGS if PREFIX + key in values
                     and values[PREFIX + key] != BINDINGS[key])
    allowed = (not extra_target and not conflicting and placeholder_ok and not overrides
               and not bypass and flyway and schema_ok and driver_ok and profile_ok and not unknown
               and not extra_missing and not extra_conflicting)
    report = {'requiredKeyCount': 17, 'presentRequiredKeyCount': len(present),
        'missingKeyIds': missing, 'conflictingConservativeKeyIds': conflicting,
        'unrecognizedTargetKeyCount': extra_target, 'unknownNonTargetKeyCount': unknown,
        'knownApprovedNonTargetKeyIds': extra_known,
        'conflictingApprovedNonTargetKeyIds': extra_conflicting,
        'missingApprovedNonTargetKeyIds': extra_missing,
        'legacyMarkerExactFalse': legacy_exact, 'applicationNameSafeIdentifier': name_safe,
        'legacyMarkerIsAuthenticationProof': False,
        'datasourceAndRedisPlaceholderContractMatched': placeholder_ok,
        'endpointOverridesPresent': overrides, 'devOpenApiBypassPresent': bypass,
        'flywayConfigurationExpected': flyway, 'hikariSchemaExpected': schema_ok,
        'driverExpected': driver_ok, 'profileValueRecognizedAndUnchanged': profile_ok,
        'candidateEligible': allowed, 'candidatePublic': False, 'reboundOperationalKeyIds': rebound,
        'originalFirstCauseProven': False, 'actualSurefireEffectivePropertiesProven': False,
        'wholeOrdinalAccepted': False}
    if not allowed:
        return report, None, None
    output = []
    for key, line in lines:
        output.append(key + '=' + EXPECTED[key] + '\n' if key in EXPECTED else line)
    output.extend(key + '=' + EXPECTED[key] + '\n' for key in missing)
    candidate = ''.join(output).encode('utf-8')
    mapped, new_lines = parse_properties(candidate)
    require(all(mapped.get(k) == v for k, v in EXPECTED.items()), 'INPUT_UNSAFE')
    original_other = ''.join(line for key, line in lines if key not in EXPECTED).encode()
    candidate_other = ''.join(line for key, line in new_lines if key not in EXPECTED).encode()
    require(candidate_other == original_other, 'INPUT_CHANGED')
    report.update(nonTargetBytesPreserved=True, nonTargetSha256=sha(original_other),
        candidateRequiredKeysVerified=17, conservativeValuesVerified=12,
        binderRequiredBeforeReady=True, profileUnchanged=True)
    return report, candidate, dict(EXPECTED)

class ActualIO:
    def __init__(self):
        # This exact previously reviewed reader never performs private I/O at import.
        data = READER.read_bytes()
        require(sha(data) == READER_SHA, 'PUBLIC_PIN_CHANGED')
        namespace = {'__name__': 'fixed_reader_declarations', '__file__': str(READER)}
        # Execute the bytes just verified, never reopen the path after hashing.
        exec(compile(data, str(READER), 'exec'), namespace)
        self.reader = namespace['FixedIO']()

    def read(self, path, private=False, maximum=262144):
        return self.reader._read(str(path), private, maximum)

    def write_candidate(self, candidate, mapping):
        require(not os.path.lexists(CANDIDATE_DIR), 'CANDIDATE_EXISTS')
        os.mkdir(CANDIDATE_DIR, 0o700)
        parent_fd = os.open(CANDIDATE_DIR.parent, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        try:
            os.fsync(parent_fd)
        finally:
            os.close(parent_fd)
        fd = os.open(CANDIDATE_DIR, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        try:
            info = os.fstat(fd)
            require(info.st_uid == os.getuid() and stat.S_IMODE(info.st_mode) == 0o700,
                    'PRIVATE_OUTPUT_UNSAFE')
            result = {}
            for name, data in (('runtime.properties', candidate),
                               ('binder-values.json', (json.dumps(mapping, sort_keys=True) + '\n').encode())):
                out = os.open(name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=fd)
                with os.fdopen(out, 'wb') as stream:
                    stream.write(data); stream.flush(); os.fsync(stream.fileno())
                    created = os.fstat(stream.fileno())
                    require(created.st_uid == os.getuid() and stat.S_IMODE(created.st_mode) == 0o600
                        and created.st_nlink == 1 and created.st_size == len(data), 'PRIVATE_OUTPUT_UNSAFE')
                after = os.stat(name, dir_fd=fd, follow_symlinks=False)
                require((created.st_dev, created.st_ino, created.st_size, created.st_mode)
                        == (after.st_dev, after.st_ino, after.st_size, after.st_mode), 'INPUT_CHANGED')
                actual, _identity = self.reader._read(str(CANDIDATE_DIR / name), True, 4096)
                require(actual == data, 'INPUT_CHANGED')
                result[name] = {'path': str(CANDIDATE_DIR / name), 'sha256': sha(data), 'bytes': len(data)}
            os.fsync(fd)
            current = os.stat(CANDIDATE_DIR, follow_symlinks=False)
            require((info.st_dev, info.st_ino, info.st_uid, info.st_mode)
                == (current.st_dev, current.st_ino, current.st_uid, current.st_mode), 'INPUT_CHANGED')
            return result
        finally:
            os.close(fd)

def closed_candidate_prior(records, auth, prefix):
    prior = records[prefix + 'ProjectionPin']
    execution = records[prefix + 'ExecutionPin']; outer = records[prefix + 'OuterAttestationPin']
    require(prior['status'] == 'PROJECTED' and prior['diagnosticRunId'] == RUN
        and prior['retainedOwnerRunId'] == OWNER and prior['templateMatchesRetainedPrivateCopy'] is True
        and prior['privateRawContentExported'] is False and prior['wholeOrdinalAccepted'] is False
        and type(prior['inputBytes']) is int and prior['inputBytes'] == 482
        and execution['diagnosticRunId'] == RUN and execution['closed'] is True
        and execution['childStarted'] is True and type(execution['childExitCode']) is int
        and execution['childExitCode'] == 0 and execution['failure'] is None
        and execution['timedOut'] is False and execution['cancelled'] is False
        and execution['result'] == auth[prefix + 'ProjectionPin']
        and execution['privateRawContentExported'] is False and execution['wholeOrdinalAccepted'] is False
        and outer['diagnosticRunId'] == RUN and outer['closed'] is True
        and type(outer['actualOuterExitCode']) is int and outer['actualOuterExitCode'] == 0
        and type(outer['childExitCode']) is int and outer['childExitCode'] == 0
        and outer['source'] == auth[prefix + 'ExecutionPin'] and outer['wholeOrdinalAccepted'] is False,
        'CLOSURE_UNPROVEN')
    detail = prior['projection']
    if prefix in ('first', 'compat'):
        require(prior['candidateFiles'] is None and detail['candidateEligible'] is False
            and detail['missingKeyIds'] == sorted(EXPECTED)
            and type(detail['unknownNonTargetKeyCount']) is int and detail['unknownNonTargetKeyCount'] == 2,
            'CLOSURE_UNPROVEN')
    else:
        identities = [
            {'aliasUsed': False, 'canonicalId': 'jdy.dev-auth.enabled', 'kind': 'LEGACY', 'occurrences': 1},
            {'aliasUsed': False, 'canonicalId': 'spring.application.name', 'kind': 'PROPERTY', 'occurrences': 1},
        ]
        require(prior['keyIdentityOnly'] is True and type(prior['candidateWrites']) is int
            and prior['candidateWrites'] == 0 and 'candidateFiles' not in prior
            and detail['identificationStatus'] == 'COMPLETE' and detail['identityComplete'] is True
            and detail['identifiedUnknownKeys'] == identities
            and all(type(row['occurrences']) is int and type(row['aliasUsed']) is bool
                    for row in detail['identifiedUnknownKeys'])
            and all(type(detail[key]) is int and detail[key] == count for key, count in (
                ('observedUnknownNonTargetKeyCount', 2), ('catalogIdentifiedUnknownKeyCount', 2),
                ('remainingUnknownCount', 0)))
            and detail['legacyDevAuthState'] == 'EXACT_FALSE'
            and detail['normalizedDuplicateCanonicalKeyIds'] == [] and detail['ambiguousCanonicalKeyIds'] == [],
            'CLOSURE_UNPROVEN')

def candidate_admission(public_read, approval, task_raw, auth_raw, inputs):
    raw = public_read(E / 'CONFIG-CANDIDATE-AUTHORIZATION.json')
    require(sha(raw) == approval['candidateAuthorizationSha256'], 'PUBLIC_PIN_CHANGED')
    auth = obj(raw)
    require(set(auth) == {'schemaVersion', 'task', 'phase', 'diagnosticRunId', 'retainedOwnerRunId',
        'approved', 'maximumAdditionalCandidateProjections', 'businessRuns', 'newResources',
        'maximumCandidateFiles', 'cleanup', 'restore', 'baselineTaskSha256', 'baselineAuthorizationSha256',
        *CANDIDATE_PUBLIC}
        and type(auth['schemaVersion']) is int and auth['schemaVersion'] == 1
        and auth['task'] == 'A119_JAVA_CONFIG_RECOVERY' and auth['phase'] == 'CONFIG_CANDIDATE'
        and auth['diagnosticRunId'] == RUN and auth['retainedOwnerRunId'] == OWNER and auth['approved'] is True
        and type(auth['maximumAdditionalCandidateProjections']) is int
        and auth['maximumAdditionalCandidateProjections'] == 1
        and type(auth['maximumCandidateFiles']) is int and auth['maximumCandidateFiles'] == 2
        and all(type(auth[key]) is int and auth[key] == 0 for key in ('businessRuns', 'newResources'))
        and auth['cleanup'] is False and auth['restore'] is False
        and auth['baselineTaskSha256'] == sha(task_raw) == BASELINE_TASK_SHA
        and auth['baselineAuthorizationSha256'] == sha(auth_raw) == BASELINE_AUTH_SHA,
        'ADMISSION_REFUSED')
    for key, path in CANDIDATE_PUBLIC.items():
        item = auth[key]
        require(type(item) is dict and set(item) == {'path', 'sha256', 'bytes'}
            and item['path'] == str(path) and type(item['sha256']) is str
            and re.fullmatch('[0-9a-f]{64}', item['sha256']) is not None
            and type(item['bytes']) is int and 0 < item['bytes'] <= 262144, 'ADMISSION_REFUSED')
    records = {}
    for key, path in CANDIDATE_PUBLIC.items():
        data = public_read(path)
        require(sha(data) == auth[key]['sha256'] and len(data) == auth[key]['bytes'], 'PUBLIC_PIN_CHANGED')
        records[key] = obj(data)
    require(auth['publicEvidencePin']['sha256'] == PUBLIC_EVIDENCE_SHA, 'PUBLIC_PIN_CHANGED')
    for prefix in ('first', 'compat', 'keys'):
        closed_candidate_prior(records, auth, prefix)
        require(records[prefix + 'ProjectionPin']['inputSha256'] == inputs['originalTemplate']['sha256']
            == inputs['privateCopy']['expectedSha256'], 'CLOSURE_UNPROVEN')

def project(io):
    public = {}
    def public_read(path):
        public[str(path)] = io.read(path)
        return public[str(path)][0]
    source = public_read(SOURCE)
    raw_inputs = public_read(INPUTS)
    require(sha(raw_inputs) == INPUT_SHA, 'PUBLIC_PIN_CHANGED')
    inputs = obj(raw_inputs)
    approval = obj(public_read(E / 'CONFIG-CANDIDATE-APPROVAL.json'))
    require(set(approval) == {'status', 'diagnosticRunId', 'sourceSha256', 'inputSha256',
            'taskSha256', 'authorizationSha256', 'reviewSha256', 'oneUse', 'privateCandidateApproved',
            'candidateAuthorizationSha256'}
        and approval['status'] == 'APPROVED' and approval['diagnosticRunId'] == RUN
        and approval['sourceSha256'] == sha(source) and approval['inputSha256'] == INPUT_SHA
        and approval['oneUse'] is True and approval['privateCandidateApproved'] is True,
        'ADMISSION_REFUSED')
    task_raw = public_read(OUT / 'TASK.json'); auth_raw = public_read(OUT / 'CONTINUATION-AUTHORIZATION.json')
    review_raw = public_read(E / 'CONFIG-CANDIDATE-PREFLIGHT-REVIEW.json')
    require(sha(task_raw) == approval['taskSha256'] and sha(auth_raw) == approval['authorizationSha256']
            and sha(review_raw) == approval['reviewSha256'], 'PUBLIC_PIN_CHANGED')
    task, auth, review = obj(task_raw), obj(auth_raw), obj(review_raw)
    require(task['task'] == 'A119_JAVA_CONFIG_RECOVERY' and task['diagnosticRunId'] == RUN
        and task['plannedBusinessRuns'] == 0 and auth['diagnosticRunId'] == RUN
        and auth['retainedOwnerRunId'] == OWNER and auth['newResources'] == 0
        and auth['businessRuns'] == 0 and auth['cleanup'] is False
        and review['accepted'] is True and review['openP1'] == 0 and review['openP2'] == 0
        and review['sourcePin']['sha256'] == sha(source), 'ADMISSION_REFUSED')
    candidate_admission(public_read, approval, task_raw, auth_raw, inputs)
    previous = {}
    for key, row in inputs['publicInputs'].items():
        raw = public_read(Path(row['path']))
        require(sha(raw) == row['sha256'] and len(raw) == row['bytes'], 'PUBLIC_PIN_CHANGED')
        if key in ('priorOuter', 'priorPostflight', 'priorDiagnostic', 'priorDiagnosticReview', 'priorDelivery'):
            previous[key] = obj(raw)
    require(previous['priorOuter']['childClosed'] is True
        and previous['priorOuter']['runId'] == OWNER
        and previous['priorPostflight']['oldResourcesPreserved'] is True
        and previous['priorDiagnostic']['counts']['errors'] == 34
        and previous['priorDiagnosticReview']['accepted'] is True
        and previous['priorDiagnosticReview']['wholeOrdinalAccepted'] is False
        and previous['priorDelivery']['commit'] == task['baseCommit'], 'CLOSURE_UNPROVEN')
    template_path = Path(inputs['originalTemplate']['path'])
    template = io.read(template_path, False, 4096)
    require(sha(template[0]) == inputs['originalTemplate']['sha256'] and len(template[0]) == 482,
            'CONFIG_IDENTITY_MISMATCH')
    private_path = Path(inputs['privateCopy']['path'])
    retained = io.read(private_path, True, 4096)
    require(retained[0] == template[0] and sha(retained[0]) == inputs['privateCopy']['expectedSha256'],
            'CONFIG_IDENTITY_MISMATCH')
    report, candidate, mapping = analyze(template[0])
    require(io.read(template_path, False, 4096) == template and io.read(private_path, True, 4096) == retained,
            'INPUT_CHANGED')
    for path, first in public.items():
        require(io.read(Path(path)) == first, 'INPUT_CHANGED')
    files = io.write_candidate(candidate, mapping) if candidate is not None else None
    return {'status': 'PROJECTED', 'diagnosticRunId': RUN, 'retainedOwnerRunId': OWNER,
        'templateMatchesRetainedPrivateCopy': True, 'inputSha256': sha(template[0]), 'inputBytes': 482,
        'projection': report, 'candidateFiles': files, 'privateRawContentExported': False,
        'privateInputWrites': 0, 'databaseConnections': 0, 'nativeResourceOperations': 0,
        'businessRuns': 0, 'wholeOrdinalAccepted': False}

def safe_project(io):
    try:
        return project(io)
    except Refused as error:
        code = error.args[0] if error.args and error.args[0] in CODES else 'GENERIC_UNKNOWN'
    except BaseException:
        code = 'GENERIC_UNKNOWN'
    return {'status': 'REFUSED', 'diagnosticRunId': RUN, 'retainedOwnerRunId': OWNER,
        'code': code, 'privateRawContentExported': False, 'privateInputWrites': 0,
        'businessRuns': 0, 'wholeOrdinalAccepted': False}

if __name__ == '__main__':
    try:
        require(sys.argv[1:] == ['--approved-once'], 'ADMISSION_REFUSED')
        result = safe_project(ActualIO())
    except BaseException:
        result = {'status': 'REFUSED', 'diagnosticRunId': RUN, 'retainedOwnerRunId': OWNER,
            'code': 'ADMISSION_REFUSED', 'privateRawContentExported': False,
            'privateInputWrites': 0, 'businessRuns': 0, 'wholeOrdinalAccepted': False}
    print(json.dumps(result, sort_keys=True, separators=(',', ':')))
    raise SystemExit(0 if result['status'] == 'PROJECTED' else 1)

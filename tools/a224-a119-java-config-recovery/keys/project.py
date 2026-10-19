"""Fixed, finite key identities only; no candidate, resource or network writes."""
from pathlib import Path
import hashlib
import json
import re
import sys

ROOT = Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/tools/a224-a119-java-config-recovery')
OUT = Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-java-config-recovery-20261019-1337')
E = OUT / 'evidence'
RUN = 'f3a5836281174bf3a3a56bf54c65ddea'
OWNER = '1e70b110ef0647d08584a0a24a46facd'
SOURCE = ROOT / 'keys/project.py'
CATALOG = ROOT / 'keys/catalog.json'
CATALOG_SHA = 'c3ca19191f969c872b3f12f6ed6b43667562746667e62258e0fa0304b61877ef'
INPUTS = ROOT / 'inputs/CONFIG-INPUTS.json'
INPUT_SHA = '820977cdd52cfa35586e951106eba15727de2afe6e40b38d5e8efcc0f09f7136'
DONOR = ROOT / 'scripts/config_compat_projection.py'
DONOR_SHA = '30dd98738f76d5bcc85b360d3fe6650f08486a3ea685c74517c644f5d966a923'
BASELINE_TASK_SHA = '570809f115a7ec099835d21581e9ef994f512b2db7d5b2ba70f7ab460d7b6cda'
BASELINE_AUTH_SHA = '27bfe89f0b2137f36f6b266057752a9f68f605baf398f92ac0216ee797ebef1c'
PUBLIC = {
    'firstProjectionPin': E / 'CONFIG-PROJECTION.json',
    'firstExecutionPin': E / 'CONFIG-EXECUTION.json',
    'firstOuterAttestationPin': E / 'ROOT-CONFIG-EXIT-ATTESTATION.json',
    'compatProjectionPin': E / 'CONFIG-COMPAT-PROJECTION.json',
    'compatExecutionPin': E / 'CONFIG-COMPAT-EXECUTION.json',
    'compatOuterAttestationPin': E / 'ROOT-CONFIG-COMPAT-EXIT-ATTESTATION.json',
    'catalogPin': CATALOG,
}
# Populated only from the final public plan, never from runtime configuration.
ARTIFACT_PINS = [{'path': '/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-runtime-bindings-completion-20261014-01/assembly119105136/java/repository/org/mybatis/spring/boot/mybatis-spring-boot-autoconfigure/3.0.5/mybatis-spring-boot-autoconfigure-3.0.5.jar', 'sha256': '2ea914d95ab0b9a8f7aaf59088d927855394c65f20ad1bc80c4d4fbd51b077a9', 'bytes': 37274}, {'path': '/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-runtime-bindings-completion-20261014-01/assembly119105136/java/repository/org/springframework/boot/spring-boot/3.5.15/spring-boot-3.5.15.jar', 'sha256': '1d3ea175f61f492d95cbca457d6cc9cf1b696b550422c1b424d50dfa58f7da15', 'bytes': 1904512}, {'path': '/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-runtime-bindings-completion-20261014-01/assembly119105136/java/repository/org/springframework/boot/spring-boot-autoconfigure/3.5.15/spring-boot-autoconfigure-3.5.15.jar', 'sha256': '180af16bbaa61ae70b3d8c533fe36264b1305d4a6916965ed86d0f4e47b73b3b', 'bytes': 2088460}, {'path': '/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/tools/a224-a119-java-fresh/inputs/CLOSURE.json', 'sha256': '501df01a93ad9ccf6647ad138d9c46f6fd61fe27c20273eb04fbfe49bc5b3744', 'bytes': 1131229}, {'path': '/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/tools/a224-a119-java-config-recovery/scripts/config_compat_projection.py', 'sha256': '30dd98738f76d5bcc85b360d3fe6650f08486a3ea685c74517c644f5d966a923', 'bytes': 23444}, {'path': '/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/backend/src/main/java/com/jdy/erp/config/SecurityConfig.java', 'sha256': '64e1987ca3d90a71db711c102b8a430a24f0662f4bfbaff70c45ae0965ce3f36', 'bytes': 2832}, {'path': '/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/backend/src/main/java/com/jdy/erp/system/tenant/TenantDataSourceConfig.java', 'sha256': '8f36cc7c21c0af4756317e48832d1ef3fc8e392f7980c0ae7fe6c75d68f54922', 'bytes': 2107}, {'path': '/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/backend/src/main/java/com/jdy/erp/system/security/PasswordResetRequestProperties.java', 'sha256': 'b247ef6c8c55549cb70a96f400e3f7dac5307decf193cd4a52c79a759d4942a9', 'bytes': 4902}, {'path': '/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/backend/src/main/java/com/jdy/erp/inventory/config/InventoryTestAdjustmentProperties.java', 'sha256': 'd90a2a271615a2d097b9d498e49fac420bdfda19b0843fd15ee4cb4128acc4ff', 'bytes': 1039}, {'path': '/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/backend/src/main/java/com/jdy/erp/system/api/SystemHealthController.java', 'sha256': '5f1bfb2a9f5a76325dd66b3168ee2ca0cac210c3584944dca1d283b06f6813bb', 'bytes': 2042}, {'path': '/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-runtime-bindings-completion-20261014-01/assembly119105136/stage/scripts/future-initializer.mjs', 'sha256': '20859f38cb0b716b625748824d98d2000b5b6f60f1ae945996480476f874e7cb', 'bytes': 23588}, {'path': '/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/tools/a224-a119-java-baseline/stage/scripts/future-initializer.mjs', 'sha256': '1178dd5a943e4bcbcea08ed87331574ef5197957a49bfab2edee5a93dbbaa3d0', 'bytes': 25170}, {'path': '/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-runtime-bindings-completion-20261014-01/assembly119105136/stage/scripts/a119-java-future.py', 'sha256': 'e87c630e181bacda1e2a3d998e0512051dfc0f256c3a15e54a671bca00787e67', 'bytes': 14854}, {'path': '/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-runtime-bindings-completion-20261014-01/java106/scripts/java106-human.py', 'sha256': '3775d58d7e0e5f5ed187ad071af3cb1c60c81eda51e86fca009c48af45de2fab', 'bytes': 27652}, {'path': '/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/tools/a224-real-a119-java106/scripts/java106-human.py', 'sha256': '05b96079a7e76f6b752889adb87de71edc4a82dfd40b6c1c88436a9b0026906d', 'bytes': 33531}, {'path': '/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/tools/a224-a119-host-transport/scripts/java106-recovery.py', 'sha256': 'c328b0905986405d41fe5c9cbc100745fdf520666f734f0923c97de66708c8c4', 'bytes': 29303}, {'path': '/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/tools/a224-a119-java-fresh/scripts/java106-fresh.py', 'sha256': '4f5a03cb73f31b70ba6712a908dc44f9a762de989f78a27957c5eaac4c9d9dbe', 'bytes': 27983}, {'path': '/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-java-config-recovery-20261019-1337/evidence/config-key-catalog-public-plan.json', 'sha256': 'b2ba978451eba678b3b10ec37bbcda0ce45f158c0246bb3a05ad9588c715c402', 'bytes': 894071}]
PUBLIC_MAX = 4 * 1024 * 1024
ARTIFACT_MAX = 16 * 1024 * 1024
LEGACY = 'jdy.dev-auth.enabled'
CODES = frozenset(('ADMISSION_REFUSED', 'PUBLIC_PIN_CHANGED', 'CLOSURE_UNPROVEN',
    'CATALOG_REFUSED', 'INPUT_UNSAFE', 'INPUT_CHANGED', 'CONFIG_FORMAT_UNSUPPORTED',
    'CONFIG_IDENTITY_MISMATCH', 'BASELINE_UNKNOWN_MISMATCH', 'GENERIC_UNKNOWN'))


class Refused(Exception):
    pass


def require(condition, code):
    if not condition:
        raise Refused(code)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def obj(data):
    def unique(items):
        value = {}
        for key, item in items:
            require(key not in value, 'INPUT_UNSAFE')
            value[key] = item
        return value
    value = json.loads(data.decode('utf-8'), object_pairs_hook=unique,
        parse_constant=lambda _: require(False, 'INPUT_UNSAFE'))
    require(type(value) is dict, 'INPUT_UNSAFE')
    return value


def load_donor(data):
    require(sha(data) == DONOR_SHA, 'PUBLIC_PIN_CHANGED')
    namespace = {'__name__': 'frozen_config_declarations', '__file__': str(DONOR)}
    exec(compile(data, str(DONOR), 'exec'), namespace)
    return namespace


class ActualIO:
    def __init__(self):
        # Both imports execute only the exact public bytes that were hashed.
        self.donor = load_donor(DONOR.read_bytes())
        self.reader = self.donor['ActualIO']().reader

    def read(self, path, private=False, maximum=PUBLIC_MAX):
        return self.reader._read(str(path), private, maximum)


def catalog_index(catalog):
    require(set(catalog) == {'schemaVersion', 'rows', 'ambiguousAliases', 'semanticCollisionGroups'}
        and type(catalog['schemaVersion']) is int and catalog['schemaVersion'] == 1
        and type(catalog['rows']) is list and 1 <= len(catalog['rows']) <= 4096
        and type(catalog['ambiguousAliases']) is list
        and type(catalog['semanticCollisionGroups']) is list, 'CATALOG_REFUSED')
    rows, spellings, map_aliases = {}, {}, []
    for row in catalog['rows']:
        require(type(row) is dict and set(row) == {'canonicalId', 'aliases', 'kind'}
            and type(row['canonicalId']) is str and re.fullmatch(r'[A-Za-z0-9._-]+', row['canonicalId'])
            and row['canonicalId'] not in rows and row['kind'] in ('SCALAR', 'MAP_PARENT')
            and type(row['aliases']) is list and 1 <= len(row['aliases']) <= 4096
            and len(set(row['aliases'])) == len(row['aliases'])
            and row['canonicalId'] in row['aliases'], 'CATALOG_REFUSED')
        rows[row['canonicalId']] = row
        for alias in row['aliases']:
            require(type(alias) is str and len(alias) <= 512
                and re.fullmatch(r'[A-Za-z0-9._-]+', alias), 'CATALOG_REFUSED')
            spellings.setdefault(alias, set()).add(row['canonicalId'])
            if row['kind'] == 'MAP_PARENT': map_aliases.append((alias, row['canonicalId']))
    ambiguous = {key: sorted(ids) for key, ids in spellings.items() if len(ids) > 1}
    declared = {}
    for row in catalog['ambiguousAliases']:
        require(type(row) is dict and set(row) == {'alias', 'canonicalIds'}
            and type(row['alias']) is str and row['alias'] not in declared
            and type(row['canonicalIds']) is list
            and row['canonicalIds'] == sorted(set(row['canonicalIds'])), 'CATALOG_REFUSED')
        declared[row['alias']] = row['canonicalIds']
    require(declared == ambiguous, 'CATALOG_REFUSED')
    collisions = {}
    for group in catalog['semanticCollisionGroups']:
        require(type(group) is dict and set(group) == {'canonicalIds'}
            and type(group['canonicalIds']) is list and len(group['canonicalIds']) >= 2
            and group['canonicalIds'] == sorted(set(group['canonicalIds']))
            and all(key in rows for key in group['canonicalIds']), 'CATALOG_REFUSED')
        for key in group['canonicalIds']:
            collisions.setdefault(key, set()).update(group['canonicalIds'])
    for ids in ambiguous.values():
        require(all(set(ids) <= collisions.get(key, set()) for key in ids), 'CATALOG_REFUSED')
    require(LEGACY in rows and rows[LEGACY]['kind'] == 'SCALAR', 'CATALOG_REFUSED')
    return rows, spellings, map_aliases, collisions


def analyze(data, catalog, donor):
    try:
        values, _lines = donor['parse_properties'](data)
    except donor['Refused'] as error:
        raise Refused(error.args[0] if error.args and error.args[0] in CODES else 'GENERIC_UNKNOWN') from None
    rows, spellings, maps, collisions = catalog_index(catalog)
    baseline = set().union(donor['EXPECTED'], donor['PLACEHOLDERS'], donor['KNOWN_OTHER'],
                          donor['ENDPOINT_OVERRIDES'], donor['COMPAT_EXPECTED'])
    unknown_keys = [key for key in values if key not in baseline]
    identities, ambiguous_ids, duplicates, seen = {}, set(), set(), set()
    remaining = 0; identified = 0; legacy_keys = []
    for key in values:
        ids = spellings.get(key)
        suffix = None; alias_used = False; kind = 'PROPERTY'
        if ids is None:
            matches = [(alias, canonical) for alias, canonical in maps
                       if key.startswith(alias + '.') and len(key) > len(alias) + 1]
            if matches:
                length = max(len(alias) for alias, _ in matches)
                matches = [(alias, canonical) for alias, canonical in matches if len(alias) == length]
                ids = {canonical for _, canonical in matches}
                # All equal-length matching parent spellings have the same suffix.
                suffix = key[length + 1:]
                kind = 'MAP_ENTRY'
                alias_used = any(alias != canonical for alias, canonical in matches)
        if ids is None:
            if key in unknown_keys: remaining += 1
            continue
        conflict = set(ids) if len(ids) > 1 else set()
        for canonical in ids: conflict.update(collisions.get(canonical, set()))
        if conflict:
            ambiguous_ids.update(conflict)
            if key in unknown_keys: remaining += 1
            continue
        canonical = next(iter(ids))
        if suffix is None: alias_used = key != canonical
        # Conservative suffix equivalence only flags collisions; it never
        # accepts another parent spelling or asserts map entry validity.
        normalized = (canonical, None if suffix is None else re.sub('[-_]', '', suffix).lower())
        if normalized in seen: duplicates.add(canonical)
        seen.add(normalized)
        if canonical == LEGACY: legacy_keys.append(key)
        if key not in unknown_keys: continue
        identified += 1
        kind = 'LEGACY' if canonical == LEGACY else kind
        identity = identities.setdefault((canonical, kind), {'canonicalId': canonical,
            'kind': kind, 'aliasUsed': False, 'occurrences': 0})
        identity['aliasUsed'] |= alias_used
        identity['occurrences'] += 1
    conflict = bool(duplicates or ambiguous_ids)
    return {'identificationStatus': 'CONFLICT' if conflict else 'COMPLETE' if remaining == 0 else 'PARTIAL',
        'identityComplete': not conflict and remaining == 0,
        'observedUnknownNonTargetKeyCount': len(unknown_keys),
        'catalogIdentifiedUnknownKeyCount': identified, 'remainingUnknownCount': remaining,
        'identifiedUnknownKeys': [identities[key] for key in sorted(identities)],
        'normalizedDuplicateCanonicalKeyIds': sorted(duplicates),
        'ambiguousCanonicalKeyIds': sorted(ambiguous_ids),
        'legacyDevAuthState': 'ABSENT' if not legacy_keys else 'EXACT_FALSE'
            if len(legacy_keys) == 1 and values[legacy_keys[0]] == 'false' else 'OTHER',
        'mapEntriesOnlyParentShapeIdentified': True, 'dynamicSuffixesExported': False,
        'rawValuesExported': False, 'dynamicKeyNamesExported': False,
        'authenticationStateProven': False, 'candidateEligibilityProven': False,
        'originalFirstCauseProven': False, 'actualSurefireEffectivePropertiesProven': False,
        'wholeOrdinalAccepted': False}


def pin_schema(item, path, maximum=PUBLIC_MAX):
    return (type(item) is dict and set(item) == {'path', 'sha256', 'bytes'}
        and item['path'] == str(path) and type(item['sha256']) is str
        and re.fullmatch('[0-9a-f]{64}', item['sha256']) is not None
        and type(item['bytes']) is int and 0 < item['bytes'] <= maximum)


def closed_prior(records, auth, prefix, required):
    prior = records[prefix+'ProjectionPin']; detail = prior['projection']
    execution = records[prefix+'ExecutionPin']; outer = records[prefix+'OuterAttestationPin']
    require(prior['status'] == 'PROJECTED' and prior['diagnosticRunId'] == RUN
        and prior['retainedOwnerRunId'] == OWNER and prior['candidateFiles'] is None
        and prior['templateMatchesRetainedPrivateCopy'] is True
        and prior['privateRawContentExported'] is False and prior['wholeOrdinalAccepted'] is False
        and detail['candidateEligible'] is False and detail['missingKeyIds'] == required
        and type(detail['unknownNonTargetKeyCount']) is int and detail['unknownNonTargetKeyCount'] == 2
        and execution['diagnosticRunId'] == RUN and execution['closed'] is True
        and execution['childStarted'] is True and type(execution['childExitCode']) is int
        and execution['childExitCode'] == 0 and execution['failure'] is None
        and execution['timedOut'] is False and execution['cancelled'] is False
        and execution['result'] == auth[prefix+'ProjectionPin']
        and execution['privateRawContentExported'] is False and execution['wholeOrdinalAccepted'] is False
        and outer['diagnosticRunId'] == RUN and outer['closed'] is True
        and type(outer['actualOuterExitCode']) is int and outer['actualOuterExitCode'] == 0
        and type(outer['childExitCode']) is int and outer['childExitCode'] == 0
        and outer['source'] == auth[prefix+'ExecutionPin'] and outer['wholeOrdinalAccepted'] is False,
        'CLOSURE_UNPROVEN')


def project(io):
    public = {}
    def read_public(path, maximum=PUBLIC_MAX):
        item = io.read(path, False, maximum)
        if str(path) in public:
            require(item == public[str(path)][0], 'INPUT_CHANGED')
        else:
            public[str(path)] = (item, maximum)
        return item[0]
    source = read_public(SOURCE)
    inputs_raw = read_public(INPUTS)
    require(sha(inputs_raw) == INPUT_SHA, 'PUBLIC_PIN_CHANGED')
    inputs = obj(inputs_raw)
    approval = obj(read_public(E/'CONFIG-KEYS-APPROVAL.json'))
    require(set(approval) == {'status','diagnosticRunId','sourceSha256','inputSha256','taskSha256',
        'authorizationSha256','reviewSha256','oneUse','keyIdentityOnlyApproved','keyIdentityAuthorizationSha256'}
        and approval['status'] == 'APPROVED' and approval['diagnosticRunId'] == RUN
        and approval['sourceSha256'] == sha(source) and approval['inputSha256'] == INPUT_SHA
        and approval['oneUse'] is True and approval['keyIdentityOnlyApproved'] is True, 'ADMISSION_REFUSED')
    task = read_public(OUT/'TASK.json'); baseline_auth = read_public(OUT/'CONTINUATION-AUTHORIZATION.json')
    review_raw = read_public(E/'CONFIG-KEYS-PREFLIGHT-REVIEW.json')
    require(sha(task) == approval['taskSha256'] == BASELINE_TASK_SHA
        and sha(baseline_auth) == approval['authorizationSha256'] == BASELINE_AUTH_SHA
        and sha(review_raw) == approval['reviewSha256'], 'PUBLIC_PIN_CHANGED')
    review = obj(review_raw)
    require(review['accepted'] is True and type(review['openP1']) is int and review['openP1'] == 0
        and type(review['openP2']) is int and review['openP2'] == 0
        and review['diagnosticRunId'] == RUN and review['sourcePin']['sha256'] == sha(source), 'ADMISSION_REFUSED')
    auth_raw = read_public(E/'CONFIG-KEYS-AUTHORIZATION.json')
    require(sha(auth_raw) == approval['keyIdentityAuthorizationSha256'], 'PUBLIC_PIN_CHANGED')
    auth = obj(auth_raw)
    require(set(auth) == {'schemaVersion','task','phase','diagnosticRunId','retainedOwnerRunId','approved',
        'maximumAdditionalKeyIdentityProjections','businessRuns','newResources','candidateWrites','cleanup','restore',
        'baselineTaskSha256','baselineAuthorizationSha256',*PUBLIC}
        and type(auth['schemaVersion']) is int and auth['schemaVersion'] == 1
        and auth['task'] == 'A119_JAVA_CONFIG_RECOVERY' and auth['phase'] == 'CONFIG_KEYS'
        and auth['diagnosticRunId'] == RUN and auth['retainedOwnerRunId'] == OWNER and auth['approved'] is True
        and type(auth['maximumAdditionalKeyIdentityProjections']) is int
        and auth['maximumAdditionalKeyIdentityProjections'] == 1
        and all(type(auth[k]) is int and auth[k] == 0 for k in ('businessRuns','newResources','candidateWrites'))
        and auth['cleanup'] is False and auth['restore'] is False
        and auth['baselineTaskSha256'] == BASELINE_TASK_SHA
        and auth['baselineAuthorizationSha256'] == BASELINE_AUTH_SHA, 'ADMISSION_REFUSED')
    require(all(pin_schema(auth[key], path) for key, path in PUBLIC.items()), 'ADMISSION_REFUSED')
    records = {}
    for key, path in PUBLIC.items():
        raw = read_public(path)
        require(sha(raw) == auth[key]['sha256'] and len(raw) == auth[key]['bytes'], 'PUBLIC_PIN_CHANGED')
        records[key] = obj(raw)
    require(auth['catalogPin']['sha256'] == CATALOG_SHA, 'PUBLIC_PIN_CHANGED')
    catalog_index(records['catalogPin'])
    closed_prior(records, auth, 'first', sorted(io.donor['EXPECTED']))
    closed_prior(records, auth, 'compat', sorted(io.donor['EXPECTED']))
    require(sha(read_public(DONOR)) == DONOR_SHA, 'PUBLIC_PIN_CHANGED')
    for row in ARTIFACT_PINS:
        path = Path(row['path'])
        require(pin_schema(row, path, ARTIFACT_MAX) and path.is_absolute()
            and path.resolve() == path, 'PUBLIC_PIN_CHANGED')
        raw = read_public(path, ARTIFACT_MAX)
        require(len(raw) == row['bytes'] and sha(raw) == row['sha256'], 'PUBLIC_PIN_CHANGED')
    # Original INPUTS is a fixed hash, not caller-supplied public/private paths.
    for row in inputs['publicInputs'].values():
        raw = read_public(Path(row['path']))
        require(len(raw) == row['bytes'] and sha(raw) == row['sha256'], 'PUBLIC_PIN_CHANGED')
    template_path = Path(inputs['originalTemplate']['path']); private_path = Path(inputs['privateCopy']['path'])
    template = io.read(template_path, False, 4096)
    require(len(template[0]) == 482 and sha(template[0]) == inputs['originalTemplate']['sha256'], 'CONFIG_IDENTITY_MISMATCH')
    retained = io.read(private_path, True, 4096)
    require(retained[0] == template[0] and sha(retained[0]) == inputs['privateCopy']['expectedSha256'], 'CONFIG_IDENTITY_MISMATCH')
    projection = analyze(template[0], records['catalogPin'], io.donor)
    require(projection['observedUnknownNonTargetKeyCount'] == 2, 'BASELINE_UNKNOWN_MISMATCH')
    require(io.read(template_path, False, 4096) == template
        and io.read(private_path, True, 4096) == retained, 'INPUT_CHANGED')
    for path, (original, maximum) in public.items():
        require(io.read(Path(path), False, maximum) == original, 'INPUT_CHANGED')
    return {'status':'PROJECTED','diagnosticRunId':RUN,'retainedOwnerRunId':OWNER,
        'templateMatchesRetainedPrivateCopy':True,'inputBytes':482,'inputSha256':sha(template[0]),
        'projection':projection,'keyIdentityOnly':True,'candidateWrites':0,
        'privateRawContentExported':False,'privateInputWrites':0,'databaseConnections':0,
        'nativeResourceOperations':0,'businessRuns':0,'wholeOrdinalAccepted':False}


def safe_project(io):
    try:
        return project(io)
    except Refused as error:
        code = error.args[0] if error.args and error.args[0] in CODES else 'GENERIC_UNKNOWN'
    except BaseException:
        code = 'GENERIC_UNKNOWN'
    return {'status':'REFUSED','diagnosticRunId':RUN,'retainedOwnerRunId':OWNER,'code':code,
        'keyIdentityOnly':True,'candidateWrites':0,'privateRawContentExported':False,
        'privateInputWrites':0,'businessRuns':0,'wholeOrdinalAccepted':False}


if __name__ == '__main__':
    try:
        require(sys.argv[1:] == ['--approved-once'], 'ADMISSION_REFUSED')
        result = safe_project(ActualIO())
    except BaseException:
        result = {'status':'REFUSED','diagnosticRunId':RUN,'retainedOwnerRunId':OWNER,'code':'ADMISSION_REFUSED',
            'keyIdentityOnly':True,'candidateWrites':0,'privateRawContentExported':False,
            'privateInputWrites':0,'businessRuns':0,'wholeOrdinalAccepted':False}
    print(json.dumps(result,sort_keys=True,separators=(',',':')))
    raise SystemExit(0 if result['status'] == 'PROJECTED' else 1)

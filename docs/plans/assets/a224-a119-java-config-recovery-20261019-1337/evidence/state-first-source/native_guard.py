"""Only fixed Docker metadata. No inspect without an explicit finite format."""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent

class Refused(Exception):
    pass

def require(value, code='NATIVE_REFUSED'):
    if not value:
        raise Refused(code)

def parse(raw):
    def pairs(values):
        result = {}
        for k, v in values:
            require(k not in result)
            result[k] = v
        return result
    try:
        require(type(raw) is str and len(raw.encode()) <= 65536)
        return json.loads(raw, object_pairs_hook=pairs, parse_constant=lambda _: (_ for _ in ()).throw(Refused('NATIVE_REFUSED')))
    except Refused:
        raise
    except BaseException:
        raise Refused('NATIVE_REFUSED') from None

def guard(binding, formats, command):
    docker = next(p['path'] for p in binding['tools'] if p['path'].endswith('/bin/docker'))
    prefix = [docker, '--host', binding['dockerHost'], '--config', str(ROOT / 'docker-config')]
    def run(args):
        return command(prefix + args)
    require(run(['info', '--format', '{{.ID}}']).strip() == binding['daemon'], 'NATIVE_DAEMON_CHANGED')
    observed = {}
    for kind, args in [('containers', ['ps', '-a', '--no-trunc', '--format', '{{.ID}} {{.Names}} {{.State}}']),
                       ('volumes', ['volume', 'ls', '--format', '{{.Name}}']),
                       ('networks', ['network', 'ls', '--no-trunc', '--format', '{{.ID}} {{.Name}}'])]:
        rows = run(args).splitlines()
        require(len(rows) == len(set(rows)) <= 128 and sorted(rows) == sorted(binding['inventory'][kind]), 'NATIVE_INVENTORY_CHANGED')
        observed[kind] = sorted(rows)
    resources = []
    for row in binding['resources']:
        kind = row['kind']
        value = parse(run([kind, 'inspect', '--format', formats[kind.upper() + '_FORMAT'], row['identity']['id']]))
        # Array ordering is normalized only for network members; every field remains required.
        expected = row['identity']
        if kind == 'network':
            require(type(value) is dict and type(value.get('members')) is list)
            value['members'] = sorted(value['members'], key=lambda x: x['id'])
            expected = dict(expected, members=sorted(expected['members'], key=lambda x: x['id']))
        require(value == expected, 'NATIVE_RESOURCE_CHANGED')
        resources.append(value)
    for image in sorted({r['identity']['image'] for r in binding['resources'] if r['kind'] == 'container'}):
        value = parse(run(['image', 'inspect', '--format', formats['IMAGE_FORMAT'], image]))
        require(value == {'id': image, 'os': 'linux', 'architecture': 'arm64'}, 'NATIVE_IMAGE_CHANGED')
    require(run(['info', '--format', '{{.ID}}']).strip() == binding['daemon'], 'NATIVE_DAEMON_CHANGED')
    return {'inventory': observed, 'resources': resources, 'daemon': binding['daemon']}

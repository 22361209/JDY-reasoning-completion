"""Finite protocol and public pin checks; never starts a process or reads config."""
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import stat

RUN_ID = 'f3a5836281174bf3a3a56bf54c65ddea'
ROOT = Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository')
BINDER = ROOT / 'tools/a224-a119-java-config-recovery/binder'
MANIFEST = BINDER / 'MANIFEST.json'
SOURCE = ROOT / 'backend/src/main/java/com/jdy/erp/system/security/PasswordResetRequestProperties.java'
SOURCE_SHA = 'b247ef6c8c55549cb70a96f400e3f7dac5307decf193cd4a52c79a759d4942a9'
JAVA_HOME = Path('/opt/homebrew/Cellar/openjdk@21/21.0.11/libexec/openjdk.jdk/Contents/Home')
REPOSITORY = Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-runtime-bindings-completion-20261014-01/assembly119105136/java/repository')
PREFIX = 'jdy.security.password-reset.'
HEADER = 'A119_BINDER_PROOF_V1'
KEYS = tuple(PREFIX + key for key in sorted((
    'redis-key-prefix', 'redis-host', 'redis-port', 'redis-connect-timeout', 'redis-read-timeout',
    'global-window', 'global-max-attempts', 'source-window', 'source-max-attempts',
    'account-cooldown', 'account-max-attempts', 'max-pending', 'pending-expiry',
    'history-retention', 'cleanup-batch-size', 'cleanup-fixed-delay-ms', 'cleanup-initial-delay-ms')))
CLASS_NAME = 'com.jdy.erp.system.security.A119BinderProof'
CLASSES = ('com/jdy/erp/system/security/A119BinderProof.class',
           'com/jdy/erp/system/security/A119BinderProof$StrictEnvironment.class',
           'com/jdy/erp/system/security/PasswordResetRequestProperties.class',
           'com/jdy/erp/system/security/PasswordResetRequestConfiguration.class')
JARS = {
    'springBoot': ('org/springframework/boot/spring-boot/3.5.15/spring-boot-3.5.15.jar', '1d3ea175f61f492d95cbca457d6cc9cf1b696b550422c1b424d50dfa58f7da15'),
    'springAop': ('org/springframework/spring-aop/6.2.19/spring-aop-6.2.19.jar', 'a11b93539d80b02caf76171db2da96df39abebbfef49a2fadd6dda0779f2e20b'),
    'springBeans': ('org/springframework/spring-beans/6.2.19/spring-beans-6.2.19.jar', '846dc8f30a639a36eb551ee99a30469be4d11bd285ca9daf164d98321571b404'),
    'springContext': ('org/springframework/spring-context/6.2.19/spring-context-6.2.19.jar', 'ead4b645f94a7f665f00093eaafde634e97b34524294de653b51e43e0b3fc4a4'),
    'springCore': ('org/springframework/spring-core/6.2.19/spring-core-6.2.19.jar', '52146689e71a911c92bac26677d73c692512a739893a57710cc233591756bff6'),
    'springExpression': ('org/springframework/spring-expression/6.2.19/spring-expression-6.2.19.jar', 'd710a44417d890353895b341a722d7d08199e2b7da52f0a11c0e92571e1d6e19'),
    'springJcl': ('org/springframework/spring-jcl/6.2.19/spring-jcl-6.2.19.jar', '9994478bcea1423b8892d4eb0db942c94da0090167c3c684050c1eaef04491d0'),
}
JDK = {
    'java': ('bin/java', '04005388bac0c272ea914210ca519ce94b2f873ea3962b9874a6859f74d7f279'),
    'javac': ('bin/javac', 'f41eb6fe1261bd92ef06604ba2765ee35171e822f79efa54dbd150028b93219f'),
    'jvm': ('lib/server/libjvm.dylib', '7b93b74aec0a296db97fe380a97ce75a4dac7b8c5afbf4fee3d7397ebfb5c844'),
    'javaLibrary': ('lib/libjava.dylib', 'bbdc8a26f20c16884ac27ac597e18d5226dac637b83eb41e66538a637df8f80d'),
    'modules': ('lib/modules', '260cdb63fb9926b2d194f9df3f1fd6836687a0e40d9707a97ffff4ae196e5ff9'),
}
# The accepted JDBC manifest calls these five runtime/compiler files its JDK
# closure. Keep that exact set; the prior nine-pin count also included source,
# helper, class and driver, not a sixth JDK file.
PIN_PATHS = {
    'originalSource': SOURCE, 'helperSource': BINDER / 'A119BinderProof.java',
    'protocol': BINDER / 'binder_contract.py', 'compiler': BINDER / 'compile_binder.py',
    **{key: JAVA_HOME / item[0] for key, item in JDK.items()},
    **{key: REPOSITORY / item[0] for key, item in JARS.items()},
    **{'class' + str(index): BINDER / 'classes' / name for index, name in enumerate(CLASSES)},
}
FIXED_SHA = {'originalSource': SOURCE_SHA,
             **{key: item[1] for key, item in JDK.items()}, **{key: item[1] for key, item in JARS.items()}}
OUTPUT_KEYS = {'schemaVersion', 'diagnosticRunId', 'status', 'code', 'keyCount', 'bound',
               'originalConstructorCompleted', 'profileGuardCompleted', 'strictEmptyProfiles',
               'applicationContextStarted', 'databaseConnections', 'networkConnections'}


def require(condition, code):
    if not condition:
        raise ValueError(code)


def encode_input(mapping):
    try:
        require(type(mapping) is dict and set(mapping) == set(KEYS), 'BINDER_INPUT_REFUSED')
        lines = [HEADER]
        for key in KEYS:
            value = mapping[key]
            require(type(value) is str and '${' not in value
                    and all(ord(char) >= 32 and ord(char) != 127 for char in value), 'BINDER_INPUT_REFUSED')
            data = value.encode('utf-8', errors='strict')
            require(1 <= len(data) <= 512, 'BINDER_INPUT_REFUSED')
            lines.append(key + '\t' + base64.b64encode(data).decode('ascii'))
        payload = ('\n'.join(lines) + '\n').encode('ascii')
        require(len(payload) <= 16384, 'BINDER_INPUT_REFUSED')
        return payload
    except Exception:
        pass
    raise ValueError('BINDER_INPUT_REFUSED') from None


def _identity(value):
    return tuple(getattr(value, key) for key in ('st_dev', 'st_ino', 'st_uid', 'st_gid',
        'st_mode', 'st_nlink', 'st_size', 'st_mtime_ns', 'st_ctime_ns'))


def public_pin(path):
    """Only fixed public source/class/dependency paths, with held NOFOLLOW fds."""
    path = Path(path)
    require(path in (*PIN_PATHS.values(), MANIFEST), 'BINDER_PUBLIC_PATH_REFUSED')
    handles = []
    fd = None
    try:
        parent = os.open('/', os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        handles.append((parent, None, '/', os.fstat(parent)))
        for part in path.parts[1:-1]:
            before = os.stat(part, dir_fd=parent, follow_symlinks=False)
            require(stat.S_ISDIR(before.st_mode), 'BINDER_INPUT_DRIFT')
            child = os.open(part, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=parent)
            handles.append((child, parent, part, before))
            require(_identity(before) == _identity(os.fstat(child)), 'BINDER_INPUT_DRIFT')
            parent = child
        before = os.stat(path.name, dir_fd=parent, follow_symlinks=False)
        require(stat.S_ISREG(before.st_mode) and before.st_nlink == 1
                and 0 < before.st_size <= 192 * 1024 * 1024
                and stat.S_IMODE(before.st_mode) & 0o022 == 0, 'BINDER_INPUT_DRIFT')
        fd = os.open(path.name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=parent)
        require(_identity(before) == _identity(os.fstat(fd)), 'BINDER_INPUT_DRIFT')
        sha = hashlib.sha256(); size = 0
        while size <= before.st_size:
            data = os.read(fd, min(65536, before.st_size + 1 - size))
            if not data: break
            sha.update(data); size += len(data)
        require(size == before.st_size and _identity(before) == _identity(os.fstat(fd))
                == _identity(os.stat(path.name, dir_fd=parent, follow_symlinks=False)), 'BINDER_INPUT_DRIFT')
        for handle, ancestor, name, original in handles:
            current = os.stat(name, dir_fd=ancestor, follow_symlinks=False) if ancestor is not None else os.stat('/', follow_symlinks=False)
            for item in (current, os.fstat(handle)):
                require((item.st_dev, item.st_ino, item.st_uid, item.st_gid, item.st_mode)
                        == (original.st_dev, original.st_ino, original.st_uid, original.st_gid, original.st_mode), 'BINDER_INPUT_DRIFT')
        return {'path': str(path), 'realpath': str(path), 'sha256': sha.hexdigest(), 'bytes': size}
    finally:
        if fd is not None: os.close(fd)
        for handle, _, _, _ in reversed(handles): os.close(handle)


def _pin_schema(value, path):
    return (type(value) is dict and set(value) == {'path', 'realpath', 'sha256', 'bytes'}
            and value['path'] == value['realpath'] == str(path)
            and type(value['sha256']) is str and re.fullmatch('[0-9a-f]{64}', value['sha256']) is not None
            and type(value['bytes']) is int and 0 < value['bytes'] <= 192 * 1024 * 1024)


def class_inventory():
    base = BINDER / 'classes'
    found = []
    for directory, folders, files in os.walk(base, followlinks=False):
        for name in folders + files:
            require(not (Path(directory) / name).is_symlink(), 'BINDER_CLASSPATH_REFUSED')
        found.extend(str((Path(directory) / name).relative_to(base)) for name in files)
        require(len(found) <= len(CLASSES), 'BINDER_CLASSPATH_REFUSED')
    return set(found)


def _manifest_bytes():
    # Reuse the accepted helper's anchored NOFOLLOW walk, in addition to the
    # public pin checks on both sides. No parent symlink can redirect this read.
    parent = os.open('/', os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    fd = None
    try:
        for part in MANIFEST.parts[1:-1]:
            child = os.open(part, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=parent)
            os.close(parent); parent = child
        fd = os.open(MANIFEST.name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=parent)
        before = os.fstat(fd)
        require(stat.S_ISREG(before.st_mode) and before.st_nlink == 1
                and 0 < before.st_size <= 65536, 'BINDER_MANIFEST_REFUSED')
        value = os.read(fd, 65537)
        require(len(value) == before.st_size and _identity(before) == _identity(os.fstat(fd))
                == _identity(os.stat(MANIFEST.name, dir_fd=parent, follow_symlinks=False)), 'BINDER_MANIFEST_REFUSED')
        return value
    finally:
        if fd is not None: os.close(fd)
        os.close(parent)


def verify_inputs(expected_manifest_pin, *, pin_fn=public_pin, manifest_bytes_fn=_manifest_bytes,
                  inventory_fn=class_inventory):
    """Call at the final dispatch boundary. Does not open any private input."""
    require(_pin_schema(expected_manifest_pin, MANIFEST)
            and pin_fn(MANIFEST) == expected_manifest_pin, 'BINDER_MANIFEST_REFUSED')
    data = manifest_bytes_fn()
    require(hashlib.sha256(data).hexdigest() == expected_manifest_pin['sha256'], 'BINDER_MANIFEST_REFUSED')
    def unique(pairs):
        result = {}
        for key, value in pairs:
            require(key not in result, 'BINDER_MANIFEST_REFUSED'); result[key] = value
        return result
    manifest = json.loads(data, object_pairs_hook=unique)
    require(type(manifest) is dict and set(manifest) == {'schemaVersion', 'diagnosticRunId', 'className', 'protocol', 'pins'}
            and type(manifest['schemaVersion']) is int and manifest['schemaVersion'] == 1
            and manifest['diagnosticRunId'] == RUN_ID and manifest['className'] == CLASS_NAME
            and manifest['protocol'] == HEADER and set(manifest['pins']) == set(PIN_PATHS), 'BINDER_MANIFEST_REFUSED')
    require(inventory_fn() == set(CLASSES), 'BINDER_CLASSPATH_REFUSED')
    for key, path in PIN_PATHS.items():
        value = manifest['pins'][key]
        require(_pin_schema(value, path) and pin_fn(path) == value, 'BINDER_INPUT_DRIFT')
        require(key not in FIXED_SHA or value['sha256'] == FIXED_SHA[key], 'BINDER_INPUT_DRIFT')
    require(inventory_fn() == set(CLASSES) and pin_fn(MANIFEST) == expected_manifest_pin, 'BINDER_INPUT_DRIFT')
    return manifest['pins']


def invocation(expected_manifest_pin, **kwargs):
    verify_inputs(expected_manifest_pin, **kwargs)
    classpath = os.pathsep.join([str(BINDER / 'classes'), *(str(REPOSITORY / item[0]) for item in JARS.values())])
    return [str(JAVA_HOME / 'bin/java'), '-Xms16m', '-Xmx96m', '-XX:MaxMetaspaceSize=96m',
            '-XX:+DisableAttachMechanism', '-Djava.awt.headless=true', '-Dfile.encoding=UTF-8',
            '-cp', classpath, CLASS_NAME]


def validate_output(stdout, stderr, exit_code):
    try:
        require(type(stdout) is bytes and 0 < len(stdout) <= 4096 and stderr == b''
                and type(exit_code) is int and exit_code == 0, 'BINDER_RESULT_REFUSED')
        def unique(pairs):
            result = {}
            for key, value in pairs:
                require(key not in result, 'BINDER_RESULT_REFUSED'); result[key] = value
            return result
        value = json.loads(stdout, object_pairs_hook=unique)
        require(type(value) is dict and set(value) == OUTPUT_KEYS
                and type(value['schemaVersion']) is int and value['schemaVersion'] == 1
                and value['diagnosticRunId'] == RUN_ID and value['status'] == 'VERIFIED'
                and value['code'] == 'OK' and type(value['keyCount']) is int and value['keyCount'] == 17
                and all(value[key] is True for key in ('bound', 'originalConstructorCompleted', 'profileGuardCompleted', 'strictEmptyProfiles'))
                and value['applicationContextStarted'] is False
                and all(type(value[key]) is int and value[key] == 0 for key in ('databaseConnections', 'networkConnections')),
                'BINDER_RESULT_REFUSED')
        return value
    except Exception:
        pass
    raise ValueError('BINDER_RESULT_REFUSED') from None

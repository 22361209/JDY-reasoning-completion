"""Single Surefire fork gate. Never prints argv, environment or exceptions."""
import hashlib
import json
import os
from pathlib import Path
import stat
import sys
import time

ATTEMPT = '5cdf3c96cf4f442baae7d9f24db64467'
WORK = Path('/private/tmp/a119-resume.' + ATTEMPT)
JAVA_HOME = Path('/opt/homebrew/Cellar/openjdk@21/21.0.11/libexec/openjdk.jdk/Contents/Home')
JAVA = JAVA_HOME / 'bin/java'
JAVA_SHA = '04005388bac0c272ea914210ca519ce94b2f873ea3962b9874a6859f74d7f279'
RELEASE_SHA = '7befd86565133fbebfa54138e55ec5b03bb59649ea5dda35d9f9b95265226756'


def require(value):
    if not value:
        raise ValueError('FORK_GATE_REFUSED')


def validate_args(args, expected_tmp):
    require(args and not any(arg.startswith('@') for arg in args))
    boundary = next((i for i, arg in enumerate(args) if arg in ('-jar', '-cp', '-classpath')), None)
    require(boundary is not None)
    positions = [i for i, arg in enumerate(args) if arg.startswith('-Djava.io.tmpdir')]
    require(len(positions) == 1 and positions[0] < boundary
            and args[positions[0]] == '-Djava.io.tmpdir=' + str(expected_tmp))
    # These may install code before main or source hidden VM flags.
    require(not any(arg.startswith(('-javaagent:', '-agentlib:', '-agentpath:', '-XX:Flags=')) for arg in args))
    return True


def main():
    os.umask(0o077)
    try:
        phase = os.environ.get('A119_RESUME_PHASE')
        require(phase in ('MINIMAL', 'FULL'))
        require(Path(__file__).resolve() == WORK / 'jdk/bin/java')
        tmp = WORK / 'tmp' / phase.lower()
        require(tmp.resolve() == tmp and stat.S_IMODE(tmp.stat().st_mode) == 0o700
                and tmp.stat().st_uid == os.getuid())
        require(os.environ.get('A119_RESUME_ATTEMPT') == ATTEMPT)
        manifest_sha = os.environ.get('A119_RESUME_MANIFEST_SHA', '')
        require(len(manifest_sha) == 64 and all(x in '0123456789abcdef' for x in manifest_sha))
        validate_args(sys.argv[1:], tmp)
        require(hashlib.sha256(JAVA.read_bytes()).hexdigest() == JAVA_SHA)
        require(hashlib.sha256((WORK / 'jdk/release').read_bytes()).hexdigest() == RELEASE_SHA)
        marker = WORK / 'phases' / phase / 'fork.json'
        fd = os.open(marker, os.O_CREAT | os.O_EXCL | os.O_WRONLY | os.O_NOFOLLOW, 0o600)
        with os.fdopen(fd, 'w') as stream:
            json.dump({'attemptId': ATTEMPT, 'phase': phase, 'status': 'BEFORE_EXEC',
                'pid': os.getpid(), 'pgid': os.getpgrp(), 'startedNs': time.time_ns(),
                'manifestSha256': manifest_sha, 'expectedTmpdir': str(tmp),
                'tmpArgumentExact': True, 'realJavaSha256': JAVA_SHA, 'rawArgvExported': False}, stream)
            stream.write('\n'); stream.flush(); os.fsync(stream.fileno())
        directory = os.open(marker.parent, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(directory)
        finally:
            os.close(directory)
        env = dict(os.environ, JAVA_HOME=str(JAVA_HOME), TMPDIR=str(tmp))
        for key in ('JAVA_TOOL_OPTIONS', '_JAVA_OPTIONS', 'JDK_JAVA_OPTIONS'):
            env.pop(key, None)
        os.execve(JAVA, [str(JAVA), *sys.argv[1:]], env)
    except BaseException:
        # The caller's private stderr may contain only this fixed code.
        os.write(2, b'A119_FORK_GATE_REFUSED\n')
        return 97


if __name__ == '__main__':
    sys.exit(main())

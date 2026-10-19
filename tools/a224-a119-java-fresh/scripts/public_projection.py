"""Project only the pinned A119 methods after stable, private strict validation."""

import hashlib
import json
import os
from pathlib import Path
import re
import stat
import time

import surefire_reports


ORIGINAL_MANIFEST_SHA256 = "3ad36c0c7242c6afd26925d0c7142e086995b8d919df5c0e9ab6e15d8a85f029"
MAX_REPORT_BYTES = 8 * 1024 * 1024
MAX_MANIFEST_BYTES = 64 * 1024
COUNTS = {"suites": 8, "tests": 34, "failures": 0, "errors": 0, "skipped": 0}


class _Refused(Exception):
    pass


def _require(condition, code):
    if not condition:
        raise _Refused(code)


def _identity(info):
    return tuple(getattr(info, name) for name in (
        "st_dev", "st_ino", "st_uid", "st_gid", "st_mode", "st_nlink",
        "st_size", "st_mtime_ns", "st_ctime_ns"))


def _canonical(value):
    raw = os.fspath(value)
    _require(isinstance(raw, str), "A119_PROJECTION_PATH_REFUSED")
    path = Path(raw)
    _require(path.is_absolute() and str(path.resolve(strict=True)) == raw,
             "A119_PROJECTION_PATH_REFUSED")
    _require(all(not stat.S_ISLNK(os.lstat(part).st_mode)
                 for part in (path, *path.parents)), "A119_PROJECTION_PATH_REFUSED")
    return path


def _directory_identity(directory):
    _canonical(directory)
    before = os.lstat(directory)
    _require(stat.S_ISDIR(before.st_mode) and before.st_uid == os.getuid()
             and stat.S_IMODE(before.st_mode) == 0o700,
             "A119_REPORT_DIRECTORY_NOT_PRIVATE")
    fd = os.open(directory, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        _require(_identity(before) == _identity(os.fstat(fd)),
                 "A119_REPORT_DIRECTORY_CHANGED")
    finally:
        os.close(fd)
    _require(_identity(before) == _identity(os.lstat(directory)),
             "A119_REPORT_DIRECTORY_CHANGED")
    return _identity(before)


def _read_stable(path, *, private, maximum, started_ns=None):
    _canonical(path)
    before = os.lstat(path)

    def allowed(info):
        mode = stat.S_IMODE(info.st_mode)
        return (stat.S_ISREG(info.st_mode) and info.st_uid == os.getuid()
                and info.st_nlink == 1 and 0 < info.st_size <= maximum
                and (mode == 0o600 if private else mode & 0o022 == 0)
                and (started_ns is None or info.st_mtime_ns >= started_ns))

    _require(allowed(before), "A119_PRIVATE_REPORT_REFUSED" if private
             else "A119_ORIGINAL_MANIFEST_REFUSED")
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    try:
        with os.fdopen(fd, "rb") as handle:
            fd = None
            opened = os.fstat(handle.fileno())
            _require(allowed(opened) and _identity(before) == _identity(opened),
                     "A119_PROJECTION_FILE_CHANGED")
            data = handle.read(maximum + 1)
            _require(len(data) == before.st_size and len(data) <= maximum
                     and _identity(before) == _identity(os.fstat(handle.fileno())),
                     "A119_PROJECTION_FILE_CHANGED")
    finally:
        if fd is not None:
            os.close(fd)
    _require(_identity(before) == _identity(os.lstat(path)),
             "A119_PROJECTION_FILE_CHANGED")
    _canonical(path)
    pin = {"path": str(path), "sha256": hashlib.sha256(data).hexdigest(), "bytes": len(data)}
    return data, _identity(before), pin


def _manifest(path):
    data, identity, pin = _read_stable(path, private=False, maximum=MAX_MANIFEST_BYTES)
    _require(pin["sha256"] == ORIGINAL_MANIFEST_SHA256, "A119_ORIGINAL_MANIFEST_PIN_CHANGED")
    # No caller-supplied names are parsed or projected before this source pin passes.
    methods = json.loads(data)["methods"]
    _require(isinstance(methods, dict) and set(methods) == set(surefire_reports.EXPECTED),
             "A119_ORIGINAL_METHOD_MANIFEST_REQUIRED")
    for name, count in surefire_reports.EXPECTED.items():
        rows = methods[name]
        _require(isinstance(rows, list) and len(rows) == count and len(set(rows)) == count
                 and all(isinstance(row, str) and re.fullmatch(r"[A-Za-z_$][A-Za-z0-9_$]*", row)
                         for row in rows), "A119_ORIGINAL_METHOD_MANIFEST_REQUIRED")
    return methods, identity, pin


def _report_snapshot(directory, started_ns):
    before = _directory_identity(directory)
    names = {"TEST-" + name + ".xml" for name in surefire_reports.EXPECTED}
    found = {name for name in os.listdir(directory)
             if name.startswith("TEST-") or name.lower().endswith(".xml")}
    _require(found == names, "A119_EXACT_EIGHT_REPORTS_REQUIRED")
    result = []
    for name in sorted(names):
        _, identity, pin = _read_stable(directory / name, private=True,
                                       maximum=MAX_REPORT_BYTES, started_ns=started_ns)
        result.append((identity, pin))
    _require(before == _directory_identity(directory), "A119_REPORT_DIRECTORY_CHANGED")
    return before, result


def _project(reports, started_ns, original_manifest_path, run_id, proposal_sha256):
    _require(type(run_id) is str and re.fullmatch(r"[a-f0-9]{32}", run_id)
             and type(proposal_sha256) is str and re.fullmatch(r"[a-f0-9]{64}", proposal_sha256)
             and type(started_ns) is int and 0 < started_ns <= time.time_ns(),
             "A119_PROJECTION_BINDING_REFUSED")
    directory = _canonical(reports)
    manifest_path = _canonical(original_manifest_path)
    methods, manifest_identity, manifest_pin = _manifest(manifest_path)
    before = _report_snapshot(directory, started_ns)
    # The unchanged validator remains the only business oracle. Its exceptions may
    # contain XML values (for example an invalid integer) and must stay private.
    counts = surefire_reports.validate(directory, started_ns, methods)
    _require(type(counts) is dict and counts == COUNTS, "A119_STRICT_RESULT_REFUSED")
    after = _report_snapshot(directory, started_ns)
    _, final_manifest_identity, final_manifest_pin = _manifest(manifest_path)
    _require(before == after and manifest_identity == final_manifest_identity
             and manifest_pin == final_manifest_pin, "A119_PROJECTION_INPUT_CHANGED")
    return {
        "runId": run_id,
        "proposalSha256": proposal_sha256,
        "counts": dict(COUNTS),
        "cases": [{"className": name, "methodName": method, "status": "passed"}
                  for name in surefire_reports.EXPECTED for method in methods[name]],
        "sourceManifest": dict(manifest_pin),
        "privateReports": [dict(pin) for _, pin in after[1]],
    }


def validated_projection(reports, started_ns, original_manifest_path, run_id, proposal_sha256):
    """Return a fixed public PASS projection, or a fixed error without private text.

    The caller must first prove Maven/fork termination and closed output streams.
    This function never writes reports, logs XML, or weakens the original validator.
    """
    try:
        return _project(reports, started_ns, original_manifest_path, run_id, proposal_sha256)
    except _Refused as error:
        code = error.args[0]
    except Exception:
        code = "A119_PRIVATE_REPORT_VALIDATION_FAILED"
    # Raise outside the except block so even __context__ carries no raw exception.
    raise ValueError(code) from None

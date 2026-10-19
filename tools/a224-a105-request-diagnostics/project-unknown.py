"""Fixed A105 unknown-only metadata projection; no writes, network or replay.

Import is inert. CLI accepts no arguments or environment overrides. Root's
reviewed launcher owns one-shot admission, private capture and public output.
"""
import json
import os
import pathlib
import re
import signal
import stat
import sys
import time

RUN_ID = "1faf049c385b40108a643647e7a562a1"
PRIVATE_DIRECTORY = "/private/tmp/a224-a105-" + RUN_ID + "/private"
EXPECTED_UID = 501
MAX_ENTRIES = 512
MAX_UNKNOWNS = 16
MAX_OPENED = 4
MAX_BYTES = 4096
MAX_OUTPUT_BYTES = 8192
DEADLINE_SECONDS = 30
ENUM_SOURCE_SHA256 = "8944cd6bdad42d6c8d009b19d9797ca607fa6163b40089f1a394e220752a3d98"
ALLOWED_CODES = frozenset(['A105_ADMISSION_REQUIRED', 'A105_AGGREGATE_FINAL_SNAPSHOT', 'A105_AGGREGATE_SNAPSHOT_CHAIN', 'A105_API_JSON_BODY', 'A105_AR_SOURCE', 'A105_AUTH_ACTOR_ONLY', 'A105_BALANCE_MISSING', 'A105_BALANCE_MONOTONIC_VERSION', 'A105_BALANCE_STABLE_FIELDS', 'A105_BALANCE_UPDATED_AT', 'A105_BROWSER_BODY_INCOMPLETE', 'A105_BROWSER_JSON_BODY', 'A105_BROWSER_ORIGIN', 'A105_BROWSER_REQUEST_FAILED', 'A105_CANONICAL_ARRAY', 'A105_COMMIT_RECEIPT', 'A105_COMPLETE_BODY_REQUIRED', 'A105_COMPLETE_REQUEST_EVIDENCE_REQUIRED', 'A105_DATABASE_PROOF_DRIFT', 'A105_DISPATCH_REFUSED', 'A105_DOCUMENT_CREATOR', 'A105_DOCUMENT_LINES', 'A105_DRAIN_SCOPE', 'A105_DRIVER_ONCE', 'A105_EXACT_ONCE_SQL', 'A105_FENCE_ALREADY_CLOSED', 'A105_FENCE_RECEIPT', 'A105_FIXTURE_BASELINE_BINDING', 'A105_FIXTURE_RECEIPT_REQUIRED', 'A105_FOREIGN_LOCK', 'A105_FREEZE_RECEIPTS', 'A105_FROZEN', 'A105_FULL105_REQUIRED', 'A105_LEAF_RECEIPT_MAPPING', 'A105_LOGIN_PUBLIC_SESSION_SCOPE', 'A105_LOGIN_RECEIPT', 'A105_LOG_ACTOR', 'A105_METADATA_DRIFT', 'A105_METADATA_RAW_REQUIRED', 'A105_METHOD_GETTER_REFUSED', 'A105_NATIVE_8080_FENCE_SCOPE', 'A105_NATIVE_FENCE_HTTP_RECEIPT', 'A105_NATIVE_FENCE_NOT_CLOSED', 'A105_NATIVE_RUNTIME_REQUIRED', 'A105_NONEXPIRED_FOREIGN_LOCK', 'A105_NO_REAL_RECEIPT', 'A105_NUMBER_SCOPE', 'A105_OBSERVER_SCOPE_DRIFT', 'A105_OPAQUE_GETTER_REFUSED', 'A105_OPAQUE_ORIGIN', 'A105_OPAQUE_SENSITIVE_API_REFUSED', 'A105_OPTIONS_GETTER_REFUSED', 'A105_ORIGINAL_HEADER_CHANGED', 'A105_ORIGINAL_LEAF_EXPORT', 'A105_ORIGINAL_LINE_CHANGED', 'A105_OTHER_POST_BALANCE', 'A105_OUTCOME_RETAIN', 'A105_OUT_TYPE', 'A105_OVERLAPPING_REQUEST_UNKNOWN', 'A105_OWNER_EXECUTORS_REQUIRED', 'A105_OWNER_SCOPE_REQUIRED', 'A105_PENDING_REQUESTS', 'A105_PG_DECIMAL_REQUIRED', 'A105_PG_RAW_REQUIRED', 'A105_POSTING_LINE', 'A105_POST_BALANCE', 'A105_POST_LOCKS', 'A105_POST_TABLE_MISMATCH', 'A105_POST_VERIFY_PLAN', 'A105_PRIVATE_0700', 'A105_PRIVATE_CANONICAL', 'A105_PRIVATE_KIND', 'A105_PUBLIC_BODY_REFUSED', 'A105_RAW_OBJECT_ARRAY', 'A105_RECEIPT_INTENT_MISMATCH', 'A105_RECEIPT_REQUIRED', 'A105_RECEIPT_SCOPE', 'A105_REQUEST_FOREIGN_LOG', 'A105_REQUEST_FOREIGN_SESSION', 'A105_REQUEST_FOREIGN_USER', 'A105_REQUEST_NUMBER_DELTA', 'A105_REQUEST_UNKNOWN', 'A105_REQUEST_UNKNOWN_STICKY', 'A105_RESERVE_TYPE', 'A105_SCRIPT', 'A105_SEED_IN', 'A105_SEED_RECEIPT', 'A105_SESSION_ACTOR_ONLY', 'A105_SINGLE_BALANCE', 'A105_SQL_ALREADY_ATTEMPTED', 'A105_SQL_RAW_RECEIPT', 'A105_TABLE_NAME', 'A105_TRANSPORT_INCOMPLETE', 'A105_TXN_DOCUMENT_RECEIPT', 'A105_TXN_SCOPE', 'A105_UNADMITTED_MUTATION', 'A105_UNCONSUMED_NONCLEANUP_REQUEST', 'A105_UNEXPECTED_DOCUMENT_CREATE', 'A105_UNOWNED_DELETE', 'ERR_ASSERTION', 'UNCLASSIFIED_CODE'])
FAILURE_CODES = frozenset([
    "INPUT_SCOPE_REFUSED", "INPUT_PERMISSION_REFUSED", "INPUT_IDENTITY_CHANGED",
    "INPUT_LIMIT_EXCEEDED", "INPUT_SCHEMA_REFUSED", "DUPLICATE_METADATA_KEY",
    "PROJECTION_INTERRUPTED", "PROJECTION_UNCLASSIFIED_FAILURE",
    "OUTPUT_SCHEMA_REFUSED", "CLI_ARGUMENT_REFUSED",
])
NAME = re.compile(r"[0-9]{6}-request-unknown\.json", re.ASCII)
RECEIPT = re.compile(re.escape(RUN_ID) + r":a105:(?:0|[1-9][0-9]{0,5})", re.ASCII)
IDENTITY_FIELDS = (
    "st_dev", "st_ino", "st_uid", "st_gid", "st_mode", "st_nlink",
    "st_size", "st_mtime_ns", "st_ctime_ns",
)
OUTPUT_KEYS = frozenset([
    "schemaVersion", "task", "runId", "status", "code", "unknownFileCount",
    "unknownsOmittedByOutputBound", "unknowns", "earliestPersistedUnknownOrdinal",
    "rootCauseProven", "firstActualUnknownProven", "journalOrderOnly",
    "stableInputsVerified", "publicLogoutCausallyLinked", "cleanupAuthorized",
    "retryAuthorized", "oldEvidencePreserved",
])


class _Refused(Exception):
    def __init__(self, code):
        # Never attach input text or another exception to a public diagnostic.
        self.safe_code = code if code in FAILURE_CODES else "PROJECTION_UNCLASSIFIED_FAILURE"
        super().__init__()


def _need(value, code):
    if not value:
        raise _Refused(code)


def _identity(info):
    return tuple(getattr(info, key) for key in IDENTITY_FIELDS)


def _canonical_directory(path):
    p = pathlib.Path(path)
    _need(p.is_absolute() and str(p) == path and os.path.realpath(path) == path,
          "INPUT_SCOPE_REFUSED")
    for parent in [p, *p.parents]:
        info = os.lstat(parent)
        _need(stat.S_ISDIR(info.st_mode) and not stat.S_ISLNK(info.st_mode),
              "INPUT_SCOPE_REFUSED")
    info = os.lstat(p)
    _need(info.st_uid == EXPECTED_UID and stat.S_IMODE(info.st_mode) == 0o700,
          "INPUT_PERMISSION_REFUSED")
    return _identity(info)


def _open_directory(path):
    before = _canonical_directory(path)
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        _need(_identity(os.fstat(fd)) == before == _canonical_directory(path),
              "INPUT_IDENTITY_CHANGED")
        return fd, before
    except BaseException:
        os.close(fd)
        raise


def _verify_directory(path, fd, identity):
    _need(_identity(os.fstat(fd)) == identity == _canonical_directory(path),
          "INPUT_IDENTITY_CHANGED")


class NativeFS:
    """All production directory access is to one compile-time path."""
    def open_directory(self):
        return _open_directory(PRIVATE_DIRECTORY)

    def verify_directory(self, fd, identity):
        _verify_directory(PRIVATE_DIRECTORY, fd, identity)

    def names(self, fd):
        # DirEntry.name alone does not stat/open nonmatching children.
        with os.scandir(fd) as entries:
            for entry in entries:
                yield entry.name

    def stat_at(self, directory_fd, name):
        return os.stat(name, dir_fd=directory_fd, follow_symlinks=False)

    def open_at(self, directory_fd, name):
        return os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK,
                       dir_fd=directory_fd)

    def fstat(self, fd):
        return os.fstat(fd)

    def read(self, fd, limit):
        return os.read(fd, limit)

    def close(self, fd):
        os.close(fd)


class Control:
    def __init__(self, clock=time.monotonic):
        self.clock = clock
        self.deadline = clock() + DEADLINE_SECONDS
        self.cancelled = False

    def cancel(self, *_):
        self.cancelled = True

    def check(self):
        _need(not self.cancelled and self.clock() < self.deadline,
              "PROJECTION_INTERRUPTED")


def _listing(fs, fd, control):
    names = []
    control.check()
    iterator = iter(fs.names(fd))
    try:
        for name in iterator:
            control.check()
            _need(type(name) is str and len(names) < MAX_ENTRIES,
                  "INPUT_LIMIT_EXCEEDED")
            names.append(name)
    finally:
        close = getattr(iterator, "close", None)
        if close is not None:
            close()
    _need(len(names) == len(set(names)), "INPUT_IDENTITY_CHANGED")
    return tuple(sorted(names))


def _regular(info):
    _need(stat.S_ISREG(info.st_mode) and info.st_uid == EXPECTED_UID
          and stat.S_IMODE(info.st_mode) == 0o600 and info.st_nlink == 1,
          "INPUT_PERMISSION_REFUSED")
    _need(0 < info.st_size <= MAX_BYTES, "INPUT_LIMIT_EXCEEDED")


def _read_record(fs, directory_fd, name, control):
    _need(NAME.fullmatch(name) is not None, "INPUT_SCOPE_REFUSED")
    control.check()
    before = fs.stat_at(directory_fd, name)
    _regular(before)
    control.check()
    fd = fs.open_at(directory_fd, name)
    try:
        opened = fs.fstat(fd)
        _regular(opened)
        _need(_identity(before) == _identity(opened), "INPUT_IDENTITY_CHANGED")
        chunks, length = [], 0
        # Do not read an extra byte to probe EOF: the stable before/after size
        # and identity checks establish the complete bounded record instead.
        while length < before.st_size:
            control.check()
            remaining = before.st_size - length
            piece = fs.read(fd, remaining)
            control.check()
            _need(type(piece) is bytes, "INPUT_SCHEMA_REFUSED")
            _need(len(piece) <= remaining, "INPUT_LIMIT_EXCEEDED")
            if not piece:
                break
            length += len(piece)
            _need(length <= MAX_BYTES, "INPUT_LIMIT_EXCEEDED")
            chunks.append(piece)
        _need(length == before.st_size, "INPUT_IDENTITY_CHANGED")
        _need(_identity(fs.fstat(fd)) == _identity(before), "INPUT_IDENTITY_CHANGED")
        data = b"".join(chunks)
    finally:
        fs.close(fd)
    control.check()
    _need(_identity(fs.stat_at(directory_fd, name)) == _identity(before),
          "INPUT_IDENTITY_CHANGED")
    return data, _identity(before)


def _unique(pairs):
    result = {}
    for key, value in pairs:
        _need(key not in result, "DUPLICATE_METADATA_KEY")
        result[key] = value
    return result


def _bad_constant(_):
    raise _Refused("INPUT_SCHEMA_REFUSED")


def _decode_record(data, ordinal):
    try:
        record = json.loads(data.decode("utf-8"), object_pairs_hook=_unique,
                            parse_constant=_bad_constant)
    except _Refused:
        raise
    except (UnicodeError, ValueError, RecursionError):
        raise _Refused("INPUT_SCHEMA_REFUSED") from None
    _need(type(record) is dict and set(record) == {"receiptId", "code"},
          "INPUT_SCHEMA_REFUSED")
    receipt = record["receiptId"]
    _need(receipt is None or type(receipt) is str and RECEIPT.fullmatch(receipt)
          is not None, "INPUT_SCHEMA_REFUSED")
    candidate = record["code"]
    # No regex/prefix passthrough, arbitrary object clone or exception property read.
    code = candidate if type(candidate) is str and candidate in ALLOWED_CODES else "UNCLASSIFIED_CODE"
    return {"ordinal": ordinal, "receiptId": receipt, "code": code}


def _envelope(status, code, count=0, unknowns=()):
    rows = [dict(row) for row in unknowns]
    return {
        "schemaVersion": 1, "task": "A105_REQUEST_FAILURE_DIAGNOSTIC",
        "runId": RUN_ID, "status": status, "code": code,
        "unknownFileCount": count,
        "unknownsOmittedByOutputBound": max(0, count - len(rows)),
        "unknowns": rows,
        "earliestPersistedUnknownOrdinal": rows[0]["ordinal"] if rows else None,
        "rootCauseProven": False, "firstActualUnknownProven": False,
        "journalOrderOnly": True, "stableInputsVerified": status != "REFUSED",
        "publicLogoutCausallyLinked": False, "cleanupAuthorized": False,
        "retryAuthorized": False, "oldEvidencePreserved": True,
    }


def validate_public_projection(value):
    """Exact finite schema also made available to the independent launcher review."""
    _need(type(value) is dict and set(value) == OUTPUT_KEYS, "OUTPUT_SCHEMA_REFUSED")
    _need(type(value["schemaVersion"]) is int and value["schemaVersion"] == 1
          and value["task"] == "A105_REQUEST_FAILURE_DIAGNOSTIC"
          and value["runId"] == RUN_ID, "OUTPUT_SCHEMA_REFUSED")
    for key in ["rootCauseProven", "firstActualUnknownProven", "publicLogoutCausallyLinked",
                "cleanupAuthorized", "retryAuthorized"]:
        _need(value[key] is False, "OUTPUT_SCHEMA_REFUSED")
    _need(value["journalOrderOnly"] is True and value["oldEvidencePreserved"] is True,
          "OUTPUT_SCHEMA_REFUSED")
    status, code = value["status"], value["code"]
    _need(status in ["PROJECTED_METADATA_ONLY", "NO_DURABLE_UNKNOWN", "REFUSED"],
          "OUTPUT_SCHEMA_REFUSED")
    count, rows = value["unknownFileCount"], value["unknowns"]
    _need(type(count) is int and 0 <= count <= MAX_UNKNOWNS
          and type(rows) is list and len(rows) <= MAX_OPENED, "OUTPUT_SCHEMA_REFUSED")
    previous = -1
    for row in rows:
        _need(type(row) is dict and set(row) == {"ordinal", "receiptId", "code"},
              "OUTPUT_SCHEMA_REFUSED")
        ordinal = row["ordinal"]
        _need(type(ordinal) is int and previous < ordinal <= 999999,
              "OUTPUT_SCHEMA_REFUSED")
        previous = ordinal
        receipt = row["receiptId"]
        _need(receipt is None or type(receipt) is str and RECEIPT.fullmatch(receipt)
              is not None, "OUTPUT_SCHEMA_REFUSED")
        _need(type(row["code"]) is str and row["code"] in ALLOWED_CODES,
              "OUTPUT_SCHEMA_REFUSED")
    omitted = value["unknownsOmittedByOutputBound"]
    _need(type(omitted) is int and omitted == max(0, count - len(rows)),
          "OUTPUT_SCHEMA_REFUSED")
    first = value["earliestPersistedUnknownOrdinal"]
    _need(first == (rows[0]["ordinal"] if rows else None)
          and (first is None or type(first) is int), "OUTPUT_SCHEMA_REFUSED")
    if status == "REFUSED":
        _need(code in FAILURE_CODES and count == 0 and not rows
              and value["stableInputsVerified"] is False, "OUTPUT_SCHEMA_REFUSED")
    elif status == "NO_DURABLE_UNKNOWN":
        _need(code == "NO_DURABLE_UNKNOWN" and count == 0 and not rows
              and value["stableInputsVerified"] is True, "OUTPUT_SCHEMA_REFUSED")
    else:
        _need(code == "NONE" and count > 0 and len(rows) == min(count, MAX_OPENED)
              and value["stableInputsVerified"] is True, "OUTPUT_SCHEMA_REFUSED")
    _need(len(json.dumps(value, separators=(",", ":")).encode()) <= MAX_OUTPUT_BYTES,
          "OUTPUT_SCHEMA_REFUSED")
    return value


def project_unknown(*, fs=None, control=None):
    """Synthetic tests may inject adapters; the real entry never accepts paths."""
    fs = NativeFS() if fs is None else fs
    control = Control() if control is None else control
    try:
        control.check()
        fd, directory_identity = fs.open_directory()
        try:
            control.check()
            names = _listing(fs, fd, control)
            selected = sorted(name for name in names if NAME.fullmatch(name))
            _need(len(selected) <= MAX_UNKNOWNS, "INPUT_LIMIT_EXCEEDED")
            rows, identities = [], []
            for name in selected[:MAX_OPENED]:
                control.check()
                fs.verify_directory(fd, directory_identity)
                data, identity = _read_record(fs, fd, name, control)
                rows.append(_decode_record(data, int(name[:6])))
                identities.append((name, identity))
                del data
            control.check()
            _need(_listing(fs, fd, control) == names, "INPUT_IDENTITY_CHANGED")
            for name, identity in identities:
                control.check()
                _need(_identity(fs.stat_at(fd, name)) == identity,
                      "INPUT_IDENTITY_CHANGED")
            fs.verify_directory(fd, directory_identity)
            control.check()
        finally:
            fs.close(fd)
        control.check()
        status = "PROJECTED_METADATA_ONLY" if selected else "NO_DURABLE_UNKNOWN"
        return validate_public_projection(_envelope(status, "NONE" if selected else status,
                                                    len(selected), rows))
    except BaseException as error:
        code = error.safe_code if type(error) is _Refused else "PROJECTION_UNCLASSIFIED_FAILURE"
        return _envelope("REFUSED", code)


def main(argv=None):
    argv = sys.argv if argv is None else argv
    if len(argv) != 1:
        result = _envelope("REFUSED", "CLI_ARGUMENT_REFUSED")
    else:
        control = Control()
        previous = {}
        try:
            for signum in [signal.SIGHUP, signal.SIGINT, signal.SIGTERM]:
                previous[signum] = signal.signal(signum, control.cancel)
            result = project_unknown(control=control)
            control.check()
        except BaseException:
            result = _envelope("REFUSED", "PROJECTION_INTERRUPTED")
        finally:
            for signum, handler in previous.items():
                signal.signal(signum, handler)
    try:
        validate_public_projection(result)
        sys.stdout.write(json.dumps(result, separators=(",", ":")) + "\n")
        sys.stdout.flush()
    except BaseException:
        # The launcher treats absent/incomplete stdout as a failed projection.
        return 1
    return 1 if result["status"] == "REFUSED" else 0


if __name__ == "__main__":
    # The entry never permits an interpreter traceback to expose exception text.
    # Missing/incomplete output is rejected by the independent root launcher.
    try:
        exit_code = main()
    except BaseException:
        exit_code = 1
    raise SystemExit(exit_code)

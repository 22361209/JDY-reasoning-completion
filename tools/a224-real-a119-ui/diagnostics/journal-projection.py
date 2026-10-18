#!/usr/bin/env python3
"""Read one frozen journal; emit a finite, non-secret diagnostic projection.

This does not inspect Docker, inspect another private file, mutate any file,
authorize cleanup/retry, or reinterpret the failed run as accepted.
"""
import hashlib
import json
import os
import re
import stat
import sys

RUN_ID = "02a626b321de4470bc8be14029a14be3"
JOURNAL_DIRECTORY = "/private/tmp/a224-a119_ui-" + RUN_ID + "/journal"
FILENAMES = tuple(f"{n:08d}.json" for n in range(30))
MAX_FILE_BYTES = 1024 * 1024
OTHER = "OTHER_UNPROJECTED"
MISSING = "NOT_RECORDED"
HEX_ID = re.compile(r"[a-f0-9]{64}\Z")
UTC_TIME = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]{1,9})?Z\Z")
KINDS = frozenset({
    "pending-backend-container", "backend-container-unknown",
    "backend-verification-failure", "backend-create-receipt", "backend-created",
    "backend-started", "backend-paused", "backend-resumed", "backend-removed",
    "helpercontainercloseReceipt", "ASSEMBLY_SUBSTRATE_READY",
    "A119_SUBSTRATE_RETAINED",
})
ERROR_CODES = frozenset({
    "ERR_ASSERTION", "DAEMON_CHANGED", "DOCKER_OUTCOME_UNKNOWN",
    "NETWORK_CHANGED", "NETWORK_UNKNOWN", "CREATE_RESPONSE_ID_INVALID",
    "ALLOCATION_IDENTITY_UNKNOWN", "CONTAINER_START_UNKNOWN",
    "BACKEND_STICKY_UNKNOWN", "BACKEND_CONTAINER_OUTCOME_UNKNOWN",
    "BACKEND_ALLOCATION_CHANGED", "BACKEND_START_UNKNOWN", "PHASE_ID_REUSED",
    "BACKEND_IDENTITY_CHANGED", "BACKEND_TERMINAL_UNKNOWN", "PENDING_BACKEND",
    "PHASE_BUSY", "PHASE_CONFIG_REQUIRED", "PHASE_CONFIG_PIN_CHANGED",
    "BACKEND_INPUT_UNPINNED", "BACKEND_TMP_SCOPE", "JRE_IMAGE_REQUIRED",
    "INPUT_REALPATH_CHANGED", "INPUT_TYPE_CHANGED", "INPUT_SHA_CHANGED",
    "CONTROL_DIRECTORY_CHANGED", "CONTROL_SYMLINK", "CONTROL_FILE_TYPE",
    "CONTROL_FILE_SET_CHANGED", "CONTROL_CLASS_SCOPE", "CONTROL_CLASS_MODE",
    "FENCE_CONTROL_REQUIRED", "ASSEMBLY_SUBSTRATE_TIMEOUT",
    "ASSEMBLY_SUBSTRATE_CANCELLED", "ASSEMBLY_SUBSTRATE_IDENTITY_OR_PROBE_UNKNOWN",
    "ASSEMBLY_READY_DAEMON_CHANGED", "ASSEMBLY_READY_CONTAINER_CHANGED",
    "ASSEMBLY_READY_OWNER_REQUIRED", "ASSEMBLY_READY_PROBE_NOT_CLOSED",
    "ASSEMBLY_READY_UNEXPECTED_PROBE_FAILURE", "ASSEMBLY_READY_PROBE_STDERR",
    "ASSEMBLY_PG_CONTROL_FAILED", "ASSEMBLY_PG_SYSTEM_ID_MISMATCH",
    "ASSEMBLY_PG_DATABASE_BINDING", "ASSEMBLY_PG_DATABASE_REPLACED",
})
REFUSAL_CODES = frozenset({
    "ARGUMENTS_REFUSED", "PATH_REFUSED", "DIRECTORY_REFUSED", "FILE_SET_REFUSED",
    "FILE_IDENTITY_REFUSED", "FILE_SIZE_REFUSED", "FILE_CHANGED",
    "DIRECTORY_CHANGED", "JSON_REFUSED", "READ_REFUSED",
})


class ProjectionRefused(Exception):
    def __init__(self, code):
        self.code = code if code in REFUSAL_CODES else "READ_REFUSED"
        super().__init__(self.code)


def require(condition, code):
    if not condition:
        raise ProjectionRefused(code)


def identity(s):
    return (s.st_dev, s.st_ino, s.st_mode, s.st_uid, s.st_nlink,
            s.st_size, s.st_mtime_ns, s.st_ctime_ns)


def open_directory(directory):
    """Walk directory FDs so symlinks at any level cannot redirect a read."""
    require(directory == JOURNAL_DIRECTORY and os.path.isabs(directory)
            and os.path.normpath(directory) == directory, "PATH_REFUSED")
    flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC
    fd = os.open("/", flags)
    try:
        parts = directory.split("/")[1:]
        for index, part in enumerate(parts):
            child = os.open(part, flags, dir_fd=fd)
            os.close(fd)
            fd = child
            s = os.fstat(fd)
            require(stat.S_ISDIR(s.st_mode), "DIRECTORY_REFUSED")
            if index >= len(parts) - 2:
                require(s.st_uid == os.getuid() and stat.S_IMODE(s.st_mode) == 0o700,
                        "DIRECTORY_REFUSED")
        return fd
    except BaseException:
        os.close(fd)
        raise


def file_identity(s):
    require(stat.S_ISREG(s.st_mode) and s.st_uid == os.getuid()
            and s.st_nlink == 1 and stat.S_IMODE(s.st_mode) == 0o600,
            "FILE_IDENTITY_REFUSED")
    require(0 < s.st_size <= MAX_FILE_BYTES, "FILE_SIZE_REFUSED")


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result, "JSON_REFUSED")
        result[key] = value
    return result


def reject_constant(_value):
    raise ProjectionRefused("JSON_REFUSED")


def enum(value, allowed):
    return value if type(value) is str and value in allowed else OTHER


def boolean(row, key):
    if key not in row:
        return MISSING
    return row[key] if type(row[key]) is bool else OTHER


def identifier(value):
    return value if type(value) is str and HEX_ID.fullmatch(value) else OTHER


def timestamp(value):
    return value if type(value) is str and UTC_TIME.fullmatch(value) else OTHER


def error_code(row, key):
    if key not in row or row[key] is None:
        return MISSING
    return enum(row[key], ERROR_CODES)


def resource(value, role):
    if not isinstance(value, dict):
        return OTHER
    result = {"role": role, "id": identifier(value.get("id", value.get("cid")))}
    for key in ("running", "paused"):
        if key in value:
            result[key] = boolean(value, key)
    if "startedAt" in value:
        result["startedAt"] = timestamp(value["startedAt"])
    return result


def receipt(value):
    if value is None:
        return MISSING
    if not isinstance(value, dict):
        return OTHER
    return {"closed": boolean(value, "closed"),
            "exitCode": 0 if type(value.get("code")) is int and value["code"] == 0 else OTHER,
            "returnedID": identifier(value.get("returnedID"))}


def pending_requests(value):
    if not isinstance(value, list) or len(value) > 8:
        return OTHER
    projected = []
    for request in value:
        if not isinstance(request, dict):
            projected.append(OTHER)
            continue
        kind = enum(request.get("kind"), {"network", "volume", "container"})
        spec = request.get("spec")
        role = enum(spec.get("role"), {"pg", "redis"}) if isinstance(spec, dict) else OTHER
        if kind == "network":
            role = "network"
        projected.append({"kind": kind, "role": role,
                          "creationAttempted": boolean(request, "creationAttempted"),
                          "verificationFailure": error_code(request, "verificationFailure"),
                          "createReceipt": receipt(request.get("createReceipt"))})
    return projected


def project_record(row):
    require(isinstance(row, dict), "JSON_REFUSED")
    if "kind" not in row and all(key in row for key in
                                 ("pending", "containers", "network", "unknown")):
        kind = "RUNTIME_STATE"
    else:
        kind = enum(row.get("kind"), KINDS)
    result = {"kind": kind}
    if kind == OTHER:
        # An unrecognized event may still carry an explicit uncertainty flag.
        # Keep typed flags without disclosing its unknown name or payload.
        for key in ("unknown", "pending", "creationAttempted", "retainData"):
            if key in row:
                result[key] = boolean(row, key)
        if "verificationFailure" in row:
            result["verificationFailure"] = error_code(row, "verificationFailure")
        return result
    # Do not serialize keys or values that are not explicitly selected below.
    # Unknown root fields are represented only by a fixed marker.
    known = {"kind", "pending", "containers", "network", "unknown", "volumes",
             "createReceipts", "verificationFailure", "backend", "clientsDrained",
             "cleanupComplete", "cleanupReceipt", "phase", "requestDigest",
             "creationAttempted", "createReceipt", "allocationPending", "identity",
             "current", "id", "startedAt", "finishedAt", "closed", "role",
             "state", "deadlineMs", "attempts", "cid", "image", "daemonId",
             "databaseProof", "code", "retainData", "runId", "reason",
             "actualAcceptance"}
    if any(key not in known for key in row):
        result["additionalFields"] = OTHER
    if kind == "RUNTIME_STATE":
        result["pending"] = pending_requests(row.get("pending"))
        result["unknown"] = boolean(row, "unknown")
        containers = row.get("containers")
        result["containers"] = [resource(c, enum(c.get("role"), {"pg", "redis"}))
                                if isinstance(c, dict) else OTHER for c in containers] \
            if isinstance(containers, list) and len(containers) <= 2 else OTHER
        result["network"] = resource(row["network"], "network") if row.get("network") is not None else MISSING
        result["verificationFailure"] = error_code(row, "verificationFailure")
    else:
        for key in ("pending", "unknown", "creationAttempted", "allocationPending", "retainData", "closed"):
            if key in row:
                result[key] = boolean(row, key)
        if "phase" in row:
            result["phase"] = enum(row["phase"], {"a119-ui"})
        if "verificationFailure" in row:
            result["verificationFailure"] = error_code(row, "verificationFailure")
        if "createReceipt" in row:
            result["createReceipt"] = receipt(row["createReceipt"])
        if "identity" in row:
            result["resource"] = resource(row["identity"], "backend")
        if row.get("current") is not None:
            result["current"] = resource(row["current"], "backend")
        if "id" in row:
            result["id"] = identifier(row["id"])
        for key in ("startedAt", "finishedAt"):
            if key in row:
                result[key] = timestamp(row[key])
    if kind == "ASSEMBLY_SUBSTRATE_READY":
        result["role"] = enum(row.get("role"), {"pg", "redis"})
        result["state"] = enum(row.get("state"), {"WAITING", "READY", "FAILED"})
        result["code"] = error_code(row, "code")
        if "cid" in row:
            result["resource"] = resource(row, result["role"])
    if kind == "A119_SUBSTRATE_RETAINED":
        result["retentionRecorded"] = True
        result["reason"] = enum(row.get("reason"), {"BUSINESS_OR_CLOSURE_NOT_PROVEN"})
    return result


def summarize(records):
    """Historical flags accumulate; later false/removed events never clear them."""
    unknown = pending = attempted = unprojected = False
    for record in records:
        def visit(value):
            nonlocal unknown, pending, attempted, unprojected
            if value == OTHER:
                unprojected = True
            if isinstance(value, dict):
                unknown |= value.get("unknown") is True or value.get("retainData") is True
                attempted |= value.get("creationAttempted") is True
                pending |= value.get("pending") is True or value.get("allocationPending") is True
                pending |= isinstance(value.get("pending"), list) and bool(value["pending"])
                for key in ("code", "verificationFailure"):
                    code = value.get(key)
                    unknown |= type(code) is str and code in ERROR_CODES and code.endswith("UNKNOWN")
                for child in value.values():
                    visit(child)
            elif isinstance(value, list):
                for child in value:
                    visit(child)
        visit(record)
        unknown |= record["kind"] == "backend-container-unknown"
        pending |= record["kind"] == "pending-backend-container"
    return {"recordedUnknownEver": unknown, "pendingEverObserved": pending,
            "creationAttemptedEverObserved": attempted, "unprojectedDataPresent": unprojected}


def project_journal(directory=None):
    directory = JOURNAL_DIRECTORY if directory is None else directory
    fd = open_directory(directory)
    try:
        directory_before = identity(os.fstat(fd))
        require(sorted(os.listdir(fd)) == list(FILENAMES), "FILE_SET_REFUSED")
        snapshots = {}
        for name in FILENAMES:
            s = os.stat(name, dir_fd=fd, follow_symlinks=False)
            file_identity(s)
            snapshots[name] = identity(s)
        records = []
        for sequence, name in enumerate(FILENAMES):
            file_fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC, dir_fd=fd)
            try:
                before = os.fstat(file_fd)
                file_identity(before)
                require(identity(before) == snapshots[name], "FILE_CHANGED")
                data = bytearray()
                while True:
                    chunk = os.read(file_fd, min(65536, MAX_FILE_BYTES + 1 - len(data)))
                    if not chunk:
                        break
                    data.extend(chunk)
                    require(len(data) <= MAX_FILE_BYTES, "FILE_SIZE_REFUSED")
                require(len(data) == before.st_size and identity(os.fstat(file_fd)) == snapshots[name], "FILE_CHANGED")
                require(identity(os.stat(name, dir_fd=fd, follow_symlinks=False)) == snapshots[name], "FILE_CHANGED")
            finally:
                os.close(file_fd)
            try:
                row = json.loads(data.decode("utf-8"), object_pairs_hook=unique_object,
                                 parse_constant=reject_constant)
            except (ValueError, UnicodeError, RecursionError):
                raise ProjectionRefused("JSON_REFUSED") from None
            records.append({"sequence": sequence, "file": name,
                            "sha256": hashlib.sha256(data).hexdigest(), "bytes": len(data),
                            **project_record(row)})
        require(sorted(os.listdir(fd)) == list(FILENAMES)
                and identity(os.fstat(fd)) == directory_before, "DIRECTORY_CHANGED")
        for name in FILENAMES:
            require(identity(os.stat(name, dir_fd=fd, follow_symlinks=False)) == snapshots[name], "FILE_CHANGED")
        reopened = open_directory(directory)
        try:
            require(identity(os.fstat(reopened)) == directory_before, "DIRECTORY_CHANGED")
        finally:
            os.close(reopened)
        return {"kind": "A119_FROZEN_JOURNAL_PROJECTION", "runId": RUN_ID,
                "fileCount": 30, "projectionOnly": True, "cleanupAuthorized": False,
                "retryAuthorized": False, "originalFailureReclassified": False,
                "historicalUnknownPreserved": True, **summarize(records), "records": records}
    finally:
        os.close(fd)


def main(argv=None):
    try:
        require((sys.argv[1:] if argv is None else argv) == ["--project-frozen-journal"],
                "ARGUMENTS_REFUSED")
        output = project_journal()
        code = 0
    except Exception as error:
        output = {"kind": "A119_FROZEN_JOURNAL_PROJECTION_REFUSED",
                  "code": error.code if isinstance(error, ProjectionRefused) else "READ_REFUSED",
                  "cleanupAuthorized": False, "retryAuthorized": False,
                  "originalFailureReclassified": False, "historicalUnknownPreserved": True}
        code = 1
    print(json.dumps(output, ensure_ascii=True, separators=(",", ":")))
    return code


if __name__ == "__main__":
    sys.exit(main())

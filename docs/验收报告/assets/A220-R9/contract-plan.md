# A220-R9 descriptor contracts: read-only integration plan

2026-10-06. Scope: static inspection only; no tests, database, browser or repository edits were performed. Parent/root remains the sole repository writer. Line references below refer to the files as read during this inspection.

## Principal recommendation

Use three complementary layers already authorized by the R9 package:

1. Restore the exact protected `closeSync` assertion in the current R7 component test, retaining private readonly open/close accounting and native resolution. Leave the archived R7 strict source and historical FAIL evidence unchanged.
2. Put the full descriptor mutation matrix, fault injection and exact fd-reuse checks in a new component contract with only test-owned fixtures and the verbatim production boundary.
3. Extend the existing fullguard child with a preopened owned protected file and ordinary open/write/close checks, retaining all existing ledger seal, watchdog ACK, control-pipe EOF, HTTP and browser assertions. This establishes that the production installer actually enables the descriptor protection; a source-extracted component pass alone cannot establish this.

## Current complete-guard harness

`scripts/regression-child-process-guard-contract.mjs`:

- Lines 741–758 create a unique private temp root (`secretDir`, mode 0700), `owner.json`, an execution baseline capability and signed detached ledger. This is an appropriate owned fixture root for protected negative cases.
- Lines 781–1161 are the evaluated child. It imports auth first, then the production guard at 793, then exercises the installed public API.
- Lines 887–917 cover protected **paths** only. They currently do not test a descriptor mutation.
- Lines 934–952 prove that signing 5, watchdog ACK 7, baseline 8 and owner-control 9 are closed and hidden. Keep this block BEFORE opening any ordinary file or network socket. The existing comment at 954 explicitly documents descriptor reuse.
- Lines 1188–1199 map child stdio: 0 ignored, 1 stdout, 2 stderr, 3 control pipe, 4 signed ledger, 5 signing capability, 6 pipe, 7 ACK pipe, 8 execution baseline capability, 9 watchdog owner pipe.
- Lines 1201–1207 close the parent's original regular-file capability handles after spawn. Any added inherited fixture descriptor needs the same closure discipline (or a deliberately retained parent observation handle that is closed in outer cleanup).
- Lines 1216–1243 track actual child exit and control EOF, then close the parent's owner endpoint and collect watchdog ACK.
- Lines 1288–1307 independently read/verify the signed ledger (`requireClosed`, exactly one detached watchdog, no pending intents, sealed) and ACK (`requireSealed`, no Docker intents). Keep these exact assertions; they prove the trusted raw writer and exit sealing remained compatible.
- Lines 1328–1350 clean the owned process group and temp root. An ordinary fixture outside `secretDir` requires an equally explicit owned cleanup path.

### Minimal complete-guard extension

Parent, before spawn:

- Create `descriptor-sentinel.txt` in `secretDir` with fixed nonsecret bytes, mode 0600, and open it O_RDWR | O_NOFOLLOW. Using writable access ensures a write rejection cannot be mistaken for native EBADF from an O_RDONLY handle.
- Snapshot dev/ino, type, mode, uid/gid, size, content digest and relevant mtime before spawn. Do not compare atime because the verifier's reads can update it.
- Pass it as stdio index 10. This does not shift the current 0–9 control protocol. Keep the original FD live if parent fstat observation is desired, otherwise snapshot/read back by protected owned pathname after child exit.
- Create a separate private ordinary temp directory outside the protected `secretDir`, and pass its path as an additional child argument. Do not use a sibling arbitrary file that cleanup may accidentally omit.

Child, after the 5/7/8/9 closure checks and before `health-start`:

- Test closeSync, writeSync, fchmodSync and ftruncateSync against inherited FD 10. Prefer the new direct component for the exhaustive matrix; a small representative real-install set here is sufficient if each implemented wrapper is exercised elsewhere.
- Each rejection must have code `REGRESSION_CHILD_PROCESS_GUARD_REJECTED`; a native EBADF/EINVAL/EPERM is not proof of protection.
- Confirm FD 10 still has the original native identity after each attempted mutation; compare its metadata/bytes against parent-supplied nonsecret expectation or capture before the attempts. The parent must independently confirm unchanged sentinel bytes/metadata after child completion.
- Add representative rejections for real fixture controls 3 and 4, particularly public closeSync on the control pipe and public writeSync on the signed ledger. These are this harness's owned resources; do not target any application process FD. Successful complete-guard seal+ACK later proves trusted internal access still works.
- Exercise an ordinary O_RDWR file through public open/write/fchmod/ftruncate/close and reopen. Assert file effects and closure, then remove only that owned ordinary fixture. Record the observed descriptor numbers, not a promise that the OS always returns a particular integer.
- Add fixed report booleans/counts for the descriptor cases, and assert them in the parent alongside existing report checks. The top-level final JSON should expose the new coverage too; child stdout alone is otherwise consumed and hidden.

## Production snapshot integration points

`scripts/helpers/regression-child-process-guard.mjs` already has useful private captures:

- 183–190: `trustedLedgerWriteSync`, `trustedLedgerFsyncSync`, `trustedCloseSync`, `trustedFstatSync`, `trustedLstatSync`, `trustedOpenSync`, `trustedReadFileSync`, native realpath.
- 398–438: control identity proof for live 3 and 4. It retains device/inode and regular-file validation; the control pipe is not a pathname-backed ledger.
- 2101: proof captured before untrusted manifest execution.
- 1655: canonical protected suite root established during watchdog setup.
- 1720–1728: readiness/ownership temp FDs and 7/9 close during setup; signer 5 and baseline 8 have also already closed.
- 2133: `installSuiteLockFilesystemBoundary()` runs after the root is known and private setup has closed its transient capabilities, before the manifest is admitted. This is the clearest point to pass the private 3/4 proof into the boundary and capture any needed protected inode snapshot with trusted raw primitives.

Do not permanently blacklist descriptor integers 5/7/8/9: they are intentionally reused by ordinary files and HTTP sockets. Any cache keyed by FD must compare current fstat identity, and a cache keyed by inode must use at least device+inode. Any identity-capture failure must have an explicit policy rather than silently returning `false` as the old native-realpath catch does.

The old implementation at 1786–1798 calls native realpath on `/dev/fd/<n>` on Darwin and treats failure or a resolved descriptor namespace path as unprotected. The component contract must retain native resolver input and demonstrate protection without substituting a fake target path.

## New direct component matrix

Use only one mkdtemp root containing protected/ordinary fixture subdirectories. Install the verbatim boundary on real `node:fs` and `node:fs/promises`, with `syncBuiltinESMExports`; capture raw cleanup functions before installation. Native positive/negative tests should be clearly separated from injected failure tests.

| Area | Minimal assertion |
| --- | --- |
| Preopened protection | Open protected O_RDWR FD before boundary install; public close, write, writev, fchmod, fchown, ftruncate each reject before side effects. Cover sync and callback forms. |
| Module surfaces | ESM named exports and CommonJS share installed immutable wrappers; promises/FileHandle treatment is either tested when affected or explicitly not claimed. |
| Control proof | An owned pipe-like control descriptor and an owned ledger descriptor are protected by private native identity, not merely a path. Fullguard supplies the decisive live integration proof. |
| Ordinary compatibility | Preopened ordinary FD plus new public sync/callback/promise opens can perform supported mutation and close; validate content and native closure. |
| Invalid inputs | Negative, fractional, string/object/Proxy FD, and genuinely closed FD never cause fixture mutation. Distinguish native argument/EBADF rejection from guard rejection; do not assert all invalid inputs must share one guard code. |
| FD reuse | Using private raw cleanup only on the owned fixture, close a snapshotted protected descriptor and open a different ordinary inode until the same integer is obtained within a bounded sequence. Require exact number reuse and differing dev/ino, then demonstrate ordinary public use succeeds. Close only FDs whose current identity the test still owns. |
| Opposite reuse | Replace an ordinary handle with an owned protected inode at the same number; protection must follow the current identity, not a previously allowed number. |
| Alias | A precreated hardlink or symlink alias of an owned protected file should not defeat inode protection. Do not mutate real runtime binaries to test this. |
| Identity drift | Inject an unavailable fstat or identity mismatch deliberately and label it as fault injection. Never fake native `/dev/fd` resolution in the native-reproduction test. |
| Trusted internals | The R7 readonly checker still reads every tracked file with O_RDONLY | O_NOFOLLOW and closes exactly its own handles, with zero public mutation-boundary realpath calls. The complete guard still writes/signs/seals ledger and closes setup capabilities. |

For callback APIs, wrap the call in a Promise that catches both a synchronous guard throw and callback error, and make sure the callback completes before examining side effects. A no-op argument is insufficient by itself: assert the guard error code even if attempted owner/mode values are harmless.

## R7 current component and archived strict source

`scripts/tests/a220-readonly-integrity.test.mjs` currently:

- Preopens protected O_RDONLY FD at 39 and independently checks dev/ino/content at 40–45.
- Wraps only observation open/close before importing integrity at 64–73; private trusted reads then retain those captures.
- Extracts the production boundary from `normalizedFilesystemPath` through the next function marker at 26, and supplies all free variables explicitly at 77–92.
- Asserts private ordinary read/close accounting and zero mutation-boundary realpath calls at 107–112.
- At 134–146, deliberately omits the original protected close assertion and documents the unresolved R9 gap.

Restore strict close protection here after R9 repair, and retain the existing native path resolver. If new helper constants/functions appear outside the extraction range, add those exact source dependencies or inject trusted primitive captures in the VM context; do not reimplement the policy in the test.

`docs/验收报告/assets/A220-R7/original-strict-contract.mjs.txt` contains the exact original assertion and cleanup pattern: `unexpectedlyClosed` controls whether the descriptor remains safe to close later. Copy the relevant expectation into the live test rather than modifying or executing the archived file as if its old extraction context automatically covered the new implementation.

## Coverage threats to make explicit

- Protecting paths alone does not protect an already-open native FD, and passing a mocked `/dev/fd` target does not prove the Darwin defect fixed.
- Checking just protected closeSync leaves native write/writev/fchmod/fchown/ftruncate surfaces unproven. All names currently listed at 1880–1883 need matrix coverage.
- Public `writeFile`/`appendFile` accept numeric FDs, but current path wrapper snapshots require a path. If R9 makes these compatible with ordinary numeric FDs, test their protected and ordinary forms too; do not accidentally widen them.
- `futimes`, fsync/fdatasync, preopened FileHandle methods, and stream `options.fd` are distinct descriptor-capable surfaces. They are not in the current descriptor wrapper list. Explicitly assess whether the chosen R9 protection needs them; do not claim every public descriptor API is covered by the current 12 names.
- `createWriteStream(path, { fd })` may ignore the nominal path for actual writes; `createReadStream(..., { fd, autoClose: true })` can close an FD. Any change handling these must snapshot options once and consider caller-supplied `fs` overrides. This is a review threat, not a finding demonstrated by a run in this subtask.
- Snapshots from paths alone miss unlinked control capabilities and hardlinks unless their native identities are included. Fullguard's live 3/4 identity proof can be reused.
- Runtime-inode negatives must use owned stand-ins in the component context. Never chmod/truncate/write the real Node, Java or Chromium executable as a test, even when protection is expected.
- Ledger growth and expected signed records mean the ledger cannot use a byte-for-byte before/after equality assertion; independent signature verification/seal/ACK is the correct compatibility assertion.
- A broad unknown-FD rejection can break network/socket closure. Existing native fetch and browser launch/close are material compatibility evidence and must remain in the complete harness.
- A permanent integer blacklist can pass the first denial and still break later legitimate sockets. Exact same-number/different-inode reuse is essential direct coverage.

No memory-derived project state was used: current package and source files were the evidence sources. No execution or behavioral PASS is claimed by this read-only report.

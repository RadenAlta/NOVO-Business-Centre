# QA013-015 Stream fix —21 November2026

**READY FOR PATCH REVIEW. No Apply, snapshot, history update or database write.** Original reviewed operator7CC7… and original core retained byte-for-byte. Use the new `-streamfix.ps1` candidate only after review; no existing entrypoint was silently replaced. Actual original snapshot/record paths were never supplied to these tests and were not accessed.

## Proven cause and error masking

The bare `$copy.GetAwaiter().GetResult()` in VerifySnapshot is not reliably void at runtime. On the actual CLR Task<VoidTaskResult>, PowerShell emits a `System.Threading.Tasks.VoidTaskResult` into the success pipeline. The function then emits its receipt, producing `System.Object[]` rather than one object. Under StrictMode Latest, `.Record`/`.Stream` member enumeration encounters that task-result object and fails.

Reproduced on PowerShell7.7.0 using the actual old VerifySnapshot body, real synthetic FileStreams and a fake archive subprocess. The actual old core then fails on `.Record`, and its unguarded ReleaseSnapshot replaces that primary contract error with the observed `.Stream` error. The synthetic reproduction reaches zero Deploy calls. This is evidence of the source defect and masking path, not a reconstructed transcript of the user's historical run; that run's first exception was not provided.

The old33 tests passed because VerifySnapshot and cleanup were mocked without exercising actual copy-task output or real stream ownership. New regression exercises the real adapter bodies, mocking only OS private-ACL checks/process creation in the synthetic adapter tests. Production ACL/native archive-list checks are unchanged; native pg_restore/Docker is never run in those regression tests.

## Minimal functional changes

- New operator `apply-qa-migrations-013-015-streamfix.ps1`: assigns copy GetResult output to `$null`, returns one marked `NOVO_QA_SNAPSHOT_LEASE_V1`, routes ReleaseSnapshot through explicit owned-resource cleanup. Archive process disposal and acquisition cleanup preserve a pending primary error and separately flag secondary cleanup failures. No SHA/identity/ACL/archive/staging/role/postcheck guard removed.
- New core `qa-migrations-013-015-core-streamfix.ps1`: enforces exactly one lease with both distinct open readable streams. Tracks marked owned resources even when adapter output is polluted or an owned receipt is incomplete; never treats the entire output array as a stream owner. Release is idempotent, attempts both streams even when the first Dispose throws, reports cleanup failure, and cannot emit PASS until cleanup succeeds. Primary exceptions remain primary; secondary cleanup failures are warning + exception Data, not successful results.
- Positive synthetic-file testing also exposed ConvertFrom-Json converting ISO timestamps to DateTime followed by culture-dependent coercion. The new core normalizes only typed DateTime/DateTimeOffset to round-trip ISO before the existing timestamp validator. Invalid timestamps/history still fail; this is not the historical Stream cause.
- StrictMode Latest retained.001-015 staging,016 exclusion, private snapshot checks, verified provenance/record, SHA, fixed QA role/URL and before12/after15 contracts unchanged. The new operator pins the new core's reviewed SHA; three other companion pins unchanged. No runtime hash recalculation/auto-acceptance.

## Observed tests

All on installed host **PowerShell7.7.0**, commands exit0:

```powershell
& $HostPwsh77 -NoLogo -NoProfile -NonInteractive -File scripts/test-qa-migrations-013-015.ps1
& $HostPwsh77 -NoLogo -NoProfile -NonInteractive -File scripts/test-qa-migrations-013-015-streamfix.ps1
& $HostPwsh77 -NoLogo -NoProfile -NonInteractive -File scripts/test-qa-snapshot-streamfix.ps1
```

Here `$HostPwsh77` was `C:\Users\stude\AppData\Local\Microsoft\WindowsApps\pwsh.exe`, verified7.7.0. Original33/33, fixed33/33, dedicated stream13/13 PASS. The latter includes expected reproduction of the legacy bug, scalar valid return, real file locks released on success/bad hash/bad JSON/partial acquisition, idempotent release, extra output rejection, primary+secondary cleanup failure, both-disposal attempts, no successful final result on cleanup failure, actual Verify/Core/Release composition with mocked deployment, and continued016 exclusion through the retained suite. Exclusive reopening of synthetic files and successful temp cleanup prove the tested FileStream handles are released. An OS disposal failure is still a failure, not a blanket promise of recoverability; no force-close/restore fallback is invented.

Parser checks of all four new PowerShell files on7.7.0 PASS. `git diff --check` PASS. Original sources, companion files and all16 SQL hashes verified unchanged. No frontend/business/model code touched and no broad application tests rerun for this operator-only fix.

## Actual readonly preflight

```powershell
& 'C:\Users\stude\AppData\Local\Microsoft\WindowsApps\pwsh.exe' `
 -NoLogo -NoProfile -NonInteractive -File scripts/apply-qa-migrations-013-015-streamfix.ps1 -Mode Preflight
```

Observed `PREFLIGHT_PASS_NOT_EXECUTED`,12 Applied; authorized pending013/014/015; excluded016 Pending; snapshotRequired=true. Existing readonly guard authenticated expected QA and source/history pins. No Apply flags, real snapshot, fixture mutation or `_prisma_migrations` update used. The native positive Apply/pg_restore-list path against an original backup remains NOT RUN in this repair session, as required.

## Hashes and review trail

- `scripts/apply-qa-migrations-013-015-streamfix.ps1`
  - Old: `7CC7F226712175467DC276A39CB2E72347403D7FC2A203CC3540B8C3FA72975D`
  - New: `4EE95FCBC7512394A363172F8E2A70C240D8AD398AEFAF6B29579F0B79CF66E6`
- `scripts/qa-migrations-013-015-core-streamfix.ps1`
  - Old: `1E8EAC20990E36216AEDF3515D27ABFB8D7DFFBA6D240E5C3C530E38416858D7`
  - New: `991AFE76FC235D317B463140701E84A12AE612502E5A0467A680FC6EB04E01CD`
- `scripts/test-qa-migrations-013-015-streamfix.ps1`
  - Old: `79AC6E64C8841CB2C00A223FC1C8D7C220BA53F52FD65053B896D37200A6CE88`
  - New: `6C84FE31E4EC6D637304B4626AFFCCF7D69C345D9CC1E618D59C3535489678A8`
- `scripts/test-qa-snapshot-streamfix.ps1`
  - Old: `NEW FILE`
  - New: `43C3BDFB75C9C538A311F34C8D07825326A2424D1E0858968CDEB42A939A8A4A`

All unchanged companion/original/migration SHA256 values and changed pairs are in [hash manifest](QA_OPERATOR_STREAMFIX_hashes_2026-11-21.json). Exact original source copies plus review-only diff are in the existing Codex visualization workspace under `feature-delivery/stream-fix-2026-11-21`; they contain source only, not snapshot contents or credentials. This is a source trace, not a historical run transcript.

## Review gate

Review the versioned operator/core pair and its pins. Original operator is retained for evidence, not endorsed for another Apply. Once the fix is accepted, a separately authorized run may use the same ModeApply/confirmation/snapshot parameters on the new streamfix path. Do not run either Apply now. Migration016 remains excluded/unmodified; no reset/resolve/retry/restore or commit/push/deploy. After successful explicitly authorized013-015, continue synthetic Catering/Funding/Financing/Reporting/Attachments/F5 integration; metadata Backup waits for016.

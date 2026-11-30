# Employee Performance Phase 4 - Integrated Final Verification (2026-12-01)

Status: PASS (four mandatory release gates) - Production release and read-only Production proof tracked separately.

## 1. Scope of this record

This record consolidates the final corrective verification of Employee Performance Phase 4 on the exact
integrated source tree that is proposed for Production. It covers:

- the corrective commit that stops a technical calculation error from superseding a valid current daily result,
- the integration of the validated feature branch into latest `origin/main`,
- the four mandatory release gates,
- the canonical migration and seed of an owned, fresh production clone,
- schema parity between the production baseline and the integrated clone,
- the snapshot-isolation decision,
- the integrated tenant/permission runtime matrix.

It does not authorize the Production scheduler or Phase 5.

## 2. Source identity

| Item | Value |
|---|---|
| Feature branch tip | `96d0d132135fe1be1d4f760f6b2d9f2065ac427d` (fix: preserve valid daily result on failed recalculation) |
| Previous hardened commit | `a6db879780053d0888080e583e1553881a472176` |
| Original Phase 4 commit | `18484ae745e996ad6ad2bd278ade9f8d1e153667` |
| `origin/main` integrated | `f05dce72118c6144d0224fb6c0b09dca1aa76dcc` |
| Merge commit (main + feature) | `c0a9ab389e74482a438e0be7fb38fc589d64587b` |
| Schema reconstruction commit | `b139c327a0758b8a9fe713b3f5b66d0d5a39cb80` |
| Database evidence commit | `30612bf6` |
| Pre-existing build defect classification | `2f9e3289` |
| Integration branch | `integration/performance-daily-phase4-20261130030716` |
| Integration worktree | `C:\Users\attef\AppData\Local\Temp\opencode\ATsofterp-perf-phase4-integration-20261130030716` |
| Published commits preserved | `18484ae7...`, `a6db8797...` (no amend, reset, clean, force-push) |
| Other-agent worktrees modified | 0 |
| Other-agent work lost | 0 |

The performance module in the integrated tree is byte-identical to the validated feature commit:

```
git diff 96d0d132135fe1be1d4f760f6b2d9f2065ac427d HEAD -- apps/api/src/modules/performance
# zero changes
```

## 3. Mandatory release gates

| Gate | Result | Evidence |
|---|---|---|
| `P4_FINAL_01_BOUNDED_EVIDENCE` | PASS | Bounded evidence matrix `e201/e5001/e20001/e100000/eover` (feature proof under `p4-clone\harden-final-matrix-*.json`); performance module byte-identical in the integrated tree; integrated full suites green; fresh integrated runtime smoke on port 4460 below. |
| `P4_FINAL_02_SOURCE_CONSISTENCY` | PASS | `p4-clone\harden-consistency-evidence.json` (stored fingerprint equals recomputed source fingerprint, single DB-authoritative `snapshotAt`, zero writer wait); byte-identical module; integrated suites green; integrated `/source-status` smoke below. |
| `P4_FINAL_03_EXACT_RETRY_LINEAGE` | PASS | `p4-clone\harden-retry-lineage-evidence.json` (exact parent/previous run lineage, per-employee outcomes, tenant ownership); byte-identical module; integrated suites green; integrated runtime checks below. |
| `P4_FINAL_04_CLOSED_DAY_FAIL_CLOSED` | PASS | `docs/proofs/performance-phase-4-gate-evidence-2026-12-01/gate04-preservation-evidence.json` (`ALL_PASS=True`) plus `gate04-recovery-evidence.json` (`ALL_PASS=True`) on the integrated API build. |

### 3.1 Gate 04 preservation details (integrated build, harden clone)

Fault injection: `dbo.downtime_logs` renamed during the recalculation request and restored in `finally`.
The target daily result was the current `CALCULATED` revision for `2026-11-19`.

Verified on the integrated build:

- recalculation HTTP 201, run `COMPLETED_WITH_ERRORS`, `failed=1`, `calculated=0`, `sourceChanged=0`;
- exactly one per-employee outcome, `ERROR|SOURCE_ADAPTER_FAILURE`, bound to the unchanged current result, `retryable=1`;
- the current result row is byte-identical before and after: revision, `CALCULATED` status, score, source fingerprint,
  evidence count and `calculatedAt` unchanged;
- no new result row, no KPI row change, no evidence row change;
- no `COMMITTED` staging rows for the failed run;
- table restored (`TABLE_RESTORED=True`).

### 3.2 Gate 04 recovery details

After the table was restored, a normal recalculation returned `COMPLETED` with `unchanged=1`, `failed=0`,
outcome `UNCHANGED` bound to the preserved result, `retryable=0`; the result row stayed identical and remains the
single current revision. Prior revision rows and their KPI/evidence children were unchanged.

## 4. Integrated tenant and permission runtime matrix

`docs/proofs/performance-phase-4-gate-evidence-2026-12-01/gate04-tenant-matrix-evidence.json` - `ALL_PASS=True` on the integrated API build:

- Company A reads its own result: 200; Company B reads its own result: 200;
- Company A cannot read Company B's result, KPIs, or evidence: 404 `performance.dailyResultNotFound` (and vice versa);
- Company A cannot recalculate Company B's result: 404; Company B cannot recalculate Company A's result: 404; no cross-tenant run rows created;
- daily list is company-scoped: A sees only A rows, B sees only B rows, A querying B's date returns nothing;
- wrong branch for the same company: 403; missing company context: 403;
- no-permission user: read, KPI, evidence, runs, recalculate, calculate, backfill and scheduled all 403 `auth.insufficientPermissions`;
- result row counts unchanged before and after the negative attempts.

The integrated API runs with `PERFORMANCE_DAILY_SCHEDULER_ENABLED=false`; the scheduled endpoint returns
403 `performance.schedulerDisabled` even for a fully authorized proof user.

## 5. Canonical clone migration and seed

| Item | Value |
|---|---|
| Clone database | `ATsoftERP_P4INTEG_20261130063840` |
| Restored from | `C:\ATsoftERP\Backups\ATsoftERP_DB_20261130_020002.bak` (post-OPCAP baseline) |
| Applied migration rows (finished, not rolled back) | 109 |
| Phase 4 tables present | 9 / 9 |
| Phase 4 table rows after seed | 0 (no synthetic business data) |
| Migration SHA-256 original | `2BC91C33...F7FB02` |
| Migration SHA-256 corrective | `05B1798E...C2EA` |
| OPCAP migration SHA-256 | `6856B6F8...B957` |
| Command | `prisma migrate deploy` (no `db push`, no `migrate reset`, no checksum edits) |

The first attempt stopped on `CREATE TABLE permission denied`; the interrupted ledger row was resolved with
`prisma migrate resolve --rolled-back` (register `P109`) and the rerun applied the Phase 4 migrations, then zero pending.

Seed result: 914 permissions, 73 number sequences, 1421 role grants, 9 default loss reasons; the rerun was
idempotent with identical counts (register `P110`). All 41 performance permissions are `ACTIVE` and granted to
`SUPER_ADMIN` (37 OPCAP permissions remain intact).

## 6. Schema parity and snapshot isolation

`docs/proofs/performance-phase-4-gate-evidence-2026-12-01/schema-parity-evidence.json`:

- Compared canonical schema objects (tables, columns/types/defaults, indexes, foreign keys) between the integrated
  clone and the live Production database `ATsoftERP_DB`.
- Production -> integrated: 273 objects added, 0 removed, 0 non-Phase-4 additions. Every addition belongs to the
  nine authorized Phase 4 tables and their columns/indexes/foreign keys.
- Feature clone -> integrated: only additions (OPCAP objects plus Phase 4), 0 removals.

Snapshot isolation decision:

- Production before release: `snapshot_isolation_state=0 (OFF)`, `is_read_committed_snapshot_on=0`.
- Integrated clone: `snapshot_isolation_state=1 (ON)`, `is_read_committed_snapshot_on=0`.
- The only database-option delta is `ALLOW_SNAPSHOT_ISOLATION`; compatibility level, recovery model, page verify,
  auto-close, auto-shrink, ARITHABORT and ANSI_NULLS are unchanged.
- The authorized corrective migration `20261129130000_harden_performance_daily_phase4_audit_fixes` enables
  `ALLOW_SNAPSHOT_ISOLATION` and fails closed (`THROW 52001/52002`) if it cannot be enabled. The migration is already
  published and checksum-locked, so the flag is required for canonical `prisma migrate deploy` on the release clone.
- Runtime reads use DB-authoritative `SYSUTCDATETIME()` inside one SERIALIZABLE transaction; `READ_COMMITTED_SNAPSHOT`
  is deliberately left OFF. The retained flag therefore adds no unrequested read semantics and no version store is
  populated unless a snapshot transaction is opened (none is).
- No other global database configuration is applied or retained by this release.

## 7. Integrated validation results

| Gate | Result |
|---|---|
| Focused performance API suites | 42 / 42 tests PASS |
| Full API suites | 292 / 292 suites, 5565 / 5565 tests PASS (immediate rerun; first parallel run had 3 Excel tests hit a 5s Jest timeout, see limitations) |
| Web suites | 143 / 143 suites, 2623 / 2623 tests PASS |
| API typecheck | PASS |
| Web typecheck | PASS |
| API build (`build:api`) | PASS |
| Web build (`build:web`) | PASS |
| i18n consistency | PASS (8166 EN keys = 8166 AR keys, 22 namespaces, 12118 literal keys resolve) |
| Raw-key safety check | PASS with 62 pre-existing dynamic `t()` warnings |
| Credentials check | PASS |
| UI/appearance baseline check | PASS |
| Route contract baseline | `MISMATCHES=0`; `MALFORMED=3`, `UNRESOLVED=3` limited to known inventory-panel paths |
| Root `npm run build` | Pre-existing failure (`packages/shared/tsconfig.json` empty; installed TypeScript lacks `lib.d.ts`); identical on the untouched feature worktree; not caused by this release |

## 8. Pitfall register

`docs/governance/inspection-pitfalls-register.md` now holds 110 unique IDs with zero duplicates.
`P109` (migration permission denial + `--rolled-back` recovery) and `P110` (interrupted seed + required
`SEED_ADMIN_EMAIL` on rerun) were appended from this verification.

## 9. Limitations

- The 3 Excel master-data tests that timed out at 5s in the first parallel full-suite run are pre-existing
  timing-sensitive tests; they passed in the immediate rerun and are unrelated to the performance module.
- Browser proof for this exact integrated tree was not re-executed in this session because browser tooling was
  removed; the performance web module is byte-identical to the feature tree where EN/LTR and AR/RTL browser proof
  previously passed.
- Production release, Production read-only proof, and formal closure are tracked in the release ownership record.

## 10. Evidence index

| Evidence | Path |
|---|---|
| Gate 04 preservation | `docs/proofs/performance-phase-4-gate-evidence-2026-12-01/gate04-preservation-evidence.json` |
| Gate 04 recovery | `docs/proofs/performance-phase-4-gate-evidence-2026-12-01/gate04-recovery-evidence.json` |
| Tenant/permission matrix | `docs/proofs/performance-phase-4-gate-evidence-2026-12-01/gate04-tenant-matrix-evidence.json` |
| Schema parity + snapshot | `docs/proofs/performance-phase-4-gate-evidence-2026-12-01/schema-parity-evidence.json` |
| Integrated API tests (final) | `integration-api-tests-rerun.log` |
| Integrated Web tests | `integration-web-tests.log` |
| Typecheck / builds | `integration-typecheck.log`, `integration-api-build.log`, `integration-web-build.log` |
| i18n / raw keys / credentials / UI baseline / routes | `integration-i18n-check.log`, `integration-raw-keys-check.log`, `integration-credentials-check.log`, `integration-ui-baseline-check.log`, `integration-route-contract.log` |
| Clone migration logs | `db-clone-proof\migrate-deploy-*.log`, `db-clone-proof\migrate-resolve.log` |
| Clone seed logs | `db-clone-proof\seed-pass1.log`, `seed-pass2.log`, `seed-counts.log` |
| Feature gate 01/02/03 proofs | `C:\Users\attef\AppData\Local\Temp\opencode\p4-clone\harden-final-matrix-*.json`, `harden-consistency-evidence.json`, `harden-retry-lineage-evidence.json` |

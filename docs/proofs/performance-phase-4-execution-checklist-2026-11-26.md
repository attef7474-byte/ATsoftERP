# Performance Phase 4 Execution Checklist (2026-11-26)

| Gate | Status | Evidence | Last execution | Remaining action |
|---|---|---|---|---|
| Compile blocker (Prisma generate/typecheck/daily specs) | PASS | local focused run | 2026-11-26 | keep green |
| Web typecheck | NEWLY_PASSED | `tsc --noEmit` clean after i18n duplicate-key fix (selectRow) | 2026-11-26 (this turn) | rerun on changes |
| API typecheck | NEWLY_PASSED | `tsc -p tsconfig.json --noEmit` clean after Stage 1 fixes (batch/util/eligibility/scheduler/command/scoring) | 2026-11-26 (this turn) | rerun on further changes |
| Daily focused specs | NEWLY_PASSED | 4 suites/24 tests pass after Stage 1 fixes (timezone fallback removed, isRunStale robust, eligibility util, command timezone, spec mocks updated) | 2026-11-26 (this turn) | rerun on changes |
| Scoring focused specs | NEWLY_PASSED | gates+weight-set: 2 suites/22 tests pass; weight-set updated for atomic supersession behavior (overlapping active outside set now superseded, not rejected) | 2026-11-26 (this turn) | rerun full scoring suite on changes |
| KPI-preview+daily focused | PASS | 6 suites/34 tests after batching refactor | 2026-11-26 | rerun on changes |
| Business-day authority | IN_PROGRESS | IANA util + SystemSetting resolver; invalid config now throws (no silent UTC fallback in batch/resolve); command recalculate/scheduled use stored/resolved timezone. Missing tenant/branch precedence, historical timezone/source-window preservation proof, overnight/open-run/server-TZ runtime proof | 2026-11-26 (this turn partial) | implement tenant/branch precedence + auditability; runtime boundaries/night-shift/open-run/server-TZ proof |
| Evidence completeness | IN_PROGRESS | cursor batching + HARD_EVIDENCE_MAX explicit fail in kpi-preview; no 20000 truncation guards | 2026-11-26 | 201/5001/20001/mutation runtime/DB proofs; fingerprint/count reconciliation proof; preview-pagination-separate proof |
| Run ownership/fencing | IN_PROGRESS | claimToken/heartbeat/guarded finalization in batch; calculator tx ownership guard; batch heartbeat renewal now observable and stops on ownership loss. Scheduler got DB-backed SystemSetting lease lock (no schema change) for multi-instance safety. | 2026-11-26 (this turn partial) | DB-backed lease renewal failure runtime proof, stale-worker write protection under live long-run, multi-instance proof, restart recovery |
| Retry/attempt governance | IN_PROGRESS | bounded retry for FAILED/COMPLETED_WITH_ERRORS, new request key, history preserved | 2026-11-26 | runtime proof for failed/partial/restart/bounded exhaustion/missed-day policy |
| Multi-KPI weight activation | IN_PROGRESS (code+unit) | activate-set supersedes overlapping active weights in same window atomically (updated test). 4/4 weight-set tests pass. Web WeightSetPanel added with i18n EN/AR. | 2026-11-26 (this turn partial) | runtime clone proof, audit DB rows, concurrency proof, full 100.0000 config through legitimate API in clone, browser EN/AR proof |
| Historical eligibility/resolution | IN_PROGRESS | Shared `performance-eligibility.util.ts` added; batch and coverage use it (effective-dated assignment at day end, no sole reliance on current person ACTIVE). | 2026-11-26 (this turn partial) | extend to full authoritative sources (employment start/end where authoritative, assignments/job/profile/department/branch/supervisor/machine responsibilities, archived-context restrictions, anomaly detection); runtime proof |
| Coverage reconciliation | IN_PROGRESS | Coverage uses shared eligibility helper and detects duplicate-current/over-accounted/current-row-mismatch anomalies. | 2026-11-26 (this turn partial) | verify same authority across all consumers, no silent clamp, impossible total detection runtime proof |
| Fresh SQL Server clone | PASS (initial) | docs/proofs/performance-phase-4-clone-runtime-proof-2026-11-26.md | 2026-11-26 | keep clone for runtime matrix; capture full baseline/after counts & integrity diff |
| Isolated proof API/Web | PASS (initial) | docs/proofs/performance-phase-4-clone-runtime-proof-2026-11-26.md | 2026-11-26 | API A :4310 PID 34936, API B :4311 PID 11776, Web :3310 PID 33568; health 200; clone DB ATsoftERP_P4RUNTIME_20261126_021044; scheduler disabled |
| Full runtime matrix | NOT_STARTED | - | - | all mandated scenarios |
| Clone browser EN/AR | NOT_STARTED | - | - | screenshots/console/network |
| Fresh final full regressions | NOT_STARTED | - | - | API+Web full, i18n/baseline/route/security/build |
| Release gates | NOT_STARTED | - | - | commit/push/merge/backup/migrate/deploy/prod proof |

## Final gate register (2026-11-29) — supersedes earlier in-progress/not-started rows

| Gate | Final result | Evidence / scope |
|---|---|---|
| Bounded evidence 201 / 5001 / 20001 / 100000 | PASS | `matrix-e201-patched.json`: HTTP 201, `CALCULATED`, 603 evidence, score `80.5625`, revision 3. `matrix-e5001-patched.json`: 15003 evidence, `80.5025`. `matrix-e20001-patched.json`: 60003 evidence, `80.5000`. `matrix-e100000-patched.json`: 300000 evidence, `80.5000`, HTTP 201. All runs `COMPLETED`, 0 failed employees. |
| Above-ceiling boundary | PASS | `matrix-eover-patched.json`: HTTP 201, result `INCOMPLETE`, `EVIDENCE_INCOMPLETE_OR_TRUNCATED`, 0 evidence, NULL weighted score; all three KPI `exclusionReasonsJson` rows contain `{"evidenceHardMaxExceeded":1}`. Run `COMPLETED`, 1 incomplete, 0 failed. |
| Half-open day boundary | PASS | `2026-11-21|201`, `2026-11-22|5001`, `2026-11-23|20001`, `2026-11-24|100000`, `2026-11-25|100001`; 83 zero-minute rows at `2026-11-25T00:00:00` were excluded from `2026-11-24`. |
| Retry lineage / partial recovery | PASS | `retry-lineage-final.json`: first attempt run `cmx161hof81urmc95my89ti0g` `COMPLETED_WITH_ERRORS`; retry `cmx161igj81uzmc95xferu9lg` with `retryAttempt=1`, `maxRetryAttempts=5`, `previousAttemptRunId=cmx161hof81urmc95my89ti0g`, `previousAttemptNumber=0`, `parentClientRequestId=p4-retry-lineage-final`; current result preserved at revision 2 with 6 evidence rows and score `80.0000`. |
| Tenant isolation and permissions | PASS | `tenant-permission-proof-final.json`: own detail/evidence `200`; cross-tenant detail/evidence/recalculate `404 performance.dailyResultNotFound`; spoofed context `403 operationalContext.notAllowed`; no-permission read/execute `403 auth.insufficientPermissions`; allowed execute `201`; cross-tenant person reference `201` with `eligibleEmployees=0` and `B_RESULT_COUNT|0`. |
| Scheduler disabled shared mode | PASS | `POST /performance/calculate/scheduled` on `4310` returned HTTP `403 performance.schedulerDisabled`. |
| Scheduler-enabled isolated startup | PASS | Port `4311` task-owned clone only: `Daily performance scheduler enabled; tick=900000ms owner=DELL:15008:2dc33026`, startup tick completed for 2 contexts, lease released with `reason=tick:STARTUP:done`, 2 deterministic `SCHEDULED` runs. |
| Scheduler ownership fencing | PASS | Foreign owner token `PROOF_FOREIGN_OWNER_TOKEN` was blocked; scheduled run count stayed at `2`; `FENCING_PROOF=PASS`. |
| Stale scheduler lease takeover | PASS_WITH_IDEMPOTENT_NO_NEW_RUN | `scheduler-stale-recovery-classification.json`: expired foreign lease replaced, startup tick completed, scheduled runs stayed `2` because deterministic run keys already existed. |
| Browser EN/LTR | PASS | `browser-en-ltr-detail.png` SHA256 `350A2E5A1D3C6B37E8131C8798B05E6DDAD8328014859324C6BA2C4146354659`; date `2026-11-21`, score `80.56 / 100`, revision 3, `Calculable` in all KPI rows, 3 detail APIs `200`, console errors 0, raw-key leak false. |
| Browser AR/RTL | PASS | `browser-ar-rtl-detail.png` SHA256 `7C7F27827196B6F6FCF9B479BE22DFF94BCC844189EC9EAB7B6D616240AB5873`; `dir=rtl`, `قابل للحساب`, revision history present, console errors 0, raw-key leak false. |
| Browser cleanup | PASS | Temporary same-origin rewrite and token file removed; `apps/web/next.config.mjs` restored to SHA256 `CADBADFE8C2B5AEC995836F216F267CEB599959881B87DC4DA0EF7454CDD279E`; ports `4311`/`3310` stopped. |
| Fresh full API regression | PASS | 291 suites / 5531 tests; see `final-validation-api-full-test.log`. |
| Fresh full web regression | PASS | 142 suites / 2621 tests; see `final-validation-web-full-test.log`. |
| Static/security gates | PASS except known baseline | i18n, raw keys, UI baseline, permission UI, credentials all PASS. Route contract retains the known pre-existing 3 malformed / 3 unresolved inventory-panel findings in unmodified files. |
| Release handover | HANDOVER_PENDING | Feature commit/push is the only remaining authorized action; merge into `main` and all Production mutations remain blocked pending explicit OPCAP handover. |

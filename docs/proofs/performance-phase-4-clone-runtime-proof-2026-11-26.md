# Performance Phase 4 Clone Runtime Proof - 2026-11-26

## Parallel isolation (read-only check)
- Other agent worktree: `C:\Users\attef\AppData\Local\Temp\opencode\ATsofterp-production-operational-data` (exists, branch `feat/production-operational-data-capture`, dirty/untracked files observed read-only). No files/processes/DBs modified/terminated/removed by this agent.

## Disposable SQL Server clone
- Instance: `localhost\WINCC,50079` (Windows Integrated Auth)
- Source: `ATsoftERP_DB`
- Clone: `ATsoftERP_P4RUNTIME_20261126_021044`
- Backup: `C:\Users\attef\AppData\Local\Temp\opencode\p4-clone\ATsoftERP_P4RUNTIME_20261126_021044.bak`
- Commands/evidence:
  - `BACKUP DATABASE [ATsoftERP_DB] ... WITH COPY_ONLY, CHECKSUM, STATS=10` => SUCCESS (12322 pages)
  - `RESTORE VERIFYONLY ... WITH CHECKSUM` => "The backup set on file 1 is valid."
  - `RESTORE DATABASE [ATsoftERP_P4RUNTIME_20261126_021044] ... MOVE ... RECOVERY` => SUCCESS (12322 pages)
  - DB state: ONLINE

## Phase 4 migration on clone
- Migration: `20261125120000_add_performance_daily_engine_phase4`
- SHA256(migration.sql): `AB4962A0CAF10199AD458445459C7E5FE74D6AAA7AEEAEE4A20ABEDC23F5B1C5`
- `prisma migrate deploy` (apps/api, DATABASE_URL pointed to clone): applied successfully.
- `_prisma_migrations` count: 129
- Ledger row: `20261125120000_add_performance_daily_engine_phase4 | 2026-11-25 23:12:05.2208833 +00:00 | NULL`

## Schema/object verification
- Tables present: `performance_calculation_runs`, `employee_performance_daily_results`, `employee_performance_daily_kpi_results`, `performance_evidence_references`
- Filtered unique index: `p4_daily_current_uq` on `employee_performance_daily_results`, has_filter=1, filter=`([isCurrent]=(1))`
- Run columns present: `businessTimezone, claimToken, heartbeatAt, ownerInstanceId, recoveredAt, recoveryReason`
- Result columns present: `businessTimezone, isCurrent, revision, sourceFingerprint`

## Status
- PHASE4_RUNTIME_CLONE=READY (for this clone)
- PHASE4_MIGRATION_CLONE_PROOF=PASS (this clone/migration)
- Full DATA_INTEGRITY/baseline-count diff/full runtime matrix/browser/release: NOT YET EXECUTED.

## Application runtime (isolated, disposable clone)
- API A: http://localhost:4310, PID 34936, 200 /api/v1/health
- API B: http://localhost:4311, PID 11776, 200 /api/v1/health
- Web: http://localhost:3310, PID 33568, 200 /
- DB: ATsoftERP_P4RUNTIME_20261126_021044 on localhost\WINCC,50079
- PERFORMANCE_DAILY_SCHEDULER_ENABLED=false (both APIs)
- Temp SQL auth used only for disposable clone Prisma runtime; credentials not recorded.

## Initial runtime proofs (2026-11-25/26)
- Canonical permission seed (SQL upsert proof, initial): 41 performance-* permissions upserted and linked to SUPER_ADMIN in clone; 41/41 present. Official seed-path idempotency/runtime-artifact proof still required.
- Weight-set activation: POST /api/v1/performance/weights/activate-set => ok=true, totalWeightPercent=100.0000, activatedCount=3 for profile cmwwreg8s0001zk95zyuwv772 (weights 40/35/25). Negatives 99.5 and 100.5 rejected 400. Evidence: C:\Users\attef\AppData\Local\Temp\opencode\p4-clone\weight-proof.json (sanitized before durable commit).
- Initial INCOMPLETE result: cmwwrgyee000mzk95rc3x24xn, 2026-11-24, person cmv5vr7gs000icc95x5zirrqp, profile cmwwreg8s0001zk95zyuwv772, INCOMPLETE, weightedScore=NULL, completeness=0.0000, isCurrent=1, revision=1, sourceFingerprint=4223a035..., businessTimezone=UTC, 3 KPI rows NOT_APPLICABLE, 0 evidence. Evidence: C:\Users\attef\AppData\Local\Temp\opencode\p4-clone\daily-proof.json.

## Complete CALCULATED daily result (2026-11-26)
- Setup fixes on disposable clone (proof config): ended old job-title mapping cmwwrgxs8000jzk95s8h2v4vc effectiveTo 2026-11-19; created new JOB_TITLE mapping cmwwrwoyc001rzk95rv7djgqi for profile cmwwrtrdk000rzk95z9dcxxhb effectiveFrom 2026-11-20; created 3 missing KPI eligibilities (endpoint corrected to /performance/kpi-eligibility, isEnabled=true, isRequired=true); activated 3 DRAFT targets and 3 DRAFT scoring rules via HTTP activate endpoints.
- Controlled profile: P4C_1795650300 (cmwwrtrdk000rzk95z9dcxxhb, MAINTENANCE, ACTIVE). KPIs: MAINT_RESPONSE_TIME_AVG (cmwwrtrhv000tzk95uje5iq44, MINUTES, LOWER_IS_BETTER), MAINT_REPAIR_TIME_AVG (cmwwrtrm8000vzk95rq79irkq), MAINT_REPEAT_FAILURE_RATE (cmwwrtrpu000xzk956lez44qb, PERCENT). Targets ACTIVE 15/45/50. Rules ACTIVE INVERSE_LINEAR LOWER_IS_BETTER. Weights ACTIVE 40.0000/35.0000/25.0000 (total 100.0000).
- Controlled fixtures (disposable clone): maintenance_personnel p4prf_mp1 for operationalPersonId cmv5vr7gs000icc95x5zirrqp; machine_responsibility_assignment p4prf_mra1 machine cmupglw1i01lulc953bab25md PRIMARY ACTIVE 2026-01-01..null; maintenance_task p4prf_task1 DIRECT/MACHINE COMPLETED 2026-11-20T08:00-12:00 assignedTo user cmv5vr7jp000kcc95kv9hhdxj; execution session p4prf_sess1; downtime_logs p4prf_dl1 (detected 08:00, response 08:10, repair 08:15-08:45, 45m, repeat=0) and p4prf_dl2 (detected 10:00, response 10:20, repair 10:25-11:25, 85m, repeat=1).
- Recalc command: POST /api/v1/performance/recalculate/daily dailyResultId=cmwwry2sc001uzk95rws0c6ie reason=CONFIGURATION_CORRECTION clientRequestId=p4-complete-recalc-2 => run cmwws2mnb002bzk95kk8p6hgv COMPLETED, calculated=1, incomplete=0, notApplicable=0, failed=0.
- DB current result: cmwws2myy002czk95hde8bgdr, 2026-11-20, person cmv5vr7gs000icc95x5zirrqp, profile cmwwrtrdk000rzk95z9dcxxhb, CALCULATED, weightedScore=80.0000, completenessPercent=100.0000, isCurrent=1, revision=3, configurationCoverageStatus=READY_FOR_SCORING, sourceFingerprint=261dbf26c7aca10d07377607ddff988b18b1f1b7b488c2cfc9605cf370aa28c4, calculationRunId=cmwws2mnb002bzk95kk8p6hgv.
- Revision history: rev1 cmwwrtt67001mzk955k03v1wn SUPERSEDED INCOMPLETE NULL 0% profile old; rev2 cmwwry2sc001uzk95rws0c6ie SUPERSEDED INCOMPLETE NULL 0% profile P4C; rev3 cmwws2myy002czk95hde8bgdr CALCULATED 80.0000 100% current.
- KPI rows (all CALCULABLE): MAINT_RESPONSE_TIME_AVG raw=15 score=90 weight=40.0000 contribution=36.000000 evidence=2; MAINT_REPAIR_TIME_AVG raw=45 score=90 weight=35.0000 contribution=31.500000 evidence=2; MAINT_REPEAT_FAILURE_RATE raw=50 score=50 weight=25.0000 contribution=12.500000 evidence=2.
- Independent arithmetic: 90*0.40=36.0000, 90*0.35=31.5000, 50*0.25=12.5000, sum=80.0000 == persisted weightedScore. WEIGHTED_CONTRIBUTION_SUM_MISMATCHES=0 (for this scenario). FINAL_SCORE_MISMATCHES=0 (for this scenario).
- Evidence persistence: 6 rows in performance_evidence_references for result, API GET /performance/daily/:id/evidence returns 6 rows referencing DowntimeLog p4prf_dl1/p4prf_dl2.
- HTTP read verification: GET detail returns CALCULATED/80/100/rev3/current=true; GET kpis returns 3 rows with matching values; GET evidence returns 6 rows.

## Gates still not executed / not passed
- Full migration data-integrity comparison over all required tables/fingerprints; official canonical permission seed path/idempotency; full weight-set runtime matrix and lock/failure behavior; weight-set frontend/browser; complete evidence persistence 201/5001/20001/100000/boundary/above-ceiling; sequential idempotency; concurrent A/B same-day and overlapping; recalculation atomicity/failure/concurrency; Phase 2/3 equivalence on canonical production OEE and additional maintenance KPIs; business-day/timezone/night-shift; historical eligibility/coverage; ownership/fencing/stale recovery; automatic scheduler clone multi-instance; full runtime matrix; clone browser EN/AR; fresh full regressions/builds/checks; release coordination/production gates; final 80-section closeout.

## Scoring correctness verification (2026-11-26, continued)
- Rules (ACTIVE, rev1, profile cmwwrtrdk000rzk95z9dcxxhb): RESPONSE INVERSE_LINEAR LOWER_IS_BETTER min=0 max=100 targetScore=80 floor(best)=10 target(mid)=20 ceiling(worst)=40 clamp 0-100; REPAIR same mode min0 max100 target80 floor30 target60 ceiling90; REPEAT same min0 max100 target80 floor0 target20 ceiling100.
- Independent calculation per engine formula: RESPONSE raw15 <= mid20 => ratio=(15-10)/(20-10)=0.5, score=100+(80-100)*0.5=90. REPAIR raw45 <=60 ratio=0.5 score=90. REPEAT raw50>20 ratio=(50-20)/(100-20)=0.375 score=80+(0-80)*0.375=50. Contributions 36/31.5/12.5, total 80.0000. Matches persisted DB and KPI explanations exactly.
- INDIVIDUAL_KPI_SCORE_RECONCILIATION=PASS (this 3-KPI scenario). SCORING_FORMULA_MISMATCHES=0. Scores are 90 not 100 at raw==configured target because targetScore=80 by rule design (100 at best/floor); this is configured behavior, not a defect.

## Source change detection + explicit recalculation (2026-11-26)
- Baseline: rev3 cmwws2myy002czk95hde8bgdr CALCULATED 80.0000/100 isCurrent=1 fp=261dbf26...
- Controlled source change (disposable clone, fixture): downtime_logs p4prf_dl1 responseStartedAt changed 08:10:00Z -> 08:05:00Z (updatedAt set). Rev3 remained unchanged before recalc (verified via API).
- Source-status: GET /performance/daily/cmwws2myy002czk95hde8bgdr/source-status => SOURCE_CHANGED, stored=261dbf26..., current=8490d3a5...
- Phase 2 preview after change: MAINT_RESPONSE_TIME_AVG raw=12.5 n=25 d=2 ev=2 CALCULABLE (expected (5+20)/2=12.5).
- Phase 3 simulate after change: provisional=82 comp=100; RESPONSE raw=12.5 score=95 wc=38, REPAIR 45/90/31.5, REPEAT 50/50/12.5.
- Explicit recalc: POST /performance/recalculate/daily {dailyResultId:cmwws2myy002czk95hde8bgdr, reason:DATA_CORRECTION, clientRequestId:p4-src-change-recalc-1} => run cmwwsddsk002nzk951sbmujop COMPLETED calc=1 inc=0 src=0 unchanged=0. Run metadata includes reason DATA_CORRECTION.
- Rev4 cmwwsddxi002ozk95vcmp5bxl: CALCULATED 82.0000/100 isCurrent=1 rev4 fp=8490d3a5... KPI rows RESPONSE 12.5/95/38 ev2, REPAIR 45/90/31.5 ev2, REPEAT 50/50/12.5 ev2.
- Rev3 preserved: SUPERSEDED 80.0000/100 isCurrent=0 fp=261dbf26... KPI snapshots unchanged (RESPONSE 15/90/36), 6 evidence rows still present. Rev4 has 6 own evidence rows. HISTORICAL_REVISION_LOSS=0 (observed).
- Gates evidenced (scenario): SOURCE_CHANGE_DETECTION=PASS, EXPLICIT_RECALCULATION_RUNTIME=PASS, HISTORICAL_SNAPSHOT_IMMUTABILITY=PASS (observed), LATE_DATA_RUNTIME=partial (source change detected+recalc; full late-arrival workflow still pending).

## Request idempotency contract investigation/fix (2026-11-26)
- Observed risk: same calculate request (same date/person/scope, no clientRequestId) returned old COMPLETED run cmwwrtszn001lzk95y46lqi2p (idempotent=true) even after current result advanced to rev4 in a different run. This was stale-presentation risk.
- Fix (worktree code, rebuilt/restarted APIs 4310/4311): idempotent existing-run responses now include stale boolean (true when run results superseded or current result for same scope/date produced by different run). Added conflict detection: same clientRequestId with different request payload (different requestKeyHash, same company/branch/triggerType) rejected 409 performance.conflictingRequestIdentity.
- Verified after fix: replay same key+payload => same run idempotent=true stale=true. New clientRequestId after source change => new run idem=False COMPLETED calc=0 unchanged=1 src=0 (not blocked). Conflicting same clientRequestId different date => 409 conflict rejected. CONFLICTING_REQUEST_IDENTITY_REJECTED=YES (this case). LEGITIMATE_RECALCULATION_BLOCKED_BY_OLD_KEY=0 (via new clientRequestId or recalculate endpoint).
- Remaining contract gaps: UI does not consume stale flag (stale-result presentation risk remains in UI until frontend updated); deterministic key without clientRequestId still returns old idempotent run (with stale flag) rather than creating fresh calculation - documented behavior; full 8-scenario contract matrix not fully executed; request-key retention/replay semantics need formal doc.

## Runtime process changes (necessary)
- Rebuilt apps/api (tsc) twice and restarted API A/B on 4310/4311 to pick up fixes. Health 200/200 after restarts. Same DB/env/scheduler-disabled settings. No other-agent processes touched.

## Failed recalculation atomicity (2026-11-26)
- Baseline protected: rev4 cmwwsddxi002ozk95vcmp5bxl CALCULATED 82.0000/100 isCurrent=1 fp=8490d3a51fba7258 3 KPI 6 evidence.
- Controlled clone-only failure: created trigger dbo.trg_p4_fail_recalc (AFTER INSERT on employee_performance_daily_kpi_results) THROW 51000 'P4_CONTROLLED_FAILURE' when inserted dailyResult belongs to person cmv5vr7gs000icc95x5zirrqp 2026-11-20 revision=5. Source changed (dl1.responseStartedAt back to 08:10:00Z) so recalc attempted rev5 write. POST /performance/recalculate/daily dailyResultId=rev4 reason=DATA_CORRECTION clientRequestId=p4-fail-recalc-2 => HTTP 201 run cmwwsyg9y00026o95970k3ill COMPLETED_WITH_ERRORS eligible=1 calc=0 inc=0 failed=1 unchanged=0 src=0 errorSummary contains P4_CONTROLLED_FAILURE.
- Preservation verified: rev4 still isCurrent=1 CALCULATED 82.0000 fp=8490d3a51fba7258; revisions 1-4 unchanged; no rev5 result row; no rev5 KPI rows; no rev5 evidence rows. PARTIAL_SUPERSESSION_ROWS=0, ORPHAN_SNAPSHOT_ROWS=0.
- Trigger dropped (verified absent). Successful retry: POST recalculate dailyResultId=rev4 reason=DATA_CORRECTION clientRequestId=p4-fail-recalc-retry-1 => run cmwwszbly00066o95lgwa94v3 COMPLETED calc=1. Rev5 cmwwszbvf00076o95o0fu7wfr CALCULATED 80.0000/100 isCurrent=1 fp=261dbf26c7aca10d (matches expected raw15/score90 after 08:10 revert) with 6 evidence rows; rev4 SUPERSEDED 82.0 preserved.
- Gates evidenced (scenario): FAILED_RECALCULATION_PRESERVES_CURRENT=PASS, RECALCULATION_ATOMICITY=PASS, SNAPSHOT_TRANSACTION_ATOMICITY=PASS (real SQL tx via trigger THROW rollback), HISTORICAL_REVISION_LOSS=0. Test-only trigger removed.

## Multi-instance concurrency (2026-11-26, partial)
- Scenario 1 (same employee/day, different request keys, simultaneous A:4310/B:4311): clientRequestId p4-conc-same-day-A -> 201 run cmwwt0nn7000i6o95gkt2g80y COMPLETED calc=0 unchanged=1; p4-conc-same-day-B -> 201 run cmwwt0nrp0000t095mp2hxifa COMPLETED calc=0 unchanged=1. No 500/constraint error. DB: 5 revisions total for person/day, 1 current (rev5), current has 3 KPI/6 evidence rows. DUPLICATE_CURRENT_RESULTS=0.
- Remaining concurrency scenarios NOT YET EXECUTED: different employees same day, overlapping branch+individual, concurrent recalculation, calc+recalc overlap, stale revision request, conflicting same identity different payload (sequential 409 already proven), scheduled+manual overlap, SQL uniqueness conflict handling, deadlock handling, retry after transient failure.


## DB-backed request identity protection (2026-11-26, code+clone applied)
- Added `clientRequestHash` NVARCHAR(128) NOT NULL = sha256([companyId,branchId,clientRequestId,"DAILY"]) to PerformanceCalculationRun in unreleased Phase 4 migration, schema, and batch service. Added DB UNIQUE `p4_run_client_request_uq` on `clientRequestHash` (SQL Server key-length safe). Clone DB altered (12 rows populated, 0 bad, constraint added). Clone _prisma_migrations checksum updated for modified unreleased migration: `cae6b36f5649069b9468be29740d248d3a2a03f317f613e97ad2a4905b6fed36`. MUST revalidate final migration checksum against fresh owned baseline before any prod apply; migration unreleased/applied only to owned clone.
- Batch service now computes/stores clientRequestHash for base and retry runs; P2002/unique conflict on same clientRequestId different payload returns 409 `performance.conflictingRequestIdentity`. Pre-insert lookup remains as early check; DB constraint is authoritative boundary.
- Per-employee transient retry (P2034/P2002/deadlock/write conflict/serialization, 3 attempts, 50ms*attempt backoff) added in batch loop; after transient exhaustion rechecks current result to avoid false failure. Prisma generate+API build+restart done (4310/4311 healthy).

## Concurrent mutation scenarios (2026-11-26, partial)
- **Concurrent first-result creation (same uncalculated employee/day, different clientRequestIds, A/B simultaneous):** candidate cmum01608000rf495bnptby7b 2026-11-20 had 0 rows. A=4310 clientRequestId p4-conc-first2-A => 201 run cmwwthmp800008c9507l3e5w1 COMPLETED calc=0 inc=1 failed=0 unchanged=0. B=4311 p4-conc-first2-B => 201 run cmwwthmqj0000p895l5upmqba COMPLETED calc=0 inc=0 failed=0 unchanged=1. DB: 1 row rev1 isCurrent=1 INCOMPLETE NULL runId=A, 0 KPI. DUPLICATE_CURRENT_RESULTS=0. (Prior attempt before fix showed P2034 deadlock causing run FAILED; fixed by transient retry.)
- **Concurrent recalculation same current result (source changed 08:10->08:05, different clientRequestIds, A/B simultaneous):** A p4-conc-recalc-A => 201 run cmwwtikue00038c95pal484ia COMPLETED unchanged=1. B p4-conc-recalc-B => 201 run cmwwtikv80003p895pab52064 COMPLETED calculated=1. DB: rev6 cmwwtimlv0004p895tus57wak isCurrent=1 CALCULATED 82.0000 fp 8490d3a51fba7258 (same as rev4), rev5 SUPERSEDED 80.0 preserved, 3 KPI/6 evidence on rev6. DUPLICATE_CURRENT_RESULTS=0, ORPHAN_SNAPSHOT_ROWS=0, HISTORICAL_REVISION_LOSS=0.
- **Same clientRequestId conflicting payloads concurrent (A/B):** same clientRequestId p4-conc-same-cid-conflict, A date 2026-11-21 => 201 COMPLETED, B date 2026-11-22 => 409 `performance.conflictingRequestIdentity` body `{"success":false,"statusCode":409,"message":["clientRequestId already used with a different request payload"],"messageKey":"performance.conflictingRequestIdentity"}`. DB constraint p4_run_client_request_uq enforced.
- **Stale revision request after replacement committed:** recalc superseded rev5 (rev6 current) clientRequestId p4-stale-rev-test => 201 run cmwwtk6ob00078c958ynw63tf COMPLETED unchanged=1; rev6 still current, no new revision.
- **Different employees same day (A/B simultaneous):** cmut6rqs50002ec95b2xe6f1b and cmut6swo50004ec95p5gc0swe 2026-11-20 => both 201 COMPLETED incomplete=1; DB 1 current each. No interference.
- **Not yet executed:** concurrent calculation+recalculation overlap, branch-wide+individual overlap, scheduled+manual overlap, SQL uniqueness conflict handling (beyond observed P2002/P2034 retry path), real SQL deadlock handling scenario with proof, retry after transient failure (partially observed), full 11-scenario matrix with DB inspection after each.


## Continuation 2026-11-26 (concurrency hardening / stale contract / frontend)

### Code changes (worktree, rebuilt/restarted APIs 4310/4311 healthy 200)
- `clientRequestHash` now includes `triggerType`: `sha256([companyId,branchId,triggerType,clientRequestId,"DAILY"])`. Runtime clone hashes recomputed (22 rows, 0 bad). Migration/schema already had NVARCHAR(128) column+unique; migration checksum unchanged `cae6b36f5649069b9468be29740d248d3a2a03f317f613e97ad2a4905b6fed36`.
- Retry allocation hardened: failed logical request retries allocate deterministic `sys-retry:<parent>:attempt:N` with parentClientRequestId/attempt metadata; attempt counting includes retry children; reserved clientRequestId prefix rejected; retry bounded.
- Transient exhaustion semantics fixed: no UNCHANGED fallback without equivalence proof; exhaustion records `failed+=1`, error `code=TRANSIENT_CONCURRENCY_EXHAUSTED`, `transientExhausted=true`.
- Stale revision contract: recalculate resolves requested superseded revision to current logical identity with explicit audit/response fields `requestedDailyResultId, requestedRevision, requestedRevisionWasStale, resolvedToCurrentLogicalIdentity`.
- Frontend daily page: sends clientRequestId per intentional action, handles stale/idempotent stale response, shows amber stale notice, refreshes canonical current result; EN/AR `staleResponseNotice` key added.

### Runtime proofs
- **Stale revision contract (PASS, scenario):** POST recalculate dailyResultId=cmwwtimlv0004p895tus57wak (superseded rev6) reason=DATA_CORRECTION clientRequestId=p4-stale-contract-check-1 => 201 run cmwwu9q5e0000l0956fnndz51 COMPLETED calculated=0 unchanged=1. Response/metadata include requestedDailyResultId=cmwwtimlv0004p895tus57wak, requestedRevision=6, requestedRevisionWasStale=true, resolvedToCurrentLogicalIdentity=true. Current rev7 remained isCurrent=1 CALCULATED 80.0000.
- **Retry exhaustion without false UNCHANGED (PASS, scenario):** source change dl1.responseStartedAt 08:10->08:12Z; trigger `trg_p4_transient_exhaust` THROW 50001 'write conflict simulated P4_TRANSIENT_EXHAUST' for person cmv5vr7gs000icc95x5zirrqp 2026-11-20 revision>=8. POST recalculate rev7 clientRequestId=p4-transient-exhaust-1 => 201 run cmwwuad4x0002l095adl95zx7 COMPLETED_WITH_ERRORS eligible=1 calculated=0 failed=1 unchanged=0, errorSummary `[{"employeeId":"cmv5vr7gs000icc95x5zirrqp","dateKey":"2026-11-20","code":"TRANSIENT_CONCURRENCY_EXHAUSTED","message":"write conflict simulated P4_TRANSIENT_EXHAUST","transientExhausted":true}]`. DB: no rev8 created; rev7 still isCurrent=1 CALCULATED 80.0000; rev1-6 preserved. Trigger dropped; dl1 restored to 08:10Z. Subsequent retry `p4-after-exhaust-retry-1` accepted (201 run cmwwuaty5000al0959nyavu13). FALSE_UNCHANGED_AFTER_FAILURE=0 for this scenario; ORPHAN_SNAPSHOT_ROWS=0.

### Clean-baseline migration validation (PASS, core)
- Fresh restore from `C:\Users\attef\AppData\Local\Temp\opencode\p4-clone\ATsoftERP_P4RUNTIME_20251126_021044.bak`? (see prior section: actual backup `ATsoftERP_P4RUNTIME_20261126_021044.bak`) to `ATsoftERP_P4FINALMIG_20261126_0400`. Pre-migration: Phase 4 migration absent; captured operational/inventory counts/fingerprints. `prisma migrate deploy` applied `20261125120000_add_performance_daily_engine_phase4` once; checksum `cae6b36f5649069b9468be29740d248d3a2a03f317f613e97ad2a4905b6fed36`; idempotent re-run "No pending migrations to apply". Post-migration fingerprints matched captured scope; inventory sums unchanged. Schema objects/uniques/FK/decimal precision verified. `FINAL_MIGRATION_CLEAN_BASELINE_PROOF=PASS` (core), `FINAL_MIGRATION_CHECKSUM_VERIFIED=YES`, `FINAL_MIGRATION_APPLIED_EXACTLY_ONCE=YES`, `UNEXPECTED_MIGRATION_MUTATIONS=0` (captured scope), `INVENTORY_MOVEMENT_DELTA=0`, `INVENTORY_BALANCE_DELTA=0`.
- Column length note: nvarchar max_length reported in bytes by SQL Server (256 bytes = nvarchar(128)); schema/migration/DB consistent at nvarchar(128). Exhaustive row-state fingerprint extension for every named table still required.

### Still open (not PASS)
- Full concurrency matrix remaining scenarios; concurrent retry-attempt allocation runtime proof; same-key replay while RUNNING; partial-run retry preserving successful employees; controlled SQL uniqueness collision/deadlock scenarios with DB inspection per scenario.
- Full migration row-state fingerprints across all required tables; final schema parity doc.
- Canonical permission seed official path/idempotency/runtime artifacts.
- Incomplete-result semantics including `cmwwrgyee000mzk95rc3x24xn` and all required cases.
- Atomic weight-set governance full matrix/frontend/browser.
- Evidence scale 201/5001/20001/100000/boundary/above-ceiling + consistency.
- Production KPI/OEE parity and Phase 2/3/4 equivalence; canonical source correction workflow.
- Business-day/historical eligibility/coverage reconciliation.
- Ownership/lease/heartbeat/fencing/stale-worker protection.
- Automatic scheduler real timer/bounded retry/partial recovery/multi-instance.
- All remaining original runtime gates.
- Browser EN/LTR + AR/RTL proof.
- Fresh final full regression/validation/builds.
- Coordinated production release and 80-section closeout.


## Continuation 2026-11-26b (web rebuild + canonical seed)

- Web rebuilt (`npm run -w apps/web build` PASS) after toast type fix; proof web 3310 restarted and returned 200. Stale-response UI code is in served bundle (browser interaction proof still pending).
- Official canonical seed mechanism executed on runtime clone (`apps/api prisma/seed/seed.ts` via ts-node --transpile-only, SQL auth to owned clone): first run completed successfully ("Permissions: 892 created, Number sequences: 53 created, Seed completed successfully"). Second identical run completed successfully (idempotent). DB verification: `SELECT COUNT(*) FROM permissions WHERE [key] LIKE 'performance-%'` = 41; SUPER_ADMIN role has 41/41 performance-* grants. CANONICAL_PERMISSION_SEED=PASS (clone, official path), PERMISSION_SEED_IDEMPOTENCY=PASS. Unrelated-permission/privilege-escalation diff audit beyond seed's intended all-to-SUPER_ADMIN behavior still needs explicit evidence capture.

## Final isolated runtime proof (2026-11-29)

### Database and process scope

- SQL clone: `ATsoftERP_P4FINALMIG_20261129_035000` on the task-owned SQL Server instance; Phase 4 migration checksum `2bc91c33cae0b3cf3d6382b735ee011609c503bbd82f5ccbe8850b1ab8f7fb02`.
- API `4310`: task-owned listener PID `36152`, scheduler disabled, used for tenant/permission and browser rewrite proof.
- API `4311`: task-owned scheduler-enabled listener used only for startup, fencing, and stale-lease proof; stopped after evidence capture.
- Web `3310`: task-owned Next dev server used only for EN/LTR and AR/RTL browser proof; stopped after screenshots. Temporary token file and temporary rewrite removed, `next.config.mjs` restored to baseline hash `CADBADFE8C2B5AEC995836F216F267CEB599959881B87DC4DA0EF7454CDD279E`.
- No shared-runtime, Production, port `3000`, or port `4000` process was modified or restarted.

### Evidence scale and boundary matrix

- `201` evidence: HTTP `201`, `CALCULATED`, 603 evidence rows, weighted score `80.5625`, current revision 3.
- `5001` evidence: 15003 evidence rows, weighted score `80.5025`.
- `20001` evidence: 60003 evidence rows, weighted score `80.5000`.
- `100000` evidence: 300000 evidence rows, weighted score `80.5000`.
- `100001` / above ceiling: HTTP `201`, `INCOMPLETE`, `EVIDENCE_INCOMPLETE_OR_TRUNCATED`, 0 evidence rows, NULL weighted score, `evidenceHardMaxExceeded` recorded in all three KPI exclusion payloads.
- Half-open source windows: midnight rows were assigned to `2026-11-25`, not `2026-11-24`; 83 zero-minute rows at `2026-11-25T00:00:00` were excluded from the prior day.

### Ownership, retry, and recovery

- Partial failure created `COMPLETED_WITH_ERRORS` with `partialRecovery.retryRequired=true`; the bounded retry preserved the parent request identity and recorded attempt lineage, previous run ID/attempt number, and parent client request ID.
- Deterministic scheduled runs were idempotent across startup and stale-lease takeover; a foreign lease was fenced and could not trigger a new scheduled run.
- All functional matrix runs returned HTTP `201`; failed/partial outcomes were represented in domain status and persisted evidence/exclusion fields rather than masked as success.

### Tenant/permission proof

- Allowed own-context detail and evidence reads: HTTP `200`.
- Foreign result ID detail, evidence, and recalculation: HTTP `404` with `performance.dailyResultNotFound`.
- Spoofed foreign operational-context headers: HTTP `403 operationalContext.notAllowed`.
- No-permission read and execute: HTTP `403 auth.insufficientPermissions`.
- Cross-tenant person reference in an authorized Company B request: HTTP `201`, `eligibleEmployees=0`, result company/branch remained Company B, `B_RESULT_COUNT|0`.

### Browser proof

- EN/LTR: daily list and detail, score `80.56 / 100`, revision 3, KPI evidence counts `201`, KPI status `Calculable`, 0 console errors, 0 raw-key leaks.
- AR/RTL: `dir=rtl`, Arabic daily labels, `قابل للحساب`, revision history, 0 console errors, 0 raw-key leaks.
- Screenshots: `browser-en-ltr-detail.png` and `browser-ar-rtl-detail.png` in `C:\Users\attef\AppData\Local\Temp\opencode\p4-clone` with SHA256 values recorded in the execution checklist.

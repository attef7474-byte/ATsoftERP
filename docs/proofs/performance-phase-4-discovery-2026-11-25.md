# PERFORMANCE PHASE 4 DISCOVERY

Date: 2026-11-25
Branch: `feat/performance-daily-engine-phase-4`
Starting main: `f37958520ec0f3ccbcf2aec3266c188b851c8195`
Deployed Phase 3 runtime baseline: `1a5df8fc6951613818aa88ebaa53ccb688919010` (documentation-only difference from main)

## 1. Scope and authority

This report satisfies specification section 3. It was produced before any Phase 4 application-code change. The current code is the source of truth. No Phase 5 capability, aggregation, ranking, payroll, attendance, bonus, penalty, or automated employment decision is in scope.

## 2. Classification

| Capability | Classification | Evidence / decision |
|---|---|---|
| Phase 1 performance context resolution | EXISTS - REUSE | `PerformanceContextService.resolve(operationalPersonId, ctx, effectiveAt)` in `apps/api/src/modules/performance/context/performance-context.service.ts`. It enforces active assignment window, company/branch scope, job title, maintenance role, machine responsibilities and effective-dated profile mapping. Phase 4 must call it, not reimplement it. |
| Phase 2 raw KPI source adapters | EXISTS - REUSE | `PerformanceKpiPreviewService.preview()` in `apps/api/src/modules/performance/kpi-preview/performance-kpi-preview.service.ts`; handlers for MAINT_* and PROD_* KPI codes. Canonical OEE utilities are imported from `factory/production-analytics`. Phase 4 must not rewrite any KPI formula. |
| Phase 2 raw metric API/service | EXISTS - REUSE | `POST /api/v1/performance/kpis/preview`, guarded by `performance-kpi-preview:read`, returns raw value, numerator, denominator, evidence, exclusions, explanation and calculation version. |
| Phase 3 target resolution | EXISTS - REUSE | `PerformanceScoringService.resolveTargetForKpi()` and canonical `ProductionPerformanceTarget` fallback, both effective-dated. Phase 4 persists the resolved target snapshot. |
| Phase 3 scoring service/engine | EXISTS - REUSE | `computeKpiScore()` and `scoreToNumber()` in `performance-scoring.engine.ts`; `PerformanceScoringService.simulate()` composes context, readiness, raw preview, target, rule, weight and contribution. Phase 4 persists simulation output; it does not create a second scoring engine. |
| Phase 3 weight resolution | EXISTS - REUSE | `activeWeightsForProfile()` in `PerformanceScoringService`; effective-window, ACTIVE, profile-scoped weight rows. No automatic redistribution will be added. |
| Phase 3 profile readiness checker | EXISTS - REUSE | `profileReadiness()` and `configurationCoverage()` in `PerformanceScoringService`. READY_FOR_SCORING is required before a normalized CALCULATED result; otherwise an INCOMPLETE result with null score is persisted. |
| Effective-date handling | EXISTS - REUSE | Half-open window `effectiveFrom <= at < effectiveTo` used by context, targets, weights and rules. Phase 4 resolves all configuration at the exact performance date. || Historical configuration behavior | PARTIAL - EXTEND | Phase 3 config rows have revisions/supersedes but Phase 3 simulation is preview-only. Phase 4 must snapshot the resolved target, rule, weight and profile values into immutable result children so later config edits do not alter stored results. |
| Audit infrastructure | EXISTS - REUSE | `AuditService.logBusiness()` / `logWithClientBusiness()` with actor, scope, previous/next, reason and metadata. Phase 4 audits manual calculation, scheduled calculation, backfill and recalculation; it does not create one audit row per scheduled employee. |
| Database-backed concurrency/locking | EXISTS - REUSE | `sp_getapplock` pattern in `common/cost-purpose/overhead-allocation-boundary.ts`; Serializable transaction and P2002/P2034 handling in overhead allocation and production planning. Phase 4 adds a performance-specific lock resource per company/branch/date/employee. |
| Job/batch infrastructure | PARTIAL - EXTEND | No in-process cron/ScheduleModule/BullMQ exists. Real external scheduling exists only as Windows Task Scheduler scripts under `deploy/windows`; `scripts/windows` and `system-update` are zero-byte inactive placeholders. Phase 4 will implement an idempotent batch service and a scheduler capability endpoint/script, but will not activate a production schedule. |
| Calculation run authority | MISSING - ADD | No `PerformanceCalculationRun` model or endpoint exists. Run header required for trigger, status, counts, errors, engine version and idempotency. |
| Central daily result authority | MISSING - ADD | No daily/weekly/monthly persisted result model exists. Add one canonical `EmployeePerformanceDailyResult` authority only. |
| KPI result authority | MISSING - ADD | Add `EmployeePerformanceDailyKpiResult`, one row per daily result + KPI, with raw/target/rule/weight/score/contribution/version snapshots. |
| Evidence authority | MISSING - ADD | Add `EmployeePerformanceEvidenceReference`. Store source references and compact contribution/context only; never copy full operational records. |
| Recalculation / revision history | MISSING - ADD | Add revision number, `isCurrent`, `supersedesId`, recalculation reason, and DB-enforced filtered unique index allowing exactly one current revision per employee/day/context. Recalculation supersedes old result in the same transaction and never deletes history. |
| Idempotency | MISSING - ADD | Add deterministic `clientRequestId` on run and unique result identity; second identical calculate returns existing run/result unchanged. Application lock plus unique indexes protect simultaneous requests and multiple API instances. |
| Backfill | MISSING - ADD | Add bounded `dateFrom/dateTo` (maximum 31 days), explicit reason, scope and permission. No backfill runs during migration or in production automatically. |
| Scheduler | MISSING - ADD (NOT ACTIVATED) | Implement runnable scheduled-trigger service/endpoint and an installer script pattern, but keep production automatic schedule disabled. Production has zero profiles, so activation would be unsafe. |
| Daily performance UI | MISSING - ADD | Add `/admin/performance/daily` and `/admin/performance/calculation-runs` using the existing scoring page pattern, shared admin UI, RBAC, EN/AR, RTL/LTR. |
| Supervisor self/subordinate view | DEFER | Spec allows defer. Phase 4 targets authorized administrators/managers. No employee self-service or hierarchy-filtered supervisor view will be introduced without a dedicated authorization design. |
| Weekly/monthly/quarterly/annual aggregation | NOT REQUIRED / OUT OF SCOPE | Explicitly prohibited in Phase 4. No result model or route will be added. |
| Ranking, leaderboard, bonus, penalty, payroll, attendance, AI judgment | NOT REQUIRED / OUT OF SCOPE | Explicitly prohibited. No route, field, seed, translation or UI will be added. |
| Business-day authority | CONFLICT - RESOLVE | Schema and code contain no company/branch timezone, `businessDate`, `productionDate` or `shiftDate` authority. Resolution: use established server-local Windows business time. Logical performance date is stored as UTC midnight for deterministic identity; source window is the half-open local-day interval `[local 00:00, next local 00:00)`. Night-shift runs are included via the existing Phase 2 run/shift overlap adapter, which proportionally intersects the window. No per-employee timezone is invented. |
| Existing Phase 3 absence guards | CONFLICT - RESOLVE | Two Phase 3 specs assert that Phase 4 result models do not exist. These guards were correct for Phase 3 and must be deliberately replaced with Phase 4 presence/integrity guards, not silently bypassed or deleted. |## 3. Exact reusable call sequence

For one employee/day, Phase 4 calls:

1. `PerformanceContextService.resolve(employeeId, ctx, endOfPerformanceDate)`.
2. `PerformanceScoringService.profileReadiness(profileId, ctx, endOfPerformanceDate)`.
3. `PerformanceScoringService.simulate({ operationalPersonId, dateFrom: localDayStart, dateTo: localDayEnd }, ctx)` for one day.
4. Persist `simulate()` output within a transaction: header -> KPI snapshots -> evidence references -> audit.

`simulate()` already calls the Phase 2 raw adapter and the Phase 3 pure scoring engine with effective-dated target/rule/weight resolution. To avoid a second raw calculation, Phase 4 will additively expose the already-computed evidence array on the simulation output.

## 4. Exact gaps to add

### Models
- `PerformanceCalculationRun`
- `EmployeePerformanceDailyResult`
- `EmployeePerformanceDailyKpiResult`
- `EmployeePerformanceEvidenceReference`

### APIs
- `GET /performance/daily`
- `GET /performance/daily/:id`
- `GET /performance/daily/:id/kpis`
- `GET /performance/daily/:id/evidence`
- `GET /performance/daily/:id/revisions`
- `GET /performance/calculation-runs`
- `GET /performance/calculation-runs/:id`
- `POST /performance/calculate/daily`
- `POST /performance/recalculate/daily`
- `POST /performance/backfill/daily`
- `POST /performance/calculate/scheduled` (capability only; not enabled in production)
- `GET /performance/coverage/daily`

### Permissions
Seed and enforce distinct keys: `performance-result:read`, `performance-evidence:read`, `performance-run:read`, `performance-run:execute`, `performance-recalculate:execute`, `performance-backfill:execute`, `performance-schedule:execute`.

### UI
- `/admin/performance/daily`: server-filtered list, result detail, KPI breakdown, evidence, revision history, manual calculate and recalculation confirmation, coverage summary.
- `/admin/performance/calculation-runs`: scoped run history with status/counts/errors.

## 5. Governance checks applied

Applied active checks from `docs/governance/inspection-pitfalls-register.md`: P04 (no `_sum` in `findMany select`), P31 (LF/no trailing whitespace after staging), P32 (`QUOTED_IDENTIFIER ON` for filtered index migration), P42/P46 (explicit Jest testMatch from `apps/api`), P43 (web dependency provisioning in fresh worktree), P45 (permission seeds reconstructed from all seed files), P48 (AuditLog has no direct tenant columns), P52/P53/P56 (browser proof token/selector/result-label discipline), P58 (production has zero profiles; no manufactured production score). No destructive Git, database, or deployment operation has been performed.

## 6. Conclusion

Phase 3 authorities are sufficient and must be reused. Phase 4 is an additive persistence/orchestration/RBAC/UI slice. The implementation can proceed without redesigning KPI definitions, formulas, targets, weights or scoring rules.
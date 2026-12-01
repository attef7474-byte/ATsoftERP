# Employee Performance Phase 4 - Production Release (2026-12-01)

Status: **DEPLOYED and READ-ONLY VERIFIED (2026-12-01), scheduler disabled**. The authenticated read-only
Production proof was executed 7/7 inside the coordinator's existing ERP Edge session (section 11). Formal closure
and ownership relinquishment are recorded in `docs/proofs/performance-phase-4-final-closeout-2026-12-01.md`.

This record covers the Production release only. Gate evidence for the four mandatory release gates is recorded in
`docs/proofs/performance-phase-4-integrated-final-verification-2026-12-01.md`.

## 1. Release identity

| Item | Value |
|---|---|
| Release directory | `C:\ATsoftERP\App\perf-phase4-8d9008a1` |
| Deployed commit | `8d9008a115f57c244d8feb69a88fef5ed4fa1c8d` |
| Deployed source tree | `fdc6f949c67b2ddd2652f05fc00e1bfa1e6e3bda` |
| Integration branch | `integration/performance-daily-phase4-20261130030716` |
| Web build ID | `6lHR3J8V7X-fwdn7fQwWP` |
| Assembled at (UTC) | `2026-11-30T22:06:58Z` |
| Node runtime | `v22.17.1` |
| Baseline release | `C:\ATsoftERP\App\opcap-0f3b9aee` (commit `0f3b9aee976aa31c1e85b57e28e82b1f97cf0190`) |
| Scheduler | `PERFORMANCE_DAILY_SCHEDULER_ENABLED` absent; runtime logs `Daily performance scheduler disabled by environment.` |
| Authorized migrations | `20261125120000_add_performance_daily_engine_phase4`, `20261129130000_harden_performance_daily_phase4_audit_fixes` |
| Manifest | `C:\ATsoftERP\App\perf-phase4-8d9008a1\release-manifest.json` (payload SHA-256 list, `schedulerEnabled=false`) |

The release tree was assembled from the `opcap-0f3b9aee` payload (identical root/`api`/`web` manifests and
`package-lock.json`) with the integrated compiled API, Prisma schema/client, seed output, migrations and Web build
overlaid. Release-layout verification `ASSEMBLY=PASS`: 109 migration directories, exactly 2 Phase 4 migrations,
compiled API present at `api/src/main.js`, Prisma client schema present, Web build present.

Build/source parity verified by SHA-256:

| Artifact | Match |
|---|---|
| `api/src/main.js` vs integrated `dist/src/main.js` | identical |
| `app.module.js`, performance daily services/controller/read service | identical |
| `prisma/schema.prisma` vs integrated schema | identical (`B94DC65E2C04F7B4`) |
| `node_modules/.prisma/client/schema.prisma` vs release schema | identical |
| `api/.env` vs `opcap-0f3b9aee/api/.env` | identical |
| `web/package.json` vs integrated | identical |
| Migration file SHA-256 | `2BC91C33...F7FB02` / `05B1798E...C2EA` |

## 2. Pre-release backup

| Item | Value |
|---|---|
| File | `C:\ATsoftERP\Backups\ATsoftERP_DB_pre_perf_phase4_20261201_005145.bak` |
| Created (UTC) | `2026-11-30T21:51:45Z` |
| Options | `COPY_ONLY, CHECKSUM, INIT, FORMAT`; **no** `COMPRESSION` |
| Size | 96.80 MB (12378 pages) |
| SHA-256 | `95A583B4C7A1944AD20DA1263D8D66BC8F7EB5C6C546E4343ECE44C3FE8A3228` |
| `RESTORE HEADERONLY` | `IsCopyOnly=1`, `HasBackupChecksums=1`, `Compressed=0` |
| `RESTORE VERIFYONLY WITH CHECKSUM` | "The backup set on file 1 is valid." |
| Metadata | `...bak.meta.json` |
| Log | `db-clone-proof\production-release\production-backup.log` |

Two earlier aborted attempts (a PowerShell quoting fault that produced an empty 0-byte file and a `sqlcmd`
argument-parsing fault) were deleted; only the verified backup remains.

## 3. Production migration

Pre-migration Production state: 107 applied migrations, 0 pending, 0 Phase 4 tables.

### 3.1 First attempt (stopped, no schema change)

`prisma migrate deploy` run with the application runtime login (`atsofterp_dev`, `db_datareader` +
`db_datawriter`) failed with:

```
P3018 / Database error code: 262
CREATE TABLE permission denied in database 'ATsoftERP_DB'.
```

The runtime login was intentionally left least-privilege and **not** modified.

Zero-change proof: a canonical schema dump of Production (tables, columns/types/defaults, indexes, foreign keys)
taken immediately after the failed attempt was byte-identical to the pre-attempt dump — 6365 lines,
`DIFF_COUNT=0`, `NO_SCHEMA_CHANGE_FROM_FAILED_MIGRATION=True`. The interrupted ledger row carried
`applied_steps_count=0` with `finished_at=NULL`.

### 3.2 Recovery and successful deploy

The interrupted ledger row was cleared with the documented, non-destructive procedure
`prisma migrate resolve --rolled-back 20261125120000_add_performance_daily_engine_phase4` (see register `P109`;
the same pattern has precedent in the Phase 3 release), then `prisma migrate deploy` was re-run with the
privileged Windows integrated-security principal (database owner). Both authorized migrations applied:

```
Applying migration `20261125120000_add_performance_daily_engine_phase4`
Applying migration `20261129130000_harden_performance_daily_phase4_audit_fixes`
All migrations have been successfully applied.
```

No `db push`, no `migrate reset`, no checksum edit, no forced disconnection, no `ROLLBACK IMMEDIATE`.

### 3.3 Ledger and checksum verification

| Check | Result |
|---|---|
| Ledger rows | 132 total, 109 applied (`finished_at` set, `rolled_back_at` null), **0 unfinished** |
| Phase 4 migration applied | `2bc91c33cae0b3cf3d6382b735ee011609c503bbd82f5ccbe8850b1ab8f7fb02` (matches release file) |
| Corrective migration applied | `05b1798e13612c214bdd02e497c1f94a05282ecf11e583343ca6788b87c3c2ea` (matches release file) |
| `applied_steps_count` | 1 / 1 |

## 4. Schema and database options after migration

| Check | Result |
|---|---|
| Post-migration canonical schema dump | 6638 lines |
| Comparison with integrated clone schema | `DIFF=0`, `SCHEMA_IDENTICAL_TO_INTEGRATED=True` |
| Phase 4 tables | 9 / 9 present |
| Tables in database | 201 |
| `snapshot_isolation_state` | `1` (ON) |
| `is_read_committed_snapshot_on` | `0` (unchanged, deliberately OFF) |
| `compatibility_level` | 130 (unchanged) |

`ALLOW_SNAPSHOT_ISOLATION` is required because the published, checksum-locked corrective migration
`20261129130000` enables it and fails closed (`THROW 52001/52002`) if it cannot; it is the only database-option
delta versus the pre-release baseline. `READ_COMMITTED_SNAPSHOT` remains OFF, so no version store is populated
unless a snapshot transaction is explicitly opened (none is). No other global configuration was changed or retained.

Dumps: `db-clone-proof\gate04\schema-production-post-migration.txt`,
`db-clone-proof\gate04\schema-integrated.txt`.

## 5. Production seed

Command: `node prisma/seed/seed.js` from the release `api/` directory with
`SEED_ADMIN_EMAIL=admin@atsofterp.com`, `NODE_ENV=production`, and **no** `SEED_ADMIN_PASSWORD` (no password
change). Exit code 0.

Counts before -> after:

| Metric | Before | After | Delta |
|---|---|---|---|
| Permissions total | 860 | 914 | +54 |
| Permissions `ACTIVE` | 860 | 914 | +54 |
| Distinct permission keys | 860 | 914 | +54 |
| Number sequences | 73 | 73 | 0 (`SEQ_DIFF=0`) |
| Role-permission grants | 1357 | 1421 | +64 |
| Roles | 15 | 15 | 0 |
| Users | 25 | 25 | 0 |
| Companies | 48 | 48 | 0 |
| Branches | 17 | 17 | 0 |
| `performance*` permissions | 10 | 41 | +31 |
| `performance*` granted to `SUPER_ADMIN` | 0 | 41 | +41 |

Delta composition (54 added keys), all purely additive:

- 31 Employee Performance keys (`performance-kpi`, `performance-scoring-rule`,
  `performance-profile-kpi-eligibility`, `performance-weight`, `performance-run`, `performance-result`,
  `performance-recalculate`, `performance-backfill`, `performance-schedule`, `performance-evidence`,
  `performance-simulation`, `performance-kpi-preview`, `performance-kpi-coverage`,
  `performance-config-coverage`, `performance-target*`).
- 23 pre-existing catalog keys that had never been seeded into this database: `barcode-label:*` (6),
  `barcode-scan:*` (5), `barcode-printJobs:*` (4), `barcode-template:*` (2), `shift-handover:*` (4),
  `department:classify`, `inventory-valuation:activate`.

Safety checks:

- Permissions removed: **0**. Permission rows modified: **0** (all 54 are new inserts).
- Role grants removed: **0**. Added grants: 64, of which 64/64 belong to `SUPER_ADMIN`; `ADDED_NOT_SUPERADMIN=0`.
- All 41 performance permissions are `ACTIVE` and granted to `SUPER_ADMIN`.
- No user, company, branch, role or sequence was created, deleted or modified.

Logs and snapshots: `db-clone-proof\production-release\production-seed.log`, `seed-snapshot-pre.json`,
`seed-snapshot-post.json`, `seed-permissions-pre.txt` / `-post.txt`, `seed-sequences-pre.txt` / `-post.txt`,
`seed-role-grants-pre.txt` / `-post.txt`.

Note: the seed script requires `SEED_ADMIN_EMAIL` when the seeded admin already exists (`P110`); it was supplied
explicitly and no password reset occurred.

## 6. Service deployment

Rollback state was captured before any change
(`db-clone-proof\production-release\production-rollback-record.json`), recording the previous `AppDirectory`
(`opcap-0f3b9aee\api` and `\web`) and the exact rollback commands.

| Step | Result |
|---|---|
| `nssm set ATsoftERP_API AppDirectory ...\perf-phase4-8d9008a1\api` | exit 0, verified in registry |
| `nssm set ATsoftERP_Web AppDirectory ...\perf-phase4-8d9008a1\web` | exit 0, verified in registry |
| `Restart-Service ATsoftERP_API` | `GET /api/v1/health` **200** after 4 s |
| `Restart-Service ATsoftERP_Web` | `GET /` **200** after 2 s |
| Scheduler flag in service environment | `SCHEDULER_FLAG_IN_SERVICE_ENV=0` |
| Scheduler flag in release `api/.env` | `SCHEDULER_FLAG_IN_DOTENV=0` |
| Service executables | unchanged: `node.exe src/main.js` and `node.exe node_modules\next\dist\bin\next start -p 3000` |

Running processes after deploy (created `2026-12-01 01:07`):

- PID `24156` - `"C:\Program Files\nodejs\node.exe" src/main.js`
- PID `15068` - `"C:\Program Files\nodejs\node.exe" node_modules\next\dist\bin\next start -p 3000`

API start-up log confirms the Phase 4 routes are mapped and the scheduler is disabled:

```
Mapped {/api/performance/daily/:id/revisions, GET} (version: 1)
Mapped {/api/performance/calculation-runs, GET} (version: 1)
Mapped {/api/performance/recalculate/daily, POST} (version: 1)
Mapped {/api/performance/calculate/scheduled, POST} (version: 1)
[PerformanceDailySchedulerService] Daily performance scheduler disabled by environment.
Nest application successfully started
Server running on http://localhost:4000
```

## 7. Post-deploy smoke (unauthenticated, read-only)

| Request | Result |
|---|---|
| `GET http://localhost:4000/api/v1/health` | 200 `{"status":"ok",...}` |
| `GET /api/v1/performance/daily` | 401 (route registered, authentication required) |
| `GET /api/v1/performance/calculation-runs` | 401 |
| `GET /api/v1/performance/daily/{id}/kpis` | 401 |
| `POST /api/v1/performance/recalculate/daily` | 401 |
| `POST /api/v1/performance/calculate/scheduled` | 401 |
| `GET /api/v1/performance/source-status` (not a Phase 4 route) | 404 |
| `GET https://DELL/api/v1/health` (Caddy, internal TLS) | 200 |
| `GET https://DELL/` | 200 |

401 rather than 404 on every Phase 4 route proves the new controllers are registered in the running process;
404 on the non-existent path proves routing is not blanket-accepting.

## 8. Web build identity served in Production

| Route | HTTP | Notes |
|---|---|---|
| `/admin/performance/daily` | 200 | HTML references build ID `6lHR3J8V7X-fwdn7fQwWP` |
| `/admin/performance/calculation-runs` | 200 | |
| `/admin/performance/kpis` | 200 | |
| `/admin/performance/coverage` | 200 | |
| `/admin/performance/kpi-coverage` | 200 | |
| `/admin/performance/profiles` | 200 | |
| `/admin/performance/scoring` | 200 | |
| `/admin/production/performance-targets` | 200 | |

The served `/admin/performance/daily` HTML embeds the exact integrated build ID, confirming Production is serving
the assembled Phase 4 Web payload rather than cached or previous assets. `/performance` (without the `/admin`
prefix) correctly returns 404; the Phase 4 UI lives under `/admin/performance/*`.

## 9. Data integrity after release

| Check | Result |
|---|---|
| Rows in the 9 Phase 4 tables | all **0** (no synthetic business data) |
| `audit_logs` rows created in the release window | **0** |
| Most recent audit row | `2026-11-29 22:12:23` (before this release) |
| `operational_loss_reasons` | 9 rows, all created `2026-08-08` (pre-existing, untouched by the seed) |
| Users / companies / branches | 25 / 48 / 17 (unchanged) |

## 10. Rollback plan

Recorded and ready in `production-rollback-record.json`:

```
nssm set ATsoftERP_API AppDirectory C:\ATsoftERP\App\opcap-0f3b9aee\api
nssm set ATsoftERP_Web AppDirectory C:\ATsoftERP\App\opcap-0f3b9aee\web
Restart-Service ATsoftERP_API; Restart-Service ATsoftERP_Web
```

The Phase 4 migrations are additive (9 new tables; no column drops, renames or type changes), and no Production
business rows were written, so an application-only rollback is sufficient; a database restore from
`ATsoftERP_DB_pre_perf_phase4_20261201_005145.bak` remains available if ever required.

## 11. Authenticated read-only Production proof (executed 2026-12-01)

Status: **PASS**. The proof ran inside the coordinator's existing authenticated Microsoft Edge session at
`https://DELL` through the in-app browser tool. No debug port (9222/9223) was opened, no personal browser setting
was changed, no cookie/token/credential was exported or logged, no user process or tab was closed, and no
Production service was restarted. The page-scoped access token was read only inside the page context to issue
in-page `fetch` calls; it was never returned, printed or stored. The browser locale override used for the English
pass (`atsoft_locale` cookie and `localStorage.locale`) was removed afterwards and the session confirmed back on
the original Arabic/RTL default with no locale cookie.

Runtime identity observed: the served DOM carried the release build ID `6lHR3J8V7X-fwdn7fQwWP` on all three
pages, and the active operational context was the signed-in user's own scope (شركة رينجو / فرع صنعاء). No
`x-active-company-id` / `x-active-branch-id` value outside that scope was used.

The 7 mandatory checks were executed against the real pages and the real API:

| # | Check | Route / endpoint | Result | Language / direction |
|---|---|---|---|---|
| 1 | Daily list, English | `https://DELL/admin/performance/daily`; `GET /api/v1/performance/daily?performanceDate=2026-12-01&page=1&limit=50` | page **200**, API **200**; heading "Daily Performance", subtitle "Immutable daily performance results, evidence and recalculation history.", controls Performance Date / Employee / Department / Profile rendered, 0 rows (legitimate empty state; tables empty) | `lang=en`, `dir=ltr` |
| 2 | Daily list, Arabic | same route | page **200**; heading "الأداء اليومي", Arabic labels, active context "شركة رينجو / فرع صنعاء", 0 rows | `lang=ar`, `dir=rtl` |
| 3 | Calculation runs, both locales | `https://DELL/admin/performance/calculation-runs` | page **200** in both locales; heading "Calculation Runs" / "عمليات الحساب"; refresh action and 0 rows (empty state) | `en/ltr` and `ar/rtl` |
| 4 | KPI library, both locales | `https://DELL/admin/performance/kpis`; `GET /api/v1/performance/kpis?page=1&limit=20` | page **200**, API **200**; heading "KPI Library" / "مكتبة مؤشرات الأداء", declared raw-metric-only note, "New KPI" action, grid headers and "No data available" / "لا توجد بيانات" empty state | `en/ltr` and `ar/rtl` |
| 5 | Network and console | all three routes; `GET /api/v1/performance/profiles?page=1&limit=200`, `GET /api/v1/auth/me` | authenticated traffic only: daily **200**, kpis **200**, profiles **200**, `auth/me` **304/200**; **zero** performance `POST`/`PATCH`/`PUT`/`DELETE`; the only non-GET request in the walkthrough was the app-internal `POST /api/v1/auth/context/validate` -> **201** issued automatically on page load (non-mutating context validation, no audit or business row created); no console errors captured | `en` and `ar` |
| 6 | Scheduler disabled | `POST /api/v1/performance/calculate/scheduled` | **403** with `messageKey=performance.schedulerDisabled`, stable body `{success,statusCode,message,messageKey,requestId,timestamp}` | locale-independent |
| 7 | Error contracts and authentication | `GET /api/v1/performance/daily/__readonly_probe_not_a_real_id__`; unauthenticated and bogus-token `GET /api/v1/performance/daily`; `GET /api/v1/performance/source-status`; `GET /api/v1/health` | unknown id **404** `performance.dailyResultNotFound`; no token **401** `auth.tokenInvalid`; invalid bearer **401** `auth.tokenInvalid`; non-Phase-4 path **404**; health **200** | locale-independent |

Check 7 (`permission-denial`) of the original checklist is explicitly optional; it could not be executed in
Production because the only available Production principal is `SUPER_ADMIN` and creating a test user in
Production is prohibited. Compensating evidence is the integrated clone tenant/permission matrix
(`gate04-tenant-matrix-evidence.json`, `ALL_PASS=True`): a user without `performance-result:read` receives 403
`auth.insufficientPermissions` for read, KPI, evidence, runs, recalculate, calculate, backfill and scheduled, and
the Production 401/403/404 contract was verified separately in check 7. This limitation is carried into the
closeout as scope-limited, not as a Production PASS for permission denial.

Evidence captured (server-local screenshot files, no secrets):

| Capture | File |
|---|---|
| Daily, Arabic/RTL | `C:\Users\attef\AppData\Local\Temp\opencode-browser-9tzP9p\0\screenshot.jpeg` (35,686 bytes, 2026-12-01 04:01:37) |
| Calculation runs, Arabic/RTL | `C:\Users\attef\AppData\Local\Temp\opencode-browser-IiIqEk\0\screenshot.jpeg` (26,999 bytes, 2026-12-01 04:01:38) |
| KPI library, Arabic/RTL | `C:\Users\attef\AppData\Local\Temp\opencode-browser-zsriOj\0\screenshot.jpeg` (36,666 bytes, 2026-12-01 04:01:38) |
| Daily, English/LTR | `C:\Users\attef\AppData\Local\Temp\opencode-browser-0Zqcxb\0\screenshot.jpeg` (40,743 bytes, 2026-12-01 04:01:49) |
| Calculation runs, English/LTR | `C:\Users\attef\AppData\Local\Temp\opencode-browser-IfcCLJ\0\screenshot.jpeg` (39,503 bytes, 2026-12-01 04:01:50) |
| KPI library, English/LTR | `C:\Users\attef\AppData\Local\Temp\opencode-browser-arqj3b\0\screenshot.jpeg` (29,919 bytes, 2026-12-01 04:01:51) |

The DOM text, `lang`/`dir` attributes, heading text and HTTP status codes above are the primary evidence; the
screenshots are secondary visual corroboration.

### 11.1 Non-mutation proof after the walkthrough

A full sweep of every table carrying `createdAt` / `updatedAt` in `ATsoftERP_DB` was run after the proof:

- All 9 Phase 4 tables (`employee_performance_daily_results`, `employee_performance_daily_kpi_results`,
  `performance_calculation_runs`, `performance_daily_employee_outcomes`, `performance_daily_retry_attempts`,
  `performance_evidence_references`, `performance_evidence_staging_batches`, `performance_scheduler_decisions`,
  `performance_scheduler_locks`) contain **0 rows**.
- No business table received rows. The only writes in the window were authentication bookkeeping:
  two `audit_logs` rows with `action=LOGIN`, `entity=authentication-session` (2026-11-30 22:15:43 and
  2026-12-01 00:53:48) and the matching `users.lastLoginAt` for `admin@atsofterp.com` (00:53:48). Both are the
  coordinator's own sign-ins, not verification records; no test record was created.
- The 54 `permissions` rows timestamped 2026-11-30 22:06:03 are the authorized release seed (860 -> 914), which
  ran before the read-only proof window.

Definition used for the closure gate: `PRODUCTION_DATA_MUTATIONS=0` means zero business/domain writes and zero
synthetic test records; authentication bookkeeping from the operator's own session is disclosed above and is not
counted as a data mutation.

## 12. Limitations

- Permission denial (403 `auth.insufficientPermissions`) was not executable in Production with the single
  available `SUPER_ADMIN` principal; it is proven on the integrated clone tenant/permission matrix and is recorded
  as scope-limited. It is not claimed as a Production PASS.
- Because the 9 Phase 4 tables are empty, the lists legitimately rendered empty states. Row-detail, KPI-panel and
  evidence-panel interactions were not available without creating Production data, and none was attempted.
- The Production scheduler remains intentionally disabled; activation is not authorized.
- Employee Performance Phase 5 is not authorized.
- Root `npm run build` remains a pre-existing failure (empty `packages/shared/tsconfig.json`), unrelated to
  Phase 4; `build:api` and `build:web` pass.

## 13. Evidence index

| Evidence | Path |
|---|---|
| Backup + verification log | `db-clone-proof\production-release\production-backup.log` |
| Backup metadata | `C:\ATsoftERP\Backups\ATsoftERP_DB_pre_perf_phase4_20261201_005145.bak.meta.json` |
| Migration status (pre) | `db-clone-proof\production-release\production-migrate-status.log` |
| Failed deploy attempt | `db-clone-proof\production-release\production-migrate-deploy.log` |
| Privileged recovery + deploy | `db-clone-proof\production-release\production-migrate-resolve-rolledback.log`, `production-migrate-deploy-privileged.log` |
| Zero-change proof dumps | `db-clone-proof\gate04\schema-production.txt`, `schema-production-after-failed-migration.txt` |
| Post-migration schema comparison | `db-clone-proof\gate04\schema-production-post-migration.txt`, `schema-integrated.txt` |
| Seed log + snapshots | `db-clone-proof\production-release\production-seed.log`, `seed-*` |
| Release assembly | `db-clone-proof\production-release\release-assembly.log` |
| Release manifest | `C:\ATsoftERP\App\perf-phase4-8d9008a1\release-manifest.json` |
| Rollback record | `db-clone-proof\production-release\production-rollback-record.json` |
| Deploy log | `db-clone-proof\production-release\production-deploy.log` |
| Smoke log | `db-clone-proof\production-release\production-smoke.log` |
| Service logs | `C:\ATsoftERP\Logs\ATsoftERP_API.stdout.log`, `ATsoftERP_API.stderr.log`, `ATsoftERP_Web.*.log` |
| Read-only proof results | this document, section 11 (DOM, `lang`/`dir`, HTTP codes) |
| Read-only proof screenshots | `C:\Users\attef\AppData\Local\Temp\opencode-browser-9tzP9p`, `-IiIqEk`, `-zsriOj`, `-0Zqcxb`, `-IfcCLJ`, `-arqj3b` (`\0\screenshot.jpeg`) |
| Post-proof non-mutation sweep | this document, section 11.1 |

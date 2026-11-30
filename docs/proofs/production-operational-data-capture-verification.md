# Production operational data capture verification

## Release gates

The feature starts from `f37958520ec0f3ccbcf2aec3266c188b851c8195` on `origin/main`. The independent worktree uses branch `feat/production-operational-data-capture`. The separate Employee Performance worktree and branch were inspected for coordination and excluded from the implementation. No source files, processes, credentials, generated clients or databases owned by that effort were changed.

Production release was executed under direct coordinator authority after the implementation was verified on isolated loopback services. The exact validated main commit was deployed to `C:\ATsoftERP\App\opcap-0f3b9aee`; the earlier `perf-phase3-1a5df8fc` path was the pre-cutover runtime. Merge, migration, seed, deployment, authentication, browser proof, final reconciliation and ownership handover are certified in the post-deployment sections below.

## SQL Server and data preservation

A `COPY_ONLY`, `CHECKSUM` backup of `ATsoftERP_DB` passed `RESTORE VERIFYONLY WITH CHECKSUM` on 2026-11-26. It was restored to `ATsoftERP_OPCAP_PROOF_20261126023250` with separate data and log paths. Authentication, API and browser checks on 2026-11-29 used that isolated database and temporary proof-only credentials.

| Gate | Expected | Observed | Evidence |
| --- | --- | --- | --- |
| Additive migration | 13 capture tables, foreign keys and single-current-revision constraint | 13 tables, 49 foreign keys and one filtered unique index | `.tmp/opcap-proof/clone-before.txt`, `.tmp/opcap-proof/clone-after-ddl.txt` and SQL catalog query |
| Migration ledger | Exactly one completed feature migration with the file checksum | `20261126120000_add_production_operational_data_capture`, `6856b6f869b9c7ac5661f91e75b1de8a69d0d70ac0619eb9131f4933b708b957` | SQL `_prisma_migrations` query after `migrate resolve --applied` |
| Existing records | Counts unchanged through migration | 86 operational people, 22 maintenance requests, 15 executions, 4 production runs, 0 output events, 5 downtime logs, 0 segments, 125 inventory movements, 24 balances and 0 Performance definitions before and after | Clone evidence snapshots |
| Application side effects | Operational capture never posts canonical output, downtime, inventory or maintenance | Zero changes during the capture actions. A separately created clone fixture exercised the existing downtime link | `apps/api/scripts/operational-capture-proof.cjs` |
| Configuration | Five starter drafts with no overwrite | Seed created 5 and the second call created 0. Each category resolved and saved a reading after activation in the clone | Authenticated SQL and HTTP proof |

SQL Server reports declared maximum key-width warnings on inherited external ID widths. The feature retains the deployed types for foreign keys. The captured clone records and the benchmark completed with canonical ID lengths. SQL Server Express requires backups without compression.

## Functional gates

| Area | Expected workflow | Observed evidence |
| --- | --- | --- |
| Dynamic template definitions | Typed fields, configuration validation, sections, options and measurement bounds | All nine supported types wrote and read through HTTP. Zero and false survived. The disabled choice and invalid quantity were rejected. |
| Versioning and applicability | Deterministic scope precedence, atomic activation, historical immutability | Attempted same-scope overlap and change to active definition were rejected. Two versions resolved by date. Revision 1 retained its original field label. The rule tests cover equal-priority ties. |
| Business clock | Overnight observation belongs to the date of the shift start | Expected production date and shift were reconciled via HTTP for the clone's overnight fixture. Unit tests cover deterministic clock and range handling. |
| Materials, downtime, counters and quality | Relational children, scoped canonical links and exact calculations | Material 2.5 kg, linked downtime 2 minutes, counter rollover 7 and typed quality result persisted. Negative material quantity created no record. |
| Record workflow and audits | Retry-safe creation, validation, submission, supervisor review, approval, locking, correction, history and copy | Concurrent creates returned one record. Concurrent submissions allowed one transition. A department supervisor approved. Self-approval was denied. Correction kept its original locked revision. Copy received a new record number and omitted historical children. |
| Security | Enforce action permissions, scoped references, company and branch separation, rejection of archived writes and field spoofing | Authenticated HTTP tested denied create and print, foreign company/branch reads and mutations, sibling equipment, archived branch, missing JWT and spoofed lifecycle state. |
| Excel | Generated workbook, validation, read-only preview, atomic confirmation, repeated import and literal text export | Required-field validation rejected the incomplete workbook. Preview left counts stable. Repeat confirms and imports returned the same record number. Filtered export preserved formula-like string values as literal data. |
| Reporting | Current-revision counts, completeness and unit-grouped material data | The locked record reconciled to 1 record, 3/3 required readings and material total 2.5 kg. Time-bound reports and export ran at the benchmark scales. |
| Employee Performance boundary | No status or calculation dependencies | The source diff adds no Performance model, scheduler, API usage, score calculation or trigger. The read-only evidence contract is documented. |

The API integration runner is `apps/api/scripts/operational-capture-proof.cjs`. Web interactions run through `apps/api/scripts/operational-capture-browser-proof.cjs` against the built API and Web servers. Database credentials and session tokens were supplied in memory only.

## Authenticated browser and print

| Gate | Expected | Observed | Status |
| --- | --- | --- | --- |
| Arabic and English workspaces | Load entry, records, templates and reports using real role-bearing sessions | All four workspaces loaded in AR/RTL and EN/LTR with a persisted field absent from the source and labeled child sections | PASS |
| Template and F9 | Save and activate a new definition field and resolve scoped references | Added a field in the template editor, verified the PATCH and activation responses, and resolved all five categories by keyboard lookup | PASS |
| Record actions | Edit the same record, submit, review, approve, lock, correct, inspect history and copy | Observed the successful HTTP actions, the department supervisor's lifecycle actions and the separate copied record | PASS |
| Excel, filters and reports | Download, preview, confirm, filter, page and export from the live pages | Downloaded the worksheet and filtered XLSX, confirmed an upload, changed record filters and pages, and requested trends | PASS |
| Read-only user | Read records and deny template administration and write, print and export actions | Existing record rendered. Restricted actions were absent. Direct navigation to templates showed a permission state | PASS |
| Network and browser | Zero failed application requests or unexpected console errors | Zero failures. Chromium reported one expected missing root favicon. Proof-only reviewer and reader had read access to the existing appearance and notification shell resources | PASS |
| PDF | Bilingual A4 with complete measurements and child rows | Two A4 pages per language rendered visibly, with complete material, downtime and counter sections. The PDF text check found the dynamic field, material quantity and calculated counter delta | PASS |

The interaction sequence was exercised in English. The four workspaces, dynamic form hydration and A4 print were exercised in both languages. Proof artifacts reside in the feature worktree under `.tmp/opcap-proof/`, including `release-candidate-proof.log`, `pdf-validation.log`, the two PDFs, rasterized pages and per-workspace screenshots. Operation category display names follow the canonical company catalog. The current master stores one configured name per category.

## Benchmark

These are observed isolated HTTP request times from a single run with multiple template versions and starter categories. SQL setup used feature-owned fixtures.

| Records | List | Coverage | Trends | XLSX export |
| ---: | ---: | ---: | ---: | ---: |
| 100 | 219 ms | 158 ms | 122 ms | 206 ms |
| 1,000 | 118 ms | 293 ms | 313 ms | 858 ms |

See `.tmp/opcap-proof/release-candidate-proof.log`. These measurements describe the clone and its fixture distribution.

## Build and regression

- Prisma validate and generate passed for the additive schema. API and Web build logs are `.tmp/opcap-proof/api-build-final.log` and `.tmp/opcap-proof/web-build-final.log`.
- API regression passed 286 of 286 suites and 5,502 of 5,502 tests, with zero failures and skips. The new `operational-capture.domain.spec.ts` verifies template resolution, readings, clock, counters and state rules. Log `.tmp/opcap-proof/api-regression-resumed.log`.
- Web regression passed 142 of 142 suites and 2,617 of 2,617 tests, with zero failures and skips. The new `f9-shortcut-priority.test.ts` verifies keyboard priority and the updated navigation regression covers the four capture routes. Log `.tmp/opcap-proof/web-regression-final.log`.
- The Arabic and English catalogs use the typed nested Operational Capture namespace. The parity check verified 8,018 keys in each language and 12,108 resolved literal calls. The UI baseline passed. Logs `.tmp/opcap-proof/i18n-final.log` and `.tmp/opcap-proof/ui-baseline-resumed.log`.
- Route checker found 1,276 matches and zero mismatches. It returned its existing three malformed and three unresolved inventory call sites. Log `.tmp/opcap-proof/route-contract-resumed.log`.
- Applied standing checks for scoped selectors, pagination, SQL aggregates, native routes, same-origin API, env-only credentials, linked tenant predicates, archived context and semantic HTTP assertions. Applied PERSONNEL-P78-02 to the browser fixture's shell reads and PERSONNEL-P10-04 to verify line endings of newly tracked files. Added P59–P66 for SQL index settings, foreign-key widths, audit-column width, Express backup options, locale registration, A4 layout, F9 event ordering and repeated label IDs.

## Production status (final)

| Gate | Expected | Observed | Status |
| --- | --- | --- | --- |
| Parallel isolation and protected work | OPCAP work remains isolated from personnel and Performance work | Integration branch `release/opcap-20261129024955` at `0f3b9aee976aa31c1e85b57e28e82b1f97cf0190`; protected main worktree stayed on `fix/personnel-maintenance-integrity-r1` with unrelated personnel edits unchanged; no Performance Phase 4 migration or scheduler change | PASS |
| Release ownership | Direct exclusive authority before production mutation | Direct coordinator authorization recorded with SHA-256 `A250CA34210E53217C74C040F71E39E0B304FE1557A023934D400BD7324047F0`; Phase 4 migration and production scheduler explicitly not authorized | PASS |
| Latest main integration and push | Exact candidate pushed normally to origin/main | `MAIN_BEFORE=f37958520ec0f3ccbcf2aec3266c188b851c8195`, `MAIN_CURRENT=0f3b9aee976aa31c1e85b57e28e82b1f97cf0190`, `MAIN_PUSH=PASS`, independent remote SHA verification PASS | PASS |
| Backup and migration | Verified cutover backup and additive migration once | Backup `C:\ATsoftERP\Backups\opcap-pre-migration-0f3b9aee-20261130-014055.bak`, 101171200 bytes, SHA-256 `C26747C1BF4925E8E29A4B9026267BE422D74D477A62A77BC917AB04C9EFF703`, COPY_ONLY/CHECKSUM, `RESTORE VERIFYONLY WITH CHECKSUM=PASS`; migration `20261126120000_add_production_operational_data_capture` once, SHA-256 `6856b6f869b9c7ac5661f91e75b1de8a69d0d70ac0619eb9131f4933b708b957`, 13 tables, 49 foreign keys, one filtered current-revision index; Phase 4 migration absent | PASS |
| Exact deployment and runtime health | Deployed validated tree and healthy services | Runtime `C:\ATsoftERP\App\opcap-0f3b9aee`, commit/tree/build exact, 11 payload hashes matched, `BUILD_ID=Db9hfgHVlkRqSQf4Ilhs9`; API/Web/Caddy/MSSQL Running; NSSM paths point to the opcap runtime; `/api/v1/health 200`, `/login 200`, all four capture pages 200, anonymous capture APIs 401, served build manifest 200 | PASS |
| Authenticated production API | Real role-bearing session through the existing ERP Edge window | Visible DevTools Network on `/admin/dashboard`: `auth/me 200`, `auth/permissions 200`, `auth/contexts 200`, `auth/context/validate 201`, `auth/contexts/archived 200`; no cookies, tokens, headers, passwords or credential storage inspected | PASS |
| Authenticated production browser | EN/LTR and AR/RTL on all four capture routes | UI Automation on the existing authorized Edge window; console expression returned `dir=ltr/lang=en` and `dir=rtl/lang=ar` for entry, records, templates and reports; screenshots and network/console text retained in `.tmp/opcap-post-deploy-proof/` | PASS |
| Data integrity after proof | No synthetic operational data and unchanged protected data | All 13 capture tables remain 0 rows; `audit_logs` 5769 with max `2026-11-29 22:12:23.9210000`; protected fingerprint 178 lines expected, 178 actual, 0 diff; 22 capture permissions and 22 grants; capture sequence currentNumber 0 | PASS |
| Performance boundary | No Phase 4 mutation or scheduling | Existing `/admin/performance/scoring` page loaded EN/LTR with 3 performance API requests; no save or evaluation action; SQL Agent jobs matching performance/opcap/capture = 0; no enabled ATsoft Phase 4 scheduler task | PASS |

### Post-deployment network and UI evidence

The post-deployment proof used the existing authorized ERP Edge window (handle `395196`) and visible DevTools UI. No browser was restarted, no credential store was opened, and no cookie, token, password, or Authorization header was read. The console expression was:

`({dir: document.documentElement.dir || document.body.dir || 'unset', lang: document.documentElement.lang, bodyDirection: getComputedStyle(document.body).direction, title: document.title})`

| Locale | Route | Filter | Observed requests | Result |
| --- | --- | --- | --- | --- |
| EN | `/admin/production/operational-entry` | `operational-capture` | `0 / 40 requests` | no capture API call on load; `ltr`/`en` |
| EN | `/admin/production/operational-records` | `operational-capture` | `2 / 42 requests` | `records?page=1 200`, `templates?limit=100 200`; `ltr`/`en` |
| EN | `/admin/production/operational-templates` | `operational-capture` | `1 / 41 requests` | `templates?page=1 200`; `ltr`/`en` |
| EN | `/admin/production/operational-reports` | `operational-capture` | `1 / 41 requests` | `reports?kind=summary 200`; `ltr`/`en` |
| AR | `/admin/production/operational-entry` | `operational-capture` | `0 / 40 requests` | no capture API call on load; `rtl`/`ar` |
| AR | `/admin/production/operational-records` | `operational-capture` | `2 / 42 requests` | `records?page=1 200`, `templates?limit=100 200`; `rtl`/`ar` |
| AR | `/admin/production/operational-templates` | `operational-capture` | `1 / 41 requests` | `templates?page=1 200`; `rtl`/`ar` |
| AR | `/admin/production/operational-reports` | `operational-capture` | `1 / 41 requests` | `reports?kind=summary 200`; `rtl`/`ar` |

Reference lookup proof: in EN `operational-entry`, the `Operational category` F9 control was opened. The Network filter `references` showed two `references?page=1&limit=10&kind=categories` responses, both 200. No form was submitted and no record was created.

Console proof: all ten captures reported `0 messages in console`, `No errors`, `No warnings`, `No info` and `No verbose`. The DevTools Issues drawer on `operational-records` showed 8 page errors, all grouped as `Incorrect use of <label for=FORM_ELEMENT>`. They are retained as a separate accessibility finding and are not JavaScript, hydration or chunk failures.

Performance compatibility: `/admin/performance/scoring` loaded in EN/LTR with `3 / 40 requests`: `targets?page=1&limit=20 200`, `kpis?page=1&limit=200 200`, `profiles?page=1&limit=200 200`. No configuration was saved, no evaluation was generated, and no Phase 4 migration or scheduler was enabled.

### Final reconciliation after browser proof

| Check | Observed result |
| --- | --- |
| OPCAP tables | 13 tables, every row count 0 |
| Audit log | 5769 rows, max `createdAt=2026-11-29 22:12:23.9210000`; no new write during proof |
| Protected fingerprint | expected 178 lines, actual 178 lines, diff 0 |
| Permissions and grants | 22 OPCAP definitions, 22 SUPER_ADMIN grants, 0 unauthorized grants |
| Numbering | `PRODUCTION_OPERATIONAL_CAPTURE` currentNumber 0 |
| Phase 4 migration | 0 rows for `20261125120000%` in `_prisma_migrations` |
| SQL Agent and Windows scheduler | 0 matching SQL Agent jobs; only pre-existing ATsoft backup/log-rotation tasks Ready; no Phase 4 scheduler enabled |

The route-contract baseline remains unchanged: `MALFORMED=3`, `UNRESOLVED=3`, `MISMATCHES=0`. These are pre-existing inventory call sites, not OPCAP regressions.

Final status: `PRODUCTION OPERATIONAL DATA CAPTURE - SINGLE PHASE CLOSED - COMPLETE`.

## Owned resources and release evidence

The pre-release proof databases and their single owned backup were removed after verification in November 2026. The authorized production backup remains at `C:\ATsoftERP\Backups\opcap-pre-migration-0f3b9aee-20261130-014055.bak`. Durable post-deployment browser, network and Console artifacts are retained outside Git at `C:\Users\attef\AppData\Local\Temp\opencode\ATsofterp-opcap-integration-20261129024955\.tmp\opcap-post-deploy-proof\`. OPCAP-owned scratch helper files in the protected main worktree were removed after the documentation push. No OPCAP process, listener, database, scheduler, Phase 4 migration or Performance worktree was created or changed for closure. Ownership was relinquished to Employee Performance Phase 4 after the final reconciliation; the release window is closed. The documentation-only commit is pushed to `origin/main`; the deployed implementation SHA remains `0f3b9aee976aa31c1e85b57e28e82b1f97cf0190` and is not changed by documentation commits.

## References

- [Discovery and canonical ownership](production-operational-data-capture-discovery.md)
- [Design, routes, seed and future evidence contract](../architecture/production-operational-data-capture.md)

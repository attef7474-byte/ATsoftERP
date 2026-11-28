# Production operational data capture verification

## Release gates

The feature starts from `f37958520ec0f3ccbcf2aec3266c188b851c8195` on `origin/main`. The independent worktree uses branch `feat/production-operational-data-capture`. The separate Employee Performance worktree and branch were inspected for coordination and excluded from the implementation. No source files, processes, credentials, generated clients or databases owned by that effort were changed.

Production release requires coordination acknowledged by the authorized release coordinator or by both agents. The existing production API and Web service paths were observed under `C:\ATsoftERP\App\perf-phase3-1a5df8fc`. This feature was verified using separate loopback services. Merge, production migration, production seed, exact-SHA deployment and post-deployment certification are separate release gates.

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

## Production status

| Gate | Expected | Observed | Status |
| --- | --- | --- | --- |
| Parallel isolation | Feature work confined to its own branch and proof runtime | Employee Performance Phase 4 worktree remained on its original SHA. Production services continued running from the existing Performance Phase 3 runtime | PASS |
| Release ownership | Recognized exclusive window before main integration or production changes | Acknowledgment by both agents or the authorized coordinator was unavailable | BLOCKED |
| Latest main integration and combined checks | Merge into refreshed main and validate the merged tree | Origin/main was inspected. Feature work remained isolated pending the release window | NOT_VERIFIED |
| Production backup and migration | Verified cutover backup and exact additive migration recorded once | The isolated proof backup and migration were completed. Production catalog inspection showed zero capture tables and zero capture-ledger entries | NOT_VERIFIED |
| Exact-SHA deployment and runtime health | Healthy deployed API, Web, DB and proxy on validated merged main | Existing API and Web services were running. The capture feature was verified on the isolated runtime | NOT_VERIFIED |
| Authenticated production API and browser | Live role, scoping, bilingual UI and reconciliation against existing data | Authenticated feature evidence was obtained on the isolated clone | NOT_VERIFIED |

## Owned resources and release evidence

On 2026-11-29, the two owned proof databases and their single owned backup were removed after verification. Zero proof listeners, zero temporary SQL logins and zero owned backups remained. The production database still existed and both existing services reported Running. The receipt is in `.tmp/opcap-proof/cleanup.log`. The browser screenshots, PDFs and test logs are retained outside Git.

## References

- [Discovery and canonical ownership](production-operational-data-capture-discovery.md)
- [Design, routes, seed and future evidence contract](../architecture/production-operational-data-capture.md)

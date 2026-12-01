# Cross-Prompt Inspection Pitfalls Register
Status: ACTIVE — permanent, applies to every prompt/session
Last updated: 2026-11-30
Provenance: Phase 2 unified receipt voucher discovery, implementation, validation, deployment, and browser proof.

## 0. العربية — قاعدة دائمة

من الآن فصاعداً، في كل برومبت، تقرأ هذا الملف قبل أي فحص أو تعديل أو تحقق. تُطبّق كل فحوصات الـ `ACTIVE CHECK` المذكورة هنا، وتُسجّل أي مشكلة جديدة تظهر أثناء الفحص في هذا الملف، ثم يُذكر في التقرير النهائي أي فحوصات تم تطبيقها. الهدف هو عدم إعادة اكتشاف نفس المشاكل أو تأخير العمل بسببها في كل مرة.

## 1. Purpose

This is the permanent, append-only register of problems already encountered during inspection, testing, migration, deployment, and browser proof. It exists so future prompts/sessions do not rediscover the same failures, reapply ad-hoc fixes from memory, or lose time to the same environment/build/test traps.

This file is an operational governance companion to `AGENTS.md`. It is not a design authority. On conflict, the Engineering Constitution, relevant domain rules, and the Permanent Development Contract remain authoritative.

## 2. Mandatory workflow — every prompt

1. **Read this register first**, before opening code, running tests, or changing files.
2. Treat every `ACTIVE CHECK` row as a pre-flight check for the relevant area.
3. If the task touches an area with a recorded problem, apply its preventive check before implementing and include the result in validation.
4. If a problem recurs, stop and reuse the recorded resolution; do not restart investigation from scratch.
5. During the task, append newly discovered problems using the template in section 6. Never write credentials, connection strings, tokens, or passwords — use `REDACTED`.
6. In the final response, state which register checks were applied and whether any new entries were added.

Entries are append-only. A status may change to `RESOLVED` only with evidence. A preventive check is never deleted merely because it passed once.

## 3. Problem ledger

| ID | Problem / symptom | Preventive check | Status |
| --- | --- | --- | --- |
| P01 | A web assertion counted every `select` option on the page instead of the intended first field, producing a misleading test result. | Scope selectors to the dialog/form and the first field (`data-testid`, role within dialog, or labeled control). Assert the exact first-field label, not a global option count. | ACTIVE CHECK |
| P02 | React `act(...)` warnings appeared during focused web tests. | Wrap state-updating interactions in `act(...)`; use fake timers for debounce/async UI; unmount in cleanup so pending timers cannot leak into later tests. | ACTIVE CHECK |
| P03 | Unified receipt pagination applied `skip` twice when merging authority result sets. | Assert `skip: 0` for each authority on page 1 and that the union receives `skip` exactly once. Keep the regression assertion for combined pagination. | ACTIVE CHECK — fixed by runtime commit `402d29c` |
| P04 | Prisma failed with `Unknown field _sum` because `_sum` was placed in `findMany` `select`. | Never use `_sum` in `findMany` `select`. Use `aggregate`, `groupBy`, or explicit count paths, and add a list-endpoint regression test. | ACTIVE CHECK |
| P05 | Route-contract checker reported dynamic template-literal route findings. | Keep route-contract-visible endpoint references as literal native paths. Expected baseline is `MALFORMED=3`, `UNRESOLVED=3`, `MISMATCHES=0`, exit `1`; do not report this baseline as a new failure. | ACTIVE CHECK / EXPECTED BASELINE |
| P06 | Stale `apps/web/.next` produced `global-not-found.js` errors after a build. | If a stale-cache error appears, clear only the build cache with `node -e "require('fs').rmSync('apps/web/.next',{recursive:true,force:true})"`, then rebuild. Never delete source files to fix this. | ACTIVE CHECK |
| P07 | Migration failed with `P3018` / SQL Server error `1088` because runtime user had `ALTER_PERM=0`. | For a reviewed schema migration, use Windows sysadmin `sqlcmd -E`, then `prisma migrate resolve --applied`. Never use `prisma migrate reset`, `db push`, destructive reset, or edit an applied migration. | ACTIVE CHECK |
| P08 | `EADDRINUSE` appeared while NSSM services auto-restarted. | Identify the actual listener with `Get-NetTCPConnection`; recycle only `ATsoftERP_API` / `ATsoftERP_Web` with `Restart-Service`; verify health after restart. Do not kill arbitrary processes. | ACTIVE CHECK |
| P09 | Production CORS blocked cross-origin browser-proof fetches. | Browser proof must use same-origin `/api/v1`. Do not add permissive CORS rules to make a proof pass. | ACTIVE CHECK |
| P10 | A browser selector matched a same-labeled background filter instead of the dialog control. | Scope selectors to the dialog, `data-testid`, or row container. Never rely on a label string alone when the same label exists in the background UI. | ACTIVE CHECK |
| P11 | Login rate limiting interrupted repeated browser-proof runs. | Restart the API service to clear the attempt counter before rerunning proof. If still blocked, report honestly; do not weaken authentication or lockout rules. | ACTIVE CHECK |
| P12 | A diagnostic `[Uri]` parse emitted `DATABASE_URL` once and had to be treated as `REDACTED`. | Never pass `DATABASE_URL` to `[Uri]`. Parse only host/database name with a regex and redact all other content. Load env-only credentials without printing them. | ACTIVE CHECK / SECURITY |
| P13 | Swagger was unavailable in production. | Absence is expected when `SWAGGER_ENABLED` is unset. Do not enable Swagger in production merely to prove routes; use authenticated route probes instead. | EXPECTED BEHAVIOR |
| P14 | 18 legacy receipts have `branchId = NULL` and are excluded under a branch context. | Mirror the native service behavior. Do not invent a branch for legacy rows; state the exclusion explicitly in proof reports. | DOMAIN NOTE |
| P15 | Runtime row-level deep-link proof was not exercised for native receipt deep links. | Unit tests assert both native deep links. If browser proof is required, create an authorized fixture first; otherwise report `NOT_VERIFIED` instead of claiming runtime proof. | KNOWN LIMITATION |
| P16 | Pre-existing non-blockers recur: global F9 `cost-snapshots` 500, Jest worker teardown warning, dynamic `t()` warnings. | Classify these as pre-existing and report them separately from new failures. Do not delete tests or weaken assertions to make them disappear. | PRE-EXISTING / WATCH |
| P17 | `sqlcmd -E -S` failed with named-pipes error `[53]` when given the Prisma URL server `localhost:50079`. | For SQL Server `sqlcmd`, normalize Prisma `host:port` to `host,port` (or `tcp:host,port`). Parse only server/database from `DATABASE_URL`; never print credentials. | ACTIVE CHECK |
| P18 | A migration verification script asserted a rigid padded `sqlcmd -h -1 -W` output shape and failed although the migration had applied correctly. | Assert semantic values (for example `1 1 1` for three verified columns) and make guarded re-runs idempotent when a prior attempt already applied DDL but did not record migration history. | ACTIVE CHECK |
| P19 | `POST /installed-parts/:id/readings` returned 500 because `MachineInstalledPartReading.createdAt` was mapped to `created_at` while the dated migration and production table use `createdAt`. | Before any runtime proof that writes readings, assert the Prisma `@map` matches the dated migration/DB column, then run `prisma validate`, `prisma generate`, and a read-only `createdAt` probe against the target DB. Keep a static regression test that locks schema/migration alignment. | ACTIVE CHECK — fixed by Phase 3 schema mapping correction |
| P20 | Browser-proof password credentials were unavailable, which made a normal login proof impossible without inventing credentials. | When explicitly authorized by the task, derive an env-only HS256 JWT from root `.env` `JWT_SECRET` plus DB-queried `id`, `email`, `authVersion`; load the operational context from `/auth/contexts`, keep API calls same-origin, and print only `REDACTED`. Never hard-code or print secrets. | ACTIVE CHECK / SECURITY |
| P21 | A deterministic provenance token placed in `MaintenanceRequest.description` became the user-visible request title because canonical creation derives `title` from `description`. | Keep machine tokens in `notes` / `usageNote`; keep `description` human-readable. Add a test asserting the created description contains no `source=` token. | ACTIVE CHECK / PHASE 4 CORRECTION |
| P22 | Linked-record queries can rely only on an ID derived from a scoped aggregate, leaving no explicit tenant predicate at the query itself. | Add the machine relation scope (`companyId` + branch/null) to every linked `MaintenanceRequest`, `MaintenanceSchedule`, `SparePartReplacementHistory`, and component-criticality query, even when the ID came from a scoped parent. | ACTIVE CHECK / TENANCY |
| P23 | A tenant-isolation unit test mocked the canonical scoped row builder to return `[]`, proving only not-found rejection. | Assert that the scoped builder received the active context, and assert the Prisma relation filters on linked queries; retain real runtime tenant-denial proof. | ACTIVE CHECK / TEST QUALITY |
| P24 | Failure-history evidence can show the population catalog default instead of the failed instance's own applied expected life. | Derive displayed life fields from the failed `MachineInstalledPart` row (`expectedLifeValue` / `expectedLifeUnit`) gated by that instance's configured state; never substitute the current population default. | ACTIVE CHECK / EVIDENCE HONESTY |
| P25 | Canonical maintenance-request creation defaults `machineStopped` to `true`, so an alert-to-request bridge that omits it opens a real downtime log from a proactive signal. | Pass `machineStopped: false` from derived-alert bridges; assert it in the bridge test; prove zero new downtime logs during runtime. | ACTIVE CHECK / SIDE-EFFECT SAFETY |
| P26 | An all-types issue-warehouse F9 either required a preselected issue type or risked an unscoped union of every domain's warehouses, letting a user with one issue permission see unrelated issue-family stock locations. | Build the all-types warehouse predicate as a UNION of only the exact issue types the user is authorized to create, always intersected with active company/branch warehouse scope; assert the eligibility union and a no-authority denial. | ACTIVE CHECK / PHASE 5 TENANCY |
| P27 | A retry regression test constructed a plain `Error` with `code = 'P2034'`, so `instanceof Prisma.PrismaClientKnownRequestError` did not exercise the intended transient-conflict retry. | Construct real Prisma known-request errors (`new Prisma.PrismaClientKnownRequestError('...', { code: 'P2034', clientVersion: 'test' })`) in retry tests; keep the two-attempt assertion. | ACTIVE CHECK / TEST QUALITY |
| P28 | General-issue reversals in an ACTIVE valuation warehouse were treated as generic inbound movements and blocked by `inventoryValuation.costRequired`, despite having immutable original OUT cost evidence. | Use a dedicated trusted reversal posting entrypoint that proves tenant/warehouse/document/movement/line identity and re-enters at original immutable OUT cost; keep generic inbound `costRequired` protection intact and test both paths. | ACTIVE CHECK / VALUATION |
| P29 | A backend-generated English reversal note was hard-coded, bypassing Arabic/English localization and the UI's user-supplied reason. | The UI supplies a localized `inventory.issueVoucher.reverseNote`; direct API callers may omit notes. Add matching EN/AR keys and assert the posted payload contains the localized value. | ACTIVE CHECK / I18N |
| P30 | Removing a hard-coded backend note left unused API i18n keys, creating a misleading catalogue of reachable error/message contracts. | Grep each added API message key for at least one service/controller use before final validation; remove dead keys and keep API/web message sets intentional. | ACTIVE CHECK / API CONTRACT |
| P31 | A PowerShell `Set-Content` edit wrote CRLF into a new TypeScript file while the repository uses LF; `git diff --check` did not see the untracked file, but `git diff --cached --check` reported every added line as trailing whitespace. | After staging new files, run `git diff --cached --check` and `git ls-files --eol`; normalize accidental CRLF to LF with UTF-8 no BOM and restage before commit. | ACTIVE CHECK / DIFF HYGIENE |
| P32 | `sqlcmd -E` applied a guarded migration with `QUOTED_IDENTIFIER OFF` by default, so a filtered unique index failed with SQL Server error 1934 and the migration transaction rolled back. | For migrations containing filtered indexes, run `sqlcmd -E -I` (or explicitly `SET QUOTED_IDENTIFIER ON` outside the reviewed file); verify rollback state before reapplying and keep DDL verification semantic. | ACTIVE CHECK / MIGRATION |
| P33 | The generic deploy script stages `api/` and `web/` outside the monorepo `apps/*` workspace glob and flattens compiled API output to `api/src`, so root `npm install --production` installs no app dependencies and `dist/src/main.js` does not exist. | Install dependencies inside each staged app directory, copy `prisma/schema.prisma` + `prisma.config.ts` into `api/`, run `prisma generate` there, verify native modules, and set API `AppParameters=src/main.js`. | ACTIVE CHECK / DEPLOYMENT |
| P34 | Runtime API code imports `bcryptjs`, but it is declared only as a devDependency, so a production-only install starts with `MODULE_NOT_FOUND`. | Install the API's full dependency set in the staged app directory (or move the dependency in a separate reviewed task) and prove `/api/v1/health` before declaring deployment complete. | ACTIVE CHECK / DEPLOYMENT |
| P35 | A failed NSSM start left `ATsoftERP_API` in SERVICE_PAUSED; `Resume-Service`, `nssm stop`, and `nssm start` could not clear it because the service was still paused. | Use `sc.exe stop`, wait for `STATE ... STOPPED`, then `sc.exe start`; only restart the named ATSoft services and verify listener PIDs afterward. | ACTIVE CHECK / SERVICE CONTROL |
| P36 | PowerShell here-string patching of a JS proof script mangled a `\u0628\u062d\u062b` placeholder into literal `???` and made a later `locator.fill` time out. | Patch temp scripts with a quote-safe Node here-string, assert every anchor before replacement, and print the patched lines before rerunning. Never patch localized selectors through PowerShell string interpolation. | ACTIVE CHECK / PROOF SCRIPT HYGIENE |
| P37 | A raw-enum assertion read the whole Arabic page body while a dialog was open; background proof rows containing `GENERAL`/`CONSUMABLE` produced a false failure. The Arabic list search placeholder also differs from English. | Scope dialog assertions to `[role="dialog"]`. Use the locale's real placeholder (`Search` in EN, `بحث` in AR) or a data-testid; never assume one placeholder across locales. | ACTIVE CHECK / BROWSER SELECTORS |
| P38 | A general-issue "warehouse mismatch" proof used a same-tenant finished-goods warehouse; the native service correctly accepted it because general OUT allows any authorized same-tenant warehouse. | Prove warehouse rejection with a foreign-tenant warehouse id such as `cmrlaznjh0000uo951ro4q5e8`; assert `404 generalInventoryIssue.warehouseNotFound`. Do not treat same-tenant cross-type warehouses as a defect. | ACTIVE CHECK / TENANCY PROOF |
| P39 | `/inventory/issues/stock` rejected `sparePartId` as an unknown field and RAW_MATERIAL stock queries without the production order/run context. | Use the DTO contract: RAW_MATERIAL requires `productionOrderId` + `productionRunId`; do not send `sparePartId` to the unified stock endpoint. Read the DTO before writing runtime proof queries. | ACTIVE CHECK / API CONTRACT |
| P40 | A runtime proof POSTed a reversal with the literal translation key `inventory.issueVoucher.reverseNote` as its note, persisting a raw key even though the UI supplies localized text. | Direct API proof callers must send the localized value (EN: `Reversal of a posted issue voucher`; AR: `عكس إذن صرف مرحّل`) or omit notes. Assert the stored reversal note contains no raw key. | ACTIVE CHECK / I18N PROOF |
| P41 | Aborted runtime-proof runs left stale DRAFT/SUBMITTED/APPROVED issue documents and a temporary SUPER_ADMIN grant active after the passing run. | Before closeout, list `P5RUNTIME-` rows, cancel every non-POSTED document through its native endpoint (with `cancel-approval` first for APPROVED general issues), revoke the exact temporary `user_roles` row, and verify zero stale rows plus zero remaining grants. | ACTIVE CHECK / PROOF CLEANUP |
| P42 | Jest 29 with the checked-in `apps/api/jest.config.js` discovered 0 tests in a `.tmp` worktree path: `testMatch: C:/.../ATsofterp\.tmp/.../src/**/*.spec.ts - 0 matches`. | Before trusting a Jest run, execute `npx jest --listTests`; when the worktree path contains a dot that Jest escapes in `<rootDir>`, use explicit `npx jest --testMatch="**/*.spec.ts" --runInBand --testPathPattern=...` from `apps/api`. Do not change the repository Jest config for a worktree-only path quirk. | ACTIVE CHECK / TEST DISCOVERY |
| P43 | A fresh `.tmp` Phase 6 worktree had no local `node_modules`; Node resolved API deps from the parent repo, but `next` was absent from the parent install, so web typecheck and 37 web suites failed with `Cannot find module 'next/navigation'`. `npm install --offline` failed with `ENOTCACHED` for an unrelated transitive package and left no tracked changes. | For web validation in a fresh worktree, extract the cached `next@<locked version>` tarball directly into `<worktree>/node_modules/next` (`npm pack next@<version> --offline` + `tar -xzf --strip-components=1`), verify root-level `index.d.ts`/`navigation.d.ts`, then rerun web typecheck/tests. Treat missing-dependency failures as environment issues, not code regressions; never commit or stage `node_modules`. | ACTIVE CHECK / ENVIRONMENT |
| P44 | Writing a Phase 6 helper script to `C:\Users\attef\AppData\Local\Temp\opencode\transform-register.js` failed with `permission.rejected` / `external_directory`. | The approved external temp directory is not writable by this workspace tool sandbox. Write throwaway helper scripts inside the repository (for example `scripts/.tmp-transform-register.cjs`), run them, verify their output, then delete them before staging; never rely on the external temp path. | ACTIVE CHECK / TOOLING |
| P45 | A literal-only permission-seed scan reported `reports.operations:export` and `operational-cost-center:read` as unseeded even though real seed entry points import them from `*constants*` modules. | Seed keys are declared in three forms: literals in `prisma/seed/*.ts`, imported constants/permission modules, and the `MODULES x ACTIONS` generator. Reconstruct the seeded key set from all seed files plus every transitively imported `*constants*`/`*permission*` module and the matrix; keep the R4R allowlist empty and pin imported-constants keys with a regression test. | ACTIVE CHECK / PERMISSIONS |
| P46 | Running `npx jest --testMatch=...` from the repository root discovered specs but parsed them with Babel (`Missing semicolon` / `Missing initializer in const declaration`). | The root config has no ts-jest transform; `apps/api/jest.config.js` does. Run API Jest from `apps/api` with the explicit `--testMatch="**/*.spec.ts"` pattern; use the root only for test discovery when needed. | ACTIVE CHECK / TEST DISCOVERY |

| P47 | The deployed API failed at startup with `Cannot find module '../../../../prisma/seed/seed-overhead-allocation-permission-keys'` because the staged `api/prisma/seed` directory contained TypeScript sources while runtime imports require compiled JS. | Deploy the compiled seed modules from `apps/api/dist/prisma/seed` as `api/prisma/seed` (or guarantee a JS-resolvable equivalent), verify the expected JS file count, and prove API health plus a real authenticated permission read before declaring deployment complete. | ACTIVE CHECK / DEPLOYMENT |
| P48 | An audit-persistence probe failed with `Unknown field companyId for select statement on model AuditLog`; `AuditLog` has no direct tenant columns. | Inspect the Prisma model before querying. Read active company/branch from the JSON `details` payload and actor home scope from `user`; document that `/reports/audit` filters by actor home company/branch, so a SUPER_ADMIN export made under another active context may be persisted but not shown in that context-filtered report. | ACTIVE CHECK / AUDIT PROOF |
| P49 | Shell policy rejected recursive `Remove-Item` outside the workspace, so TypeScript seed sources could not be deleted from release/app directories after the compiled-JS swap. | Do not claim external cleanup. Rename retired source dirs to explicit `seed.ts-source-phase6` markers, document their locations, and use only explicit in-workspace `Remove-Item -LiteralPath` calls for in-repo throwaway helpers. | ACTIVE CHECK / DEPLOYMENT CLEANUP |
| P50 | `browser.network.list` intermittently returned `Expected JSON value` during same-origin proof runs. | Retry the network read once before treating it as a failure; corroborate request status with `fetch` from the page and with downloaded-file bytes/name. Never infer success from a missing network log alone. | ACTIVE CHECK / BROWSER PROOF |
| P51 | `browser.evaluate` with a top-level `return` threw `SyntaxError: Illegal return statement`; a download also appeared one call after the click event. | Wrap evaluate bodies in an IIFE (`(() => {...})()` / `(async () => {...})()`) and query downloads again after the action settles. Keep explicit tab IDs and never reuse element refs across tabs. | ACTIVE CHECK / BROWSER PROOF |

## 4. Related standing guards from Phase 2

These are not new scope; they prevent repeated scope confusion:

* Phase 2 covered only the unified **Receipt Voucher** UI (`إذن استلام` / `Receipt Voucher`). No Phase 3, unified Issue Voucher, global Excel program, `Product.quantity`, `Product.stock`, `SparePart.quantity`, or second receipt authority is implied.
* Stock posting authority remains `InventoryOperationalReceipt` for non-FG types and `ProductionFinishedGoodsReceipt` for `FINISHED_GOOD`.
* Canonical route is `/admin/inventory/receipts`; native deep links must still work.
* Frontend must not send company/branch. Backend derives and validates tenant/branch context.
* Page visibility is the union of native read permissions via `getUserPermissionSnapshot` OR semantics; no new umbrella permission.

## 5. Quick pre-flight checklist

Copy mentally at the start of every prompt:

- [ ] Read this register before inspecting or changing anything.
- [ ] Dialog/first-field scoped selectors, not global option counts.
- [ ] React fake timers + `act` + unmount in web tests.
- [ ] Pagination: `skip: 0` per authority, union `skip` once.
- [ ] No `_sum` in `findMany` `select`.
- [ ] Literal native endpoints; route-contract baseline known and unchanged.
- [ ] Clear `apps/web/.next` only on stale-cache error.
- [ ] Reviewed migration + sysadmin `sqlcmd -E` + `migrate resolve --applied` when `ALTER_PERM=0`.
- [ ] `Get-NetTCPConnection` + `Restart-Service` for listener conflicts.
- [ ] Same-origin `/api/v1` for browser proof.
- [ ] Scoped browser selectors; no same-label collisions.
- [ ] Restart API before repeating login proof.
- [ ] Regex env parsing; credentials `REDACTED`; never `[Uri]` on `DATABASE_URL`.
- [ ] Normalize Prisma `host:port` to `host,port` for `sqlcmd`; assert semantic `sqlcmd` output.
- [ ] Separate pre-existing failures from new failures.
- [ ] Before writing readings, verify Prisma `@map` matches the dated migration/DB column.
- [ ] Append new findings here and mention applied checks in the final report.
- [ ] All-types issue F9: union only authorized issue families inside active tenant/branch scope.
- [ ] Retry tests use real Prisma known-request errors with the intended Prisma error code.
- [ ] REVERSE postings in ACTIVE valuation warehouses use trusted original-cost evidence, not generic inbound valuation.
- [ ] User-visible reversal notes are localized in EN/AR; no hard-coded backend note.
- [ ] Added API message keys are referenced by real service/controller code.
- [ ] Staged new files pass `git diff --cached --check` and use repository LF line endings.
- [ ] Filtered-index migrations use `sqlcmd -I` (QUOTED_IDENTIFIER ON) and rollback state is verified before retry.
- [ ] Staged app dependencies, Prisma schema/config, generated client, native modules, and actual `AppParameters` path are verified before health checks.
- [ ] Full API dependency set is installed; runtime-only use of a devDependency is caught at startup.
- [ ] Paused NSSM services are cleared with `sc.exe stop` → STOPPED → `sc.exe start`.
- [ ] Temp script patches are quote-safe, anchor-asserted, and line-verified before rerun.
- [ ] Dialog assertions are scoped to `[role="dialog"]`; localized placeholders are used per locale.
- [ ] Warehouse-denial proofs use a foreign-tenant warehouse, not a same-tenant cross-type warehouse.
- [ ] Unified stock queries follow the DTO; RAW_MATERIAL includes order/run and `sparePartId` is never sent.
- [ ] Reversal proof notes are localized text, never a raw translation key.
- [ ] Stale proof documents and temporary privilege grants are removed and verified before closeout.

## 6. Append template for new problems

```md
| PXX | YYYY-MM-DD | Symptom observed | Root cause | Preventive check / exact command | Evidence / status |
```

Use `ACTIVE CHECK` until the preventive step is verified in a later task. Use `RESOLVED` only with a commit, test output, or runtime evidence reference.

## 7. Application log

| Date | Task | Checks applied | New entries |
| --- | --- | --- | --- |
| 2026-11-20 | Created this register and added `AGENTS.md` pointer | Documentation-only task; no code/build/runtime checks invoked | P01–P16 seeded from Phase 2 closeout |
| 2026-11-20 | Phase 3 browser-proof remediation | P01, P05, P06, P09, P10, P11, P12, P13, P16, P17, P18 applied; schema/migration alignment, `prisma validate`, `prisma generate`, focused Jest, API typecheck/build, same-origin API, env-only auth, guarded cleanup applied | P19 added for the pre-existing reading `createdAt` mapping drift; P20 added for env-derived JWT browser auth |
| 2026-11-20 | Phase 4 independent diff review remediation | P01, P02, P10, P16, P19 applied by reviewer; P21–P24 added and fixed with focused API tests and scoped Prisma assertions | P21 provenance-token title leak; P22 explicit linked-query tenant scope; P23 tenant-test quality; P24 instance-correct failure evidence |
| 2026-11-20 | Phase 4 browser-proof design inspection | P20, P21, P22, P24, P25 applied; canonical `create()` defaults `machineStopped=true`, so the derived-alert bridge now passes `machineStopped=false` and a test locks it | P25 added for implicit-downtime side-effect safety |
| 2026-11-20 | Phase 5 unified issue-voucher remediation | P01, P02, P05, P10, P16, P20, P22, P24 applied where relevant; scoped all-types warehouse eligibility, real Prisma P2034 error class, trusted ACTIVE-valuation reversal cost, localized reversal note, dead API keys removed, CRLF normalized. Focused API: 5 suites / 213 tests passed. Focused web: 3 suites / 78 tests passed. Full API: 238 suites / 5143 tests passed. Full web: 132 suites / 2486 tests passed. | P26–P31 added |
| 2026-11-20 | Phase 5 runtime migration deployment | P07, P12, P17, P18 applied; runtime user DDL denial confirmed, Windows-auth `sqlcmd` used with normalized `localhost,50079`, first attempt failed on filtered index because QUOTED_IDENTIFIER was OFF and rolled back; retry with `-I` verified 2 tables/2 checks/10 FKs/16+ indexes, `migrate resolve` and `migrate status` clean. | P32 added |
| 2026-11-20 | Phase 5 clean staged release deployment | P08, P33, P34, P35 applied; release `phase5-c812021a` built from isolated worktree, package SHA256 `d62f955f...`, deployed under `C:\ATsoftERP\App\phase5-c812021a`, API/web deps installed per app, Prisma client regenerated, native modules verified, NSSM repointed only to staged dirs, API/web health 200. | P33–P35 added |
| 2026-11-20 | Phase 5 final browser/runtime proof and closeout | P01, P02, P05, P07, P08, P09, P10, P12, P16, P17, P20, P26, P28, P29, P30, P32–P35 applied where relevant; quote-safe patching, scoped dialog selectors, locale-specific placeholder, foreign-tenant warehouse denial, correct stock DTO, localized reversal note, native stale-document cancellation, and exact-role privilege revocation applied. Final run `P5RUNTIME-20261120035032DD12` passed: 6 lookups, 6 native documents, stock 100→99→100, 10 expected denials, 8 console errors all tied to expected 4xx, 96 `net::ERR_ABORTED` RSC aborts, native UI approval, localized reversal, zero stale non-POSTED rows after cleanup, zero temporary SUPER_ADMIN grants. | P36–P41 added |
| 2026-11-21 | Phase 6 actor-aware audit coverage closeout (10 services) | P05 (routes unchanged), P12 (no secrets), P16 (pre-existing discovery quirk separated from test failures), P22/P23 (authoritative company/branch in audit details and tenant assertions), P30 (no new API message keys), P31 (`git diff --check`, `git ls-files --eol`, byte-level LF scan of new files), and P42 (explicit Jest `--testMatch` after 0-test discovery) applied. Focused Jest 16 suites/121 tests passed; audit sweep 21 suites/112 tests passed; API typecheck/build passed. | P42 added |
| 2026-11-21 | Phase 6 Excel/reports runtime closeout | P05 (route baseline unchanged: `MALFORMED=3`, `UNRESOLVED=3`, `MISMATCHES=0`), P12/P16 (no secrets; pre-existing baseline separated), P31 (LF/trailing-whitespace scan of new files), P42/P46 (explicit Jest from `apps/api` after root-config parse failure), P43 (web `next` dependency available), P44 (in-repo throwaway script), and P45 (full seed-key reconstruction with imported constants) applied. Focused Excel/report 6 suites/75 tests passed; full API 258 suites/5251 tests passed; full web 133 suites/2496 tests passed; API/web typechecks and builds, i18n (7640 EN/AR keys), UI baseline, and credentials checks passed. | P44–P46 added |
| 2026-11-21 | Phase 6 deployment, permission seed, browser/RBAC/audit proof, and final closeout | P05/P12/P16 (route baseline unchanged, credentials redacted, pre-existing findings separated), P08/P35 (only named ATSoft services restarted and listeners/health verified), P09 (same-origin `/api/v1` browser fetches), P10/P37 (scoped locale-aware selectors), P20 (env-only token helpers, no printed secrets), P31 (LF/trailing-whitespace checks), P33/P34 (per-app staged dependencies verified), P42/P46 (explicit Jest from `apps/api`), P44 (in-repo throwaway helpers then explicit deletion), P45 (61/61/61 runtime permission parity), P47 (compiled seed JS swap), P48 (`AuditLog.details` scope and actor-home visibility caveat), P49 (external cleanup rejection documented), P50/P51 (browser network retry and IIFE evaluate) applied. Focused permission parity 1 suite/8 tests passed. Deployment at `8c62740f` verified with corrected artifact SHA256 `784b1ab8...`; EN/AR report and governance XLSX downloads, allow/deny/tenant-spoof probes, 4 actor-scoped export audits, zero Excel bypass/movement/actorless rows, and 61/61/61 permission parity recorded. | P47–P51 added |

## Personnel Phase 1 preventive checks — 2026-11-20

| ID | Problem / symptom | Preventive check | Status |
| --- | --- | --- | --- |
| PERSONNEL-P1-01 | Local sqlcmd 11/17 reported an encryption/SSPI handshake failure inside the restricted shell although Prisma connected. | Use the installed ODBC 17 sqlcmd with Windows authentication and -C in the authorized elevated shell; verify sysadmin and backup metadata before clone operations. Do not change server encryption or expose credentials. | ACTIVE CHECK |
| PERSONNEL-P1-02 | Class-transformed transfer DTOs contain explicit undefined optional fields, so spreading the DTO over the current assignment removed branchId and rejected a valid transfer. | Resolve branchId explicitly from dto.branchId, current.branchId, then active context before reference validation; regression test must include branchId: undefined and a branch-owned target department. | ACTIVE CHECK |
| PERSONNEL-P1-03 | Changing a shared assignment list to current rows also truncated a person history consumer and could hide non-primary assignments from F9 supervision selection. | Keep all current types available to generic consumers; main placement table explicitly requests PRIMARY. Person history must call the dedicated person-history endpoint, and browser proof must verify all historical rows. | ACTIVE CHECK |
| PERSONNEL-P1-04 | Clone reconciliation using thousands of IDs exceeded SQL Server's parameter limit. | Read baseline IDs in bounded pages and reconcile in batches of 500; never replace preservation checks with an unbounded IN list. | ACTIVE CHECK |
| PERSONNEL-P1-05 | Browser native favicon requests produce a console 404 without appearing in Playwright page response events. | Record console message.location() and classify the exact pre-existing /favicon.ico separately; continue to fail unexpected JavaScript errors or failed required API calls. Do not claim zero console errors when the favicon is missing. | ACTIVE CHECK |

Applied: P01, P02, P05, P09, P10, P12, P16, P17, P20, P22, P23, P31, P36, P37, P41 and the five personnel checks above. No production writes, migrations, service restart or deployment in Phase 1. Proof and fixtures use a verified COPY_ONLY backup restored as a distinct clone.

Additional Phase 1 proof findings (2026-11-21):

| ID | Problem / symptom | Preventive check | Status |
| --- | --- | --- | --- |
| PERSONNEL-P1-06 | Loading development NODE_ENV into an isolated Next production build produced the /404 Html prerender error; a relative default upload root escaped the temporary worktree during API initialization. | Set NODE_ENV=production for the build process and UPLOAD_ROOT to an explicit test-results directory for isolated API proof. Keep Nest startup errors visible and do not edit environment files or application paths. | ACTIVE CHECK |
| PERSONNEL-P1-07 | The unified registration form referenced validation.requiredField, but that key belongs to the complexForms namespace; live validation showed a generic missing-text fallback. | Use the existing validation.required key. Browser proof must reject the missing-text fallback in both EN/LTR and AR/RTL rather than relying only on dictionary parity. | ACTIVE CHECK |

Additional permission finding (2026-11-21):

| ID | Problem / symptom | Preventive check | Status |
| --- | --- | --- | --- |
| PERSONNEL-P1-08 | A legacy create alias delegated to a canonical service whose person-create permission was assumed to have been enforced by its original controller. | Every delegating create route must declare all required identity, placement and maintenance permissions; hide its registration action unless all are granted. Verify a normal actor with maintenance+placement permissions but without person-create receives 403 and creates no person. | ACTIVE CHECK |

Additional proof-run integrity finding (2026-11-21):

| ID | Problem / symptom | Preventive check | Status |
| --- | --- | --- | --- |
| PERSONNEL-P1-09 | The disposable same-origin proof proxy attempted writeHead after a downstream response had already sent headers during shutdown; the process exited before recording cleanup and left the previous PASS report on disk. | Guard destroyed/ended/headersSent responses, record transport errors, persist RUNNING at start with run ID and script SHA256, always persist cleanup outcome, and verify fresh PASS against the current script hash. Revoke only exact fixture grants in the explicitly named proof clone after any interrupted run. | ACTIVE CHECK |

## Personnel Phase 2 preventive check — 2026-11-22

| ID | Problem / symptom | Preventive check | Status |
| --- | --- | --- | --- |
| PERSONNEL-P2-01 | A browser assertion sampled the original row background immediately after hover while transition-colors was still running. | Wait for the expected computed background color to settle before asserting hover, selection or theme changes. Keep real transitions enabled; do not weaken the expected color or substitute a class-name assertion for rendered CSS. | ACTIVE CHECK |

Applied: P01, P02, P05, P09, P10, P12, P16, P20, P22, P23, P31, P36, P37, P41–P46, P48 and PERSONNEL-P1-01, 04, 05, 06, 08, 09. Preserved P01–P51 and all Phase 1 findings. Phase 2 has no schema migration, production data writes, deployment or service restart. Browser proof runs against an independent verified SQL Server clone.

## Personnel Phases 3–4 preventive checks — 2026-11-22

| ID | Problem / symptom | Preventive check | Status |
| --- | --- | --- | --- |
| PERSONNEL-P34-01 | An interrupted script write left no browser-proof file, so a later session could mistake a prior PASS report for current evidence. | Verify the proof script exists with `-LiteralPath`, persist RUNNING state with run ID and script SHA256 before execution, and accept only a fresh PASS whose hash matches the executed file. | ACTIVE CHECK |
| PERSONNEL-P34-02 | Per-locale browser helpers that each start and stop their own proxy/web/browser closed the infrastructure before the legacy check and overwrote earlier locale evidence. | Start one same-origin proxy/web/browser lifecycle per proof phase, keep locale reports in an append-only array, and stop infrastructure in an outer `finally`. | ACTIVE CHECK |
| PERSONNEL-P34-03 | The F9 modal and parent form share `div.fixed.inset-0.z-50`; waiting for the last matching modal to hide never succeeds because the parent remains visible. | Wait for the F9 search input to detach after row selection, not for a generic overlay class to disappear. Keep selectors scoped to the field container and modal. | ACTIVE CHECK |
| PERSONNEL-P34-04 | `AuditLog.details` stores JSON as a string; `JSON.stringify(details)` double-escapes keys and falsely fails field assertions. | Parse string audit details before asserting concrete fields such as `companyId`, `branchId` and `partsCount`; never assert against a double-stringified blob. | ACTIVE CHECK |
| PERSONNEL-P34-05 | Work-order update derives `title` from a submitted `description`; editing only `title` through the UI is overwritten and looks like a failed save. | Browser edit proof must mutate the authoritative description field, assert the PATCH response, reload the same record, and verify the derived title plus database state. | ACTIVE CHECK |
| PERSONNEL-P34-06 | A tenant-spoof body is rejected as 403 context mismatch, not 400 validation, and aborted GET lookups are normal UI navigation noise. | Expect the stable 403 denial contract and classify only `net::ERR_ABORTED` GET lookups as non-operational; still fail unexpected console errors and failed API responses. | ACTIVE CHECK |

Applied: P01, P02, P05, P09, P10, P12, P16, P20, P22, P23, P24, P31, P36, P37, P44, P48, PERSONNEL-P1-05, 06, 09, PERSONNEL-P2-01 and PERSONNEL-P34-01–06. Phase 3/4 proof used a distinct disposable clone, zero source writes, exact temporary-grant revocation, actor deactivation, preserved baseline rows, fresh PASS report, and ten screenshots.

## Personnel Phases 7–8 preventive checks — 2026-11-22

| ID | Problem / symptom | Preventive check | Status |
| --- | --- | --- | --- |
| PERSONNEL-P78-01 | The checklist editor retire handler filtered persisted rows out and kept unsaved rows, so the retired-items section never appeared although the backend soft-retired correctly. | Retain persisted rows with `retired: true` and drop only unsaved rows (`row.key !== key || !!row.id`); add a static regression guard and prove the retired section in the browser for both locales. | ACTIVE CHECK |
| PERSONNEL-P78-02 | Phase 8 execution proof assumed one item payload shape, queried item audit rows by execution id, and treated app-shell 403s as application failures. | Build item payloads from `resultTypeSnapshot` (NUMBER/READING need `resultValue`), query audit by execution AND item entity ids, and grant only disposable-clone fixture permissions for notifications/appearance before demanding zero 4xx. | ACTIVE CHECK |
| PERSONNEL-P78-03 | Prisma CLI in the external integration worktree needs an explicit DATABASE_URL while the main .env points at a different database. | Export the authorized disposable-clone URL in the command environment and print no credentials; run format/validate/generate from the worktree with that env. | ACTIVE CHECK |

Applied: P01, P02, P05, P09, P10, P12, P16, P17, P20, P22, P23, P26, PERSONNEL-P1-04, 05 and PERSONNEL-P34-01, 04, 06, plus the three new P78 checks. Phase 7/8 proof used a distinct disposable clone, two additive reviewed migrations, no production migration, fresh PASS evidence for browser/API/reconciliation, and zero historical-row loss.

## Personnel Phase 9 preventive checks — 2026-11-22

| ID | Problem / symptom | Preventive check | Status |
| --- | --- | --- | --- |
| PERSONNEL-P9-01 | Repeated browser proof runs left stale noncanonical `P9_*` schedules and machines that occupied the first Schedules page and made locale assertions fail independently of due authority. | Before each controlled browser proof, delete only noncanonical proof fixtures by exact IDs while preserving canonical API-proof IDs; record stale machine/schedule/request counts and assert canonical rows survive. | ACTIVE CHECK |
| PERSONNEL-P9-02 | API proof generation advances controlled fixtures A and D, so later browser proof cannot assume they remain overdue. | Create independent post-generation fixtures G and H in browser proof; assert locale-specific expected overdue rows and assert H remains overdue with zero requests after G is generated. | ACTIVE CHECK |
| PERSONNEL-P9-03 | Calendar navigation waited only for network idle and sampled the body while React still rendered both EN and AR loading text. | After each month navigation, wait for the expected month heading and the absence of both `Loading...` and `جارٍ التحميل...` before asserting calendar rows. | ACTIVE CHECK |
| PERSONNEL-P9-04 | Migrating the schedules print column from `startDate` to `effectiveDueDate` left unit fixtures on the old field, producing blank/`?` date cells. | Update print fixtures to the authoritative field whenever a print model changes, rerun the focused print test, and rerun the full Web suite because other page tests reuse the fixture. | ACTIVE CHECK |
| PERSONNEL-P9-05 | Runtime-only `NEXT_PUBLIC_API_URL` is not present in a built Web bundle, and newly added EN/AR keys can be missed until the browser renders fallback text. | Set `NEXT_PUBLIC_API_URL` at build time and require browser proof in EN/LTR and AR/RTL to reject raw keys and missing-text fallbacks. | ACTIVE CHECK |

Applied: P01, P02, P05, P09, P10, P12, P16, P17, P20, P22, P23, P31, P36, P37, P44, P48, P78-02, P78-03, PERSONNEL-P1-05, PERSONNEL-P34-01, 04, 06 and PERSONNEL-P9-01–05. Phase 9 used a distinct disposable clone, no schema migration, no production write, exact temporary-grant revocation, fresh API/browser PASS evidence, and final reconciliation tokens of zero.

## Personnel Phase 10 preventive checks — 2026-11-23

| ID | Problem / symptom | Preventive check | Status |
| --- | --- | --- | --- |
| PERSONNEL-P10-01 | `prisma generate` in the external integration worktree reported writing the client to the junctioned node_modules target outside the worktree, not to the worktree itself. | Do not treat the junction target path as a worktree change and do not modify the forbidden source tree to "clean up." Confirm the Prisma schema is unchanged and verify `git status` in the actual worktree. | ACTIVE CHECK |
| PERSONNEL-P10-02 | A tracked-text conflict-marker regex matched 30 proof-report separator lines made of repeated `=`, which are not merge conflicts. | Compare the marker scan between HEAD and origin/main and inspect matched files; classify repeated-separator report lines as pre-existing baseline, and fail only on real `<<<<<<<`/`>>>>>>>` markers in code. Exclude build output such as `.next`. | ACTIVE CHECK |
| PERSONNEL-P10-03 | The first disposable-clone migration failed with SQL error 1088 on `maintenance_work_order_parts` because runtime login `atsofterp_dev` lacked ALTER/DDL rights, not because of a migration-script defect. | Verify the login's DDL rights before blaming migration SQL; for the disposable clone proof use an authorized Windows-integrated sysadmin login, and never migrate Production with a login that lacks DDL rights. Dispose the failed clone and retry from the verified backup. | ACTIVE CHECK |
| PERSONNEL-P10-04 | A program-added spec contained one CRLF line among LF lines, failing the mixed-EOL scan. | Normalize the file to LF with byte-level verification before release; rerun `git diff --check` and mixed-EOL scan on the exact release tree. | ACTIVE CHECK |

Applied in Phase 10: P01, P02, P05, P09, P10, P12, P16, P20, P22, P23, P31, P36, P37, P44, P48, PERSONNEL-P1-04, 05, PERSONNEL-P34-01, 04, 06 and PERSONNEL-P10-01–04. Phase 10 uses a distinct verified backup clone, exact reviewed migrations applied once, no applied-migration edits, and a separate clean worktree for final main integration.

## Personnel Phase 10 production cutover preventive checks — 2026-11-23

| ID | Problem / symptom | Preventive check | Status |
| --- | --- | --- | --- |
| PERSONNEL-P10-05 | Staging a release by copying the raw monorepo (`apps/api`, `apps/web`) left no `api/` or `web/` at the deploy root; NSSM then failed with SCM 7024 "The system cannot find the path specified" and both app services stayed stopped. | Use the canonical flattened deploy layout (`api/`, `web/`, `prisma/`, `scripts/`, root `node_modules/`). Before repointing or restarting services, assert every `AppDirectory` plus the configured entry files (`api/src/main.js`, `web/node_modules/next/dist/bin/next`) exist on disk. | ACTIVE CHECK |
| PERSONNEL-P10-06 | A production browser proof filtered API responses with a case-sensitive prefix (`https://DELL/api/v1`), but Playwright normalizes hostnames to lowercase, so 0 responses were captured and the "no failed API responses" assertion passed vacuously. | Match API responses case-insensitively (e.g. lowercase the URL and test `/api/v1/`) and assert a non-zero expected response count (e.g. 151 per locale) so a broken filter cannot produce a false PASS. | ACTIVE CHECK |
| PERSONNEL-P10-07 | `nssm restart` stopped both services then returned "Unexpected status SERVICE_STOPPED in response to START control" (exit 1); SCM auto-retry started them later in an inconsistent state (Web briefly Paused). | Do not use `nssm restart` for cutover. Do an explicit `nssm stop` then `nssm start` per service, wait, and assert State=Running with listeners on 3000/4000 before declaring the cutover complete. | ACTIVE CHECK |

Applied in production cutover: PERSONNEL-P10-05–07 in addition to P10-01–04. Production migration used a Windows-integrated sysadmin login; runtime DML login retained `db_datareader`/`db_datawriter`. Deployed manifest pinned to `89f7b5dbf942e24b32a30264a894319e0ec28fec`.


## Performance Phase 3 browser-proof and regression checks — 2026-11-25

| ID | Problem / symptom | Preventive check | Status |
| --- | --- | --- | --- |
| P52 | Port `4000` was occupied by a production-like API process; a browser proof cannot bind a same-port proxy there. | Never stop an unrecognized production-like PID. Build the web proof artifact with `NEXT_PUBLIC_API_URL=http://localhost:<proof-api>/api/v1`, start the proof API with `CORS_ORIGINS=http://localhost:<proof-web>`, and verify preflight and actual response `Access-Control-Allow-Origin` before browser proof. | ACTIVE CHECK |
| P53 | Repeated login attempts in browser-proof reruns produced `auth.tooManyAttempts` / HTTP 429 and invalidated fresh-token refresh. | Reuse cached proof tokens when valid; restart only the disposable proof API to clear its in-memory attempt counter; accept all documented 2xx login/simulation codes instead of hard-coding `200`. | ACTIVE CHECK |
| P54 | A browser-created target with `effectiveFrom` after an existing open-ended target was rejected as `validation.overlap`, leaving the modal open. | Deactivate prior proof-created rows first and create finite non-overlapping effective windows (`effectiveFrom`/`effectiveTo`) for repeated browser-proof runs. Do not weaken overlap validation. | ACTIVE CHECK |
| P55 | Readiness UI displayed `Active weight total: 100`, while a gate expected the API decimal string `100.0000`. | Assert the semantic readiness state and a numeric 100 total with optional trailing zeros; never require a specific display precision that the UI does not promise. | ACTIVE CHECK |
| P56 | Simulation proof read the page too early because the static banner already contained "Preview only", before the asynchronous result label appeared. | Wait for a result-only token (`Label: <stable preview label>`) and then assert preview/no-persisted flags, evidence columns, and version/revision. Use the fixture period that actually contains source evidence (`2026-12`). | ACTIVE CHECK |

Applied: P01, P05, P09, P10, P11, P12, P16, P20, P26, P52, P53, P54, P55, P56 during Performance Phase 3 closeout. Full API regression 285 suites / 5487 tests passed; full web logic regression 141 suites / 2615 tests passed; route contract retained only the known pre-existing inventory-panel baseline (3 malformed / 3 unresolved). No production writes, migrations, commits, pushes, deployments, or service restarts outside the disposable proof clone and proof ports.

## Performance Phase 3 final production-proof checks - 2026-11-25

| ID | Problem / symptom | Preventive check | Status |
| --- | --- | --- | --- |
| P57 | A deployed runtime threw `MODULE_NOT_FOUND` for a compiled Prisma seed JS file after a successful source build/release. | Verify that the runtime seed directory contains the compiled JS files from the exact release `dist/prisma/seed` tree before declaring deployment healthy. If a packaged-file defect appears, copy only compiled JS from the exact immutable release, restart only the affected API service, and keep release manifest/hash unchanged; never change tracked runtime source as a proof shortcut. | ACTIVE CHECK |
| P58 | Production had zero performance profiles, so a positive `/performance/profiles/:id/readiness` proof was impossible without creating forbidden fixtures. | Before readiness proof, query production profile count. If zero, document the deterministic invalid-reference boundary, prove configuration coverage and simulation `CONFIGURATION_MISSING`, and never manufacture a profile or score. Classify an existing-entity ID used for the negative probe separately from a valid-profile proof. | ACTIVE CHECK |

Applied during the final production closeout: P01, P05, P09, P10, P11, P12, P16, P17, P20, P26, P52-P58, PERSONNEL-P1-05. New entries P57 and P58 came from the compiled-seed packaging defect and the zero-profile readiness boundary.

## Production operational capture checks — 2026-11-26

| ID | Problem / symptom | Preventive check | Status |
| --- | --- | --- | --- |
| P59 | SQL Server rejected the filtered unique revision index with error 1934 when sqlcmd supplied a different session setting. | Declare the SQL Server indexed-object SET options at the top of the migration. Verify the filtered index in sys.indexes and run actual insert and correction requests through the application connection. | ACTIVE CHECK |
| P60 | SQL Server rejected foreign keys with error 1753 when the new column was narrower than the referenced production id. | Compare deployed SQL column type and length with schema metadata before generating a relation. Keep external foreign-key native types aligned and bound newly owned identifiers independently. | ACTIVE CHECK |
| P61 | A schema-only test database created audit_logs.details as NVARCHAR(1000). The established audit service failed to persist a structured template snapshot. | When using schema-only fixture databases, check the physical audit column and apply the existing 20260923000000_repair_widen_audit_details migration if needed. The production column already reports NVARCHAR(MAX). | ACTIVE CHECK |
| P62 | SQL Server Express rejected backup compression with error 1844. | Verify engine edition before choosing backup options. Use COPY_ONLY, CHECKSUM and RESTORE VERIFYONLY WITH CHECKSUM on Express without the COMPRESSION option. | ACTIVE CHECK |
| P63 | A flat locale dictionary passed static key parity but rendered fallback headings at runtime. | Register a nested namespace in the locale type and index. Exercise resolveTranslation against both imported dictionaries and verify actual Arabic and English headings in the browser. | ACTIVE CHECK |
| P64 | Browser-generated A4 PDFs clipped subsequent sections or columns when the print article was absolutely positioned in the application shell. | Print the selected article in normal document flow, remove layout restrictions from its ancestors, wrap table cells, and render every A4 page visually. Verify child observation content is present in the resulting PDF. | ACTIVE CHECK |
| P65 | Pressing F9 for a focused field opened its lookup and global search together. The global overlay intercepted row selection. | Keep the local keyboard handler's preventDefault and have the global shortcut respect defaultPrevented. Prove selection by pressing F9 and clicking a real scoped result. | ACTIVE CHECK |
| P66 | Repeated template fields shared IDs derived from their labels. Browsers assigned accessible names to the wrong controls. | Allocate unique IDs for every input, select and F9 control inside dynamic capture forms. Scope browser interactions to the rendered field and use its accessible label. | ACTIVE CHECK |

## Production operational capture release checks

| ID | Problem / symptom | Preventive check | Status |
| --- | --- | --- | --- |
| P67 | Two completed historical SQL Server migrations have an empty checksum because their original SQL registered the ledger entry directly. A checksum-only filter falsely reported them as pending. | Determine completion by finished and rollback timestamps, corroborate historical exceptions from the deployed ledger and migration source, and run the Prisma CLI status before deploy. Preserve the existing ledger bytes. Verify the exact SHA-256 of the new approved migration separately. | ACTIVE CHECK |
| P68 | Schannel reported that it could not obtain revocation information for the internal Caddy authority even when the service and certificate chain were usable. | Confirm the public Caddy root is already installed in the trusted Windows store. Probe the exact HTTPS hostname with a client configured to trust that specific public root and with normal hostname and chain checks enabled. Keep browser certificate validation enabled. | ACTIVE CHECK |
| P69 | The capture migration used the deployed SQL Server foreign-key widths, but the matching Prisma fields still declared narrower lengths. Compilation and CRUD did not expose the schema drift. | Use the catalog to confirm each foreign-key width and run Prisma diff from the migrated clone to the candidate schema. Align the new Prisma models while preserving the reviewed SQL migration and the existing parent columns. | ACTIVE CHECK |
| P70 | A relative browser API build variable leaked into an existing Node Jest suite that calls new URL without a base. The test run failed with an invalid URL while the actual browser build was valid. | Scope NEXT_PUBLIC_API_URL to the web build process. Run logic suites in the documented default test environment and preserve the URL assertions. Forward Jest options directly to the API workspace script. | ACTIVE CHECK |

## Post-deployment proof checks - 2026-11-30

| ID | Problem / symptom | Preventive check | Status |
| --- | --- | --- | --- |
| P71 | The in-app browser did not inherit the authorized ERP Edge session; only the existing coordinator-operated Edge window contained the session. | For production proof use the already authorized ERP window and visible DevTools UI Automation; never restart Edge, extract cookies/tokens/headers, or recreate credentials. Record network, locale and Console evidence from that window. | ACTIVE CHECK |
| P72 | The portable shell scanner rejected complex inline commands with nested here-strings or inline C# as `unterminated-quote` / `invalid-structure`. | Write complex UI Automation proof and documentation update logic to a helper `.ps1` file in task-owned scratch, execute it with `-File`, and delete only task-owned helper files after proof. Do not rely on nested here-strings in a single shell command. | ACTIVE CHECK |

Applied: P01, P05, P09, P12, P16, P17, P18, P26, P52-P56, P59-P72 and PERSONNEL-P1-01 where relevant. Post-deployment proof was read-only: no production mutation was repeated, no synthetic data was created, no credentials were accessed, and no Phase 4 migration or scheduler was enabled.
## Performance Phase 4 daily engine preventive checks - 2026-11-25

| ID | Problem / symptom | Preventive check | Status |
| --- | --- | --- | --- |
| PERF-P4-01 | A recovered source-adapter retry compared equal to a prior ERROR result because the deterministic source fingerprint included only KPI values/evidence/config, not error state. This could incorrectly return UNCHANGED instead of creating a new revision after the source recovered. | Include result/error state in the deterministic fingerprint (`status`, `errorDetail`, `sourceErrors`) and never use ad-hoc suffixes like `:ERROR_RETRY`. Add tests proving: identical ERROR rerun is unchanged/idempotent, recovered success after identical prior error fingerprint state creates a new revision, and error-detail changes change the fingerprint. | ACTIVE CHECK |
| PERF-P4-02 | Phase 4 worktree had no local `node_modules`; copying deps into a dotted temp path required explicit Jest `--runTestsByPath` and isolated Prisma client generation. | Provision isolated dependencies in the Phase 4 worktree, run `prisma generate` there, and use explicit `--runTestsByPath` for focused Jest runs in dotted temp worktrees. Do not recreate junctions to an unrelated dirty workspace. | ACTIVE CHECK |
| PERF-P4-03 | Daily detail UI needs to show "source changed" without mutating data or recalculating. | Add a read-only source-status endpoint that runs the canonical simulation/fingerprint probe, compares against stored fingerprint, and never writes. Gate it with read permission and cover it with tenant-isolation tests. | ACTIVE CHECK |


| P75 | A Phase 4 weight-set UI helper and i18n key used the literal `Draft` (`selectAllDraft`), which the Phase 3 static no-hardcoded-enum guard rejects in raw page source even though the rendered label came from locale files. | Do not put English enum/status words in frontend identifiers or i18n key names; scan raw page source for forbidden enum literals after every Phase 4 UI edit, and keep EN/AR keys synchronized when renaming. | ACTIVE CHECK |

Applied during Phase 4 implementation: P01, P02, P05, P09, P10, P12, P16, P20, P26, P52-P74, PERSONNEL-P1-05, PERSONNEL-P34-01/04/06, PERF-P4-01..03. Phase 4 remains additive, no production writes, no scheduler activation, no mock operational data, no Phase 5 scope.
| 2026-11-29 | Performance Phase 4 final validation | P05/P12/P16/P31/P42/P46, PERF-P4-01..03 and P50/P51 applied where relevant; normalized all changed files to LF, verified `git diff --check`, reran focused API/perf tests and full web logic regression. | P75 added for the static enum-literal guard triggered by `selectAllDraft`; key/identifier renamed to `selectAllEligible` in EN/AR. |

## Performance Phase 4 final tenant-isolation defect — 2026-11-29

| ID | Problem / symptom | Preventive check | Status |
| --- | --- | --- | --- |
| P73 | `GET /performance/daily/:id` returned HTTP 200 with an empty body for Company B reading Company A's result; the scoped query returned null but the controller treated null as success. | Add an explicit scoped `NotFoundException` with `performance.dailyResultNotFound` whenever a tenant-owned direct read finds no row. Assert both allowed-read scoping and foreign-id rejection in service tests, then prove HTTP 404 with the isolated tenant principal. | ACTIVE CHECK — fixed in Phase 4 final tree; runtime rerun PASS |

Applied: P08, P12, P17, P20, P22, P23, P26, P52, P53, P56, P73; no Production writes, migrations, deployment, or scheduler activation.

## Browser-discovered KPI raw-status i18n defect — 2026-11-29

| ID | Problem / symptom | Preventive check | Status |
| --- | --- | --- | --- |
| P74 | EN/AR daily detail KPI table showed the fallback text `The requested text could not be displayed.` for `rawStatus=CALCULABLE` because `StatusPill` mapped KPI statuses to `status_*` keys instead of the existing mirrored `rawStatus_*` keys. | Add a distinct `rawStatus` pill mode, use it for KPI rows, assert source wiring and mirrored EN/AR keys in the frontend contract test, and verify the rendered label in both browser locales. | ACTIVE CHECK — fixed; EN/LTR and AR/RTL browser revalidation PASS |

Applied: P08, P12, P17, P20, P22, P23, P26, P52, P53, P56, P73, P74; no Production writes, migrations, deployment, or scheduler activation.

## Performance Phase 4 final validation environment and static-gate checks — 2026-11-29

| ID | Problem / symptom | Preventive check | Status |
| --- | --- | --- | --- |
| P76 | `prisma generate` failed in the Phase 4 worktree because its ignored `@prisma/client/runtime` directory lacked same-version generated runtime JS/MJS files, producing `ENOENT ... query_compiler_fast_bg.sqlserver.js`. | Before treating a generated-client error as a schema defect, compare the worktree runtime directory with the primary checkout at the same Prisma package version. Restore only the missing ignored runtime files from that identical version, set a non-secret placeholder `DATABASE_URL` for offline validate/generate, and rerun validate/generate/typecheck/build/full regression. Never change tracked source or environment files as a workaround. | ACTIVE CHECK — repaired and all downstream gates PASS |

Applied during final closeout: P08, P12, P17, P20, P22, P23, P26, P52, P53, P56, P73, P74, P75, P76 and PERF-P4-01..03. The route-contract checker still reports the known pre-existing inventory-panel baseline (3 malformed / 3 unresolved); the checker and implicated files are unmodified versus HEAD. No Production writes, migrations, deployment, scheduler activation, merge, or shared-branch push occurred.

## Performance Phase 4 staged-diff EOF check — 2026-11-29

| ID | Problem / symptom | Preventive check | Status |
| --- | --- | --- | --- |
| P77 | The staged Phase 4 tree failed `git diff --cached --check` with `new blank line at EOF` in `daily-performance-batch.service.ts` even though the unstaged `git diff --check` passed. | Run both unstaged and staged whitespace checks before commit; trim trailing blank lines to exactly one LF on the exact file, restage that explicit file, rerun staged check, and rerun the full API regression after the byte-level fix. | ACTIVE CHECK — fixed; staged check PASS and full API regression PASS after fix |

Applied: P77 in addition to P08, P12, P17, P20, P22, P23, P26, P52, P53, P56, P73, P74, P75, P76 and PERF-P4-01..03. Exact final staged tree: 46 files, all LF-only, `git diff --cached --check` PASS, 291 API suites / 5531 tests and 142 web suites / 2621 tests PASS after final byte-level fixes.

## Performance Phase 4 hardened final proof traps — 2026-11-30

| ID | Problem / symptom | Preventive check | Status |
| --- | --- | --- | --- |
| P78 | Prisma `7.8.0` rejected SQL Server `Snapshot` isolation with `Invalid isolation level: SNAPSHOT` / `Transaction API error: Invalid isolation level: SNAPSHOT`. | Use `Prisma.TransactionIsolationLevel.Serializable` as the supported DB-authoritative consistent-view primitive; never claim snapshot semantics from an unsupported Prisma enum. | ACTIVE CHECK |
| P79 | Stopping a PowerShell/cmd wrapper PID did not stop the child Node listener on owned proof ports. | Resolve the actual listener with `Get-NetTCPConnection -LocalPort <port> -State Listen` and stop that PID; verify the port is free and the replacement listener PID afterward. | ACTIVE CHECK |
| P80 | SQL Server treated unbracketed `rowCount` as a reserved word in proof queries. | Bracket it as `[rowCount]` in every staging-batch query and never rely on an unquoted alias. | ACTIVE CHECK |
| P81 | `SUM(NOT EXISTS (...))` failed with `Msg 130` in SQL Server. | Compute orphan flags in a CTE with `CASE WHEN ... THEN 1 ELSE 0 END`, then aggregate the flag; do not aggregate a predicate directly. | ACTIVE CHECK |
| P82 | Concatenating `COUNT(*)` directly to a string failed with `Msg 245`. | Cast every aggregate to `varchar`/`bigint` before string concatenation in proof queries. | ACTIVE CHECK |
| P83 | Using `of` as a SQL alias produced `Msg 156` because it is reserved. | Avoid reserved aliases; use explicit short aliases such as `o` or `outcome`. | ACTIVE CHECK |
| P84 | Joining staging evidence to daily results with `dailyResultId` failed with `Msg 207`; the staging table uses `runId`. | Join `performance_evidence_staging_batches.runId` to `performance_calculation_runs.id` (or `employee_performance_daily_results.calculationRunId`) and verify column names before writing proof SQL. | ACTIVE CHECK |
| P85 | A proof script run outside the repository lost module resolution for `iconv-lite` because it depended on ambient `NODE_PATH`. | Run proof scripts with the workspace `node_modules` resolution context explicitly available, or keep proof SQL in `sqlcmd`/PowerShell and avoid ambient Node module assumptions. | ACTIVE CHECK |
| P86 | The bounded-evidence verifier hard-coded `500` as the maximum staging batch size and applied full expected KPI/evidence counts to the deliberately truncated `eover` scenario, producing false `PASS=False` for correct data. | Derive the maximum batch size as `min(expected rows, configured batch limit)`; for `INCOMPLETE` truncation scenarios expect zero published KPI/evidence rows while retaining the full staged/aborted row totals. | ACTIVE CHECK |
| P87 | A retry-lineage proof run against a bounded-evidence matrix date mutated the source `responseStartedAt`, changing the stored fingerprint and failing the matrix verifier. | Isolate retry fixtures on a non-matrix date (for example `2026-11-20`), snapshot source timestamps before/after, and restore any accidentally mutated matrix source to its exact pre-proof value before rerunning the verifier. | ACTIVE CHECK |
| P88 | Outcome-row assertions used `|*|ERROR|*` and found zero rows because `sqlcmd` prefixes each outcome with `O\|`. | Match the actual row prefix (`O\|*\|ERROR\|*`) and derive person IDs from the same split result; verify one sample row before asserting counts. | ACTIVE CHECK |
| P89 | PowerShell expanded `"sys-retry:$parentRunId:attempt:%"` to `sys-retry:%`, making a proof-only fault trigger match unintended internal retries; a count query returned 39 instead of 5. | Use `${parentRunId}` (or string concatenation) before a literal colon in double-quoted PowerShell strings; parse-check the script and assert the exact generated pattern before execution. | ACTIVE CHECK |
| P90 | A successful retry after a source change returned `SOURCE_CHANGED` and kept revision 1 because the engine only republishes when the existing current result status is `ERROR`. | Prime the exact isolated-date current result to `ERROR` for proof of new-revision recovery, or assert `SOURCE_CHANGED` honestly when the existing result is `CALCULATED`; never claim a new revision without observing `revision > 1`. | ACTIVE CHECK |
| P91 | Copying a downtime-log fixture with an invented `requestId` violated `downtime_logs_requestId_fkey`. | Preserve a NULL `requestId` (or reference an existing maintenance request) when cloning source rows; run the exact guarded INSERT directly once to expose FK errors before embedding it in a proof script. | ACTIVE CHECK |
| P92 | Adding a second technician session to the shared maintenance execution used by all matrix sources changed the technician split from 1 to 2, halved contribution minutes, and invalidated every matrix fingerprint. | Give proof-only sessions a separate execution ID, or delete the exact session row immediately after the retry proof; re-run the bounded-evidence matrix verifier after any source-shape change. | ACTIVE CHECK |
| P93 | PowerShell parameterless functions defined as `function Foo()` cannot be invoked as `Foo()`; the proof script failed at parse time before any API call. | Parse every proof script with `[System.Management.Automation.Language.Parser]::ParseFile` before execution and invoke parameterless functions as `Foo`. | ACTIVE CHECK |

Applied during hardened final proof setup and retry-lineage correction: P05, P12, P16, P17, P20, P26, P52, P53, P56, P73, P74, P76, P77, PERF-P4-01..03, and P78-P93 where relevant. Retry lineage v2 passed all 18 checks (five ordered attempts, exhaustion, selective retry, tenant denial, reserved prefix rejection, and revision 1→2). Corrective work remains additive on the owned branch/clone; no Production writes, scheduler activation, commit, or push has occurred.

## Performance Phase 4 source-consistency proof traps — 2026-11-30

| ID | Problem / symptom | Preventive check | Status |
| --- | --- | --- | --- |
| P94 | PowerShell native-argument passing stripped the double quotes inside a `node -e '...require("fs")...'` script, producing `SyntaxError: Unexpected token '.'`. | Put reusable Node proof logic in a `.js` file and invoke `node <file> <arg>`; use absolute `require(...)` paths when the script lives outside the workspace. | ACTIVE CHECK |
| P95 | Windows PowerShell 5.1 rejected `Get-Date -AsUTC`. | Use `[DateTime]::UtcNow.ToString('o')` in proof scripts that must write UTC timestamps. | ACTIVE CHECK |
| P96 | PowerShell variables are case-insensitive; assigning `$calcJobErr` silently overwrote the previously defined `$CalcJobErr` output path, causing `Set-Content` to receive an empty `LiteralPath` after the proof had already executed. | Give path and result variables distinct names (for example `$CalcJobErrPath` versus `$calcJobOutput`) and validate critical paths before native/background work. | ACTIVE CHECK |
| P97 | A SQL `AFTER INSERT` trigger that throws during staging rolls back the inserted staging rows, so an error-path proof cannot observe durable `ABORTED` rows. | For the durable staging-abort/no-publish proof, scope an `AFTER UPDATE` trigger to the exact run where `status` becomes `COMMITTED`; the failed persistence transaction rolls back the result/KPI/evidence writes while prepared `STAGED` rows survive and the batch catch marks them `ABORTED`. | ACTIVE CHECK |
| P98 | Re-running a proof after a partial failure left a mutated source fixture and a current result with the old fingerprint, which would honestly return `UNCHANGED` instead of republishing for the new barrier run. | Make proof setup idempotent: delete exact proof result children/rows and source fixtures before recreating them, and use fresh exact `clientRequestId` values. | ACTIVE CHECK |

Applied during P4-FINAL-02 consistency proof setup: P78-P98 where relevant. Static server-timezone evidence recorded `SERVER_TIMEZONE_DEPENDENCY=0`; scheduler, batch, and calculator lifecycle/closure times use SQL Server `SYSUTCDATETIME()`, and all `Intl.DateTimeFormat` calls use an explicitly resolved IANA business timezone. No Production writes or scheduler activation occurred.

## Performance Phase 4 consistency-proof finalization traps — 2026-11-30

| ID | Problem / symptom | Preventive check | Status |
| --- | --- | --- | --- |
| P99 | A stale earlier proof process remained alive with SQL locks and stalled a corrected proof after the API work had already completed. | Enumerate `Win32_Process` by command line, stop and verify every prior proof process before rerunning, and use fresh exact `clientRequestId` values for the new run. | ACTIVE CHECK |
| P100 | Windows PowerShell 5.1 `ConvertTo-Json -Depth 12` hung indefinitely while serializing a large evidence object containing nested ordered dictionaries and PSCustomObject arrays, so the evidence file was never written. | Use a small deterministic recursive JSON serializer or flatten nested objects to scalar/string arrays before writing evidence; log a checkpoint immediately before serialization and never treat API success as evidence success. | ACTIVE CHECK |
| P101 | Proof assertions wrongly assumed every evidence row came from the single mutated fixture and that a valid run must calculate zero employees; the fixture set also contained a companion source and the run legitimately calculated one employee. | Derive assertions from the exact fixture ID and observed honest counts: require the mutated fixture's pre-mutation contribution, successful run status with failed=0, and full staged/aborted totals; do not hard-code an unrelated zero-count expectation. | ACTIVE CHECK |

Applied during P4-FINAL-02 final evidence finalization: P78-P101 where relevant. Consolidated consistency/error evidence reached `ALL_PASS=True` with the external source writer waiting within 0.001 seconds of calculation finalization, evidence occurring before the DB snapshot, pre-mutation contribution retained, post-mutation `SOURCE_CHANGED`, and staging-fault rows durably `ABORTED` with zero published results. No Production writes or scheduler activation occurred.

## Performance Phase 4 audit A/B corrective traps — 2026-11-30

| ID | Problem / symptom | Preventive check | Status |
| --- | --- | --- | --- |
| P102 | A technical `ERROR` from a source adapter could supersede a valid current `CALCULATED` daily result during explicit recalculation, replacing a real daily fact with an execution failure. | Treat `mapped.status === 'ERROR'` with an existing non-ERROR current result as a preservation path: abort staging, record a retryable ERROR outcome bound to the unchanged current result ID, return `ERROR`, and make no result/KPI/evidence update or create. Cover structured `sourceErrors`, thrown adapters, staging count failure, evidence persist failure, and ownership loss. | ACTIVE CHECK — fixed in corrective commit; focused tests PASS |
| P103 | Run-ownership fencing was checked only after fingerprint/`SOURCE_CHANGED` early returns, so a stale worker could still publish a durable outcome without proving the lease. | Move the claim-token assertion to the start of the persistence transaction, before every durable write including preservation-path outcomes and staging state changes. | ACTIVE CHECK — fixed; ownership-loss regression PASS |
| P104 | A Node inspector memory proof initially returned HTTP 404 because the API route omitted the `/performance` controller segment; a false failure could be misread as a bounded-memory result. | Assert the exact HTTP 201 response and `status='COMPLETED'` before accepting heap/RSS samples; keep the inspector token out of evidence files. | ACTIVE CHECK — corrected proof reached 201 with 235 samples |

Applied in the corrective audit: P05, P12, P16, P17, P20, P26, P52-P77, P78-P104 where relevant. No Production writes, migration, scheduler activation, Phase 5 work, or shared-branch push occurred.

## Performance Phase 4 integration merge resolution traps — 2026-11-30

| ID | Problem / symptom | Preventive check | Status |
| --- | --- | --- | --- |
| P105 | The shared register had duplicate IDs when OPCAP `P59-P72` and Performance `P59-P88` met in the integration merge. | Preserve the already-published OPCAP IDs verbatim and remap every numeric Performance ID `P57-P88` into the free `P73-P104` range, including all cross-references and applied-check prose; verify zero duplicate IDs and zero conflict markers before staging. | ACTIVE CHECK — resolved in integration merge |
| P106 | Removing Prisma conflict markers alone concatenated `OperationalCaptureReading` and `PerformanceCalculationRun`, producing P1012 duplicate-field, duplicate-`@map`, and invalid-model errors. | Reconstruct the merged schema from both parents: keep the full OPCAP model tail with its closing brace, then append the complete Phase 4 model block. Run `prisma format`, `prisma validate`, and `prisma generate` on the exact integrated tree before any build or test. | ACTIVE CHECK — fixed; integrated Prisma format/validate/generate PASS |

Applied during integration resolution: P05, P12, P16, P31, P42, P46, P105 and P106. No production writes, migration, deployment, scheduler activation, or Phase 5 work occurred.
| P107 | The first full integrated API run on the exact merged tree reported three 5-second timeouts in two master-data Excel specs, which could be misread as an integration regression. | Isolate the timed specs on the same tree; require an isolated green result; then rerun the full API suite without weakening timeouts, skipping specs, or changing source. Classify as suite-order flakiness only if isolation and the full rerun are both green, and retain both failure and rerun logs as evidence. | ACTIVE CHECK — resolved: isolation PASS `2/2` suites and `16/16` tests; full rerun PASS `292/292` suites and `5565/5565` tests; integrated Web logic PASS `143/143` suites and `2623/2623` tests. |

Applied during integrated full-suite verification: P05, P12, P16, P31, P42, P46, P105, P106 and P107. No source changes were made after the green reruns; no production writes, migration, deployment, scheduler activation, or Phase 5 work occurred.

| P108 | Root `npm run build` failed in `packages/shared` with `TS6053 lib.d.ts not found`, even though API and Web typechecks/builds passed. | Check whether `packages/shared/tsconfig.json` is empty and whether the installed TypeScript package ships a default `lib.d.ts`; reproduce on the untouched pre-integration worktree before classifying. Run the required `build:api` and `build:web` gates explicitly and do not edit unrelated shared config or swap TypeScript versions inside this release scope. | ACTIVE CHECK — classified pre-existing: empty shared tsconfig and identical failure on the untouched feature worktree; integrated `build:api` and `build:web` PASS. |

Applied during integrated build verification: P05, P12, P16, P31, P42, P46, P105, P106, P107 and P108. No source fix was applied for the pre-existing shared-build defect; no production writes, migration, deployment, scheduler activation, or Phase 5 work occurred.

| P109 | `prisma migrate deploy` failed with `CREATE TABLE permission denied in database` on a fresh restore clone even though the login could create objects elsewhere, because the restored database owner was a different principal than the clone login. | On an owned restore clone, grant the clone login `db_owner` (or a dedicated schema-DDL role) up front, or restore so the clone login is the database owner; when a migration row has `started_at` without `inished_at`, resolve it with `prisma migrate resolve --rolled-back <migration>` and re-run `migrate deploy` - never edit checksums, delete history rows, or use `db push`. | ACTIVE CHECK - applied on integrated clone `ATsoftERP_P4INTEG_20261130063840`; failed first Phase 4 row resolved with `--rolled-back`, both Phase 4 migrations then applied, rerun applied zero pending. |
| P110 | `
pm run seed` aborted mid-run when the shell/tool session was interrupted, leaving pass 1 partially applied; the naive rerun then failed with `SEED_ADMIN_EMAIL environment variable is required` even though an admin user already existed. | Treat seed as idempotent-but-must-rerun: pass `SEED_ADMIN_EMAIL` (and `SEED_ADMIN_PASSWORD` only for a genuinely fresh install) on every run; after an interruption, rerun and compare permission, number-sequence and role-permission counts before and after to prove no duplication or data loss. | ACTIVE CHECK - applied; pass 1 completed (914 permissions, 73 number sequences), pass 2 idempotent with identical pre/post counts (914/73/1421/9). |

Applied during integrated clone migration/seed verification: P05, P12, P16, P31, P42, P46, P105, P106, P107, P108, P109 and P110. No production writes, migration, deployment, scheduler activation, or Phase 5 work occurred.
## Performance Phase 4 Production release traps - 2026-12-01

| ID | Problem / symptom | Preventive check | Status |
| --- | --- | --- | --- |
| P111 | `sqlcmd` launched through `Start-Process -ArgumentList` split the `-Q` batch on spaces (`Unexpected argument`), and `-W` combined with `-y` is rejected as mutually exclusive, so a correct backup/verify script failed before touching the database. | Pass the batch to `& sqlcmd -S ... -Q $sql` (PowerShell quoting handles it) or write a `.sql` file and use `-i`; never combine `-W` with `-y/-Y`; assert the exit code and read the captured log before assuming the database operation ran. | ACTIVE CHECK - backup and RESTORE VERIFYONLY re-run PASS. |
| P112 | `npm run seed` failed with `TypeError: Unknown file extension ".ts"` on Node 22 in the assembled release, because the payload ships `api/prisma/seed/*.ts` and ts-node cannot load them there. | For a release payload run the compiled seed (`node prisma/seed/seed.js`) and overlay `dist/prisma/seed/*.js` into `api/prisma/seed`; keep `SEED_ADMIN_EMAIL` set and never supply `SEED_ADMIN_PASSWORD` unless a password change is intended. | ACTIVE CHECK - `SEED_EXIT=0`; additive delta verified with 0 removals. |
| P113 | `git diff --check` reported `trailing whitespace` on every added line of a CRLF proof file, although all 1038 committed `docs/proofs` files are CRLF and `.gitattributes` sets no EOL rule. | Treat `cr-at-eol` as the repo-correct whitespace rule: run `git -c core.whitespace=cr-at-eol diff --check`; write new `docs/proofs` docs as CRLF UTF-8 without BOM to match the corpus, but keep LF files such as this register LF-only; never rewrite the corpus to silence the check. | ACTIVE CHECK - diff check EXIT=0. |
| P114 | Prisma 7 refused `migrate status/deploy` in the assembled release root (datasource URL required, no `prisma.config.ts`), and `sqlserver://localhost,50079` was parsed as host `localhost,50079` on default port 1433 (`P1001`). | Run Prisma migrate commands from the directory that holds `prisma.config.ts` (the API workspace) and use the `host:port` form in `DATABASE_URL`; verify the parsed target database name before applying anything. | ACTIVE CHECK - status and deploy run from `apps/api` against `ATsoftERP_DB` only. |
| P115 | A PowerShell function named `H` silently bound to the `Get-History` alias, so file-parity comparisons errored and produced a spurious `same=True` that would have faked release-artifact parity. | Never name functions with a single letter or an alias-reserved name; use verb-noun names such as `FileSha`; assert the function returns a 64-character hash before trusting any parity output. | ACTIVE CHECK - parity recomputed with `FileSha`; all release artifacts identical. |

Applied during the Production release: P05, P12, P16, P31, P42, P46 and P105-P115 where relevant. Production scheduler stayed disabled, no Phase 5 work occurred, and no database was reset, force-disconnected or restored over.

## Performance Phase 4 Production read-only proof traps - 2026-12-01

| ID | Problem / symptom | Preventive check | Status |
| --- | --- | --- | --- |
| P116 | An in-app browser capture taken immediately after `load` showed a blank page (0 characters of text, ~3.4 KB screenshot) even though the Next.js app was healthy, because client hydration had not rendered yet; polling text length alone does not prove the page is broken. | Wait for a locale-specific brand marker (`أتسوفت` in Arabic, `ATsoft` in English) with `condition: text`, then wait for `Loading...` to disappear with `condition: textGone`, and only then capture DOM text, `lang`/`dir` and the screenshot. Never record a blank first paint as a failed page without checking hydration. | ACTIVE CHECK - all six captures re-taken after the marker appeared. |
| P117 | A strictly read-only authenticated walkthrough still wrote production rows: two `audit_logs` rows with `action=LOGIN`, `entity=authentication-session`, plus `users.lastLoginAt`, because the operator signed in during the window. | Baseline not only the business tables but also auth tables, and after the proof sweep every table carrying `createdAt`/`updatedAt`; classify LOGIN/`lastLoginAt` as authentication bookkeeping, disclose it, and define the mutation gate as zero business/domain writes and zero test records. | ACTIVE CHECK - 9 Phase 4 tables 0 rows; only auth bookkeeping found and disclosed. |
| P118 | Switching the UI to English for the LTR pass used the `atsoft_locale` cookie and `localStorage.locale`, which persists across reloads and would leave the operator's browser in English. | After the proof, expire the locale cookie, remove the localStorage key, navigate once, and verify the default Arabic/RTL state (`lang=ar`, `dir=rtl`, empty cookie, no key) before declaring the session restored. | ACTIVE CHECK - session restored to Arabic/RTL default. |
| P119 | The optional Production permission-denial check cannot be executed when the only Production principal is `SUPER_ADMIN`; creating a test user to satisfy the checklist would violate the no-test-records rule. | Record the item as scope-limited (not PASS), cite the clone tenant/permission matrix as compensating evidence, and never create a Production test user or weaken a real account to manufacture a 403. | ACTIVE CHECK - item reported scope-limited with clone evidence. |

Applied during the read-only Production proof: P05, P12, P16, P31, P42, P46, P105-P119 where relevant. Production scheduler stayed disabled, no Phase 5 work occurred, and no business data, migration, deployment or service state was changed.

# Production operational data capture

## Workspaces and authority

- `/admin/production/operational-entry` resolves the applicable template from the active branch, category and selected operating resource. It renders the template's typed fields and accepts child material, downtime, counter and quality observations.
- `/admin/production/operational-records` lists current revisions. It provides draft editing, submission, review, approval, return, rejection, locking, historical correction, copy, history, print and filtered Excel export according to permission and record state.
- `/admin/production/operational-templates` manages drafts, copies, new versions, fields, options, activation and retirement. It also downloads version-specific Excel workbooks and runs preview and confirm.
- `/admin/production/operational-reports` reads current revisions. Counts include all requested states. Measurements and other observations default to approved and locked revisions.

This subsystem records observations. Production runs and output events, inventory issues and movements, downtime logs and segments, and production quality inspections retain their canonical roles. Capture references them within the active scope and preserves the submitted observation separately. Employee Performance has no runtime dependency on capture.

## Template and record rules

Templates have unique codes within company and branch. Their version configuration is relational and becomes immutable on activation. Applicability precedence is machine, line, machine category, department, general. An equal-priority tie returns a conflict. Effective windows are start-inclusive and end-exclusive. Superseding a version closes its window at the new start date within the same transaction. The previous version remains available to historical records.

The system uses the Production Monitoring business clock and calendar shift resolver. For an overnight shift, the production date is the business date of the shift start. The observation UTC timestamp, resolved date, shift and timezone are kept with the revision. UTC entry uses an explicit offset in API and Excel requests.

Authenticated context supplies the company, branch and recorder. The operator is derived from a scoped assignment or run when available. Recording on behalf of another operator requires its own grant. A supervisor must have the action permission and a current leadership or direct-supervision assignment that covers the record. An explicit SUPER_ADMIN context supplies administrative review authority. Recorder and submitter cannot approve their own record.

Drafts and returned records are edited by the current revision's recorder. Submit validates required values and exception reasons. All writes use serializable transactions. Record creation uses a scoped request key and a payload hash. Updates and transitions compare the submitted lock version. Corrections create a new draft revision with a reason, preserve the original locked or approved revision, and require renewed submission and approval. Reports select the current revision. A pending correction is visible in the register and does not appear in official observation totals.

Readings preserve Decimal or integer values, explicit Boolean values, text, calendar dates, clock times, offset timestamps and relational option selections. Hard bounds reject a reading. Normal bounds flag it and can require an explanation for submission. Material conversions use the active canonical item UoM when available. Counter resets preserve original readings and their uncertainty. Configured rollovers calculate from the configured modulus. Unexplained decreases remain flagged. Reports carry the unit and version when aggregating numeric values.

## API and permissions

The API prefix is `/api/v1/production/operational-capture`.

| Family | Paths |
| --- | --- |
| References | `GET /references`, `GET /references/:referenceId` |
| Templates | `GET /templates`, `POST /templates`, `GET/PATCH /templates/:id`, `GET /templates/:id/preview`, `POST /templates/:id/{versions,activate,supersede,deactivate}`, `POST /resolve` |
| Records | `GET/POST /records`, `GET/PATCH /records/:id`, `POST /records/:id/{submit,review,approve,return,reject,lock,correct,copy}` |
| History and printing | `GET /records/:id/history`, `GET /records/:id/revisions/:revision`, `GET /records/:id/print`, `GET /records/:id/excel` |
| Reports | `GET /reports` with `kind` equal to `summary`, `trends`, `quality`, `materials`, `counters` or `downtime` |
| Excel | `GET /excel/templates/:id`, `GET /excel/export`, `POST /excel/preview`, `POST /excel/confirm`, `GET /excel/results/:token` |

The permission registry declares 14 `operational-record` grants, seven `operational-template` grants and `operational-report:read`. The independent seed synchronizes the grants and attaches them to SUPER_ADMIN without granting them to other roles. Company administrators can grant the narrower action permissions through the existing role workflow.

Excel uploads require the generated sheet names and column codes. Each record row has a stable external key. Repeated child rows refer to that key. Preview validates required fields and performs no operational writes. A configured exception reason uses the companion X_ field column for ordinary measurements. Quality rows use their ExceptionReason column. Confirmation repeats validation and writes the complete batch in one transaction. The preview token is bound to the actor and complete operational context. It expires after 15 minutes. Resubmitting an identical workbook is idempotent for the same scope and retries cannot overwrite approved or locked data. Exports write strings as literal XLSX cells.

## Deployment and migration

Migration `20261126120000_add_production_operational_data_capture` creates the capture tables, keys and indexes. SQL Server filtered-index SET options are declared explicitly. The migration creates no historical rows and preserves the schema of the existing authorities. Its companion checksum belongs in the release record. Existing physical ID widths are retained on the foreign keys, and new capture IDs are bounded. The inherited SQL Server key-width warnings are documented in the proof report.

Use the repository Windows release procedure and verify the candidate merged SHA and migration ledger. After the migration, invoke the compiled feature seed `node dist/prisma/seed/seed-operational-capture.js` from the API release directory. The optional `OPCAP_STARTER_BRANCH_ID` and `OPCAP_STARTER_ACTOR_ID` select a branch and active administrator. Only an explicitly selected branch receives the five starter drafts. Activation requires a separate authorized action. The seed preserves an existing starter code and its configuration.

If the application release is rolled back, leave this additive schema and its records in place. Coordinate the service rollback and restore the prior exact application release paths. Remove or reverse capture schema only through a separately approved recovery plan.

## Future read-only evidence contract

A future consumer must present a valid operational context and the applicable read permission. Use `record.id` as the logical identity and `revision` as the evidence version. Read the current approved or locked revision for official use. Use the historical revision path with the history grant to reproduce past evaluation evidence.

The record provides company and branch ownership, resource and product references, shift and production date, observation time, recorder and operator, template code and version, field code and typed value, configured unit, quality result, canonical links, revision reason and status. Results are evidence observations. Any future interpretation, weighting or scoring requires a separately authorized integration. No automatic consumer or recalculation is configured.

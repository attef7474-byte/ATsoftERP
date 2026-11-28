# Production operational data capture discovery

Baseline `f37958520ec0f3ccbcf2aec3266c188b851c8195` from `origin/main`.

| Capability | Classification | Current authority and use |
| --- | --- | --- |
| Company, branch, department, archived contexts | EXISTS — REUSE | `Company`, `Branch`, `Department` and the authenticated active operational context. Record writes require a live branch and scope. |
| Categories and equipment type | EXISTS — REUSE | `OperationType` and `MachineCategory`. Packaging, manufacturing and mixing are existing category codes. Energy equipment uses the `Machine` registry with configurable categories. |
| Machine, line, equipment | EXISTS — REUSE | `Machine` and `ProductionLine` own equipment and topology. Derive line and department from the selected resource when present. A separate generator, PV or meter asset registry is unnecessary. |
| Item master, production product, raw material and finished goods | EXISTS — REUSE | `Product` owns items, including raw and finished classifications. `ProductionProductDefinition` provides branch production scope and links to `Product`. The item catalog itself is shared. |
| Units, conversions and warehouse | EXISTS — REUSE | `Unit`, `ProductUom` and `Warehouse`. Item conversions come from the selected product's active UoM records. Issue references use the native posted documents. |
| Lot and batch | PARTIAL — EXTEND | Native material/receipt lines carry batch and expiry values. Capture stores observed lot/batch labels and can link a native issue line. There is no separate lot master introduced here. |
| User, operator, assignments and supervisors | EXISTS — REUSE | `User`, `OperationalPerson`, `OperationalPersonAssignment`, `ProductionShiftAssignment` and branch active context. Recorder comes from authenticated context. Approval also checks organizational authority and self-approval. |
| Shifts and production date | EXISTS — REUSE | `ProductionShift`, calendars and the Production Monitoring business clock. Use the canonical shift start date for overnight observations and the existing production timezone. Persist the derived date and timezone on the revision. |
| Production run and output | EXISTS — REUSE | `ProductionRun` and `ProductionOutputEvent` remain transactional sources. Capture has optional scoped links. |
| Quality | PARTIAL — EXTEND | `ProductionInspection` and its plans remain the formal quality authorities. Observations can reference an inspection and preserve the configured field standard from the pinned version. |
| Downtime and maintenance | EXISTS — REUSE | `OperationalLossReason`, `DowntimeLog`, `DowntimeSegment`, `MaintenanceRequest` and `MaintenanceTask`. Observation links are read-only and are excluded from canonical OEE. |
| Setting, numbering and audit | EXISTS — REUSE | `SystemSetting`, `NumberingService` and transactional `AuditService`. Business transitions have scoped audit events. |
| Template and workflow | PARTIAL — EXTEND | Barcode, shift and maintenance checklist definitions have domain-specific semantics. Capture needs typed measurements and immutable effective versions. Use the established draft and dedicated-action conventions. |
| Spreadsheet and print | EXISTS — REUSE | Nest upload bounds, the shared XLSX ZIP guard and ExcelJS. Authorized data feeds the Web print view using the established browser print flow. |
| Versioned operational evidence | MISSING — ADD | One observation authority stores a logical record, current revision, immutable template references, typed values and relational child observations. It makes no canonical inventory, output, maintenance or employee evaluation writes. |
| Employee evaluation and equipment actuation | OUT OF SCOPE | Capture has no performance dependencies or equipment command path. |

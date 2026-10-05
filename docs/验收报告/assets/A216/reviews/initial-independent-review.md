# A216 independent review — ongoing

Read-only reviewer. Baseline aecddf8d. Current task contract and CLAUDE read; scope/status/production manifest inspected. No service, gate, DB, API, repository edits, or Git writes performed.

## Baseline risk register

- ProductionTask.createTask currently obtains task FOR UPDATE before resolvePlanForTask locks plan. pushDownPlan and PurchaseRequisition.createFromProductionPlan lock plan first. Final implementation must use plan→task and re-read source/qty after waiting.
- createTaskFromSource always calls rebuildTaskMaterialSnapshot. Same numerical qty 10→10.0000 must preserve frozen task material rows, including IDs, BOM/source facts, required and issued quantities; metadata-only save cannot re-explode latest BOM.
- Requisition association must be task/subtree exact first; only source_task_id NULL may fall back to same source_plan_line_id. One requisition may contain several roots. VOID associations remain blockers. Completely untraceable header needs explicit historical-review reason.
- Issue audit/reverse/red existing code joins task snapshots by line_no. Saving only selected source rows should preserve this invariant. Task issued_qty remains complete-set MIN across ALL task materials; selecting A4 while B0 should not report 4 completed sets.

## Minimum necessary tests

1. A/B each need 10. Explicit A4 only → save/reopen/audit/reverse/re-audit/red-audit/red-reverse; prove B balance/ledger/snapshot issued remain unchanged and A each signed posting has source trace. Then B can be issued separately.
2. Null or omitted lines defaults all remaining. Explicit [] refuses. sourceLineNo wins over display lineNo; lineNo fallback and all-positional first N work without backfilled tails; duplicate product on distinct lines stays distinct.
3. Empty, null row, duplicate/nonpositive/unknown source key, mixed numbered/positional, nonpositive/over/zero-remainder qty fail atomically. Existing draft/header/line IDs/remarks, task quantities, audit and stock remain unchanged. Recheck remaining at audit.
4. Invalid unused B capability/warehouse cannot block A; selected B still rejects. Existing inverse flow must remain allowed after capability removal.
5. Manual and unassociated plan roots allow 10→5; child/grandchild (parent/root links), direct/descendant requisition, VOID, legacy same-plan-line associations block. Exact-source sibling roots are not blocked. Header-only orphan source reports historical review.
6. Same numerical qty retains full frozen material snapshot and root/child/purchase quantities; child direct edits remain forbidden.
7. Two real lock waiting orders: purchase/plan lock first then task-save sees new association and refuses; task-save/plan lock first then push-down waits and uses newly available plan quantity. Failures must not write partial facts.
8. Tenant same-code/bill isolation and draftId idempotence; mismatched draftId+bill cannot modify another row.

## Existing direct test candidates

- TenantProductionChainIsolationTest: materialIssueDraftKeepsRequestedQtyAndShowsTaskContext; materialIssueDraftMatchesRequestedQtyBySourceLineNoWhenComponentRepeats; materialIssueReverseRestoresTaskIssuedQtyAndInventory; standaloneTaskDraftIdIsIdempotentAndBlankWarehouseUsesProductDefault; taskRemarkSnapshotsUseExactPlanBomChildAndManualSources; productionLineRemarksKeepFrozenSourceExplicitTargetAndIssueTrace; productionPlanTaskIssueCompletionAndKitAnalysisAreTenantScoped.
- MaterialIssueInventoryTraceIntegrationTest: concurrentAuditKeepsLoserDraftAndWritesExactReversibleFactsOnce; taskPushDownKeepsEachMaterialSnapshotWarehouseWhenNoGlobalOverrideIsProvided.
- ProductionMaterialCapabilityIntegrationTest: taskFromPlanSaveAndStoredDraftAuditRejectMotherWithoutProduceAndReverseStillWorks; issueChildRequiresInventoryAtSaveAndAuditAndOriginalReverseRemainsAllowed; actualSourceIssueRedAuditAndRedReverseIgnoreRemovedInventoryCapability.

Final diff review pending implementation freeze notification. No pass/fail acceptance inferred from static baseline work.

## Implementation findings shared with writers (pending closure)

- P1: createTask guard compares requested qty only when non-null. A plan-root edit with omitted qty resolves to available plan qty after excluding itself. Existing linked root 10 in plan 20 can silently become 20 and rebuild snapshot. Guard must compare locked old quantity with resolved effective taskQty; cover null request with an existing association and exact no-write assertion.
- P1 candidate race: existingEditableTask can see no task while plan push-down has created an uncommitted known billNo. Save then waits for plan lock, but never re-probes existing after obtaining it. assignBillNo can now accept the newly committed draft and ON CONFLICT updates it with existing still empty, bypassing quantity/source checks. Reject late appearance or re-read/lock/validate after plan lock.
- P2: frontend save refresh uses material-issue preview, which does not contain quantity-change blockers. clearPreview resets them, so successful same-quantity save can hide associated bill numbers and re-enable qty. Refresh should consistently read task detail.
- Contract detail: historical untraceable source reason exists in detail blocker DTO but conflict message initially included only bill numbers. Direct API/stale-page conflict should retain explicit historical-review reason.
- Source identity caveat discussed with backend/root: same qty + same BOM preserves frozen material snapshot; legal manual task BOM changes remain allowed to rebuild. This is a clarified narrow contract, not a blanket ban on legitimate manual source edits.

## Minimum 38-script coverage applicability recommendation

20 current runs plus 18 explicit A215 carry-forwards. These are semantic applicability decisions, not claims that carried scripts ran against A216. Direct production paths must run against new source. No tests executed by reviewer.

| Script | Prior successful run | Current script SHA-256 | Applicability |
| --- | --- | --- | --- |
| scripts/a59-formal-login-regression.mjs | b2ee530abca94183a3aa89ffca2361b3 | 555a19b4b70d79a986bd42ee8b8e5a82afb811e0c647ce0b6808cd64ebcd7d4f | Smoke covers login, sales/finance/other stock, or shared list/selector contracts. Its executed routes/read inputs do not call changed task save/detail or issue save methods; shared runtime business and UI components are unchanged since A215. |
| scripts/a90-numbering-regression.mjs | 93603076d7584a5b866ea4d28415ddcd | 2f518e7830b059cd5b92257f26aa1633c781bda7ee90c2b8980ca3374f45851e | Smoke covers login, sales/finance/other stock, or shared list/selector contracts. Its executed routes/read inputs do not call changed task save/detail or issue save methods; shared runtime business and UI components are unchanged since A215. |
| scripts/a85-finance-posting-regression.mjs | 93603076d7584a5b866ea4d28415ddcd | ef6c41b67d1d46fb7857131b2c4fd9b494682f022850c7eaefc61b3731ba9e13 | Smoke covers login, sales/finance/other stock, or shared list/selector contracts. Its executed routes/read inputs do not call changed task save/detail or issue save methods; shared runtime business and UI components are unchanged since A215. |
| scripts/a86-other-stock-in-regression.mjs | 93603076d7584a5b866ea4d28415ddcd | 9dfd6abc3a5683844ca7f3131e9f5d827e5d07ffc08ffc92456c49398175a84e | Smoke covers login, sales/finance/other stock, or shared list/selector contracts. Its executed routes/read inputs do not call changed task save/detail or issue save methods; shared runtime business and UI components are unchanged since A215. |
| scripts/a87-other-stock-out-regression.mjs | 93603076d7584a5b866ea4d28415ddcd | 597cd4aec7f1a32ff4a6cee93955524f7a718c5b2161eef4049eb7d140799724 | Smoke covers login, sales/finance/other stock, or shared list/selector contracts. Its executed routes/read inputs do not call changed task save/detail or issue save methods; shared runtime business and UI components are unchanged since A215. |
| scripts/a93-sales-out-source-selection-regression.mjs | 93603076d7584a5b866ea4d28415ddcd | 79ca321e571b1c1dd6e9c72d1ea6dc71dd822fc8ddec5cbae7de12aca24af0c6 | Smoke covers login, sales/finance/other stock, or shared list/selector contracts. Its executed routes/read inputs do not call changed task save/detail or issue save methods; shared runtime business and UI components are unchanged since A215. |
| scripts/a94-tax-amount-regression.mjs | 93603076d7584a5b866ea4d28415ddcd | ee51c35c94b236552ca475f5c3254d05f9d43a32df380ea45cdaa68831036ac8 | Smoke covers login, sales/finance/other stock, or shared list/selector contracts. Its executed routes/read inputs do not call changed task save/detail or issue save methods; shared runtime business and UI components are unchanged since A215. |
| scripts/a105-bill-lifecycle-regression.mjs | 93603076d7584a5b866ea4d28415ddcd | eb8297fc2c295a0ea35ea7113870467031bc5934840ae75fc53593a00dec80fc | Smoke covers login, sales/finance/other stock, or shared list/selector contracts. Its executed routes/read inputs do not call changed task save/detail or issue save methods; shared runtime business and UI components are unchanged since A215. |
| scripts/a108-delivery-notice-reservation-regression.mjs | 93603076d7584a5b866ea4d28415ddcd | 5136aa5a1b32d1f642e0d11214cc8c5f998ee9632e2324fbec634fad461b69f5 | Smoke covers login, sales/finance/other stock, or shared list/selector contracts. Its executed routes/read inputs do not call changed task save/detail or issue save methods; shared runtime business and UI components are unchanged since A215. |
| scripts/a110-table-display-brand-regression.mjs | 93603076d7584a5b866ea4d28415ddcd | 0e9d5cc37d13bda5e3565433cd525e4f53a38ef5edd4469cae28d568938d8ede | Smoke covers login, sales/finance/other stock, or shared list/selector contracts. Its executed routes/read inputs do not call changed task save/detail or issue save methods; shared runtime business and UI components are unchanged since A215. |
| scripts/a176-uat-defects-regression.mjs | 93603076d7584a5b866ea4d28415ddcd | a244594dd3a531a5bf242ea2430881d8c195b45e6aee21d3744f2679ca14550d | Smoke covers login, sales/finance/other stock, or shared list/selector contracts. Its executed routes/read inputs do not call changed task save/detail or issue save methods; shared runtime business and UI components are unchanged since A215. |
| scripts/a179-warehouse-selector-regression.mjs | 93603076d7584a5b866ea4d28415ddcd | c4393c480a75479df24e4884271e3df8d164342077b7089dfe3649697655952a | Smoke covers login, sales/finance/other stock, or shared list/selector contracts. Its executed routes/read inputs do not call changed task save/detail or issue save methods; shared runtime business and UI components are unchanged since A215. |
| scripts/a180-warehouse-selector-initial-filter-regression.mjs | 93603076d7584a5b866ea4d28415ddcd | 8ecf5ff2e54fb2822968c6ba248a11861565c8d6fe25b22e277fef6a016dba1f | Smoke covers login, sales/finance/other stock, or shared list/selector contracts. Its executed routes/read inputs do not call changed task save/detail or issue save methods; shared runtime business and UI components are unchanged since A215. |
| scripts/a147-inventory-source-trace-migration-regression.mjs | 93603076d7584a5b866ea4d28415ddcd | 9982ca85907d10ea800e62d137781bc90d60a75717cbdb9d1a7ded43c8a6a686 | Migration/catalog/backup shape and startup only; no production command calls. All migration sources unchanged since A215. |
| scripts/a184-a166-usability-regression.mjs | 93603076d7584a5b866ea4d28415ddcd | eb1746638f8f1334bcd1ac8f6ca50e7ede29444901ba0443e0e564eea13d8f93 | Master names/BOM candidate races and opening-stock UI; does not open ProductionTaskForm or invoke task/issue command. |
| scripts/a186-selector-bom-regression.mjs | 93603076d7584a5b866ea4d28415ddcd | 6857c33986dd18778810976667c748cf02c267310af550e92fc165df28f4e60b | Sales/outsourcing selectors and mocked production-plan save/BOM candidate flows; no task form/save, no issue save. |
| scripts/a198-database-pagination-regression.mjs | 93603076d7584a5b866ea4d28415ddcd | 4cf1ffbbd98c290077afa562cdc8999569e967ee6eeb4fa3cf34c7260eefc18b | Product list/candidate database pagination, permissions and 605-product fixture; no production task/issue command. |
| scripts/a151-material-scrap-migration-regression.mjs | c20aa5f00129450bb4da8df727aaf85d | d60b803570711df78f2f13d4d101d0d08009cf0b1084d38b45cf710aba3df253 | V108 and current-head backup compatibility. A215 ran after V129; all migration/legacy compatibility inputs unchanged by A216. |

New runs (20):

- scripts/a40-production-document-pdf-regression.mjs
- scripts/a46-document-print-template-regression.mjs
- scripts/a53-production-red-source-print-regression.mjs
- scripts/a64-production-red-source-ui-regression.mjs
- scripts/a114-production-plan-snapshot-regression.mjs
- scripts/a116-production-plan-pushdown-regression.mjs
- scripts/a116b-production-source-chain-regression.mjs
- scripts/a118-outsourcing-chain-regression.mjs
- scripts/a147-inventory-source-trace-regression.mjs
- scripts/a151-material-scrap-backend-regression.mjs
- scripts/a152-material-scrap-ui-regression.mjs
- scripts/a167-production-plan-multi-line-migration-regression.mjs
- scripts/a167-production-multi-model-chain-regression.mjs
- scripts/a168-production-plan-entry-ux-regression.mjs
- scripts/a170-multilevel-production-procurement-regression.mjs
- scripts/a186-production-output-regression.mjs
- scripts/a188-production-line-remark-regression.mjs
- scripts/a197-kit-analysis-regression.mjs
- scripts/a200-material-return-regression.mjs
- scripts/a216-selective-issue-task-quantity-regression.mjs

A167 migration caveat: A214 final independent-review identifies a PASS under parent fc194b70d2504bd1bbd32eb7bb29eec1 (retained docs/验收报告/assets/A214-coverage-04/system-remaining-05/parent-summary.json). Its entry point SHA still matches 0e4581cb08fa63913b598e33f0c925dba9adbfd08b39557243f3f143bec163f5, but the script dynamically consumes currentMigrationHead and the full migration set. V129 was added by A215 after that PASS. This is a changed input, so old A214 evidence alone cannot prove current A167 migration without a scoped extra applicability proof. Default recommendation is one new A167 run.

Reuse boundary proof: git diff f9abb2f0..aecddf8d changes only A170 script/contract and docs; A216 current business diff is restricted to task save/detail, issue save selection, read-only purchase blocker query, task form and API type. No shared lifecycle/posting/list/selector or migration source changed. Shared fixture now accepts exact a216_main; no reused script imports that fixture. Preflight only adds exact A216 importer, preserving earlier importer decisions. Re-evaluate carry-forwards only if final diff broadens these boundaries.

## Shared helper review

regression-owned-account-set-fixture: exact a216_main regex admission; A216 uses existing A215 manual initialization/activation branch, disallows first-formal and registered numbering shortcuts, retains complete empty-numbering cleanup. Existing labels preserve prior branch semantics. Contract changes add 3 A216 positive/negative lifecycle cases and 3 rejected near-match labels; old checks remain. regression-preflight adds only exact A216 script to the existing owned-fixture importer set. Static review finds no broadened principal/route/cleanup authority. Root reports 121 contract checks passed; reviewer has not run or independently parsed that execution output.

## Body implementation static review closed — 2026-10-05T00:18:43.478457+00:00

No blocking finding remains in the reviewed five business/UI files and three helper/contract files. This is static review clearance for the targeted run, not test or UI acceptance. A216 backend tests and browser script are still being authored and are pending direct review.

- Omitted qty bypass closed: comparison moved after resolveTaskSource and uses locked previous.qty versus effective taskQty. Historical blocker reasons are included in API conflict text.
- Late task appearance closed: source.existingTaskId comes only from locked/validated row; ON CONFLICT requires exact production_task.id match. A missing earlier row has null fence and cannot update a late existing task; exception rolls transaction back.
- Lock order closed: existing task source hint is read without locking; source plan locks before task; id/planId revalidated after wait. Source resolution then recalculates available plan quantity under the held plan lock.
- Same numeric qty and same BOM preserves frozen material snapshot; allowed manual source/BOM replacement remains an explicit rebuild.
- Descendant selection uses UNION recursive parent/root links (cycle dedupe), keeps VOID, and purchase query prioritizes explicit task IDs, then legacy null-task same-plan-line, then null-task/null-plan-line same-plan-header historical cause. No purchase table writes.
- Explicit issue selection skips all unmatched snapshots before capability/warehouse validation. Selected null qty still takes remaining but rejects exhausted line. Explicit empty and no-valid-default reject within transaction; inverse posting code is unchanged and remains source-line-bound.
- UI save refresh now fetches taskDetail, preserving blockers and actual associated bill numbers after successful save. No shared document module changes.

Frozen static review SHA-256 pins:

- backend/src/main/java/com/jdy/erp/production/application/MaterialIssueAppService.java ca6c53ec312cca34848588c4044f599ec99bcda9a61b1dc81325964b3d782459
- backend/src/main/java/com/jdy/erp/production/application/ProductionTaskAppService.java 102688f19cd6fafd203073058b5401fd2edd6dc0528345c29471c01ccd19999e
- backend/src/main/java/com/jdy/erp/purchase/application/PurchaseRequisitionAppService.java 5a7b2bc443f6ff5807d8f02942aeeca99f096c92f2c0cf0cf4a48f42e9f5be25
- frontend/src/modules/production/production-task/ProductionTaskForm.vue f91bd4da188c7feadaf4d4c350834585e88bdd765f9d3aaafdc85cd7c6a9a16a
- frontend/src/services/productionApi.ts db66c38a6abe82d6f106724abab519f956c0401609f811fd07a16aec7defbf61
- scripts/helpers/regression-owned-account-set-fixture.mjs 3ef174928ca7683aee60a936a8e2e0cbf1281d69211beb1e2c750d207d8f16dc
- scripts/helpers/regression-preflight.mjs 6da02da53d49506afea3886ec1b70b3bd955b268cd54358dccc7ce8d6627a13f
- scripts/regression-owned-account-set-fixture-contract.mjs a86aa4701c6a33b3fd00e362dcea623c16e9c300a3caf42d18c18da2521f52ec


## Final implementation/test/browser static review closed — 2026-10-05T00:28:08.123824+00:00

No blocking finding remains. This concludes the same independent review begun before implementation; it is clearance for the planned A216 browser and affected production runs, not a claim that those runs passed. Reviewer ran no tests, services, DB/API, Git writes or repo edits.

### New backend test and actual targeted result

The 15 new A216 methods cover explicit/default/positional/sourceLineNo selection, repeated products, complete rollback of malformed or late-invalid input, unselected capability/warehouse isolation, stale audit remaining quantity, positive/reverse/red inventory and snapshot/task aggregates, independent quantity changes and same-value frozen identities, descendants/VOID/root-only links, exact/legacy/header-missing procurement, and tenant isolation. Five use real PostgreSQL blocker/wait evidence with separate sessions: procurement-first save, save-first pushdown quota, pushdown-first save quota, late bill appearance, and repeated draft-id idempotency. The fixture owns a new tenant and restricts cleanup by registered identity, schema OID, full table set and RESTRICT; no service/database operation was performed by reviewer.

Read verification/a216/backend-01/result.json directly: exitCode 0; PASS 30, FAIL 0, ERROR 0, SKIP 0; 15 new + 2 trace + 10 tenant + 3 capability. Recorded run interval 2026-10-05T00:21:51.604527+00:00 to 2026-10-05T00:22:21.051700+00:00. Independently hashed all seven recorded source/test pins against current files: all equal. Runtime/temp-resource cleanup is root-reported, not independently executed by this read-only reviewer.

### Frozen browser script review

Final script SHA-256 f010321a2f588516930eadcdaf5228338600ad5d536ad13f6d6251fde251f4f7, 739 lines. UI and API status codes, DTO fields, selectors, numbering/log expectations and actual posting/remaining-quantity semantics were checked against current source. The final delta reopens the audited issue and asserts the visible stockAvailable is 96 before capturing the screenshot; generic audit alone does not refresh that column.

The planned business flow proves owned A100/B0, removal of B, saved/reopened A4, A-only posting with B and task aggregate unaffected, B's full later remaining quantity, precise A reverse; actual root/child/requisition association guard, precise conflict-only WRITE_FAILED audit, numeric 10.0000 equality and frozen snapshot IDs, guard retained after UI save refresh, ordinary 10-to-5 edit, and clean new-form state. API assertions follow captured SQL snapshots so failed semantic assertions retain recovery evidence.

Write intents are durable before dispatch; browser/API responses retain complete bodies with immediate private persistence. Outstanding responses are drained and missing/failed/unknown writes prohibit cleanup. All fixture rows and expected changes are saved privately with restrictive modes before assertions. Cleanup requires exact registry/schema/table identity, safe metadata, exclusive locks, complete expected-row CAS, exact ID sets and affected counts, explicit foreign-key checks, and RESTRICT. The same-table self-reference exception allows only references wholly inside that table's exact planned deletion set, covering issue reversal and task parent/root links without admitting unrelated references. The fixture is the exact a216_main identity using the existing manually activated A215 lifecycle and complete empty-numbering closeout. It does not widen original-account, first-formal or shared cleanup authority.

The credential contract's lifecycle-source scanning and exact importer additions remain narrow; no production/UI path expansion beyond the five reviewed business files. Root separately reports node/manifest/diff checks and credential contract 197 + 48 hostile checks / 168 actual-entry scan PASS; reviewer has not rerun these.

Additional frozen pins:

- backend/src/test/java/com/jdy/erp/production/application/A216ProductionSelectionIntegrationTest.java da5ce1d810be17a88330e322b82a9f19479e32fd01f0c83cf15649a8d9b8cfe2
- scripts/a216-selective-issue-task-quantity-regression.mjs f010321a2f588516930eadcdaf5228338600ad5d536ad13f6d6251fde251f4f7
- scripts/regression-admin-credential-contract.mjs a236c9e5009643ea590b295ad2e16e6fd009e205f0e5353a9b0794031a623fd6

Frontend form/API pins remain equal to the earlier closed body review. The exact 38-script mapping in /tmp/a216-coverage-reuse.json remains 20 fresh runs plus 18 explicitly inherited A215 PASS results; dynamic migration input uncertainty keeps A167 migration in the fresh set. These are applicability decisions, not retroactive A216 executions. No new execution is requested by this review beyond the already selected gates.

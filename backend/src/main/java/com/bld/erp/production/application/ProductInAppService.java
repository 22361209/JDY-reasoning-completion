package com.bld.erp.production.application;

import com.bld.erp.shared.application.StockDecimal;
import com.bld.erp.masterdata.application.PartnerPriceWriter.DecimalLiteral;
import com.fasterxml.jackson.databind.annotation.JsonDeserialize;

import java.math.BigDecimal;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import com.bld.erp.inventory.planttransfer.TransitService;

import com.bld.erp.inventory.application.InventoryPostingCommand;
import com.bld.erp.inventory.application.InventoryPostingCommand.PostingAction;
import com.bld.erp.inventory.application.InventoryTraceLifecycleService;
import com.bld.erp.shared.application.BillLifecycleService;
import com.bld.erp.shared.application.LookupService;
import com.bld.erp.shared.application.NumberingService;
import com.bld.erp.shared.application.OperationLogCommand;
import com.bld.erp.shared.application.OperationLogService;
import com.bld.erp.shared.application.PostingContext;
import com.bld.erp.shared.application.PostingPipeline;
import com.bld.erp.shared.application.ProductSnapshotService;
import com.bld.erp.shared.application.ProductSnapshotService.Capability;
import com.bld.erp.shared.application.BillLifecycleService.BillLifecycleTarget;
import com.bld.erp.shared.application.RedReverseGuardService;
import com.bld.erp.shared.application.ValidationService;
import com.bld.erp.shared.domain.BillStatus;
import org.springframework.http.HttpStatus;
import com.bld.erp.system.tenant.TenantContext;
import com.bld.erp.system.tenant.TenantJdbc;
import com.bld.erp.system.tenant.TenantTransactional;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

@Service
public class ProductInAppService {
    private static final String BILL_TABLE = "production_completion";

    private final TenantJdbc jdbcTemplate;
    private final LookupService lookupService;
    private final ValidationService validationService;
    private final PostingPipeline postingPipeline;
    private final OperationLogService operationLogService;
    private final NumberingService numberingService;
    private final BillLifecycleService lifecycleService;
    private final ProductSnapshotService productSnapshotService;
    private final RedReverseGuardService redReverseGuardService;
    private final InventoryTraceLifecycleService inventoryTraceLifecycleService;
    private final ProductionMaterialQuantityService quantities;

    private final TransitService transit;
    public ProductInAppService(TransitService transit,TenantJdbc jdbcTemplate, LookupService lookupService, ValidationService validationService, PostingPipeline postingPipeline, OperationLogService operationLogService, NumberingService numberingService, BillLifecycleService lifecycleService, ProductSnapshotService productSnapshotService, RedReverseGuardService redReverseGuardService, InventoryTraceLifecycleService inventoryTraceLifecycleService, ProductionMaterialQuantityService quantities) {
        this.transit=transit;
        this.jdbcTemplate = jdbcTemplate;
        this.lookupService = lookupService;
        this.validationService = validationService;
        this.postingPipeline = postingPipeline;
        this.operationLogService = operationLogService;
        this.numberingService = numberingService;
        this.lifecycleService = lifecycleService;
        this.productSnapshotService = productSnapshotService;
        this.redReverseGuardService = redReverseGuardService;
        this.inventoryTraceLifecycleService = inventoryTraceLifecycleService;
        this.quantities = quantities;
    }

    public Map<String, Object> detail(String billNo) {
        TenantContext.requireTenant();
        var billRows = jdbcTemplate.queryForList(ProductionSnapshotSql.read("""
            SELECT c.id::text AS id,
                   c.bill_no AS "billNo", c.version,c.close_status AS "closeStatus",c.frozen_status AS "frozenStatus",c.mold_no AS "moldNo",
                   %s AS "sourceOrderNo",t.id::text AS "parentLineId",
                (SELECT x.line_no FROM production_task_parent_line x WHERE x.id=t.id) AS "parentLineNo",
                   source_issue.bill_no AS "sourceIssueNo",
                   'SC' AS "customerCode",
                   {display:c.workshop_name_snapshot} AS customer,
                   to_char(c.created_at AT TIME ZONE 'Asia/Shanghai', 'YYYY-MM-DD') AS "billDate",
                   {display:c.workshop_name_snapshot} AS department,
                   (SELECT name FROM md_production_department WHERE code=t.department_code) AS "currentDepartmentName",
	                   COALESCE(c.remark, '') AS remark,
	                   c.status,
	                   COALESCE(SUM(l.amount), 0) AS "totalAmount",
	                   {display:c.operator_name_snapshot} AS "ownerName",
                   {display:c.auditor_name_snapshot} AS "auditorName",
	                   (
	                       SELECT red.bill_no
	                       FROM production_completion red
	                       WHERE red.red_source_bill_id = c.id
	                         AND red.status <> 'VOID'
	                       LIMIT 1
	                   ) AS "redReverseBillNo",
	                   (
	                       SELECT original.bill_no
	                       FROM production_completion original
                       WHERE original.id = c.red_source_bill_id
                   ) AS "redSourceBillNo"
            FROM production_completion c
            JOIN production_task t ON t.id = c.task_id
            LEFT JOIN production_material_issue source_issue ON source_issue.id = c.source_issue_id
            LEFT JOIN production_completion_line l ON l.completion_id = c.id
            WHERE c.bill_no = ?
            GROUP BY c.id, t.id, t.bill_no, source_issue.bill_no
            """).formatted(ProductionParents.PUBLIC_NUMBER), billNo);
        if (billRows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "产品入库单不存在");
        }
        var lines = jdbcTemplate.queryForList(ProductionSnapshotSql.read("""
            SELECT l.id::text AS "lineId", l.line_no AS "lineNo",
                   l.product_id::text AS "productId",
                   {display:l.product_code_snapshot} AS "productCode",
                   {display:l.product_name_snapshot} AS "productName",
                   {current:p.name:currentProductName},
                   {display:l.product_spec_snapshot} AS spec,
                   {display:l.product_unit_snapshot} AS unit,
                   trim_scale(l.net_weight_snapshot)::text AS "netWeight",
                   trim_scale(l.gross_weight_snapshot)::text AS "grossWeight",
                   COALESCE(l.warehouse_code_snapshot,'') AS "warehouseCode",
                   {display:l.warehouse_name_snapshot} AS "warehouseName",
                   {current:w.name:currentWarehouseName},
                   l.qty,l.scrap_qty::text AS "scrapQty",l.scrap_reason AS "scrapReason",
                   l.is_final_scrap_output AS "isFinalScrapOutput",
                   used.qty::text AS "replenishedQty",greatest(l.scrap_qty-used.qty,0)::text AS "remainingReplenishQty",
                   l.unit_price AS "unitPrice",
                   l.amount,
                   COALESCE(l.line_remark, '') AS "lineRemark"
            FROM production_completion_line l
            CROSS JOIN LATERAL (SELECT coalesce(sum(r.qty),0) AS qty FROM production_task r
                WHERE r.source_scrap_completion_line_id=l.id AND r.status<>'VOID') used
            JOIN md_product p ON p.id = l.product_id
            JOIN md_warehouse w ON w.id = l.warehouse_id
            JOIN production_completion c ON c.id = l.completion_id
            WHERE c.bill_no = ?
            ORDER BY l.line_no
            """), billNo);
        var productRows = jdbcTemplate.queryForList(ProductionSnapshotSql.read("""
            SELECT {display:t.product_code_snapshot} AS "productCode",
                   {display:t.product_name_snapshot} AS "productName",
                   {current:p.name:currentProductName},
                   {display:t.product_spec_snapshot} AS spec,
                   {display:t.product_unit_snapshot} AS unit,
                   t.warehouse_code_snapshot AS "warehouseCode",{current:w.name:currentWarehouseName},
                   {display:t.warehouse_name_snapshot} AS "warehouseName",
                   t.qty AS "taskQty",
                   GREATEST(t.qty - t.completed_qty - %s, 0) AS "remainingQty",
                   {display:t.bom_code_snapshot} AS "bomCode",
                   COALESCE(t.bom_version_no, plan_line.bom_version_no) AS "bomVersionNo",
                   COALESCE(t.product_line_remark_snapshot, '') AS "productLineRemark"
            FROM production_completion c
            JOIN production_task t ON t.id = c.task_id
            LEFT JOIN production_plan_line plan_line
              ON plan_line.id = t.plan_line_id
             AND t.source_kind = 'PLAN_ROOT'
             AND plan_line.product_id = t.product_id
             AND plan_line.bom_id = t.bom_id
            JOIN md_product p ON p.id = t.product_id
            JOIN md_warehouse w ON w.id = t.warehouse_id
            WHERE c.bill_no = ?
            """.formatted(ProductionMaterialQuantityService.scrapSql("t"))), billNo);
        return Map.of(
            "action", "DETAIL",
            "document", com.bld.erp.shared.application.DocumentHeader.enrich(jdbcTemplate,"production_completion",billRows.get(0)),
            "productInfo", productRows.isEmpty() ? Map.of() : productRows.get(0),
            "lines", lines
        );
    }

    @TenantTransactional
    public Map<String, Object> saveDraft(ProductInDraftRequest request) {
        TenantContext.requireTenant();
        if (request == null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "产品入库单草稿不能为空");
        }
        var productInBillNo = numberingService.assignBillNo("productIn", request.billNo());
        var existingDraft = lockExistingDraft(productInBillNo);
        var sourceTaskNo = validationService.required(request.sourceOrderNo(), "生产任务单号");
        var task = completionTask(sourceTaskNo);
        record ProductKey(String id, String code) {}
        var keys = new java.util.ArrayList<ProductKey>();
        keys.add(new ProductKey(String.valueOf(task.get("product_id")), null));
        if (request.lines() != null) for (var line : request.lines()) {
            if (line != null) keys.add(new ProductKey(line.productId(), line.productCode()));
        }
        productSnapshotService.lockReferences(keys, ProductKey::id, ProductKey::code);
        productSnapshotService.resolveForReference(String.valueOf(task.get("product_id")), null,
            "完工商品", Capability.PRODUCE, Capability.INVENTORY);
        redReverseGuardService.assertNotRedDraftForBillNo(BILL_TABLE, productInBillNo, "产品入库单");
        var taskId = String.valueOf(task.get("id"));
        if (existingDraft != null && !taskId.equals(existingDraft.taskId())) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "已保存产品入库草稿不能更换来源任务");
        }
        assertExistingCompletionLineContract(existingDraft, request.lines());
        var defaultQty = request.lines()!=null && !request.lines().isEmpty() ? BigDecimal.ZERO :
            request.qty() == null ? defaultCompletionQty(task) : positive(StockDecimal.quantity(request.qty(), "完工数量"), "完工数量");
        var completionRows = jdbcTemplate.queryForList("""
            INSERT INTO production_completion (bill_no, task_id, source_issue_id, qty, status, remark)
            VALUES (?, ?::uuid, NULL, ?, ?, ?)
            ON CONFLICT (bill_no) DO UPDATE
            SET qty = EXCLUDED.qty,
                status = EXCLUDED.status,
                remark = EXCLUDED.remark,
                updated_at = now()
            WHERE production_completion.status = 'DRAFT' AND production_completion.task_id=EXCLUDED.task_id AND ?
            RETURNING id::text AS id, bill_no AS "billNo", qty, status
            """, productInBillNo, taskId, defaultQty, BillStatus.DRAFT.name(), validationService.optionalText(request.remark()), existingDraft != null);
        if (completionRows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "只有草稿产品入库单可以覆盖保存");
        }
        var completionId = String.valueOf(completionRows.get(0).get("id"));
        inventoryTraceLifecycleService.assertNoPostingHistory(completionId);
        if (existingDraft!=null && jdbcTemplate.queryForObject("""
            SELECT EXISTS(SELECT FROM production_completion_line
              WHERE completion_id=?::uuid AND consumption_detail IS NOT NULL)
            """,Boolean.class,completionId))
            throw new ResponseStatusException(HttpStatus.CONFLICT,"已核销过的完工单仅允许修改备注");
        jdbcTemplate.update("UPDATE production_completion SET mold_no=? WHERE id=?::uuid",
            MaterialIssueAppService.identifier(request.moldNo()),completionId);
        jdbcTemplate.update("DELETE FROM production_completion_line WHERE completion_id = ?::uuid", completionId);
        var totalQty = insertDraftCompletionLines(completionId, task, defaultQty, request.lines(), existingDraft);
        validateCompletionLinesMatchTask(completionId, taskId, totalQty);
        validateCompletionQtyWithinTask(taskId, output(totalQty.add(discarded(completionId))));
        jdbcTemplate.update("""
            UPDATE production_completion
            SET qty = ?, updated_at = now()
            WHERE id = ?::uuid
            """, totalQty, completionId);
        var row = new LinkedHashMap<String, Object>(completionRows.get(0));
        row.put("qty", totalQty);
        row.put("sourceOrderNo", jdbcTemplate.queryForObject("SELECT "+ProductionParents.PUBLIC_NUMBER+
            " FROM production_task t WHERE t.id=?::uuid",String.class,taskId));
        row.put("parentLineId",taskId);
        operationLogService.logCurrent(OperationLogCommand.success(
            "PRODUCTION", "SAVE_COMPLETE_DRAFT", "production_completion",
            UUID.fromString(completionId), productInBillNo, Map.of(),
            OperationLogCommand.state(OperationLogCommand.StateField.STATUS, String.valueOf(completionRows.get(0).get("status")))
        ));
        return row;
    }

    @TenantTransactional
    public Map<String, Object> completeFromIssue(String issueBillNo, CompleteRequest request) {
        TenantContext.requireTenant();
        var issueRows = jdbcTemplate.queryForList("""
            SELECT i.id::text AS "issueId",
                   i.bill_no AS "issueBillNo",
                   t.bill_no AS "taskBillNo"
            FROM production_material_issue i
            JOIN production_task t ON t.id = i.task_id
            WHERE i.bill_no = ?
              AND i.status = ?
              AND i.red_source_bill_id IS NULL
              AND NOT EXISTS (SELECT FROM production_material_issue red WHERE red.red_source_bill_id=i.id AND red.status<>'VOID')
              AND t.status = 'AUDITED'
              AND t.close_status = 'OPEN'
              AND t.frozen_status = 'NORMAL'
            FOR UPDATE OF i
            """, issueBillNo, BillStatus.AUDITED.name());
        if (issueRows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "生产领料单不存在、未审核或来源任务不能完工入库");
        }
        var issue = issueRows.get(0);
        var completionRequest = new ProductInDraftRequest(
            request == null ? null : request.billNo(),
            String.valueOf(issue.get("taskBillNo")),
            request == null ? null : request.qty(),
            null, request == null ? null : request.lines(),request == null ? null : request.moldNo()
        );
        var result = new LinkedHashMap<String, Object>(saveDraft(completionRequest));
        var linked = jdbcTemplate.update("""
            UPDATE production_completion
            SET source_issue_id = ?::uuid,
                updated_at = now()
            WHERE bill_no = ?
              AND status = 'DRAFT'
              AND (source_issue_id IS NULL OR source_issue_id = ?::uuid)
            """, issue.get("issueId"), result.get("billNo"), issue.get("issueId"));
        if (linked == 0) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "产品入库草稿已关联其他生产领料单");
        }
        result.put("sourceIssueNo", issueBillNo);
        return result;
    }

    @TenantTransactional
    public Map<String, Object> complete(String billNo, CompleteRequest request) {
        TenantContext.requireTenant();
        return saveDraft(new ProductInDraftRequest(
            request == null ? null : request.billNo(),
            validationService.required(billNo, "生产任务单号"),
            request == null ? null : request.qty(),
            null, request == null ? null : request.lines(),request == null ? null : request.moldNo()
        ));
    }

	    @TenantTransactional
	    public Map<String, Object> audit(String billNo) {
        return audit(billNo,List.of());
    }

    @TenantTransactional
    public Map<String,Object> audit(String billNo,List<TransitService.Leg> direct) {
        TenantContext.requireTenant();
        ProductionPostingLocks.enter(jdbcTemplate);
	        var completionRows = jdbcTemplate.queryForList("""
	            SELECT c.id::text AS id,
	                   c.task_id::text AS "taskId",
	                   c.red_source_bill_id::text AS "redSourceBillId",
	                   c.qty
	            FROM production_completion c
	            WHERE c.bill_no = ?
	              AND c.status = ?
	            FOR UPDATE OF c
	            """, billNo, BillStatus.DRAFT.name());
	        if (completionRows.isEmpty()) {
	            throw new ResponseStatusException(HttpStatus.CONFLICT, "产品入库单不存在、非草稿或来源任务不能完工入库");
	        }
	        var completion = completionRows.get(0);
            quantities.lockExecutableTask(completion.get("taskId"));
	        if (isRedBill(completion)) {
	            if (!direct.isEmpty()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"红单不允许直送");
                guardDirect(completion.get("redSourceBillId"));
                return auditRedBill(completion, billNo);
	        }
            productSnapshotService.requireForBill(new BillLifecycleTarget(BILL_TABLE,
                "production_completion_line", "completion_id", "PRODUCTION", BILL_TABLE), billNo,
                Capability.PRODUCE, Capability.INVENTORY);
	        var qty = (BigDecimal) completion.get("qty");
	        validateCompletionLinesMatchTask(String.valueOf(completion.get("id")), String.valueOf(completion.get("taskId")), qty);
	        var decision=quantities.assertCompletionDelta(completion.get("taskId"), qty.add(discarded(completion.get("id"))));
        quantities.reconcile(completion,false);
        UUID sourceId=UUID.fromString(completion.get("id").toString());
        var header=direct.isEmpty()?null:transit.prepareDirect(direct,sourceId);
        postCompletionLines(billNo, BigDecimal.ONE, "PRODUCTION_COMPLETE", PostingAction.AUDIT);
        var taskRows = jdbcTemplate.queryForList("""
            UPDATE production_task
            SET version=version+1, completed_qty = completed_qty + ?,
                completion_policy_version=?, completion_limit=?, updated_at = now()
            WHERE id = ?::uuid
              AND completed_qty + ? <= ?
            RETURNING id::text AS id, bill_no AS "billNo", completed_qty AS "completedQty"
            """, qty, decision.version(),decision.limit(),completion.get("taskId"), qty, decision.limit());
        if (taskRows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "完工数量不能超过任务数量");
        }
        var rows = jdbcTemplate.queryForList("""
            UPDATE production_completion
            SET status = ?, updated_at = now()
            WHERE id = ?::uuid
            RETURNING id::text AS id, bill_no AS "billNo", qty, status
            """, BillStatus.AUDITED.name(), completion.get("id"));
        operationLogService.logCurrent(OperationLogCommand.success(
            "PRODUCTION", "AUDIT_COMPLETE", "production_completion",
            UUID.fromString(String.valueOf(completion.get("id"))), billNo,
            OperationLogCommand.state(OperationLogCommand.StateField.STATUS, BillStatus.DRAFT.name()),
            OperationLogCommand.state(OperationLogCommand.StateField.STATUS, String.valueOf(rows.get(0).get("status")))
        ));
	        var row = new LinkedHashMap<String, Object>(rows.get(0));
	        row.put("taskCompletedQty", taskRows.get(0).get("completedQty"));
            if(header!=null) row.put("dispatch",transit.finishDirect(header,sourceId));
	        return row;
	    }

	    private Map<String, Object> auditRedBill(Map<String, Object> completion, String billNo) {
	        var qty = (BigDecimal) completion.get("qty");
	        rejectScrapRed(completion.get("redSourceBillId"));
            validateRedCompletion(completion, billNo, qty);
            quantities.reconcile(completion,false);
	        postCompletionLines(billNo, BigDecimal.ONE, "PRODUCTION_COMPLETE_RED", PostingAction.RED_AUDIT);
	        var taskRows = jdbcTemplate.queryForList("""
	            UPDATE production_task
	            SET version=version+1, completed_qty = completed_qty + ?,
	                updated_at = now()
	            WHERE id = ?::uuid
	              AND completed_qty + ? >= 0
	            RETURNING id::text AS id, bill_no AS "billNo", completed_qty AS "completedQty"
	            """, qty, completion.get("taskId"), qty);
	        if (taskRows.isEmpty()) {
	            throw new ResponseStatusException(HttpStatus.CONFLICT, "红冲数量不能超过任务已完工套数");
	        }
	        var rows = jdbcTemplate.queryForList("""
	            UPDATE production_completion
	            SET status = ?, updated_at = now()
	            WHERE id = ?::uuid
	            RETURNING id::text AS id, bill_no AS "billNo", qty, status
	            """, BillStatus.AUDITED.name(), completion.get("id"));
	        operationLogService.logCurrent(OperationLogCommand.success(
	            "PRODUCTION", "AUDIT_RED_COMPLETE", "production_completion",
	            UUID.fromString(String.valueOf(completion.get("id"))), billNo,
	            OperationLogCommand.state(OperationLogCommand.StateField.STATUS, BillStatus.DRAFT.name()),
	            OperationLogCommand.state(OperationLogCommand.StateField.STATUS, String.valueOf(rows.get(0).get("status")))
	        ));
	        var row = new LinkedHashMap<String, Object>(rows.get(0));
	        row.put("taskCompletedQty", taskRows.get(0).get("completedQty"));
	        return row;
	    }

    @TenantTransactional
    public Map<String, Object> reverse(String billNo) {
        TenantContext.requireTenant();
        ProductionPostingLocks.enter(jdbcTemplate);
        var currentRows = jdbcTemplate.queryForList("""
            SELECT id::text AS id, task_id::text AS "taskId", qty,
                   red_source_bill_id::text AS "redSourceBillId"
            FROM production_completion
            WHERE bill_no = ?
              AND status = ?
            FOR UPDATE
            """, billNo, BillStatus.AUDITED.name());
        if (currentRows.isEmpty()) throw new ResponseStatusException(HttpStatus.CONFLICT, "产品入库单不存在或不能反审核");
        var current = currentRows.getFirst();
        quantities.lockExecutableTask(current.get("taskId"));
        guardDirect(current.get("id"));
        redReverseGuardService.assertNoNonVoidRedBillForBillNo(BILL_TABLE, billNo, "产品入库单", "反审核");
        var decision=quantities.assertCompletionDelta(current.get("taskId"), ((BigDecimal)current.get("qty")).add(discarded(current.get("id"))).negate());
        quantities.reconcile(current,true);
        if (!isRedBill(current)) {
            blockIfOutsourcingDownstream(String.valueOf(currentRows.get(0).get("id")), billNo, "反审核");
        }
        var row = lifecycleService.transition(
            BILL_TABLE,
            billNo,
	            BillStatus.AUDITED,
	            BillStatus.DRAFT,
	            "id::text AS id, bill_no AS \"billNo\", task_id::text AS \"taskId\", red_source_bill_id::text AS \"redSourceBillId\", qty, status",
	            "PRODUCTION",
	            "REVERSE_COMPLETE",
	            "production_completion",
	            "产品入库单不存在或不能反审核"
	        );
	        if (isRedBill(row)) {
	            postCompletionLines(billNo, BigDecimal.ONE.negate(), "PRODUCTION_COMPLETE_RED_REVERSE", PostingAction.RED_REVERSE);
	            decrementTaskCompletedQty(String.valueOf(row.get("taskId")), (BigDecimal) row.get("qty"),decision);
	            return row;
	        }
	        postCompletionLines(billNo, BigDecimal.ONE.negate(), "PRODUCTION_COMPLETE_REVERSE", PostingAction.REVERSE);
	        decrementTaskCompletedQty(String.valueOf(row.get("taskId")), (BigDecimal) row.get("qty"),decision);
	        return row;
    }

    @TenantTransactional
    public Map<String, Object> redReverse(String billNo, MaterialIssueAppService.RedReverseRequest request) {
        TenantContext.requireTenant();
        // Draft saves also acquire their numbering row before document/task locks.
        var redBillNo = numberingService.nextBillNo("productIn");
        var sourceRows = jdbcTemplate.queryForList("""
            SELECT id::text AS id, task_id::text AS "taskId", qty
            FROM production_completion
            WHERE bill_no = ? AND status = ?
            FOR UPDATE
            """, billNo, BillStatus.AUDITED.name());
	        if (sourceRows.isEmpty()) {
	            throw new ResponseStatusException(HttpStatus.CONFLICT, "只有已审核产品入库单可以红冲");
	        }
            guardDirect(sourceRows.getFirst().get("id"));
            rejectScrapRed(sourceRows.getFirst().get("id"));
            quantities.lockExecutableTask(sourceRows.getFirst().get("taskId"));
	        redReverseGuardService.assertNoNonVoidRedBill(BILL_TABLE, sourceRows.get(0).get("id"), "产品入库单");
	        blockIfOutsourcingDownstream(String.valueOf(sourceRows.get(0).get("id")), billNo);
	        var redQty = ((BigDecimal) sourceRows.get(0).get("qty")).negate();
	        var redRows = jdbcTemplate.queryForList("""
	            INSERT INTO production_completion (bill_no, task_id, red_source_bill_id, qty, status)
	            VALUES (?, ?::uuid, ?::uuid, ?, ?)
	            RETURNING id::text AS id, bill_no AS "billNo", status, qty
	            """, redBillNo, sourceRows.get(0).get("taskId"), sourceRows.get(0).get("id"), redQty, BillStatus.DRAFT.name());
	        copyCompletionLines(billNo, String.valueOf(redRows.get(0).get("id")), true);
            jdbcTemplate.update("UPDATE production_completion r SET mold_no=c.mold_no FROM production_completion c WHERE r.id=?::uuid AND c.id=r.red_source_bill_id",redRows.getFirst().get("id"));
	        operationLogService.logCurrent(OperationLogCommand.success(
	            "PRODUCTION", "CREATE_RED_COMPLETE_DRAFT", "production_completion",
	            UUID.fromString(String.valueOf(redRows.get(0).get("id"))), redBillNo, Map.of(),
	            OperationLogCommand.state(OperationLogCommand.StateField.STATUS, String.valueOf(redRows.get(0).get("status")))
	        ));
	        return redRows.get(0);
	    }

    private void insertCompletionLine(
        String completionId,
        Object lineNo,
        Object productId,
        Object productCode,
        Object productName,
        Object spec,
        Object warehouseId,
        BigDecimal qty,
        BigDecimal unitPrice,
        String lineRemark, BigDecimal scrap, String reason, BigDecimal originalAmount
    ) {
        jdbcTemplate.update("""
            INSERT INTO production_completion_line (completion_id, line_no, product_id, product_code_snapshot, product_name_snapshot, product_spec_snapshot, warehouse_id, qty, unit_price, amount, line_remark,
                warehouse_code_snapshot,warehouse_name_snapshot,warehouse_snapshot_origin,scrap_qty,scrap_reason,is_final_scrap_output)
            SELECT ?::uuid, ?, ?::uuid, ?, ?, ?, w.id, ?, ?, ?, ?, w.code, w.name, 'CAPTURED', ?, ?, ?
            FROM md_warehouse w WHERE w.id=?::uuid
            """, completionId, lineNo, productId, productCode, productName, spec, qty, unitPrice, originalAmount == null ? StockDecimal.amount(StockDecimal.quantity(qty, "完工数量"), StockDecimal.price(unitPrice)) : originalAmount, lineRemark, scrap, reason, scrap.signum()>0, warehouseId);
    }

    private void guardDirect(Object id) {
        if(ProductionLinks.hasDirectDispatch(jdbcTemplate,id)) throw new ResponseStatusException(HttpStatus.CONFLICT,"存在完工直送下游，不允许反审或红冲");
    }

    private void postCompletionLines(String billNo, BigDecimal sign, String txnType, PostingAction postingAction) {
        ProductionPostingLocks.COMPLETION.acquire(jdbcTemplate,billNo,txnType);
        var lines = jdbcTemplate.queryForList("""
            SELECT c.id::text AS "sourceBillId",
                   l.id::text AS "sourceBillLineId",
                   c.bill_no AS "sourceBillNo",
                   (c.created_at AT TIME ZONE 'Asia/Shanghai')::date AS "sourceBillDate",
                   p.code AS "productCode", w.code AS "warehouseCode", l.qty
            FROM production_completion_line l
            JOIN md_product p ON p.id = l.product_id
            JOIN md_warehouse w ON w.id = l.warehouse_id
            JOIN production_completion c ON c.id = l.completion_id
            WHERE c.bill_no = ?
            ORDER BY l.line_no
            """, billNo);
        for (var line : lines) {
            if (((BigDecimal)line.get("qty")).signum()==0) continue;
            postingPipeline.post(PostingContext.inventory(InventoryPostingCommand.document(
                String.valueOf(line.get("productCode")),
                String.valueOf(line.get("warehouseCode")),
                ((BigDecimal) line.get("qty")).multiply(sign),
                txnType,
                "PRODUCTION_COMPLETION",
                line.get("sourceBillId"),
                line.get("sourceBillLineId"),
                String.valueOf(line.get("sourceBillNo")),
                line.get("sourceBillDate"),
                postingAction
            )));
        }
    }

    private void copyCompletionLines(String sourceBillNo, String targetCompletionId, boolean negate) {
        var lines = jdbcTemplate.queryForList("""
            SELECT l.line_no AS "lineNo",
                   l.product_id::text AS "productId",
                   l.product_code_snapshot AS "productCode",
                   l.product_name_snapshot AS "productName",
                   l.product_spec_snapshot AS spec,
                   l.warehouse_id::text AS "warehouseId",
                   l.qty,
                   l.unit_price AS "unitPrice", l.amount
            FROM production_completion_line l
            JOIN production_completion c ON c.id = l.completion_id
            WHERE c.bill_no = ?
            ORDER BY l.line_no
            """, sourceBillNo);
        for (var line : lines) {
            var qty = (BigDecimal) line.get("qty");
            insertCompletionLine(targetCompletionId, line.get("lineNo"), line.get("productId"), line.get("productCode"), line.get("productName"), line.get("spec"), line.get("warehouseId"), negate ? qty.negate() : qty, (BigDecimal) line.get("unitPrice"), null, BigDecimal.ZERO, null,
                negate ? ((BigDecimal) line.get("amount")).negate() : (BigDecimal) line.get("amount"));
        }
    }

    private Map<String, Object> completionTask(String taskBillNo) {
        var taskRows = jdbcTemplate.queryForList("""
            SELECT t.id::text AS id,
                   t.product_id::text AS product_id,
                   t.product_code_snapshot AS product_code,
                   t.product_name_snapshot AS product_name,
                   t.product_spec_snapshot AS spec,
                   t.product_line_remark_snapshot AS product_line_remark_snapshot,
                   w.code AS warehouse_code,
                   t.qty,
                   t.completed_qty
            FROM production_task t
            JOIN md_product p ON p.id = t.product_id
            JOIN md_warehouse w ON w.id = t.warehouse_id
            WHERE t.bill_no = ?
              AND t.status = 'AUDITED'
              AND t.close_status = 'OPEN'
              AND t.frozen_status = 'NORMAL'
            FOR UPDATE OF t
            """, taskBillNo);
        if (taskRows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "生产任务不存在或不能完工");
        }
        return taskRows.get(0);
    }

    private ExistingCompletionDraft lockExistingDraft(String billNo) {
        var rows = jdbcTemplate.queryForList("""
            SELECT id::text AS id,
                   task_id::text AS "taskId",
                   source_issue_id::text AS "sourceIssueId"
            FROM production_completion
            WHERE bill_no = ?
            FOR UPDATE
            """, billNo);
        if (rows.isEmpty()) {
            return null;
        }
        var row = rows.get(0);
        var lines = new java.util.ArrayList<ExistingCompletionLine>();
        for (var line : jdbcTemplate.queryForList("""
            SELECT line_no AS "lineNo",
                   product_id::text AS "productId",
                   warehouse_id::text AS "warehouseId",
                   qty,
                   unit_price AS "unitPrice",
                   scrap_qty,scrap_reason,line_remark AS "lineRemark"
            FROM production_completion_line
            WHERE completion_id = ?::uuid
            ORDER BY line_no
            """, row.get("id"))) {
            lines.add(new ExistingCompletionLine(
                ((Number) line.get("lineNo")).intValue(),
                String.valueOf(line.get("productId")),
                String.valueOf(line.get("warehouseId")),
                (BigDecimal) line.get("qty"),
                (BigDecimal) line.get("unitPrice"),
                line.get("lineRemark") == null ? null : String.valueOf(line.get("lineRemark")), (BigDecimal)line.get("scrap_qty"), (String)line.get("scrap_reason")
            ));
        }
        return new ExistingCompletionDraft(
            String.valueOf(row.get("taskId")),
            row.get("sourceIssueId") == null ? null : String.valueOf(row.get("sourceIssueId")),
            List.copyOf(lines)
        );
    }

    private void assertExistingCompletionLineContract(
        ExistingCompletionDraft existingDraft,
        List<CompleteLineRequest> requestLines
    ) {
        if (existingDraft == null) {
            return;
        }
        if (requestLines == null || requestLines.isEmpty()) {
            return;
        }
        var existingByLineNo = existingCompletionLinesByNumber(existingDraft);
        var hasExplicitLineNos = requestLines.stream()
            .filter(java.util.Objects::nonNull)
            .anyMatch(line -> line.lineNo() != null);
        var explicitLineNos = new java.util.HashSet<Integer>();
        for (var line : requestLines) {
            if (line == null) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "产品入库分录不能为空");
            }
            if (line.lineNo() != null) {
                if (line.lineNo() <= 0 || !explicitLineNos.add(line.lineNo())) {
                    throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "产品入库分录行号必须为不重复的正整数");
                }
                if (!existingByLineNo.containsKey(line.lineNo())) {
                    throw new ResponseStatusException(HttpStatus.CONFLICT, "已保存产品入库草稿包含未知分录行号，请刷新后重试");
                }
            }
        }
        if (hasExplicitLineNos) {
            return;
        }
        if (requestLines.size() != existingDraft.lines().size()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "旧客户端分录结构已变化，请刷新后重试");
        }
        for (var index = 0; index < requestLines.size(); index += 1) {
            var line = requestLines.get(index);
            var product = productSnapshotService.resolveForReference(line.productId(), line.productCode(), "完工商品", Capability.PRODUCE, Capability.INVENTORY);
            var warehouseId = lookupService.lookupEnabledId("md_warehouse", validationService.required(line.warehouseCode(), "完工仓库"), "完工仓库");
            var existing = existingDraft.lines().get(index);
            if (!existing.productId().equals(product.id()) || !existing.warehouseId().equals(warehouseId)) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "旧客户端分录结构已变化，请刷新后重试");
            }
        }
    }

    private BigDecimal insertDraftCompletionLines(
        String completionId,
        Map<String, Object> task,
        BigDecimal defaultQty,
        List<CompleteLineRequest> requestLines,
        ExistingCompletionDraft existingDraft
    ) {
        var existingByLineNo = existingDraft == null
            ? Map.<Integer, ExistingCompletionLine>of()
            : existingCompletionLinesByNumber(existingDraft);
        var nextLineNo = existingByLineNo.keySet().stream().mapToInt(Integer::intValue).max().orElse(0) + 1;
        if (requestLines == null || requestLines.isEmpty()) {
            if (existingDraft != null) {
                var existingTotalQty = existingDraft.lines().stream()
                    .map(ExistingCompletionLine::qty)
                    .reduce(BigDecimal.ZERO, BigDecimal::add);
                if (defaultQty.compareTo(existingTotalQty) != 0) {
                    throw new ResponseStatusException(
                        HttpStatus.CONFLICT,
                        "已保存产品入库草稿省略分录时不能修改完工数量，请刷新后重试"
                    );
                }
                for (var line : existingDraft.lines()) {
                    insertCompletionLine(
                        completionId,
                        line.lineNo(),
                        task.get("product_id"),
                        task.get("product_code"),
                        task.get("product_name"),
                        task.get("spec"),
                        line.warehouseId(),
                        line.qty(),
                        line.unitPrice(),
                        line.lineRemark(), line.scrap(), line.reason(), null
                    );
                }
                return existingTotalQty;
            }
            var warehouseCode = String.valueOf(task.get("warehouse_code"));
            insertCompletionLine(
                completionId,
                nextLineNo,
                task.get("product_id"),
                task.get("product_code"),
                task.get("product_name"),
                task.get("spec"),
                lookupService.lookupEnabledId("md_warehouse", warehouseCode, "完工仓库"),
                defaultQty,
                BigDecimal.ONE,
                resolvedCompletionLineRemark(null, null, task), BigDecimal.ZERO, null, null
            );
            return defaultQty;
        }
        var totalQty = BigDecimal.ZERO;
        var hasExplicitLineNos = requestLines.stream()
            .filter(java.util.Objects::nonNull)
            .anyMatch(line -> line.lineNo() != null);
        var explicitLineNos = new java.util.HashSet<Integer>();
        for (var index = 0; index < requestLines.size(); index += 1) {
            var line = requestLines.get(index);
            if (line == null) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "产品入库分录不能为空");
            }
            if (line.lineNo() != null
                && (line.lineNo() <= 0 || !explicitLineNos.add(line.lineNo()))) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "产品入库分录行号必须为不重复的正整数");
            }
            var product = productSnapshotService.resolveForReference(line.productId(), line.productCode(), "完工商品", Capability.PRODUCE, Capability.INVENTORY);
            if (!String.valueOf(task.get("product_id")).equals(product.id())) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "产品入库分录必须与来源生产任务母件一致");
            }
            var warehouseCode = validationService.required(line.warehouseCode(), "完工仓库");
            var lineQty = output(line.qty());
            var scrap = output(line.scrapQty()==null ? BigDecimal.ZERO : line.scrapQty());
            var reason = ProductionWriteCoordinator.outputReason(line.scrapReason());
            if (lineQty.add(scrap).signum()==0 || (scrap.signum()>0)==reason.isEmpty()
                || line.isFinalScrapOutput()!=null && line.isFinalScrapOutput()!=(scrap.signum()>0)
                || line.reworkPendingQty()!=null && line.reworkPendingQty().signum()!=0)
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"良品数与报废数合计须为正，报废时须填写原因，不支持待判");
            var unitPrice = line.unitPrice() == null ? BigDecimal.ONE : line.unitPrice();
            ExistingCompletionLine existingLine = null;
            var persistedLineNo = nextLineNo;
            if (existingDraft != null) {
                if (line.lineNo() != null) {
                    existingLine = existingByLineNo.get(line.lineNo());
                    persistedLineNo = line.lineNo();
                } else if (!hasExplicitLineNos) {
                    existingLine = existingDraft.lines().get(index);
                    persistedLineNo = existingLine.lineNo();
                } else {
                    nextLineNo += 1;
                }
            } else {
                nextLineNo += 1;
            }
            insertCompletionLine(
                completionId,
                persistedLineNo,
                task.get("product_id"),
                task.get("product_code"),
                task.get("product_name"),
                task.get("spec"),
                lookupService.lookupEnabledId("md_warehouse", warehouseCode, "完工仓库"),
                lineQty,
                unitPrice,
                resolvedCompletionLineRemark(line, existingLine, task), scrap, scrap.signum()>0 ? reason : null, null
            );
            totalQty = totalQty.add(lineQty);
            output(totalQty);
        }
        return totalQty;
    }

    private String resolvedCompletionLineRemark(
        CompleteLineRequest requestLine,
        ExistingCompletionLine existingLine,
        Map<String, Object> task
    ) {
        if (requestLine != null && requestLine.lineRemark() != null) {
            return validationService.optionalText(requestLine.lineRemark());
        }
        if (existingLine != null) {
            return existingLine.lineRemark();
        }
        var snapshotRemark = task.get("product_line_remark_snapshot");
        return snapshotRemark == null ? null : String.valueOf(snapshotRemark);
    }

    private Map<Integer, ExistingCompletionLine> existingCompletionLinesByNumber(ExistingCompletionDraft existingDraft) {
        var lines = new LinkedHashMap<Integer, ExistingCompletionLine>();
        for (var line : existingDraft.lines()) {
            lines.put(line.lineNo(), line);
        }
        return lines;
    }

    private void validateCompletionLinesMatchTask(String completionId, String taskId, BigDecimal headerQty) {
        if (jdbcTemplate.queryForObject("""
            SELECT EXISTS(SELECT FROM production_completion_line WHERE completion_id=?::uuid
              AND (rework_pending_qty<>0 OR (scrap_qty>0)<>is_final_scrap_output
                OR (scrap_qty>0)<>(nullif(btrim(scrap_reason),'') IS NOT NULL)))
            """,Boolean.class,completionId))
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"请核对报废数和报废原因，不支持待判");
        for (var row : jdbcTemplate.queryForList(
            "SELECT scrap_reason FROM production_completion_line WHERE completion_id=?::uuid AND scrap_qty>0",completionId)) {
            if (ProductionWriteCoordinator.outputReason((String)row.get("scrap_reason")).isBlank())
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"请填写报废原因");
        }
        var summary = jdbcTemplate.queryForMap("""
            SELECT COUNT(line.id) AS "lineCount",
                   COUNT(line.id) FILTER (WHERE line.product_id <> task.product_id) AS "invalidProductCount",
                   COALESCE(SUM(line.qty), 0) AS "lineQty"
            FROM production_task task
            LEFT JOIN production_completion_line line ON line.completion_id = ?::uuid
            WHERE task.id = ?::uuid
            GROUP BY task.id
            """, completionId, taskId);
        var lineCount = Number.class.cast(summary.get("lineCount")).longValue();
        var invalidProductCount = Number.class.cast(summary.get("invalidProductCount")).longValue();
        var lineQty = (BigDecimal) summary.get("lineQty");
        if (lineCount == 0 || invalidProductCount > 0) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "产品入库分录必须与来源生产任务母件一致");
        }
        if (lineQty.compareTo(headerQty) != 0) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "产品入库分录数量合计必须等于完工数量");
        }
    }

    private BigDecimal defaultCompletionQty(Map<String, Object> task) {
        var remainingQty = quantities.defaultCompletionQty(task.get("id"));
        if (remainingQty.signum() <= 0) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "来源生产任务没有可完工入库的已领套数");
        }
        return remainingQty;
    }

    private void validateCompletionQtyWithinTask(String taskId, BigDecimal qty) {
        quantities.assertCompletionDelta(taskId, qty);
    }

	    private void validateRedCompletion(Map<String, Object> completion, String billNo, BigDecimal qty) {
	        if (qty == null || qty.compareTo(BigDecimal.ZERO) >= 0) {
	            throw new ResponseStatusException(HttpStatus.CONFLICT, "产品入库红字单数量必须为负数");
	        }
            quantities.assertCompletionDelta(completion.get("taskId"), qty);
	        validateRedSourceStillAudited(completion.get("redSourceBillId"));
	        validateRedCompletionMatchesSource(completion, billNo, qty);
	        blockIfOutsourcingDownstream(String.valueOf(completion.get("redSourceBillId")), sourceBillNo(String.valueOf(completion.get("redSourceBillId"))));
	        var rows = jdbcTemplate.queryForList("""
	            SELECT 1
	            FROM production_task
	            WHERE id = ?::uuid
	              AND completed_qty + ? >= 0
	            """, completion.get("taskId"), qty);
	        if (rows.isEmpty()) {
	            throw new ResponseStatusException(HttpStatus.CONFLICT, "红冲数量不能超过任务已完工套数");
	        }
	    }


	    private boolean isRedBill(Map<String, Object> row) {
	        var redSourceBillId = row.get("redSourceBillId");
	        return redSourceBillId != null && !String.valueOf(redSourceBillId).isBlank();
	    }

	    private void validateRedSourceStillAudited(Object redSourceBillId) {
	        var count = jdbcTemplate.queryForObject("""
	            SELECT COUNT(*)
	            FROM production_completion
	            WHERE id = ?::uuid
	              AND status = 'AUDITED'
	            """, Integer.class, redSourceBillId);
	        if (count == null || count == 0) {
	            throw new ResponseStatusException(HttpStatus.CONFLICT, "来源产品入库单未审核，不能审核红字单");
	        }
	    }

	    private void validateRedCompletionMatchesSource(Map<String, Object> completion, String billNo, BigDecimal qty) {
	        var invalidHeader = jdbcTemplate.queryForList("""
	            SELECT 1
	            FROM production_completion source
	            WHERE source.id = ?::uuid
	              AND ? <> -source.qty
	            """, completion.get("redSourceBillId"), qty);
	        if (!invalidHeader.isEmpty()) {
	            throw new ResponseStatusException(HttpStatus.CONFLICT, "产品入库红字单数量必须与来源单反向一致");
	        }
	        var counts = jdbcTemplate.queryForMap("""
	            SELECT
	                (SELECT COUNT(*) FROM production_completion_line WHERE completion_id = ?::uuid) AS "sourceCount",
	                (
	                    SELECT COUNT(*)
	                    FROM production_completion_line red_line
	                    JOIN production_completion red ON red.id = red_line.completion_id
	                    WHERE red.bill_no = ?
	                ) AS "redCount"
	            """, completion.get("redSourceBillId"), billNo);
	        var sourceCount = Number.class.cast(counts.get("sourceCount")).longValue();
	        var redCount = Number.class.cast(counts.get("redCount")).longValue();
	        if (sourceCount != redCount) {
	            throw new ResponseStatusException(HttpStatus.CONFLICT, "产品入库红字单分录必须与来源单一致");
	        }
	        var invalidLines = jdbcTemplate.queryForList("""
	            SELECT red_line.line_no
	            FROM production_completion red
	            JOIN production_completion_line red_line ON red_line.completion_id = red.id
	            LEFT JOIN production_completion_line source_line
	              ON source_line.completion_id = red.red_source_bill_id
	             AND source_line.line_no = red_line.line_no
	            WHERE red.bill_no = ?
	              AND (
	                  source_line.line_no IS NULL
	                  OR red_line.product_id <> source_line.product_id
	                  OR red_line.warehouse_id <> source_line.warehouse_id
	                  OR red_line.qty <> -source_line.qty
	                  OR red_line.unit_price <> source_line.unit_price
	                  OR red_line.amount <> -source_line.amount
	              )
	            """, billNo);
	        if (!invalidLines.isEmpty()) {
	            throw new ResponseStatusException(HttpStatus.CONFLICT, "产品入库红字单分录必须保持来源行反向数量和金额");
	        }
	    }

	    private String sourceBillNo(String sourceCompletionId) {
	        var rows = jdbcTemplate.queryForList("""
	            SELECT bill_no AS "billNo"
	            FROM production_completion
	            WHERE id = ?::uuid
	            """, sourceCompletionId);
	        if (rows.isEmpty()) {
	            throw new ResponseStatusException(HttpStatus.CONFLICT, "来源产品入库单不存在");
	        }
	        return String.valueOf(rows.get(0).get("billNo"));
	    }

	    private void blockIfOutsourcingDownstream(String sourceCompletionId, String sourceBillNo) {
	        blockIfOutsourcingDownstream(sourceCompletionId, sourceBillNo, "红冲");
	    }

	    private void blockIfOutsourcingDownstream(String sourceCompletionId, String sourceBillNo, String actionLabel) {
            if (jdbcTemplate.queryForObject("SELECT EXISTS(SELECT FROM production_task WHERE source_scrap_completion_id=?::uuid AND status<>'VOID')",
                    Boolean.class,sourceCompletionId)) throw new ResponseStatusException(HttpStatus.CONFLICT,"请先处理关联补产单");
	        var count = jdbcTemplate.queryForObject("""
	            SELECT COUNT(*)
	            FROM outsourcing_work_order
	            WHERE (source_completion_id = ?::uuid OR source_bill_no = ?)
	              AND status <> 'VOID'
	            """, Integer.class, sourceCompletionId, sourceBillNo);
	        if (count != null && count > 0) {
	            throw new ResponseStatusException(HttpStatus.CONFLICT, "产品入库单已下推委外加工单，不能" + actionLabel);
	        }
	    }

	    private void decrementTaskCompletedQty(String taskId, BigDecimal qty, ProductionMaterialQuantityService.Decision decision) {
        var updated = jdbcTemplate.update("""
            UPDATE production_task
            SET version=version+1, completed_qty = completed_qty - ?, updated_at=now(),
                completion_policy_version=CASE WHEN ? THEN ? ELSE completion_policy_version END,
                completion_limit=CASE WHEN ? THEN ? ELSE completion_limit END
            WHERE id = ?::uuid AND completed_qty - ? >= 0 AND (? OR completed_qty - ? <= ?)
            """, qty, qty.signum()<0,decision.version(),qty.signum()<0,decision.limit(),
            taskId, qty,qty.signum()>=0,qty,decision.limit());
        if (updated != 1) throw new ResponseStatusException(HttpStatus.CONFLICT, "生产任务完工数量状态已变化");
    }

    private static BigDecimal output(BigDecimal n) {
        if (n==null || n.signum()<0 || n.scale()>4 || n.precision()-n.scale()>14)
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"产出须为非负数，最多14位整数和4位小数");
        return n;
    }

    private BigDecimal discarded(Object id) {
        return jdbcTemplate.queryForObject("""
            SELECT coalesce(sum(scrap_qty),0) FROM production_completion_line WHERE completion_id=?::uuid
            """,BigDecimal.class,id);
    }

    private void rejectScrapRed(Object id) {
        if (jdbcTemplate.queryForObject("""
            SELECT EXISTS(SELECT FROM production_completion_line WHERE completion_id=?::uuid
                AND (scrap_qty>0 OR rework_pending_qty>0))
            """,Boolean.class,id)) throw new ResponseStatusException(HttpStatus.CONFLICT,"含报废或待判的完工单请使用反审");
    }

    private BigDecimal positive(BigDecimal value, String label) {
        if (value == null || value.compareTo(BigDecimal.ZERO) <= 0) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, label + "必须大于 0");
        }
        return value;
    }

    public record CompleteRequest(String billNo, @JsonDeserialize(using=DecimalLiteral.Measurement.class) BigDecimal qty, List<CompleteLineRequest> lines,String moldNo) {
        public CompleteRequest(String billNo,BigDecimal qty,List<CompleteLineRequest> lines) { this(billNo,qty,lines,null); }
    }

    public record CompleteLineRequest(
        String productId,
        String productCode,
        String warehouseCode,
        @JsonDeserialize(using=DecimalLiteral.Measurement.class) BigDecimal qty,
        @JsonDeserialize(using=DecimalLiteral.Measurement.class) BigDecimal unitPrice,
        String lineRemark,
        Integer lineNo, @JsonDeserialize(using=DecimalLiteral.Measurement.class) BigDecimal scrapQty, String scrapReason, Boolean isFinalScrapOutput, @JsonDeserialize(using=DecimalLiteral.Measurement.class) BigDecimal reworkPendingQty
    ) {
        public CompleteLineRequest(String id,String code,String warehouse,BigDecimal qty,BigDecimal price,String remark,Integer no) {
            this(id,code,warehouse,qty,price,remark,no,null,null,null,null);
        }
        public CompleteLineRequest(String productId, String productCode, String warehouseCode, BigDecimal qty, BigDecimal unitPrice, String lineRemark) {
            this(productId, productCode, warehouseCode, qty, unitPrice, lineRemark, null);
        }

        public CompleteLineRequest(String productId, String productCode, String warehouseCode, BigDecimal qty, BigDecimal unitPrice) {
            this(productId, productCode, warehouseCode, qty, unitPrice, null, null);
        }
    }

    public record ProductInDraftRequest(String billNo, String sourceOrderNo, @JsonDeserialize(using=DecimalLiteral.Measurement.class) BigDecimal qty, String remark, List<CompleteLineRequest> lines,String moldNo) {
        public ProductInDraftRequest(String billNo,String source,BigDecimal qty,String remark,List<CompleteLineRequest> lines) {
            this(billNo,source,qty,remark,lines,null);
        }
        public ProductInDraftRequest(String billNo, String sourceOrderNo, BigDecimal qty, List<CompleteLineRequest> lines) {
            this(billNo, sourceOrderNo, qty, null, lines);
        }
    }

    private record ExistingCompletionDraft(String taskId, String sourceIssueId, List<ExistingCompletionLine> lines) {
    }

    private record ExistingCompletionLine(
        int lineNo,
        String productId,
        String warehouseId,
        BigDecimal qty,
        BigDecimal unitPrice,
        String lineRemark, BigDecimal scrap, String reason
    ) {
    }
}

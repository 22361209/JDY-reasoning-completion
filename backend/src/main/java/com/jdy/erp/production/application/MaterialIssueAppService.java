package com.jdy.erp.production.application;

import java.math.BigDecimal;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import com.jdy.erp.inventory.application.InventoryPostingCommand;
import com.jdy.erp.inventory.application.InventoryPostingCommand.PostingAction;
import com.jdy.erp.inventory.application.InventoryTraceLifecycleService;
import com.jdy.erp.shared.application.DocumentSourceProjection;
import com.jdy.erp.shared.application.BillLifecycleService;
import com.jdy.erp.shared.application.LookupService;
import com.jdy.erp.shared.application.ProductSnapshotService;
import com.jdy.erp.shared.application.ProductSnapshotService.Capability;
import com.jdy.erp.shared.application.BillLifecycleService.BillLifecycleTarget;
import com.jdy.erp.shared.application.NumberingService;
import com.jdy.erp.shared.application.OperationLogCommand;
import com.jdy.erp.shared.application.OperationLogService;
import com.jdy.erp.shared.application.PostingContext;
import com.jdy.erp.shared.application.PostingPipeline;
import com.jdy.erp.shared.application.RedReverseGuardService;
import com.jdy.erp.shared.application.ValidationService;
import com.jdy.erp.shared.domain.BillStatus;
import org.springframework.http.HttpStatus;
import com.jdy.erp.system.tenant.TenantContext;
import com.jdy.erp.system.tenant.TenantJdbc;
import com.jdy.erp.system.tenant.TenantTransactional;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

@Service
public class MaterialIssueAppService {
    private static final String BILL_TABLE = "production_material_issue";

    private final TenantJdbc jdbcTemplate;
    private final LookupService lookupService;
    private final ProductSnapshotService productSnapshotService;
    private final ValidationService validationService;
    private final PostingPipeline postingPipeline;
    private final OperationLogService operationLogService;
    private final NumberingService numberingService;
    private final BillLifecycleService lifecycleService;
    private final RedReverseGuardService redReverseGuardService;
    private final InventoryTraceLifecycleService inventoryTraceLifecycleService;
    private final ProductionMaterialQuantityService quantities;

    private final com.jdy.erp.system.security.CurrentPermissionService permissions;

    public MaterialIssueAppService(
        com.jdy.erp.system.security.CurrentPermissionService permissions,
        TenantJdbc jdbcTemplate,
        LookupService lookupService,
        ProductSnapshotService productSnapshotService,
        ValidationService validationService,
        PostingPipeline postingPipeline,
        OperationLogService operationLogService,
        NumberingService numberingService,
        BillLifecycleService lifecycleService,
        RedReverseGuardService redReverseGuardService,
        InventoryTraceLifecycleService inventoryTraceLifecycleService,
        ProductionMaterialQuantityService quantities
    ) {
        this.permissions = permissions;
        this.jdbcTemplate = jdbcTemplate;
        this.lookupService = lookupService;
        this.productSnapshotService = productSnapshotService;
        this.validationService = validationService;
        this.postingPipeline = postingPipeline;
        this.operationLogService = operationLogService;
        this.numberingService = numberingService;
        this.lifecycleService = lifecycleService;
        this.redReverseGuardService = redReverseGuardService;
        this.inventoryTraceLifecycleService = inventoryTraceLifecycleService;
        this.quantities = quantities;
    }

    public Map<String, Object> detail(String billNo) {
        TenantContext.requireTenant();
        var billRows = jdbcTemplate.queryForList(ProductionSnapshotSql.read("""
            SELECT i.id::text AS id,
                   i.bill_no AS "billNo", i.version, i.issue_type AS "issueType",
                   i.supplement_reason AS "supplementReason",i.approved_supplement_limit::text AS "approvedSupplementLimit",
                   t.bill_no AS "sourceOrderNo",
                   'SC' AS "customerCode",
                   {display:t.product_name_snapshot} AS customer,
                   to_char(i.created_at AT TIME ZONE 'Asia/Shanghai', 'YYYY-MM-DD') AS "billDate",
                   {display:i.workshop_name_snapshot} AS department,
                   (SELECT name FROM md_production_department WHERE code=t.department_code) AS "currentDepartmentName",
                   i.status,
	                   i.close_status AS "closeStatus",
	                   i.frozen_status AS "frozenStatus",
	                   COALESCE(SUM(l.amount), 0) AS "totalAmount",
	                   {display:i.operator_name_snapshot} AS "ownerName",
                   {display:i.auditor_name_snapshot} AS "auditorName",
	                   COALESCE(i.remark, '') AS remark,
	                   (
	                       SELECT red.bill_no
	                       FROM production_material_issue red
	                       WHERE red.red_source_bill_id = i.id
	                         AND red.status <> 'VOID'
	                       LIMIT 1
	                   ) AS "redReverseBillNo",
	                   (
	                       SELECT original.bill_no
	                       FROM production_material_issue original
                       WHERE original.id = i.red_source_bill_id
                   ) AS "redSourceBillNo"
            FROM production_material_issue i
            JOIN production_task t ON t.id = i.task_id
            JOIN md_product task_product ON task_product.id = t.product_id
            LEFT JOIN production_material_issue_line l ON l.issue_id = i.id
            WHERE i.bill_no = ?
            GROUP BY i.id, t.id, t.bill_no, t.product_name_snapshot, task_product.name
            """), billNo);
        if (billRows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "生产领料单不存在");
        }
        var lines = jdbcTemplate.queryForList(ProductionSnapshotSql.read("""
            SELECT l.id::text AS "lineId", l.heat_lot_no AS "heatLotNo", l.line_no AS "lineNo",
                   l.product_id::text AS "productId",
                   {display:l.product_code_snapshot} AS "productCode",
                   {display:l.product_name_snapshot} AS "productName",
                   {current:p.name:currentProductName},
                   {display:l.product_spec_snapshot} AS spec,
                   {display:l.product_unit_snapshot} AS unit,
                   trim(to_char(l.net_weight_snapshot, 'FM9999999990.00')) AS "netWeight",
                   trim(to_char(l.gross_weight_snapshot, 'FM9999999990.00')) AS "grossWeight",
                   COALESCE(l.warehouse_code_snapshot,'') AS "warehouseCode",
                   {display:l.warehouse_name_snapshot} AS "warehouseName",
                   {current:w.name:currentWarehouseName},
                   l.line_no AS "sourceLineNo",
                   CASE
                       WHEN i.status = 'DRAFT' THEN GREATEST(COALESCE(s.required_qty, l.qty) - COALESCE(s.issued_qty, 0), 0)
                       ELSE l.qty
                   END AS "remainingQty",
                   COALESCE(stock.qty_on_hand, 0) AS "stockOnHand",
                   COALESCE(stock.qty_reserved, 0) AS "stockReserved",
                   COALESCE(stock.qty_available, 0) AS "stockAvailable",
                   0 AS "stockInTransit",
                   l.qty,
                   l.unit_price AS "unitPrice",
                   l.amount,
                   COALESCE(l.line_remark, '') AS "lineRemark"
            FROM production_material_issue_line l
            JOIN md_product p ON p.id = l.product_id
            JOIN md_warehouse w ON w.id = l.warehouse_id
            JOIN production_material_issue i ON i.id = l.issue_id
            LEFT JOIN production_task_material_snapshot s ON s.task_id = i.task_id AND s.line_no = l.line_no
            LEFT JOIN inv_stock_balance stock ON stock.product_id = l.product_id AND stock.warehouse_id = l.warehouse_id
            WHERE i.bill_no = ?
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
                   GREATEST(t.qty - t.completed_qty, 0) AS "remainingQty",
                   {display:t.bom_code_snapshot} AS "bomCode",
                   COALESCE(t.bom_version_no, plan_line.bom_version_no) AS "bomVersionNo",
                   COALESCE(t.product_line_remark_snapshot, '') AS "productLineRemark"
            FROM production_material_issue i
            JOIN production_task t ON t.id = i.task_id
            LEFT JOIN production_plan_line plan_line
              ON plan_line.id = t.plan_line_id
             AND t.source_kind = 'PLAN_ROOT'
             AND plan_line.product_id = t.product_id
             AND plan_line.bom_id = t.bom_id
            JOIN md_product p ON p.id = t.product_id
            JOIN md_warehouse w ON w.id = t.warehouse_id
            WHERE i.bill_no = ?
            """), billNo);
        return Map.of(
            "action", "DETAIL",
            "document", billRows.get(0),
            "productInfo", productRows.isEmpty() ? Map.of() : productRows.get(0),
            "lines", lines
        );
    }

    @TenantTransactional
    public Map<String, Object> saveDraft(IssueDraftRequest request) {
        TenantContext.requireTenant();
        var type=issueType(request.issueType());
        if ("SUPPLEMENT".equals(type) || request.supplementReason()!=null || request.approvedSupplementLimit()!=null)
            permissions.requirePermission("production.document.audit");
        var reason=com.jdy.erp.shared.application.OperationReason.clean(request.supplementReason());
        BigDecimal limit=null;
        if ("SUPPLEMENT".equals(type)) {
            if (request.lines()==null || request.lines().size()!=1 || request.lines().getFirst()==null
                    || (request.lines().getFirst().lineNo()==null && request.lines().getFirst().sourceLineNo()==null)
                    || (blank(request.lines().getFirst().productCode()) && blank(request.lines().getFirst().productId()))
                    || request.lines().getFirst().qty()==null || reason.isBlank()
                    || reason.codePoints().anyMatch(c -> Character.isISOControl(c) || Character.getType(c)==Character.FORMAT))
                throw badIssue("称重补料须选择一行并填写实领量和有效补料原因");
            var value=request.approvedSupplementLimit();
            if (value==null || !value.matches("[0-9]{1,14}([.][0-9]{1,4})?") || new BigDecimal(value).signum()<=0)
                throw badIssue("核准补料上限须为正数，最多14位整数和4位小数");
            limit=new BigDecimal(value);
        } else if (!reason.isEmpty() || request.approvedSupplementLimit()!=null) throw badIssue("普通实领不能设置补料额度");
        var issueBillNo = numberingService.assignBillNo("materialIssue", request.billNo());
        var existingDraft = lockExistingDraft(issueBillNo);
        redReverseGuardService.assertNotRedDraftForBillNo(BILL_TABLE, issueBillNo, "生产领料单");
        var taskRows = jdbcTemplate.queryForList("""
            SELECT id::text AS id
            FROM production_task
            WHERE bill_no = ?
              AND status = 'AUDITED'
              AND close_status = 'OPEN'
              AND frozen_status = 'NORMAL'
            FOR UPDATE
            """, validationService.required(request.sourceOrderNo(), "生产任务单号"));
        if (taskRows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "生产任务不存在或不能领料");
        }
        var taskId = String.valueOf(taskRows.get(0).get("id"));
        var existingLineRemarks = existingDraft != null && taskId.equals(existingDraft.taskId())
            ? existingDraft.lineRemarks()
            : Map.<Integer, String>of();
        validateRequestedIssueLineKeys(request.lines());
        var materialWarehouseCode = resolveMaterialWarehouseCode(request);
        var issueRows = jdbcTemplate.queryForList("""
            INSERT INTO production_material_issue (bill_no, task_id, status, remark)
            VALUES (?, ?::uuid, ?, ?)
            ON CONFLICT (bill_no) DO UPDATE
            SET status = EXCLUDED.status,
                remark = EXCLUDED.remark,
                updated_at = now()
            WHERE production_material_issue.status = 'DRAFT' AND production_material_issue.task_id=EXCLUDED.task_id AND ?
            RETURNING id::text AS id, bill_no AS "billNo", status
            """, issueBillNo, taskId, BillStatus.DRAFT.name(), validationService.optionalText(request.remark()), existingDraft != null);
        if (issueRows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "只有草稿生产领料单可以覆盖保存");
        }
        var issueId = String.valueOf(issueRows.get(0).get("id"));
        assertNoNonVoidMaterialScrap(issueId, "覆盖保存");
        assertNoNonVoidMaterialReturn(issueId, "覆盖保存");
        inventoryTraceLifecycleService.assertNoPostingHistory(issueId);
        jdbcTemplate.update("DELETE FROM production_material_issue_line WHERE issue_id = ?::uuid", issueId);
        jdbcTemplate.update("""
            UPDATE production_material_issue SET issue_type=?, supplement_reason=nullif(?,''),approved_supplement_limit=?
            WHERE id=?::uuid
            """,type,reason,limit,issueId);
        insertSnapshotIssueLines(issueId, taskId, materialWarehouseCode, request.lines(), existingLineRemarks);
        quantities.assertIssueDelta(issueId,taskId,BigDecimal.ONE);
        operationLogService.logCurrent(OperationLogCommand.success(
            "PRODUCTION", "SAVE_ISSUE_DRAFT", "production_material_issue",
            UUID.fromString(issueId), issueBillNo, Map.of(),
            OperationLogCommand.state(OperationLogCommand.StateField.STATUS, String.valueOf(issueRows.get(0).get("status")))
        ));
        return issueRows.get(0);
    }

    private ExistingIssueDraft lockExistingDraft(String billNo) {
        var rows = jdbcTemplate.queryForList("""
            SELECT id::text AS id, issue_type,
                   task_id::text AS "taskId"
            FROM production_material_issue
            WHERE bill_no = ?
            FOR UPDATE
            """, billNo);
        if (rows.isEmpty()) {
            return null;
        }
        var row = rows.get(0);
        if ("SUPPLEMENT".equals(row.get("issue_type"))) permissions.requirePermission("production.document.audit");
        var lineRemarks = new LinkedHashMap<Integer, String>();
        for (var line : jdbcTemplate.queryForList("""
            SELECT line_no AS "lineNo", line_remark AS "lineRemark"
            FROM production_material_issue_line
            WHERE issue_id = ?::uuid
            ORDER BY line_no
            """, row.get("id"))) {
            lineRemarks.put(
                ((Number) line.get("lineNo")).intValue(),
                line.get("lineRemark") == null ? null : String.valueOf(line.get("lineRemark"))
            );
        }
        return new ExistingIssueDraft(
            String.valueOf(row.get("taskId")),
            lineRemarks
        );
    }

    public Map<String, Object> previewFromTask(String taskBillNo) {
        TenantContext.requireTenant();
        var taskRows = jdbcTemplate.queryForList(ProductionSnapshotSql.read("""
            SELECT t.id::text AS id,
                   t.bill_no AS "billNo",
                   t.bill_no AS "sourceOrderNo",
                   COALESCE(plan.bill_no, '') AS "planNo",
                   plan_line.line_no AS "planLineNo",
                   t.source_kind AS "sourceKind",
                   t.source_level AS "sourceLevel",
                   t.bom_path AS "bomPath",
                   to_char(CURRENT_DATE, 'YYYY-MM-DD') AS "billDate",
                   {display:t.department_name_snapshot} AS department,
                   (SELECT name FROM md_production_department WHERE code=t.department_code) AS "currentDepartmentName",
                   t.status,
                   t.close_status AS "closeStatus",
                   t.frozen_status AS "frozenStatus"
            FROM production_task t
            LEFT JOIN production_plan plan ON plan.id = t.plan_id
            LEFT JOIN production_plan_line plan_line ON plan_line.id = t.plan_line_id
            WHERE t.bill_no = ?
              AND t.status <> 'VOID'
            """), validationService.required(taskBillNo, "生产任务单号"));
        if (taskRows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "生产任务不存在或已作废");
        }
        var task = taskRows.get(0);
        var productRows = jdbcTemplate.queryForList(ProductionSnapshotSql.read("""
            SELECT {display:t.product_code_snapshot} AS "productCode",
                   {display:t.product_name_snapshot} AS "productName",
                   {current:p.name:currentProductName},
                   {display:t.product_spec_snapshot} AS spec,
                   {display:t.product_unit_snapshot} AS unit,
                   t.warehouse_code_snapshot AS "warehouseCode",{current:w.name:currentWarehouseName},
                   {display:t.warehouse_name_snapshot} AS "warehouseName",
                   t.qty AS "taskQty",
                   GREATEST(t.qty - t.completed_qty, 0) AS "remainingQty",
                   {display:t.bom_code_snapshot} AS "bomCode",
                   COALESCE(t.bom_version_no, plan_line.bom_version_no) AS "bomVersionNo",
                   COALESCE(t.product_line_remark_snapshot, '') AS "productLineRemark"
            FROM production_task t
            LEFT JOIN production_plan_line plan_line
              ON plan_line.id = t.plan_line_id
             AND t.source_kind = 'PLAN_ROOT'
             AND plan_line.product_id = t.product_id
             AND plan_line.bom_id = t.bom_id
            JOIN md_product p ON p.id = t.product_id
            JOIN md_warehouse w ON w.id = t.warehouse_id
            WHERE t.id = ?::uuid
            """), task.get("id"));
        var lines = jdbcTemplate.queryForList(ProductionSnapshotSql.read("""
            SELECT s.line_no AS "lineNo",
                   s.line_no AS "sourceLineNo",
                   s.product_id::text AS "productId",
                   {display:s.product_code_snapshot} AS "productCode",
                   {display:s.product_name_snapshot} AS "productName",
                   {display:s.product_spec_snapshot} AS spec,
                   {display:s.product_unit_snapshot} AS unit,
                   trim(to_char(s.net_weight_snapshot, 'FM9999999990.00')) AS "netWeight",
                   trim(to_char(s.gross_weight_snapshot, 'FM9999999990.00')) AS "grossWeight",
                   w.code AS "activeWarehouseCode", s.issue_warehouse_code_snapshot AS "warehouseCode",{current:w.name:currentWarehouseName},{current:p.name:currentProductName},
                   CASE WHEN s.issue_warehouse_id IS NULL THEN '未指定发料仓' ELSE {display:s.issue_warehouse_name_snapshot} END AS "warehouseName",
                   GREATEST(s.required_qty - s.issued_qty, 0) AS "remainingQty",
                   COALESCE(stock.qty_on_hand, 0) AS "stockOnHand",
                   COALESCE(stock.qty_reserved, 0) AS "stockReserved",
                   COALESCE(stock.qty_available, 0) AS "stockAvailable",
                   0 AS "stockInTransit",
                   GREATEST(s.required_qty - s.issued_qty, 0) AS qty,
                   COALESCE(s.line_remark_snapshot, '') AS "lineRemark"
            FROM production_task_material_snapshot s
            JOIN md_product p ON p.id = s.product_id
            LEFT JOIN md_warehouse w ON w.id = s.issue_warehouse_id AND w.enabled AND w.audit_status='AUDITED'
            LEFT JOIN inv_stock_balance stock ON stock.product_id = s.product_id
                 AND stock.warehouse_id = s.issue_warehouse_id
            WHERE s.task_id = ?::uuid AND s.issue_strategy='ISSUE'
            ORDER BY s.line_no
            """), task.get("id"));
        if (lines.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "生产任务无主料，没有剩余可领子件");
        }
        for (var line : lines) if (((BigDecimal)line.get("remainingQty")).signum()>0
                && validationService.optionalText((String) line.get("activeWarehouseCode")) == null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "第 " + line.get("lineNo") + " 行子件发料仓库缺失、停用或未审核");
        }
        return Map.of(
            "action", "PREVIEW",
            "document", DocumentSourceProjection.projectRow("material-issue-preview-document", task),
            "productInfo", DocumentSourceProjection.projectRow("material-issue-preview-product", productRows.isEmpty() ? Map.of() : productRows.get(0)),
            "lines", DocumentSourceProjection.projectRows("material-issue-preview-lines", lines)
        );
    }

	    @TenantTransactional
	    public Map<String, Object> audit(String billNo) {
        TenantContext.requireTenant();
	        var issueRows = jdbcTemplate.queryForList("""
	            SELECT i.id::text AS id,
	                   i.bill_no AS "billNo",
	                   (i.created_at AT TIME ZONE 'Asia/Shanghai')::date AS "billDate",
	                   i.task_id::text AS "taskId",
	                   i.red_source_bill_id::text AS "redSourceBillId"
	            FROM production_material_issue i
	            WHERE i.bill_no = ?
	              AND i.status = ?
	            FOR UPDATE OF i
	            """, billNo, BillStatus.DRAFT.name());
	        if (issueRows.isEmpty()) {
	            throw new ResponseStatusException(HttpStatus.CONFLICT, "生产领料单不存在、非草稿或来源任务不能领料");
	        }
	        var issue = issueRows.get(0);
            var invalidWarehouse = jdbcTemplate.queryForList("""
                SELECT l.line_no FROM production_material_issue_line l
                LEFT JOIN md_warehouse w ON w.id=l.warehouse_id AND w.enabled AND w.audit_status='AUDITED'
                WHERE l.issue_id=?::uuid AND w.id IS NULL ORDER BY l.line_no LIMIT 1
                """,Integer.class,issue.get("id"));
            if (!invalidWarehouse.isEmpty()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                "第 " + invalidWarehouse.getFirst() + " 行领料仓库缺失、停用或未审核");
            quantities.lockExecutableTask(issue.get("taskId"));
            quantities.assertIssueDelta(issue.get("id"), issue.get("taskId"), BigDecimal.ONE);
	        if (isRedBill(issue)) {
	            return auditRedBill(issue, billNo);
	        }
            productSnapshotService.requireForBill(new BillLifecycleTarget(BILL_TABLE,
                "production_material_issue_line", "issue_id", "PRODUCTION", BILL_TABLE), billNo, Capability.INVENTORY);

	        postIssueLines(billNo, BigDecimal.ONE.negate(), "PRODUCTION_ISSUE", PostingAction.AUDIT);
	        applyIssueQtyToTask(issue.get("id"), issue.get("taskId"));
	        var rows = markAudited(issue.get("id"));
	        operationLogService.logCurrent(OperationLogCommand.success(
	            "PRODUCTION", "AUDIT_ISSUE", "production_material_issue",
	            UUID.fromString(String.valueOf(issue.get("id"))), billNo,
	            OperationLogCommand.state(OperationLogCommand.StateField.STATUS, BillStatus.DRAFT.name()),
	            OperationLogCommand.state(OperationLogCommand.StateField.STATUS, String.valueOf(rows.get(0).get("status")))
	        ));
	        return rows.get(0);
	    }

	    private Map<String, Object> auditRedBill(Map<String, Object> issue, String billNo) {
	        validateRedSourceStillAudited(issue.get("redSourceBillId"));
            assertNoNonVoidMaterialScrap(issue.get("redSourceBillId"), "红冲");
            assertNoNonVoidMaterialReturn(issue.get("redSourceBillId"), "红冲");
            assertNoNonVoidProductIn(issue.get("redSourceBillId"));
	        validateRedIssueLinesMatchSource(billNo, issue.get("redSourceBillId"));
	        validateRedIssueQtyWithinTask(issue.get("id"), issue.get("taskId"));
	        postIssueLines(billNo, BigDecimal.ONE.negate(), "PRODUCTION_ISSUE_RED", PostingAction.RED_AUDIT);
	        applyIssueQtyToTask(issue.get("id"), issue.get("taskId"));
	        var rows = markAudited(issue.get("id"));
	        operationLogService.logCurrent(OperationLogCommand.success(
	            "PRODUCTION", "AUDIT_RED_ISSUE", "production_material_issue",
	            UUID.fromString(String.valueOf(issue.get("id"))), billNo,
	            OperationLogCommand.state(OperationLogCommand.StateField.STATUS, BillStatus.DRAFT.name()),
	            OperationLogCommand.state(OperationLogCommand.StateField.STATUS, String.valueOf(rows.get(0).get("status")))
	        ));
	        return rows.get(0);
	    }

    @TenantTransactional
    public Map<String, Object> issue(String billNo, IssueRequest request) {
        TenantContext.requireTenant();
        var normalizedTaskBillNo = validationService.required(billNo, "生产任务单号");
        return saveDraft(new IssueDraftRequest(
            request == null ? null : request.billNo(),
            normalizedTaskBillNo,
            request == null ? null : request.materialWarehouseCode(), null,
            request == null ? null : request.lines(), request == null ? null : request.issueType(),
            request == null ? null : request.supplementReason(), request == null ? null : request.approvedSupplementLimit()
        ));
    }

    private String resolveMaterialWarehouseCode(IssueDraftRequest request) {
        var explicit = validationService.optionalText(request.materialWarehouseCode());
        if (explicit != null) {
            return explicit;
        }
        if (request.lines() != null) {
            for (var line : request.lines()) {
                var warehouseCode = validationService.optionalText(line.warehouseCode());
                if (warehouseCode != null) {
                    return warehouseCode;
                }
            }
        }
        // A task push-down has no global warehouse override.  Its material
        // snapshot is the authoritative, line-level source of issue
        // warehouses, including BOMs that consume from several warehouses.
        return null;
    }

    private void insertSnapshotIssueLines(
        String issueId,
        Object taskId,
        String fallbackWarehouseCode,
        List<IssueLineRequest> requestedLines,
        Map<Integer, String> existingLineRemarks
    ) {
        var lines = jdbcTemplate.queryForList("""
            SELECT s.line_no AS "lineNo",
                   s.product_id::text AS "productId",
                   s.product_code_snapshot AS "materialCode", s.product_unit_snapshot AS unit, p.code AS current_code,
                   s.product_name_snapshot AS "materialName",
                   s.product_spec_snapshot AS spec,
                   COALESCE(snapshot_warehouse.code, '') AS "snapshotWarehouseCode",
                   s.required_qty - s.issued_qty AS "remainingQty",
                   s.line_remark_snapshot AS "lineRemarkSnapshot"
            FROM production_task_material_snapshot s
            JOIN md_product p ON p.id = s.product_id
            LEFT JOIN md_warehouse snapshot_warehouse ON snapshot_warehouse.id = s.issue_warehouse_id
                AND snapshot_warehouse.enabled AND snapshot_warehouse.audit_status='AUDITED'
            WHERE s.task_id = ?::uuid AND s.issue_strategy='ISSUE'
            ORDER BY s.line_no
            """, taskId);
        if (lines.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "生产任务缺少用料快照，不能领料");
        }
        if (requestedLines != null
            && requestedLines.size() > lines.size()
            && requestedLines.stream().allMatch(line -> line.sourceLineNo() == null && line.lineNo() == null)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "生产领料位置匹配分录数不能超过任务用料快照行数");
        }
        var snapshotLineNos = lines.stream()
            .map(line -> ((Number) line.get("lineNo")).intValue())
            .collect(java.util.stream.Collectors.toSet());
        if (requestedLines != null) {
            for (var requestedLine : requestedLines) {
                var requestedSourceLineNo = requestedLine.sourceLineNo() != null
                    ? requestedLine.sourceLineNo()
                    : requestedLine.lineNo();
                if (requestedSourceLineNo != null && !snapshotLineNos.contains(requestedSourceLineNo)) {
                    throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "生产领料分录来源行号不存在于任务用料快照");
                }
            }
        }
        var insertedLines = 0;
        for (var index = 0; index < lines.size(); index++) {
            var line = lines.get(index);
            var remainingQty = (BigDecimal) line.get("remainingQty");
            var requestLine = matchingRequestLine(requestedLines, line, index);
            // A non-null collection is the user's complete selection. An
            // unmatched snapshot must never be restored as an implicit line.
            if (requestedLines != null && requestLine == null) {
                continue;
            }
            var requestedQty = requestedIssueQty(requestLine, remainingQty);
            if (requestedQty.compareTo(BigDecimal.ZERO) > 0) {
                productSnapshotService.resolveForReference(String.valueOf(line.get("productId")), null,
                    "领料子件", Capability.INVENTORY);
                var warehouseCode = requestLine == null ? null : validationService.optionalText(requestLine.warehouseCode());
                if (warehouseCode == null) {
                    warehouseCode = fallbackWarehouseCode;
                }
                if (warehouseCode == null) {
                    warehouseCode = validationService.optionalText(String.valueOf(line.get("snapshotWarehouseCode")));
                }
                if (warehouseCode == null) {
                    throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "第 " + line.get("lineNo") + " 行子件发料仓库缺失、停用或未审核");
                }
                var warehouseId = lookupService.lookupEnabledId("md_warehouse", warehouseCode, "领料仓库");
                insertIssueLine(
                    issueId,
                    line.get("lineNo"),
                    line.get("productId"),
                    line.get("materialCode"),
                    line.get("materialName"),
                    line.get("spec"),
                    warehouseId,
                    requestedQty,
                    BigDecimal.ONE,
                    resolvedIssueLineRemark(requestLine, line, existingLineRemarks)
                );
                if (requestLine!=null) {
                    if ((requestLine.productId()!=null && !requestLine.productId().isBlank() && !requestLine.productId().equalsIgnoreCase(line.get("productId").toString()))
                        || (requestLine.warehouseId()!=null && !requestLine.warehouseId().equalsIgnoreCase(warehouseId.toString()))
                        || (!blank(requestLine.productCode()) && !requestLine.productCode().equals(line.get("materialCode"))
                            && !(line.get("materialCode")==null && requestLine.productCode().equals(line.get("current_code"))))
                        || (requestLine.unit()!=null && !requestLine.unit().equals(line.get("unit"))))
                        throw badIssue("领料物料或单位与来源行不一致");
                    jdbcTemplate.update("UPDATE production_material_issue_line SET heat_lot_no=? WHERE issue_id=?::uuid AND line_no=?",
                        identifier(requestLine.heatLotNo()),issueId,line.get("lineNo"));
                }
                insertedLines++;
            }
        }
        if (insertedLines == 0) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "生产任务没有可领用料，不能保存空领料单");
        }
    }

    private String resolvedIssueLineRemark(
        IssueLineRequest requestLine,
        Map<String, Object> snapshotLine,
        Map<Integer, String> existingLineRemarks
    ) {
        if (requestLine != null && requestLine.lineRemark() != null) {
            return validationService.optionalText(requestLine.lineRemark());
        }
        var lineNo = ((Number) snapshotLine.get("lineNo")).intValue();
        if (existingLineRemarks.containsKey(lineNo)) {
            return existingLineRemarks.get(lineNo);
        }
        var snapshotRemark = snapshotLine.get("lineRemarkSnapshot");
        return snapshotRemark == null ? null : String.valueOf(snapshotRemark);
    }

    private IssueLineRequest matchingRequestLine(List<IssueLineRequest> requestedLines, Map<String, Object> snapshotLine, int index) {
        if (requestedLines == null || requestedLines.isEmpty()) {
            return null;
        }
        var snapshotLineNo = Integer.parseInt(String.valueOf(snapshotLine.get("lineNo")));
        for (var line : requestedLines) {
            if (line == null) {
                continue;
            }
            var requestedSourceLineNo = line.sourceLineNo() != null
                ? line.sourceLineNo()
                : line.lineNo();
            if (requestedSourceLineNo != null && requestedSourceLineNo.intValue() == snapshotLineNo) {
                return line;
            }
        }
        if (index >= requestedLines.size()) {
            return null;
        }
        var positional = requestedLines.get(index);
        return positional != null && positional.sourceLineNo() == null && positional.lineNo() == null
            ? positional
            : null;
    }

    private void validateRequestedIssueLineKeys(List<IssueLineRequest> requestedLines) {
        if (requestedLines == null) {
            return;
        }
        if (requestedLines.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "请选择至少一条领料分录");
        }
        var explicitKeys = new java.util.HashSet<Integer>();
        var hasExplicitKey = false;
        var hasPositionalLine = false;
        for (var line : requestedLines) {
            if (line == null) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "生产领料分录不能为空");
            }
            var key = line.sourceLineNo() != null ? line.sourceLineNo() : line.lineNo();
            if (key == null) {
                hasPositionalLine = true;
                continue;
            }
            hasExplicitKey = true;
            if (key <= 0 || !explicitKeys.add(key)) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "生产领料来源行号必须为不重复的正整数");
            }
        }
        if (hasExplicitKey && hasPositionalLine) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "生产领料分录不能混用显式来源行号与位置匹配");
        }
    }

    private BigDecimal requestedIssueQty(IssueLineRequest requestLine, BigDecimal defaultQty) {
        if (requestLine == null) {
            return defaultQty;
        }
        var qty = requestLine.qty() == null ? defaultQty : requestLine.qty();
        if (qty.compareTo(BigDecimal.ZERO) <= 0) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "领料数量必须大于 0");
        }
        if (qty.stripTrailingZeros().scale()>4 || qty.precision()-qty.scale()>14) throw badIssue("领料数量精度超限");
        return qty;
    }

    private void validateRedIssueQtyWithinTask(Object issueId, Object taskId) {
	        var invalidLines = jdbcTemplate.queryForList("""
	            SELECT s.line_no
	            FROM production_task_material_snapshot s
	            JOIN (
	                SELECT line_no, SUM(qty) AS qty
	                FROM production_material_issue_line
	                WHERE issue_id = ?::uuid
	                GROUP BY line_no
	            ) red ON red.line_no = s.line_no
	            WHERE s.task_id = ?::uuid AND s.issue_strategy='ISSUE'
	              AND (red.qty >= 0 OR s.issued_qty + red.qty < 0)
	            """, issueId, taskId);
	        if (!invalidLines.isEmpty()) {
	            throw new ResponseStatusException(HttpStatus.CONFLICT, "红冲数量不能超过生产任务已领套数");
	        }
	        var completionViolations = jdbcTemplate.queryForList("""
	            SELECT 1
	            FROM production_task t
	            WHERE t.id = ?::uuid
	              AND t.completed_qty > (
	                  SELECT LEAST(
	                      t.qty,
	                      COALESCE(MIN(
	                          CASE
	                              WHEN s.required_qty > 0 THEN (s.issued_qty + COALESCE(red.qty, 0)) * t.qty / s.required_qty
	                              ELSE t.qty
	                          END
	                      ), 0)
	                  )
	                  FROM production_task_material_snapshot s
	                  LEFT JOIN (
	                      SELECT line_no, SUM(qty) AS qty
	                      FROM production_material_issue_line
	                      WHERE issue_id = ?::uuid
	                      GROUP BY line_no
	                  ) red ON red.line_no = s.line_no
	                  WHERE s.task_id = t.id AND s.issue_strategy='ISSUE'
	              )
	            """, taskId, issueId);
	        if (!completionViolations.isEmpty()) {
	            throw new ResponseStatusException(HttpStatus.CONFLICT, "红冲后完工套数会超过已领套数，请先处理下游产品入库单");
	        }
	    }


	    private boolean isRedBill(Map<String, Object> row) {
	        var redSourceBillId = row.get("redSourceBillId");
	        return redSourceBillId != null && !String.valueOf(redSourceBillId).isBlank();
	    }

	    private void validateRedSourceStillAudited(Object redSourceBillId) {
	        var count = jdbcTemplate.queryForObject("""
	            SELECT COUNT(*)
	            FROM production_material_issue
	            WHERE id = ?::uuid
	              AND status = 'AUDITED'
	            """, Integer.class, redSourceBillId);
	        if (count == null || count == 0) {
	            throw new ResponseStatusException(HttpStatus.CONFLICT, "来源生产领料单未审核，不能审核红字单");
	        }
	    }

	    private void validateRedIssueLinesMatchSource(String billNo, Object redSourceBillId) {
	        var counts = jdbcTemplate.queryForMap("""
	            SELECT
	                (SELECT COUNT(*) FROM production_material_issue_line WHERE issue_id = ?::uuid) AS "sourceCount",
	                (
	                    SELECT COUNT(*)
	                    FROM production_material_issue_line red_line
	                    JOIN production_material_issue red ON red.id = red_line.issue_id
	                    WHERE red.bill_no = ?
	                ) AS "redCount"
	            """, redSourceBillId, billNo);
	        var sourceCount = Number.class.cast(counts.get("sourceCount")).longValue();
	        var redCount = Number.class.cast(counts.get("redCount")).longValue();
	        if (sourceCount != redCount) {
	            throw new ResponseStatusException(HttpStatus.CONFLICT, "生产领料红字单分录必须与来源单一致");
	        }
	        var invalidLines = jdbcTemplate.queryForList("""
	            SELECT red_line.line_no
	            FROM production_material_issue red
	            JOIN production_material_issue_line red_line ON red_line.issue_id = red.id
	            LEFT JOIN production_material_issue_line source_line
	              ON source_line.issue_id = red.red_source_bill_id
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
	            throw new ResponseStatusException(HttpStatus.CONFLICT, "生产领料红字单分录必须保持来源行反向数量和金额");
	        }
	    }

	    private void applyIssueQtyToTask(Object issueId, Object taskId) {
	        jdbcTemplate.update("""
	            UPDATE production_task_material_snapshot s
	            SET issued_qty = issued_qty + issued.qty
	            FROM (
	                SELECT line_no, SUM(qty) AS qty
	                FROM production_material_issue_line
	                WHERE issue_id = ?::uuid
	                GROUP BY line_no
	            ) issued
	            WHERE s.task_id = ?::uuid AND s.issue_strategy='ISSUE'
	              AND s.line_no = issued.line_no
	            """, issueId, taskId);
	        refreshTaskIssuedSets(taskId);
	    }

	    private List<Map<String, Object>> markAudited(Object issueId) {
	        return jdbcTemplate.queryForList("""
	            UPDATE production_material_issue
	            SET status = ?, updated_at = now()
	            WHERE id = ?::uuid
	            RETURNING id::text AS id, bill_no AS "billNo", status
	            """, BillStatus.AUDITED.name(), issueId);
	    }

	    @TenantTransactional
	    public Map<String, Object> reverse(String billNo) {
        TenantContext.requireTenant();
        var issueRows = jdbcTemplate.queryForList("""
            SELECT issue.id::text AS id,
                   issue.task_id::text AS "taskId"
            FROM production_material_issue issue
            WHERE issue.bill_no = ? AND issue.status = ?
	        FOR UPDATE OF issue
            """, billNo, BillStatus.AUDITED.name());
        if (issueRows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "生产领料单不存在或不能反审核");
        }
        var issue = issueRows.get(0);
        quantities.lockExecutableTask(issue.get("taskId"));
        quantities.assertIssueDelta(issue.get("id"), issue.get("taskId"), BigDecimal.ONE.negate());
        redReverseGuardService.assertNoNonVoidRedBillForBillNo(BILL_TABLE, billNo, "生产领料单", "反审核");
        assertNoNonVoidMaterialScrap(issue.get("id"), "反审核");
        assertNoNonVoidMaterialReturn(issue.get("id"), "反审核");
        assertNoNonVoidProductIn(issue.get("id"));
        validateIssueReverseWithinTask(issue.get("id"), issue.get("taskId"));
        var row = lifecycleService.transition(
            BILL_TABLE,
            billNo,
            BillStatus.AUDITED,
            BillStatus.DRAFT,
	            "id::text AS id, bill_no AS \"billNo\", task_id::text AS \"taskId\", red_source_bill_id::text AS \"redSourceBillId\", status",
            "PRODUCTION",
            "REVERSE_ISSUE",
            "production_material_issue",
            "生产领料单不存在或不能反审核"
	        );
	        if (isRedBill(row)) {
	            postIssueLines(billNo, BigDecimal.ONE, "PRODUCTION_ISSUE_RED_REVERSE", PostingAction.RED_REVERSE);
	            decrementTaskIssuedQty(issue.get("id"), issue.get("taskId"));
	            return row;
	        }
	        postIssueLines(billNo, BigDecimal.ONE, "PRODUCTION_ISSUE_REVERSE", PostingAction.REVERSE);
	        decrementTaskIssuedQty(issue.get("id"), issue.get("taskId"));
	        return row;
	    }

    @TenantTransactional
    public Map<String, Object> redReverse(String billNo, RedReverseRequest request) {
        TenantContext.requireTenant();
        // Draft saves also acquire their numbering row before document/task locks.
        var redBillNo = numberingService.nextBillNo("materialIssue");
        var sourceRows = jdbcTemplate.queryForList("""
            SELECT id::text AS id, task_id::text AS "taskId"
            FROM production_material_issue
            WHERE bill_no = ? AND status = ?
            FOR UPDATE
            """, billNo, BillStatus.AUDITED.name());
        if (sourceRows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "只有已审核生产领料单可以红冲");
        }
        quantities.lockExecutableTask(sourceRows.getFirst().get("taskId"));
	        redReverseGuardService.assertNoNonVoidRedBill(BILL_TABLE, sourceRows.get(0).get("id"), "生产领料单");
	        assertNoNonVoidMaterialScrap(sourceRows.get(0).get("id"), "红冲");
        assertNoNonVoidMaterialReturn(sourceRows.get(0).get("id"), "红冲");
        assertNoNonVoidProductIn(sourceRows.get(0).get("id"));
	        var redRows = jdbcTemplate.queryForList("""
	            INSERT INTO production_material_issue (bill_no, task_id, red_source_bill_id, status,issue_type,supplement_reason,approved_supplement_limit)
                SELECT ?,?::uuid,id,?,issue_type,supplement_reason,approved_supplement_limit FROM production_material_issue WHERE id=?::uuid
	            RETURNING id::text AS id, bill_no AS "billNo", status
	            """, redBillNo, sourceRows.get(0).get("taskId"), BillStatus.DRAFT.name(), sourceRows.get(0).get("id"));
	        copyIssueLines(billNo, String.valueOf(redRows.get(0).get("id")), true);
            jdbcTemplate.update("""
                UPDATE production_material_issue_line r SET heat_lot_no=l.heat_lot_no FROM production_material_issue_line l
                WHERE r.issue_id=?::uuid AND l.issue_id=?::uuid AND r.line_no=l.line_no
                """,redRows.getFirst().get("id"),sourceRows.getFirst().get("id"));
	        operationLogService.logCurrent(OperationLogCommand.success(
	            "PRODUCTION", "CREATE_RED_ISSUE_DRAFT", "production_material_issue",
	            UUID.fromString(String.valueOf(redRows.get(0).get("id"))), redBillNo, Map.of(),
	            OperationLogCommand.state(OperationLogCommand.StateField.STATUS, String.valueOf(redRows.get(0).get("status")))
	        ));
	        return redRows.get(0);
	    }

    private void assertNoNonVoidMaterialReturn(Object issueId, String actionLabel) {
        var count = jdbcTemplate.queryForObject("SELECT COUNT(*) FROM production_material_return WHERE source_issue_id=?::uuid AND status<>'VOID'", Long.class, issueId);
        if (count != null && count > 0) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "生产领料单已有未作废生产退料单，不能" + actionLabel);
        }
    }

    private void assertNoNonVoidMaterialScrap(Object issueId, String actionLabel) {
        var count = jdbcTemplate.queryForObject("""
            SELECT COUNT(*)
            FROM production_material_scrap
            WHERE source_issue_id = ?::uuid
              AND status <> 'VOID'
            """, Long.class, issueId);
        if (count != null && count > 0) {
            throw new ResponseStatusException(
                HttpStatus.CONFLICT,
                "生产领料单已有未作废材料报废单，不能" + actionLabel
            );
        }
    }

    private void assertNoNonVoidProductIn(Object issueId) {
        var count = jdbcTemplate.queryForObject("""
            SELECT COUNT(*)
            FROM production_completion
            WHERE source_issue_id = ?::uuid
              AND status <> 'VOID'
            """, Long.class, issueId);
        if (count != null && count > 0) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "生产领料单已生成产品入库单，不能反审核");
        }
    }

    private void validateIssueReverseWithinTask(Object issueId, Object taskId) {
        var negativeLines = jdbcTemplate.queryForObject("""
            SELECT COUNT(*)
            FROM production_task_material_snapshot snapshot
            JOIN (
                SELECT line_no, SUM(qty) AS qty
                FROM production_material_issue_line
                WHERE issue_id = ?::uuid
                GROUP BY line_no
            ) reversed ON reversed.line_no = snapshot.line_no
            WHERE snapshot.task_id = ?::uuid AND snapshot.issue_strategy='ISSUE'
              AND snapshot.issued_qty - reversed.qty < 0
            """, Long.class, issueId, taskId);
        if (negativeLines != null && negativeLines > 0) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "生产领料数量状态不一致，不能反审核");
        }
        var completionViolations = jdbcTemplate.queryForObject("""
            SELECT COUNT(*)
            FROM production_task task
            WHERE task.id = ?::uuid
              AND task.completed_qty > COALESCE((
                  SELECT LEAST(
                      task.qty,
                      MIN(
                          CASE
                              WHEN snapshot.required_qty > 0
                              THEN (snapshot.issued_qty - COALESCE(reversed.qty, 0)) * task.qty / snapshot.required_qty
                              ELSE task.qty
                          END
                      )
                  )
                  FROM production_task_material_snapshot snapshot
                  LEFT JOIN (
                      SELECT line_no, SUM(qty) AS qty
                      FROM production_material_issue_line
                      WHERE issue_id = ?::uuid
                      GROUP BY line_no
                  ) reversed ON reversed.line_no = snapshot.line_no
                  WHERE snapshot.task_id = task.id AND snapshot.issue_strategy='ISSUE'
              ), 0)
            """, Long.class, taskId, issueId);
        if (completionViolations != null && completionViolations > 0) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "反审核后完工套数会超过已领套数，请先处理下游产品入库单");
        }
    }

    private void decrementTaskIssuedQty(Object issueId, Object taskId) {
        jdbcTemplate.update("""
            UPDATE production_task_material_snapshot s
            SET issued_qty = GREATEST(s.issued_qty - issued.qty, 0)
            FROM (
                SELECT line_no, SUM(qty) AS qty
                FROM production_material_issue_line
                WHERE issue_id = ?::uuid
                GROUP BY line_no
            ) issued
            WHERE s.task_id = ?::uuid AND s.issue_strategy='ISSUE'
              AND s.line_no = issued.line_no
            """, issueId, taskId);
        refreshTaskIssuedSets(taskId);
    }

    void refreshTaskIssuedSets(Object taskId) {
        jdbcTemplate.update("""
            UPDATE production_task task
            SET version=version+1, issued_qty = COALESCE((
                    SELECT LEAST(
                        task.qty,
                        MIN(
                            CASE
                                WHEN snapshot.required_qty > 0
                                THEN snapshot.issued_qty * task.qty / snapshot.required_qty
                                ELSE task.qty
                            END
                        )
                    )
                    FROM production_task_material_snapshot snapshot
                    WHERE snapshot.task_id = task.id AND snapshot.issue_strategy='ISSUE'
                ), 0),
                updated_at = now()
            WHERE task.id = ?::uuid
            """, taskId);
    }

    private void insertIssueLine(
        String issueId,
        Object lineNo,
        Object productId,
        Object productCode,
        Object productName,
        Object spec,
        Object warehouseId,
        BigDecimal qty,
        BigDecimal unitPrice,
        String lineRemark
    ) {
        jdbcTemplate.update("""
            INSERT INTO production_material_issue_line (issue_id, line_no, product_id, product_code_snapshot, product_name_snapshot, product_spec_snapshot, warehouse_id, qty, unit_price, amount, line_remark,
                warehouse_code_snapshot,warehouse_name_snapshot,warehouse_snapshot_origin)
            SELECT ?::uuid, ?, ?::uuid, ?, ?, ?, w.id, ?, ?, ?, ?, w.code, w.name, 'CAPTURED'
            FROM md_warehouse w WHERE w.id=?::uuid
            """, issueId, lineNo, productId, productCode, productName, spec, qty, unitPrice, qty.multiply(unitPrice), lineRemark, warehouseId);
    }

    private void postIssueLines(String billNo, BigDecimal sign, String txnType, PostingAction postingAction) {
        ProductionPostingLocks.ISSUE.acquire(jdbcTemplate,billNo,txnType);
        var lines = jdbcTemplate.queryForList("""
            SELECT i.id::text AS "sourceBillId",
                   l.id::text AS "sourceBillLineId",
                   i.bill_no AS "sourceBillNo",
                   (i.created_at AT TIME ZONE 'Asia/Shanghai')::date AS "sourceBillDate",
                   p.code AS "productCode",
                   w.code AS "warehouseCode",
                   l.qty
            FROM production_material_issue_line l
            JOIN md_product p ON p.id = l.product_id
            JOIN md_warehouse w ON w.id = l.warehouse_id
            JOIN production_material_issue i ON i.id = l.issue_id
            WHERE i.bill_no = ?
            ORDER BY l.line_no
            """, billNo);
        for (var line : lines) {
            postingPipeline.post(PostingContext.inventory(InventoryPostingCommand.document(
                String.valueOf(line.get("productCode")),
                String.valueOf(line.get("warehouseCode")),
                ((BigDecimal) line.get("qty")).multiply(sign),
                txnType,
                "PRODUCTION_MATERIAL_ISSUE",
                line.get("sourceBillId"),
                line.get("sourceBillLineId"),
                String.valueOf(line.get("sourceBillNo")),
                line.get("sourceBillDate"),
                postingAction
            )));
        }
    }

    private void copyIssueLines(String sourceBillNo, String targetIssueId, boolean negate) {
        var lines = jdbcTemplate.queryForList("""
            SELECT l.line_no AS "lineNo",
                   l.product_id::text AS "productId",
                   l.product_code_snapshot AS "productCode",
                   l.product_name_snapshot AS "productName",
                   l.product_spec_snapshot AS spec,
                   l.warehouse_id::text AS "warehouseId",
                   l.qty,
                   l.unit_price AS "unitPrice"
            FROM production_material_issue_line l
            JOIN production_material_issue i ON i.id = l.issue_id
            WHERE i.bill_no = ?
            ORDER BY l.line_no
            """, sourceBillNo);
        for (var line : lines) {
            var qty = (BigDecimal) line.get("qty");
            insertIssueLine(targetIssueId, line.get("lineNo"), line.get("productId"), line.get("productCode"), line.get("productName"), line.get("spec"), line.get("warehouseId"), negate ? qty.negate() : qty, (BigDecimal) line.get("unitPrice"), null);
        }
    }


    private static ResponseStatusException badIssue(String message) {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST,message);
    }

    private static boolean blank(String value) { return value==null || value.isBlank(); }

    static String identifier(String raw) {
        if (raw==null) return null;
        var text=raw.replaceAll("(?U)^\\s+|\\s+$","");
        if (text.codePointCount(0,text.length())>128 || text.codePoints().anyMatch(c -> Character.isISOControl(c) || Character.getType(c)==Character.FORMAT)) throw badIssue("批号或模具号含有非法字符");
        return text.isEmpty()?null:text;
    }

    @TenantTransactional(readOnly=true)
    public void checkDraftPermission(String billNo) {
        if (!blank(billNo) && Boolean.TRUE.equals(jdbcTemplate.queryForObject(
            "SELECT EXISTS(SELECT FROM production_material_issue WHERE bill_no=? AND issue_type='SUPPLEMENT')",
            Boolean.class,billNo.strip()))) permissions.requirePermission("production.document.audit");
    }

    public static String issueType(String raw) {
        if (raw==null) return "MANUAL";
        var type=identifier(raw);
        if ("MANUAL".equalsIgnoreCase(type)) return "MANUAL";
        if ("SUPPLEMENT".equalsIgnoreCase(type)) return "SUPPLEMENT";
        throw badIssue("不支持该领料方式");
    }

    public record IssueRequest(String billNo, String materialWarehouseCode,List<IssueLineRequest> lines,
                               String issueType,String supplementReason,String approvedSupplementLimit) {
        public IssueRequest(String billNo,String warehouse) { this(billNo,warehouse,null,null,null,null); }
    }

    public record IssueDraftRequest(String billNo, String sourceOrderNo, String materialWarehouseCode, String remark, List<IssueLineRequest> lines,
                                    String issueType,String supplementReason,String approvedSupplementLimit) {
        public IssueDraftRequest(String billNo,String source,String warehouse,String remark,List<IssueLineRequest> lines) {
            this(billNo,source,warehouse,remark,lines,null,null,null);
        }
        public IssueDraftRequest(String billNo, String sourceOrderNo, String materialWarehouseCode, List<IssueLineRequest> lines) {
            this(billNo, sourceOrderNo, materialWarehouseCode, null, lines);
        }
    }

    public record IssueLineRequest(Integer lineNo, Integer sourceLineNo, String productCode, String warehouseCode, BigDecimal qty, String lineRemark,String heatLotNo,String unit,String productId,String warehouseId) {
        public IssueLineRequest(Integer lineNo,Integer sourceLineNo,String code,String warehouse,BigDecimal qty,String remark,String lot,String unit) {
            this(lineNo,sourceLineNo,code,warehouse,qty,remark,lot,unit,null,null);
        }
        public IssueLineRequest(Integer lineNo,Integer sourceLineNo,String productCode,String warehouseCode,BigDecimal qty,String remark) {
            this(lineNo,sourceLineNo,productCode,warehouseCode,qty,remark,null,null);
        }
        public IssueLineRequest(Integer lineNo, Integer sourceLineNo, String productCode, String warehouseCode, BigDecimal qty) {
            this(lineNo, sourceLineNo, productCode, warehouseCode, qty, null);
        }
    }

    private record ExistingIssueDraft(String taskId, Map<Integer, String> lineRemarks) {
    }

    public record RedReverseRequest(String redBillNo) {
    }
}

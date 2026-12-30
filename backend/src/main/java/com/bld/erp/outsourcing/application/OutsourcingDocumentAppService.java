package com.bld.erp.outsourcing.application;

import java.math.BigDecimal;
import com.bld.erp.production.application.BomIntegrity;
import com.bld.erp.masterdata.application.FitmentWriteLock;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import com.bld.erp.inventory.application.InventoryPostingCommand;
import com.bld.erp.inventory.application.InventoryPostingCommand.PostingAction;
import com.bld.erp.shared.application.DocumentSourceProjection;
import com.bld.erp.shared.application.ProductSnapshotService;
import com.bld.erp.shared.application.ProductSnapshotService.Capability;
import com.bld.erp.shared.application.LookupService;
import com.bld.erp.shared.application.SearchTerms;
import com.bld.erp.system.security.CurrentPermissionService;
import com.bld.erp.shared.application.NumberingService;
import com.bld.erp.shared.application.OperationLogCommand;
import com.bld.erp.shared.application.OperationLogService;
import com.bld.erp.shared.application.PostingContext;
import com.bld.erp.shared.application.PostingPipeline;
import com.bld.erp.shared.application.ValidationService;
import com.bld.erp.shared.domain.BillStatus;
import org.springframework.http.HttpStatus;
import com.bld.erp.system.tenant.TenantContext;
import com.bld.erp.system.tenant.TenantJdbc;
import com.bld.erp.system.tenant.TenantTransactional;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.web.server.ResponseStatusException;

@Service
public class OutsourcingDocumentAppService {
    @org.springframework.beans.factory.annotation.Autowired
    private com.bld.erp.shared.application.DocumentDateGuard dateGuard;

    @org.springframework.beans.factory.annotation.Autowired
    private CurrentPermissionService permissions;

    private final TenantJdbc jdbcTemplate;
    private final LookupService lookupService;
    private final ProductSnapshotService products;
    private final ValidationService validationService;
    private final NumberingService numberingService;
    private final PostingPipeline postingPipeline;
    private final com.bld.erp.system.security.CurrentSessionService session;
    private final OperationLogService operationLogService;

    public OutsourcingDocumentAppService(
        TenantJdbc jdbcTemplate,
        LookupService lookupService,
        ValidationService validationService,
        NumberingService numberingService,
        PostingPipeline postingPipeline,
        com.bld.erp.system.security.CurrentSessionService session,
        OperationLogService operationLogService,
        ProductSnapshotService products
    ) {
        this.session = session;
        this.products = products;
        this.jdbcTemplate = jdbcTemplate;
        this.lookupService = lookupService;
        this.validationService = validationService;
        this.numberingService = numberingService;
        this.postingPipeline = postingPipeline;
        this.operationLogService = operationLogService;
    }

    @TenantTransactional
    public Map<String, Object> saveWorkOrder(WorkOrderRequest request) {
        TenantContext.requireTenant();
        BomIntegrity.beginReference(jdbcTemplate);
        jdbcTemplate.lockInventoryState();
        dateGuard.check("outsourcing_work_order",request.billNo(),request.billDate());
        var billNo = numberingService.assignBillNo("outsourcingWorkOrder", request.billNo());
        var supplier = supplier(request.supplierCode());
        var mode = mode(request.supplyMode());
        var bom = product(request.productCode(), mode.equals("VENDOR_SUPPLIED"));
        requireSubcontractParent(bom);
        var qty = positive(request.qty(), "委外数量");
        var planDeliveryDate = parseOptionalDate(request.planDeliveryDate());
        var sourceCompletion = sourceCompletion(request.sourceCompletionId(), request.sourceBillNo(),
            String.valueOf(bom.get("productId")), qty, billNo);
        if (request.billNo() != null && !request.billNo().isBlank()) {
            checkVersion(lockOrder("outsourcing_work_order", billNo), request.expectedVersion());
        } else if (request.expectedVersion() != null) {
            throw conflict();
        }
        var headerRows = jdbcTemplate.queryForList("""
            INSERT INTO outsourcing_work_order (
                bill_no, source_completion_id, source_bill_no,
                supplier_id, supplier_code_snapshot, supplier_name_snapshot, bill_date, status, remark
            )
            VALUES (?, ?::uuid, ?, ?::uuid, ?, ?, ?, ?, ?)
            ON CONFLICT (bill_no) DO UPDATE
            SET bill_date=coalesce(?,outsourcing_work_order.bill_date),
                source_completion_id = EXCLUDED.source_completion_id,
                source_bill_no = EXCLUDED.source_bill_no,
                supplier_id = EXCLUDED.supplier_id,
                supplier_code_snapshot = EXCLUDED.supplier_code_snapshot,
                supplier_name_snapshot = EXCLUDED.supplier_name_snapshot,
                remark = EXCLUDED.remark,
                updated_at = now(),
                version = outsourcing_work_order.version + 1
            WHERE outsourcing_work_order.status = 'DRAFT' AND outsourcing_work_order.version = ?
            RETURNING id::text AS id, bill_no AS "billNo", status
            """,
            billNo,
            sourceCompletion == null ? null : sourceCompletion.id(),
            sourceCompletion == null ? null : sourceCompletion.billNo(),
            supplier.id(),
            supplier.code(),
            supplier.name(),
            request.billDate()==null ? com.bld.erp.shared.application.AccountTimeZone.today() : request.billDate(),
            BillStatus.DRAFT.name(),
            validationService.optionalText(request.remark()), request.billDate(), request.expectedVersion()
        );
        if (headerRows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "只有草稿委外加工单可以覆盖保存");
        }
        var header = headerRows.get(0);
        var workOrderId = String.valueOf(header.get("id"));
        jdbcTemplate.update("DELETE FROM outsourcing_work_order_component WHERE work_order_id = ?::uuid", workOrderId);
        jdbcTemplate.update("DELETE FROM outsourcing_work_order_line WHERE work_order_id = ?::uuid", workOrderId);
        insertWorkOrderLine(workOrderId, bom, qty, planDeliveryDate);
        jdbcTemplate.update("UPDATE outsourcing_work_order SET supply_mode=? WHERE id=?::uuid", mode, workOrderId);
        if (!mode.equals("VENDOR_SUPPLIED")) insertWorkOrderComponents(workOrderId, bom, qty);
        operationLogService.logCurrent(OperationLogCommand.success(
            "OUTSOURCING", "SAVE_WORK_ORDER_DRAFT", "outsourcing_work_order",
            UUID.fromString(workOrderId), billNo, Map.of(),
            OperationLogCommand.state(OperationLogCommand.StateField.STATUS, String.valueOf(header.get("status")))
        ));
        return detailForWorkOrder(workOrderId);
    }

    @TenantTransactional
    public Map<String, Object> auditWorkOrder(String billNo, Long expectedVersion) {
        TenantContext.requireTenant();
        return auditLockedWorkOrder(billNo, expectedVersion, false);
    }

    private Map<String,Object> auditLockedWorkOrder(String billNo, Long expectedVersion, boolean quick) {
        BomIntegrity.beginReference(jdbcTemplate);
        jdbcTemplate.lockInventoryState();
        // Save uses this same reference gate. Take the product lock before the order,
        // then recheck identity and version under the header lock before committing.
        var parents = jdbcTemplate.queryForList("""
            SELECT w.id::text AS id, w.version, l.product_id::text AS "productId"
            FROM outsourcing_work_order w JOIN outsourcing_work_order_line l ON l.work_order_id=w.id
            WHERE w.bill_no=? ORDER BY l.line_no LIMIT 1
            """,billNo);
        if (parents.isEmpty()) throw conflict();
        var parent = parents.getFirst();
        checkVersion(parent,expectedVersion);
        requireSubcontractParent(parent);
        var locked = lockOrder("outsourcing_work_order", billNo);
        checkVersion(locked, expectedVersion);
        if (!locked.get("id").equals(parent.get("id"))) throw conflict();
        if (quick) requirePool(locked);
        if (!"VENDOR_SUPPLIED".equals(locked.get("supply_mode")) && activeCount("""
            SELECT count(*) FROM outsourcing_work_order_line l JOIN prod_bom b ON b.id=l.bom_id
            JOIN outsourcing_work_order w ON w.id=l.work_order_id
            WHERE w.bill_no=? AND b.enabled AND b.is_current AND b.audit_status='AUDITED' AND b.product_id=l.product_id
            """,billNo)!=1) throw bad("加工单物料清单已失效，请重新保存草稿");
        var warehouses = jdbcTemplate.queryForList("""
            SELECT warehouse_id::text FROM outsourcing_work_order_line WHERE work_order_id=?::uuid
            UNION SELECT warehouse_id::text FROM outsourcing_work_order_component WHERE work_order_id=?::uuid
            """,String.class,locked.get("id"),locked.get("id"));
        requireWarehouses(warehouses.toArray(String[]::new));
        return transition("outsourcing_work_order", billNo, BillStatus.DRAFT.name(), BillStatus.AUDITED.name(), "AUDIT_WORK_ORDER");
    }

    @TenantTransactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Map<String, Object> workOrderDetail(String billNo) {
        TenantContext.requireTenant();
        var row = single("""
            SELECT id::text AS id
            FROM outsourcing_work_order
            WHERE bill_no = ?
            """, billNo, "委外加工单不存在");
        return detailForWorkOrder(String.valueOf(row.get("id")));
    }

    @TenantTransactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Map<String, Object> issueDetail(String billNo) {
        TenantContext.requireTenant();
        return detailForLineDocument(
            "outsourcing_material_issue",
            "outsourcing_material_issue_line",
            "issue_id",
            "source_work_order_no",
            billNo,
            "委外发料单不存在"
        );
    }

    @TenantTransactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Map<String, Object> receiptDetail(String billNo) {
        TenantContext.requireTenant();
        return detailForLineDocument(
            "outsourcing_receipt",
            "outsourcing_receipt_line",
            "receipt_id",
            "source_work_order_no",
            billNo,
            "委外产品入库单不存在"
        );
    }

    @TenantTransactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Map<String, Object> returnDetail(String billNo) {
        TenantContext.requireTenant();
        return detailForLineDocument(
            "outsourcing_return",
            "outsourcing_return_line",
            "return_id",
            "source_receipt_no",
            billNo,
            "委外产品退货单不存在"
        );
    }

    @TenantTransactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Map<String, Object> scrapDetail(String billNo) {
        TenantContext.requireTenant();
        return detailForLineDocument(
            "outsourcing_scrap",
            "outsourcing_scrap_line",
            "scrap_id",
            "source_receipt_no",
            billNo,
            "委外产品报废单不存在"
        );
    }

    @TenantTransactional
    public Map<String, Object> reverseWorkOrder(String billNo, Long expectedVersion) {
        TenantContext.requireTenant();
        checkVersion(lockOrder("outsourcing_work_order", billNo), expectedVersion);
        if (activeCount("SELECT count(*) FROM outsourcing_work_order WHERE bill_no=? AND close_status='CLOSED'",billNo)>0)
            throw new ResponseStatusException(HttpStatus.CONFLICT,"请先反结案");
        if (activeCount("SELECT count(*) FROM outsourcing_material_return r JOIN outsourcing_work_order w ON w.id=r.source_work_order_id WHERE w.bill_no=? AND r.status<>'VOID'",billNo)>0)
            throw new ResponseStatusException(HttpStatus.CONFLICT,"已有未作废毛坯退料单");
        var workOrder = single("""
            SELECT id::text AS id
            FROM outsourcing_work_order
            WHERE bill_no = ? AND status = 'AUDITED'
            """, billNo, "委外加工单不存在或不能反审核");
        if (activeCount("""
            SELECT COUNT(*)
            FROM outsourcing_material_issue
            WHERE source_work_order_id = ?::uuid
              AND status <> 'VOID'
            """, workOrder.get("id")) > 0) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "委外加工单已有未作废委外发料单，不能反审核");
        }
        if (activeCount("""
            SELECT COUNT(*)
            FROM outsourcing_receipt
            WHERE source_work_order_id = ?::uuid
              AND status <> 'VOID'
            """, workOrder.get("id")) > 0) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "委外加工单已有未作废委外产品入库单，不能反审核");
        }
        return transition("outsourcing_work_order", billNo, BillStatus.AUDITED.name(), BillStatus.DRAFT.name(), "REVERSE_WORK_ORDER");
    }

    @TenantTransactional
    public Map<String, Object> pushIssue(String workOrderBillNo) {
        return pushIssue(workOrderBillNo,null);
    }

    @TenantTransactional
    public Map<String, Object> pushIssue(String workOrderBillNo, String key) {
        TenantContext.requireTenant();
        var workOrder = auditedWorkOrder(workOrderBillNo);
        // The parent FOR UPDATE serializes retries before numbering.
        if (key!=null) {
            if (key.isBlank() || key.length()>64) throw bad("下推请求标识无效");
            var existing=jdbcTemplate.queryForList("""
                SELECT id::text AS id,bill_no AS "billNo",status FROM outsourcing_material_issue
                WHERE source_work_order_id=?::uuid AND client_request_id=?
                """,workOrder.get("id"),key);
            if (!existing.isEmpty()) return existing.getFirst();
        }
        requirePool(workOrder);
        var billNo = numberingService.nextBillNo("outsourcingIssue");
        var issue = jdbcTemplate.queryForMap("""
            INSERT INTO outsourcing_material_issue (
                bill_no, source_work_order_id, source_work_order_no,
                supplier_id, supplier_code_snapshot, supplier_name_snapshot, status, client_request_id, bill_date
            )
            VALUES (?, ?::uuid, ?, ?::uuid, ?, ?, ?, ?, ?)
            RETURNING id::text AS id, bill_no AS "billNo", status
            """,
            billNo,
            workOrder.get("id"),
            workOrder.get("billNo"),
            workOrder.get("supplierId"),
            workOrder.get("supplierCode"),
            workOrder.get("supplierName"),
            BillStatus.DRAFT.name(),key,com.bld.erp.shared.application.AccountTimeZone.today()
        );
        int inserted = jdbcTemplate.update("""
            INSERT INTO outsourcing_material_issue_line (
                issue_id, line_no, source_component_id, product_id,
                product_code_snapshot, product_name_snapshot, product_spec_snapshot, product_unit_snapshot,
                net_weight_snapshot, gross_weight_snapshot, warehouse_id, warehouse_code_snapshot, qty
            )
            SELECT ?::uuid, line_no, id, product_id,
                   product_code_snapshot, product_name_snapshot, product_spec_snapshot, product_unit_snapshot,
                   net_weight_snapshot, gross_weight_snapshot, warehouse_id, warehouse_code_snapshot,
                   greatest(required_qty - issued_qty,0)
            FROM outsourcing_work_order_component
            WHERE work_order_id = ?::uuid
            ORDER BY line_no
            """, issue.get("id"), workOrder.get("id"));
        if (inserted == 0) throw conflict();
        operationLogService.logCurrent(OperationLogCommand.success(
            "OUTSOURCING", "PUSH_ISSUE", "outsourcing_material_issue",
            UUID.fromString(String.valueOf(issue.get("id"))), String.valueOf(issue.get("billNo")), Map.of(),
            OperationLogCommand.state(OperationLogCommand.StateField.STATUS, String.valueOf(issue.get("status")))
        ));
        return issue;
    }

    @TenantTransactional
    public Map<String, Object> auditIssue(String billNo, Long version) {
        TenantContext.requireTenant();
        FitmentWriteLock.acquire(jdbcTemplate);
        jdbcTemplate.lockInventoryState();
        var order = lockOrder("outsourcing_material_issue", billNo);
        var head = lockBatch("outsourcing_material_issue", billNo, version, order, true);
        var issue = transition("outsourcing_material_issue", billNo, BillStatus.DRAFT.name(), BillStatus.AUDITED.name(), "AUDIT_ISSUE");
        var lines = jdbcTemplate.queryForList("""
            SELECT id::text AS id,
                   product_id AS material_id, warehouse_id, source_component_id::text AS "sourceComponentId",
                   product_code_snapshot AS "productCode",
                   warehouse_code_snapshot AS "warehouseCode",
                   qty
            FROM outsourcing_material_issue_line
            WHERE issue_id = ?::uuid
            ORDER BY product_id,warehouse_id,line_no
            """, issue.get("id"));
        if (lines.isEmpty()) throw conflict();
        requirePool(order);
        pool(head,lines,"ISSUE",false);
        jdbcTemplate.update("UPDATE outsourcing_material_issue SET pool_posted=? WHERE bill_no=?", true, billNo);
        for (var line : lines) {
            positive((BigDecimal) line.get("qty"), "发料数量");
            if (!warehouse(line.get("warehouse_id")).equals(line.get("warehouseCode")))
                throw bad("委外仓库编码缺失或已变化，请核对仓库");
            postInventory(issue, line, ((BigDecimal) line.get("qty")).negate(), "OUTSOURCING_ISSUE", "OUTSOURCING_MATERIAL_ISSUE", PostingAction.AUDIT);
            int changed = jdbcTemplate.update("""
                UPDATE outsourcing_work_order_component
                SET issued_qty = issued_qty + ?
                WHERE id = ?::uuid AND work_order_id = ?::uuid AND product_id = ?::uuid
                """, line.get("qty"), line.get("sourceComponentId"), order.get("id"), line.get("material_id"));
            if (changed != 1) throw conflict();
        }
        return issue;
    }

    @TenantTransactional
    public Map<String, Object> reverseIssue(String billNo, Long version) {
        TenantContext.requireTenant();
        FitmentWriteLock.acquire(jdbcTemplate);
        jdbcTemplate.lockInventoryState();
        var order = lockOrder("outsourcing_material_issue", billNo);
        var head = lockBatch("outsourcing_material_issue", billNo, version, order, false);
        var source = single("""
            SELECT id::text AS id, source_work_order_id::text AS "workOrderId"
            FROM outsourcing_material_issue
            WHERE bill_no = ? AND status = 'AUDITED'
            """, billNo, "委外发料单不存在或不能反审核");
        if (!Boolean.TRUE.equals(head.get("pool_posted")) && Boolean.TRUE.equals(order.get("legacy_wip_reconciled")))
            throw new ResponseStatusException(HttpStatus.CONFLICT,"历史发料已核实期初在制，不能直接反审核");
        if (!Boolean.TRUE.equals(head.get("pool_posted")) && activeCount("""
            SELECT COUNT(*)
            FROM outsourcing_receipt
            WHERE source_work_order_id = ?::uuid
              AND status <> 'VOID'
            """, source.get("workOrderId")) > 0) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "委外加工单已有未作废委外产品入库单，不能反审核发料");
        }
        var issue = transition("outsourcing_material_issue", billNo, BillStatus.AUDITED.name(), BillStatus.DRAFT.name(), "REVERSE_ISSUE");
        var lines = jdbcTemplate.queryForList("""
            SELECT id::text AS id,
                   product_id AS material_id, warehouse_id, source_component_id::text AS "sourceComponentId",
                   product_code_snapshot AS "productCode",
                   warehouse_code_snapshot AS "warehouseCode",
                   qty
            FROM outsourcing_material_issue_line
            WHERE issue_id = ?::uuid
            ORDER BY product_id,warehouse_id,line_no
            """, issue.get("id"));
        if (lines.isEmpty()) throw conflict();
        if (Boolean.TRUE.equals(head.get("pool_posted")))
            pool(head,lines,"ISSUE",true);
        jdbcTemplate.update("UPDATE outsourcing_material_issue SET pool_posted=? WHERE bill_no=?", false, billNo);
        for (var line : lines) {
            positive((BigDecimal) line.get("qty"), "发料数量");
            postInventory(issue, line, (BigDecimal) line.get("qty"), "OUTSOURCING_ISSUE_REVERSE", "OUTSOURCING_MATERIAL_ISSUE", PostingAction.REVERSE);
            int changed = jdbcTemplate.update("""
                UPDATE outsourcing_work_order_component
                SET issued_qty = issued_qty - ?
                WHERE id = ?::uuid AND work_order_id = ?::uuid AND issued_qty >= ?
                """, line.get("qty"), line.get("sourceComponentId"), order.get("id"), line.get("qty"));
            if (changed != 1) throw conflict();
        }
        return issue;
    }

    @TenantTransactional
    public Map<String, Object> pushReceipt(String workOrderBillNo, QtyRequest request) {
        return pushReceipt(workOrderBillNo, request,null);
    }

    @TenantTransactional
    public Map<String, Object> pushReceipt(String workOrderBillNo, QtyRequest request, String key) {
        TenantContext.requireTenant();
        BomIntegrity.beginReference(jdbcTemplate);
        jdbcTemplate.lockInventoryState();

        var workOrder = auditedWorkOrder(workOrderBillNo);
        // The parent FOR UPDATE serializes retries before numbering.
        if (key!=null) {
            if (key.isBlank() || key.length()>64) throw bad("下推请求标识无效");
            var existing=jdbcTemplate.queryForList("""
                SELECT id::text AS id,bill_no AS "billNo",status FROM outsourcing_receipt
                WHERE source_work_order_id=?::uuid AND client_request_id=?
                """,workOrder.get("id"),key);
            if (!existing.isEmpty()) return existing.getFirst();
        }
        var billNo = numberingService.nextBillNo("outsourcingReceipt");
        var receipt = jdbcTemplate.queryForMap("""
            INSERT INTO outsourcing_receipt (
                bill_no, source_work_order_id, source_work_order_no,
                supplier_id, supplier_code_snapshot, supplier_name_snapshot, status, client_request_id, bill_date
            )
            VALUES (?, ?::uuid, ?, ?::uuid, ?, ?, ?, ?, ?)
            RETURNING id::text AS id, bill_no AS "billNo", status
            """,
            billNo,
            workOrder.get("id"),
            workOrder.get("billNo"),
            workOrder.get("supplierId"),
            workOrder.get("supplierCode"),
            workOrder.get("supplierName"),
            BillStatus.DRAFT.name(),key,com.bld.erp.shared.application.AccountTimeZone.today()
        );
        var line = workOrderLine(String.valueOf(workOrder.get("id")));
        var remaining = ((BigDecimal) line.get("qty")).subtract((BigDecimal) line.get("receivedQty"));
        var receiptQty = positive(request == null || request.qty()==null ? remaining : request.qty(), "数量");
        if (receiptQty.compareTo(remaining) > 0) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "入库数量不能超过委外加工单未入库数量");
        }
        snapshot(receipt.get("id"), workOrder.get("id"), receiptQty, (String)workOrder.get("supply_mode"), null);
        insertReceiptLikeLine("outsourcing_receipt_line", "receipt_id", String.valueOf(receipt.get("id")), line, receiptQty);
        operationLogService.logCurrent(OperationLogCommand.success(
            "OUTSOURCING", "PUSH_RECEIPT", "outsourcing_receipt",
            UUID.fromString(String.valueOf(receipt.get("id"))), String.valueOf(receipt.get("billNo")), Map.of(),
            OperationLogCommand.state(OperationLogCommand.StateField.STATUS, String.valueOf(receipt.get("status")))
        ));
        return receipt;
    }

    @TenantTransactional
    public Map<String, Object> auditReceipt(String billNo, Long version) {
        TenantContext.requireTenant();
        BomIntegrity.beginReference(jdbcTemplate);
        jdbcTemplate.lockInventoryState();
        var order = lockOrder("outsourcing_receipt", billNo);
        var head = lockBatch("outsourcing_receipt", billNo, version, order, true);
        if ("VENDOR_POOL".equals(head.get("supply_mode")) && !Boolean.TRUE.equals(order.get("legacy_wip_reconciled"))
            && Boolean.TRUE.equals(jdbcTemplate.queryForObject("""
                SELECT EXISTS(SELECT FROM outsourcing_material_issue WHERE source_work_order_id=?::uuid
                    AND status='AUDITED' AND NOT pool_posted)
                """,Boolean.class,order.get("id"))))
            throw new ResponseStatusException(HttpStatus.CONFLICT,"历史发料尚未入池，请先核实期初在制并入池，或改选其他供料方式");
        var receipt = transition("outsourcing_receipt", billNo, BillStatus.DRAFT.name(), BillStatus.AUDITED.name(), "AUDIT_RECEIPT");
        var lines = jdbcTemplate.queryForList("""
            SELECT id::text AS id, warehouse_id,
                   source_work_order_line_id::text AS "sourceLineId",
                   product_code_snapshot AS "productCode",
                   warehouse_code_snapshot AS "warehouseCode",
                   qty
            FROM outsourcing_receipt_line
            WHERE receipt_id = ?::uuid
            ORDER BY line_no
            """, receipt.get("id"));
        if (lines.isEmpty()) throw conflict();
        for (var line : lines) {
            if (!warehouse(line.get("warehouse_id")).equals(line.get("warehouseCode")))
                throw bad("委外仓库编码缺失或已变化，请核对仓库");
            positive((BigDecimal) line.get("qty"), "入库数量");

            int changed = jdbcTemplate.update("""
                UPDATE outsourcing_work_order_line
                SET received_qty = received_qty + ?
                WHERE id = ?::uuid AND work_order_id = ?::uuid AND received_qty + ? <= qty
                """, line.get("qty"), line.get("sourceLineId"), order.get("id"), line.get("qty"));
            if (changed != 1) throw conflict();
        }
        if (!"VENDOR_SUPPLIED".equals(head.get("supply_mode")) && consumptions(head.get("id")).isEmpty())
            snapshot(head.get("id"),order.get("id"),(BigDecimal)lines.getFirst().get("qty"),(String)head.get("supply_mode"),null);
        else if (!"VENDOR_SUPPLIED".equals(head.get("supply_mode")))
            recalculateConsumption(head.get("id"),(BigDecimal)lines.getFirst().get("qty"));
        if ("BACKFLUSH_WAREHOUSE".equals(head.get("supply_mode"))) prelock(head);
        consume(head, false);
        for (var line : lines)
            postInventory(receipt,line,(BigDecimal)line.get("qty"),"OUTSOURCING_RECEIPT","OUTSOURCING_RECEIPT",PostingAction.AUDIT);
        return receipt;
    }

    @TenantTransactional
    public Map<String, Object> reverseReceipt(String billNo, Long version) {
        TenantContext.requireTenant();
        BomIntegrity.beginReference(jdbcTemplate);
        jdbcTemplate.lockInventoryState();
        var order = lockOrder("outsourcing_receipt", billNo);
        var head = lockBatch("outsourcing_receipt", billNo, version, order, false);
        var receiptSource = single("""
            SELECT id::text AS id
            FROM outsourcing_receipt
            WHERE bill_no = ? AND status = 'AUDITED'
            FOR UPDATE
            """, billNo, "委外产品入库单不存在或不能反审核");
        if (activeCount("""
            SELECT COUNT(*)
            FROM outsourcing_return
            WHERE source_receipt_id = ?::uuid
              AND status <> 'VOID'
            """, receiptSource.get("id")) > 0) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "委外产品入库单已有未作废退货单，不能反审核");
        }
        if (activeCount("""
            SELECT COUNT(*)
            FROM outsourcing_scrap
            WHERE source_receipt_id = ?::uuid
              AND status <> 'VOID'
            """, receiptSource.get("id")) > 0) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "委外产品入库单已有未作废报废单，不能反审核");
        }
        var receipt = transition("outsourcing_receipt", billNo, BillStatus.AUDITED.name(), BillStatus.DRAFT.name(), "REVERSE_RECEIPT");
        var lines = jdbcTemplate.queryForList("""
            SELECT id::text AS id,
                   source_work_order_line_id::text AS "sourceLineId",
                   product_code_snapshot AS "productCode",
                   warehouse_code_snapshot AS "warehouseCode",
                   qty
            FROM outsourcing_receipt_line
            WHERE receipt_id = ?::uuid
            ORDER BY line_no
            """, receipt.get("id"));
        if (lines.isEmpty()) throw conflict();
        if (Boolean.TRUE.equals(head.get("consumption_posted")) && "VENDOR_POOL".equals(head.get("supply_mode")))
            lockPool(head,consumptions(head.get("id")));
        if ("BACKFLUSH_WAREHOUSE".equals(head.get("supply_mode"))) prelock(head);
        for (var line : lines) {
            positive((BigDecimal) line.get("qty"), "入库数量");
            postInventory(receipt, line, ((BigDecimal) line.get("qty")).negate(), "OUTSOURCING_RECEIPT_REVERSE", "OUTSOURCING_RECEIPT", PostingAction.REVERSE);
            int changed = jdbcTemplate.update("""
                UPDATE outsourcing_work_order_line
                SET received_qty = received_qty - ?
                WHERE id = ?::uuid AND work_order_id = ?::uuid AND received_qty >= ?
                """, line.get("qty"), line.get("sourceLineId"), order.get("id"), line.get("qty"));
            if (changed != 1) throw conflict();
        }
        if (Boolean.TRUE.equals(head.get("consumption_posted"))) consume(head,true);
        return receipt;
    }

    @TenantTransactional
    public Map<String, Object> pushReturn(String receiptBillNo, QtyRequest request) {
        TenantContext.requireTenant();
        return pushReceiptAdjustment("return", receiptBillNo, request);
    }

    @TenantTransactional
    public Map<String, Object> pushScrap(String receiptBillNo, QtyRequest request) {
        TenantContext.requireTenant();
        return pushReceiptAdjustment("scrap", receiptBillNo, request);
    }

    @TenantTransactional
    public Map<String, Object> auditReturn(String billNo, Long expectedVersion) {
        TenantContext.requireTenant();
        FitmentWriteLock.acquire(jdbcTemplate);
        jdbcTemplate.lockInventoryState();
        return auditReceiptAdjustment("return", billNo, expectedVersion);
    }

    @TenantTransactional
    public Map<String, Object> auditScrap(String billNo, Long expectedVersion) {
        TenantContext.requireTenant();
        FitmentWriteLock.acquire(jdbcTemplate);
        jdbcTemplate.lockInventoryState();
        return auditReceiptAdjustment("scrap", billNo, expectedVersion);
    }

    @TenantTransactional
    public Map<String, Object> reverseReturn(String billNo, Long expectedVersion) {
        TenantContext.requireTenant();
        FitmentWriteLock.acquire(jdbcTemplate);
        jdbcTemplate.lockInventoryState();
        return reverseReceiptAdjustment("return", billNo, expectedVersion);
    }

    @TenantTransactional
    public Map<String, Object> reverseScrap(String billNo, Long expectedVersion) {
        TenantContext.requireTenant();
        FitmentWriteLock.acquire(jdbcTemplate);
        jdbcTemplate.lockInventoryState();
        return reverseReceiptAdjustment("scrap", billNo, expectedVersion);
    }

    @TenantTransactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public List<Map<String, Object>> workOrderSources(String target) {
        TenantContext.requireTenant();
        if (!"issue".equals(target) && !"receipt".equals(target)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "不支持的委外加工来源用途");
        }
        if ("receipt".equals(target)) {
            return DocumentSourceProjection.projectRows("outsourcing-work-order-receipt-source-selector", jdbcTemplate.queryForList("""
                SELECT h.bill_no AS "billNo",
                       h.supplier_code_snapshot AS "supplierCode",
                       h.supplier_name_snapshot AS "supplierName",
                       l.line_no AS "sourceLineNo",
                       l.product_code_snapshot AS "productCode",
                       l.product_name_snapshot AS "productName",
                       l.product_spec_snapshot AS spec,
                       COALESCE(l.product_unit_snapshot, '') AS unit,
                       l.warehouse_code_snapshot AS "warehouseCode",
                       trim_scale(l.qty - l.received_qty)::text AS "remainingQty"
                FROM outsourcing_work_order h
                JOIN outsourcing_work_order_line l ON l.work_order_id = h.id
                WHERE h.status = 'AUDITED' AND h.close_status='OPEN'
                  AND l.qty > l.received_qty
                ORDER BY h.updated_at DESC
                LIMIT 50
                """));
        }
        return DocumentSourceProjection.projectRows("outsourcing-work-order-issue-source-selector", jdbcTemplate.queryForList("""
            SELECT h.bill_no AS "billNo",
                   h.supplier_code_snapshot AS "supplierCode",
                   h.supplier_name_snapshot AS "supplierName",
                   MIN(c.line_no) AS "sourceLineNo",
                   l.product_code_snapshot AS "productCode",
                   l.product_name_snapshot AS "productName",
                   COALESCE(l.product_unit_snapshot, '') AS unit,
                   trim_scale(SUM(greatest(0,c.required_qty - c.issued_qty)))::text AS "remainingQty"
            FROM outsourcing_work_order h
            JOIN outsourcing_work_order_line l ON l.work_order_id = h.id
            JOIN outsourcing_work_order_component c ON c.work_order_id = h.id
            WHERE h.status = 'AUDITED'
              AND h.close_status='OPEN' AND h.supply_mode='VENDOR_POOL'
            GROUP BY h.bill_no, h.supplier_code_snapshot, h.supplier_name_snapshot,
                     l.product_code_snapshot, l.product_name_snapshot, l.product_unit_snapshot, h.updated_at
            ORDER BY h.updated_at DESC
            LIMIT 50
            """));
    }

    @TenantTransactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public List<Map<String, Object>> receiptSources(String target) {
        TenantContext.requireTenant();
        if (!"return".equals(target) && !"scrap".equals(target)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "不支持的委外入库来源用途");
        }
        var purpose = "return".equals(target)
            ? "outsourcing-receipt-return-source-selector" : "outsourcing-receipt-scrap-source-selector";
        return DocumentSourceProjection.projectRows(purpose, jdbcTemplate.queryForList("""
            SELECT h.bill_no AS "billNo",
                   h.source_work_order_no AS "sourceBillNo",
                   h.supplier_code_snapshot AS "supplierCode",
                   h.supplier_name_snapshot AS "supplierName",
                   l.line_no AS "sourceLineNo",
                   l.product_code_snapshot AS "productCode",
                   l.product_name_snapshot AS "productName",
                   l.product_spec_snapshot AS spec,
                   COALESCE(l.product_unit_snapshot, '') AS unit,
                   l.warehouse_code_snapshot AS "warehouseCode",
                   trim_scale(l.qty - l.returned_qty - l.scrapped_qty)::text AS "remainingQty",
                   ? AS target
            FROM outsourcing_receipt h
            JOIN outsourcing_receipt_line l ON l.receipt_id = h.id
            WHERE h.status = 'AUDITED'
              AND l.qty > l.returned_qty + l.scrapped_qty
            ORDER BY h.updated_at DESC
            LIMIT 50
            """, validationService.optionalText(target)));
    }

    private Map<String, Object> pushReceiptAdjustment(String kind, String receiptBillNo, QtyRequest request) {
        var qty = positive(request == null ? null : request.qty(), "数量");
        var receipt = auditedReceipt(receiptBillNo);
        var table = "return".equals(kind) ? "outsourcing_return" : "outsourcing_scrap";
        var lineTable = "return".equals(kind) ? "outsourcing_return_line" : "outsourcing_scrap_line";
        var sequenceType = "return".equals(kind) ? "outsourcingReturn" : "outsourcingScrap";
        var existing = jdbcTemplate.queryForList("""
            SELECT id::text AS id, bill_no AS "billNo", status
            FROM %s
            WHERE source_receipt_id = ?::uuid AND status <> 'VOID'
            ORDER BY created_at DESC
            LIMIT 1
            """.formatted(table), receipt.get("id"));
        if (!existing.isEmpty()) {
            existing.get(0).put("reused", true);
            return existing.get(0);
        }
        var billNo = numberingService.nextBillNo(sequenceType);
        var adjustment = jdbcTemplate.queryForMap("""
            INSERT INTO %s (
                bill_no, source_receipt_id, source_receipt_no,
                supplier_id, supplier_code_snapshot, supplier_name_snapshot, status, bill_date
            )
            VALUES (?, ?::uuid, ?, ?::uuid, ?, ?, ?, ?)
            RETURNING id::text AS id, bill_no AS "billNo", status
            """.formatted(table),
            billNo,
            receipt.get("id"),
            receipt.get("billNo"),
            receipt.get("supplierId"),
            receipt.get("supplierCode"),
            receipt.get("supplierName"),
            BillStatus.DRAFT.name(),com.bld.erp.shared.application.AccountTimeZone.today()
        );
        var line = receiptLine(String.valueOf(receipt.get("id")));
        var remaining = ((BigDecimal) line.get("qty"))
            .subtract((BigDecimal) line.get("returnedQty"))
            .subtract((BigDecimal) line.get("scrappedQty"));
        if (qty.compareTo(remaining) > 0) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "处理数量不能超过委外入库单剩余数量");
        }
        jdbcTemplate.update("""
            INSERT INTO %s (
                %s_id, line_no, source_receipt_line_id, product_id,
                product_code_snapshot, product_name_snapshot, product_spec_snapshot, product_unit_snapshot,
                net_weight_snapshot, gross_weight_snapshot, warehouse_id, warehouse_code_snapshot, qty
            )
            VALUES (?::uuid, 1, ?::uuid, ?::uuid, ?, ?, ?, ?, ?, ?, ?::uuid, ?, ?)
            """.formatted(lineTable, kind),
            adjustment.get("id"),
            line.get("id"),
            line.get("productId"),
            line.get("productCode"),
            line.get("productName"),
            line.get("spec"),
            line.get("unit"),
            line.get("netWeight"),
            line.get("grossWeight"),
            line.get("warehouseId"),
            line.get("warehouseCode"),
            qty
        );
        operationLogService.logCurrent(OperationLogCommand.success(
            "OUTSOURCING", "PUSH_" + kind.toUpperCase(), table,
            UUID.fromString(String.valueOf(adjustment.get("id"))), String.valueOf(adjustment.get("billNo")), Map.of(),
            OperationLogCommand.state(OperationLogCommand.StateField.STATUS, String.valueOf(adjustment.get("status")))
        ));
        return adjustment;
    }

    private Map<String, Object> auditReceiptAdjustment(String kind, String billNo, Long expectedVersion) {
        var table = "return".equals(kind) ? "outsourcing_return" : "outsourcing_scrap";
        var lineTable = "return".equals(kind) ? "outsourcing_return_line" : "outsourcing_scrap_line";
        var fkColumn = "return".equals(kind) ? "return_id" : "scrap_id";
        var sourceColumn = "return".equals(kind) ? "returned" : "scrapped";
        var action = "return".equals(kind) ? "AUDIT_RETURN" : "AUDIT_SCRAP";
        var context = adjustmentContextForSourceLock(table, billNo, BillStatus.DRAFT.name());
        lockAuditedReceiptById(String.valueOf(context.get("sourceReceiptId")));
        var lines = adjustmentLinesForUpdate(lineTable, fkColumn, String.valueOf(context.get("id")), String.valueOf(context.get("sourceReceiptId")));
        var adjustment = transition(table, billNo, BillStatus.DRAFT.name(), BillStatus.AUDITED.name(), action, expectedVersion);
        for (var line : lines) {
            claimReceiptAdjustmentCapacity(
                sourceColumn,
                String.valueOf(line.get("sourceReceiptLineId")),
                String.valueOf(context.get("sourceReceiptId")),
                positive((BigDecimal) line.get("qty"), "处理数量")
            );
        }
        for (var line : lines) {
            var sourceType = "OUTSOURCING_" + kind.toUpperCase();
            postInventory(adjustment, line, ((BigDecimal) line.get("qty")).negate(), sourceType, sourceType, PostingAction.AUDIT);
        }
        return adjustment;
    }

    private Map<String, Object> reverseReceiptAdjustment(String kind, String billNo, Long expectedVersion) {
        var table = "return".equals(kind) ? "outsourcing_return" : "outsourcing_scrap";
        var lineTable = "return".equals(kind) ? "outsourcing_return_line" : "outsourcing_scrap_line";
        var fkColumn = "return".equals(kind) ? "return_id" : "scrap_id";
        var sourceColumn = "return".equals(kind) ? "returned" : "scrapped";
        var action = "return".equals(kind) ? "REVERSE_RETURN" : "REVERSE_SCRAP";
        var context = adjustmentContextForSourceLock(table, billNo, BillStatus.AUDITED.name());
        lockAuditedReceiptById(String.valueOf(context.get("sourceReceiptId")));
        var lines = adjustmentLinesForUpdate(lineTable, fkColumn, String.valueOf(context.get("id")), String.valueOf(context.get("sourceReceiptId")));
        var adjustment = transition(table, billNo, BillStatus.AUDITED.name(), BillStatus.DRAFT.name(), action, expectedVersion);
        for (var line : lines) {
            releaseReceiptAdjustmentCapacity(
                sourceColumn,
                String.valueOf(line.get("sourceReceiptLineId")),
                String.valueOf(context.get("sourceReceiptId")),
                positive((BigDecimal) line.get("qty"), "处理数量")
            );
        }
        for (var line : lines) {
            var sourceType = "OUTSOURCING_" + kind.toUpperCase();
            postInventory(adjustment, line, (BigDecimal) line.get("qty"), sourceType + "_REVERSE", sourceType, PostingAction.REVERSE);
        }
        return adjustment;
    }

    private Map<String, Object> adjustmentContextForSourceLock(String table, String billNo, String status) {
        var rows = jdbcTemplate.queryForList("""
            SELECT adjustment.id::text AS id,
                   adjustment.source_receipt_id::text AS "sourceReceiptId"
            FROM %s adjustment
            WHERE adjustment.bill_no = ?
              AND adjustment.status = ?
            """.formatted(table), validationService.required(billNo, "处置单号"), status);
        if (rows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "单据不存在或状态不允许当前操作");
        }
        return rows.get(0);
    }

    private void lockAuditedReceiptById(String receiptId) {
        lockOrder("outsourcing_receipt", String.valueOf(single(
            "SELECT bill_no FROM outsourcing_receipt WHERE id = ?::uuid", receiptId, "来源入库单不存在").get("bill_no")));
        var rows = jdbcTemplate.queryForList("""
            SELECT id::text AS id
            FROM outsourcing_receipt
            WHERE id = ?::uuid
              AND status = 'AUDITED'
            FOR UPDATE
            """, receiptId);
        if (rows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "来源委外产品入库单不存在或未审核");
        }
    }

    private List<Map<String, Object>> adjustmentLinesForUpdate(
        String lineTable,
        String fkColumn,
        String adjustmentId,
        String receiptId
    ) {
        var lines = jdbcTemplate.queryForList("""
            SELECT adjustment_line.id::text AS id,
                   adjustment_line.source_receipt_line_id::text AS "sourceReceiptLineId",
                   adjustment_line.product_code_snapshot AS "productCode",
                   adjustment_line.warehouse_code_snapshot AS "warehouseCode",
                   adjustment_line.qty
            FROM %s adjustment_line
            JOIN outsourcing_receipt_line source_line
              ON source_line.id = adjustment_line.source_receipt_line_id
             AND source_line.receipt_id = ?::uuid
            WHERE adjustment_line.%s = ?::uuid
            ORDER BY source_line.id
            FOR UPDATE OF source_line
            """.formatted(lineTable, fkColumn), receiptId, adjustmentId);
        var expectedLineCount = jdbcTemplate.queryForObject(
            "SELECT COUNT(*) FROM " + lineTable + " WHERE " + fkColumn + " = ?::uuid",
            Integer.class,
            adjustmentId
        );
        if (lines.isEmpty() || expectedLineCount == null || expectedLineCount != lines.size()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "处置单没有可核验的来源分录");
        }
        return lines;
    }

    private void claimReceiptAdjustmentCapacity(String sourceColumn, String lineId, String receiptId, BigDecimal qty) {
        var rows = jdbcTemplate.queryForList("""
            UPDATE outsourcing_receipt_line
            SET %1$s_qty = %1$s_qty + ?
            WHERE id = ?::uuid
              AND receipt_id = ?::uuid
              AND returned_qty >= 0
              AND scrapped_qty >= 0
              AND returned_qty + scrapped_qty + ? <= qty
            RETURNING id::text AS id
            """.formatted(sourceColumn), qty, lineId, receiptId, qty);
        if (rows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "退货与报废累计数量不能超过已审核收货数量");
        }
    }

    private void releaseReceiptAdjustmentCapacity(String sourceColumn, String lineId, String receiptId, BigDecimal qty) {
        var rows = jdbcTemplate.queryForList("""
            UPDATE outsourcing_receipt_line
            SET %1$s_qty = %1$s_qty - ?
            WHERE id = ?::uuid
              AND receipt_id = ?::uuid
              AND %1$s_qty >= ?
            RETURNING id::text AS id
            """.formatted(sourceColumn), qty, lineId, receiptId, qty);
        if (rows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "处置累计数量与单据不一致，不能反审核");
        }
    }

    private ResponseStatusException conflict() {
        return new ResponseStatusException(HttpStatus.CONFLICT, "单据版本、来源状态或剩余数量已变化，请重新打开单据");
    }

    private void checkVersion(Map<String, Object> row, Long expectedVersion) {
        if (expectedVersion == null || !expectedVersion.equals(row.get("version"))) throw conflict();
    }

    // 所有写入按加工单、入库单、处置单顺序加锁。表名只取自内部常量。
    private Map<String, Object> lockOrder(String table, String billNo) {
        return lockOrder(table,billNo,false);
    }

    private Map<String, Object> lockOrder(String table, String billNo, boolean deleting) {
        boolean root = table.equals("outsourcing_work_order");
        var rows = jdbcTemplate.queryForList("""
            SELECT w.id::text AS id, w.status, w.version,w.legacy_wip_reconciled,w.close_status,w.supply_mode,w.bill_no,w.supplier_id FROM outsourcing_work_order w
            WHERE w.id = (SELECT %s FROM %s WHERE bill_no = ?) FOR UPDATE
            """.formatted(root ? "id" : "source_work_order_id", table), billNo);
        if (rows.isEmpty() && deleting) throw new ResponseStatusException(HttpStatus.NOT_FOUND,"委外加工单不存在");
        if (rows.isEmpty() || (!root && !"AUDITED".equals(rows.get(0).get("status")))) throw conflict();
        return rows.get(0);
    }

    @TenantTransactional
    public Map<String,Object> deleteWorkOrder(String no, Long version) {
        TenantContext.requireTenant();
        var order=lockOrder("outsourcing_work_order",no,true);
        checkVersion(order,version);
        if (!"DRAFT".equals(order.get("status")) || jdbcTemplate.update("""
            DELETE FROM outsourcing_work_order w WHERE id=?::uuid AND status='DRAFT'
              AND NOT EXISTS(SELECT FROM outsourcing_material_issue WHERE source_work_order_id=w.id)
              AND NOT EXISTS(SELECT FROM outsourcing_material_return WHERE source_work_order_id=w.id)
              AND NOT EXISTS(SELECT FROM outsourcing_receipt WHERE source_work_order_id=w.id)
            """,order.get("id"))!=1)
            throw new ResponseStatusException(HttpStatus.CONFLICT,"仅可删除无下游引用的委外加工单草稿");
        operationLogService.logCurrent(OperationLogCommand.success("OUTSOURCING","DELETE","outsourcing_work_order",
            UUID.fromString(order.get("id").toString()),no,OperationLogCommand.state(OperationLogCommand.StateField.STATUS,"DRAFT"),Map.of()));
        return Map.of("billNo",no,"deleted",true);
    }

    @TenantTransactional
    public Map<String, Object> voidDraft(String kind, String billNo, Long expectedVersion) {
        TenantContext.requireTenant();
        var table = switch (kind) {
            case "work-orders" -> "outsourcing_work_order";
            case "issues" -> "outsourcing_material_issue";
            case "receipts" -> "outsourcing_receipt";
            case "returns" -> "outsourcing_return";
            case "scraps" -> "outsourcing_scrap";
            default -> throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        };
        Map<String, Object> order = null;
        if (kind.equals("returns") || kind.equals("scraps")) {
            var source = adjustmentContextForSourceLock(table, billNo, "DRAFT");
            lockAuditedReceiptById(String.valueOf(source.get("sourceReceiptId")));
        } else {
            order = lockOrder(table, billNo);
        }
        var rows = jdbcTemplate.queryForList("SELECT id::text AS id, version FROM " + table
            + " WHERE bill_no = ? AND status = 'DRAFT' FOR UPDATE", billNo);
        if (rows.isEmpty()) throw conflict();
        checkVersion(rows.get(0), expectedVersion);
        if (kind.equals("work-orders")) {
            if (activeCount("SELECT count(*) FROM outsourcing_receipt WHERE source_work_order_id = ?::uuid AND status <> 'VOID'", order.get("id")) > 0
                || activeCount("SELECT count(*) FROM outsourcing_material_issue WHERE source_work_order_id = ?::uuid AND status <> 'VOID'", order.get("id")) > 0) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "存在未作废的下游单据");
            }
        } else if (kind.equals("receipts") && activeCount("""
            SELECT count(*) FROM (
                SELECT source_receipt_id FROM outsourcing_return WHERE status <> 'VOID'
                UNION ALL SELECT source_receipt_id FROM outsourcing_scrap WHERE status <> 'VOID'
            ) a WHERE source_receipt_id = ?::uuid
            """, rows.get(0).get("id")) > 0) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "存在未作废的退货或报废单");
        }
        return transition(table, billNo, "DRAFT", "VOID", "VOID_DRAFT");
    }

    private Map<String, Object> transition(String table, String billNo, String from, String to, String action) {
        return transition(table, billNo, from, to, action, null);
    }

    private Map<String, Object> transition(String table, String billNo, String from, String to, String action, Long version) {
        boolean adjustment = table.equals("outsourcing_return") || table.equals("outsourcing_scrap");
        if (adjustment && !action.equals("VOID_DRAFT") && version == null) throw conflict();
        var rows = jdbcTemplate.queryForList("""
            UPDATE %s
            SET status = ?, updated_at = now(), version = version + 1
            WHERE bill_no = ? AND status = ? AND version = COALESCE(?::bigint, version)
            RETURNING id::text AS id, bill_no AS "billNo", bill_date AS "billDate", status, version
            """.formatted(table), to, billNo, from, version);
        if (rows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "单据不存在或状态不允许当前操作");
        }
        operationLogService.logCurrent(OperationLogCommand.success(
            "OUTSOURCING", action, table,
            UUID.fromString(String.valueOf(rows.get(0).get("id"))), String.valueOf(rows.get(0).get("billNo")),
            OperationLogCommand.state(OperationLogCommand.StateField.STATUS, from),
            OperationLogCommand.state(OperationLogCommand.StateField.STATUS, String.valueOf(rows.get(0).get("status")))
        ));
        return rows.get(0);
    }

    private void insertWorkOrderLine(String workOrderId, Map<String, Object> bom, BigDecimal qty, LocalDate planDeliveryDate) {
        var warehouseId = validationService.optionalText(String.valueOf(bom.get("defaultWarehouseId")));
        var warehouseCode = validationService.optionalText(String.valueOf(bom.get("defaultWarehouseCode")));
        if (warehouseId == null || "null".equals(warehouseId) || warehouseCode == null || "null".equals(warehouseCode)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "母件缺少默认仓库，无法生成委外入库仓库");
        }
        warehouse(warehouseId);
        jdbcTemplate.update("""
            INSERT INTO outsourcing_work_order_line (
                work_order_id, line_no, product_id, product_code_snapshot, product_name_snapshot,
                product_spec_snapshot, product_unit_snapshot, net_weight_snapshot, gross_weight_snapshot,
                bom_id, bom_code_snapshot, bom_version_no, warehouse_id, warehouse_code_snapshot, qty, plan_delivery_date
            )
            VALUES (?::uuid, 1, ?::uuid, ?, ?, ?, ?, ?, ?, ?::uuid, ?, ?, ?::uuid, ?, ?, ?)
            """,
            workOrderId,
            bom.get("productId"),
            bom.get("productCode"),
            bom.get("productName"),
            bom.get("spec"),
            bom.get("unit"),
            bom.get("netWeight"),
            bom.get("grossWeight"),
            bom.get("id"),
            bom.get("bomCode"),
            bom.get("bomVersionNo"),
            warehouseId,
            warehouseCode,
            qty,
            planDeliveryDate
        );
    }

    private List<Map<String,Object>> expand(Map<String,Object> bom, BigDecimal qty) {
        var components = jdbcTemplate.queryForList("""
            SELECT material.enabled AND material.audit_status = 'AUDITED' AS valid, line.id::text AS "bomLineId",
                   line.line_no AS "lineNo",
                   material.id::text AS "productId",
                   material.code AS "productCode",
                   material.name AS "productName",
                   COALESCE(material.spec, '') AS spec,
                   COALESCE(material.unit, '') AS unit,
                   material.net_weight AS "netWeight",
                   material.gross_weight AS "grossWeight",
                   COALESCE(line.issue_warehouse_id::text, material.default_warehouse_id::text) AS "warehouseId",
                   COALESCE(line.issue_warehouse_code, material.default_warehouse_code) AS "warehouseCode",
                   COALESCE(line.unit_qty, line.qty) AS "unitQty",
                   (COALESCE(line.unit_qty, line.qty) * ?)
                       + COALESCE(line.fixed_loss_qty, 0)
                       + ((COALESCE(line.unit_qty, line.qty) * ?) * COALESCE(line.loss_rate, 0) / 100) AS "requiredQty"
            FROM prod_bom_line line
            JOIN md_product material ON material.id = line.material_id
            WHERE line.bom_id = ?::uuid
            ORDER BY line.line_no
            FOR SHARE OF material
            """, qty, qty, bom.get("id"));
        if (components.stream().anyMatch(row -> !Boolean.TRUE.equals(row.get("valid"))))
            throw new ResponseStatusException(HttpStatus.CONFLICT, "BOM 子件已禁用或未审核，请核对后重试");
        if (components.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "BOM 子件为空，无法生成委外发料需求");
        }
        if (components.stream().anyMatch(row -> row.get("warehouseId") == null || row.get("warehouseCode") == null)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "BOM 子件缺少默认发料仓库");
        }
        var ids = components.stream().map(c -> c.get("warehouseId").toString()).distinct().toArray(String[]::new);
        requireWarehouses(ids);
        return components;
    }

    private void requireWarehouses(String[] ids) {
        if (ids.length == 0 || jdbcTemplate.queryForList("""
            SELECT id FROM md_warehouse WHERE id=ANY(?::uuid[]) AND enabled AND audit_status='AUDITED'
            ORDER BY id FOR SHARE
            """,(Object)ids).size() != ids.length) throw bad("委外仓库缺失、停用或未审核");
    }

    private void insertWorkOrderComponents(String workOrderId, Map<String,Object> bom, BigDecimal qty) {
        for (var component : expand(bom, qty)) {
            jdbcTemplate.update("""
                INSERT INTO outsourcing_work_order_component (
                    work_order_id, line_no, source_bom_line_id, product_id,
                    product_code_snapshot, product_name_snapshot, product_spec_snapshot, product_unit_snapshot,
                    net_weight_snapshot, gross_weight_snapshot, warehouse_id, warehouse_code_snapshot, unit_qty, required_qty
                )
                VALUES (?::uuid, ?, ?::uuid, ?::uuid, ?, ?, ?, ?, ?, ?, ?::uuid, ?, ?, ?)
                """,
                workOrderId,
                component.get("lineNo"),
                component.get("bomLineId"),
                component.get("productId"),
                component.get("productCode"),
                component.get("productName"),
                component.get("spec"),
                component.get("unit"),
                component.get("netWeight"),
                component.get("grossWeight"),
                component.get("warehouseId"),
                component.get("warehouseCode"),
                component.get("unitQty"),
                component.get("requiredQty")
            );
        }
    }

    private Map<String, Object> detailForWorkOrder(String workOrderId) {
        var row = jdbcTemplate.queryForMap("""
            SELECT h.id::text AS id, h.bill_no AS "billNo", h.status, h.version, h.closed_at AS "closedAt", h.closed_by AS "closedBy", h.supply_mode AS "supplyMode", h.close_status AS "closeStatus", h.close_reason AS "closeReason",
                   COALESCE(h.source_bill_no, '') AS "sourceBillNo",
                   COALESCE(h.source_completion_id::text, '') AS "sourceCompletionId",
                   h.supplier_code_snapshot AS "supplierCode",
                   h.supplier_name_snapshot AS "supplierName",
                   to_char(h.bill_date, 'YYYY-MM-DD') AS "billDate",
                   COALESCE(h.remark, '') AS remark
            FROM outsourcing_work_order h
            WHERE h.id = ?::uuid
            """, workOrderId);
        com.bld.erp.shared.application.DocumentHeader.enrich(jdbcTemplate,"outsourcing_work_order",row);
        row.put("lines", jdbcTemplate.queryForList("""
            SELECT line_no AS "lineNo",
                   product_code_snapshot AS "productCode",
                   product_name_snapshot AS "productName",
                   product_spec_snapshot AS spec,
                   product_unit_snapshot AS unit,
                   warehouse_code_snapshot AS "warehouseCode",
                   bom_code_snapshot AS "bomCode",
                   bom_version_no AS "bomVersion",
                   trim_scale(qty)::text AS qty,
                   COALESCE((SELECT string_agg(c.product_code_snapshot||' '||trim_scale(c.issued_qty)||'/'||trim_scale(c.required_qty)
                       ||coalesce(c.product_unit_snapshot,''),'、' ORDER BY c.line_no)
                       FROM outsourcing_work_order_component c WHERE c.work_order_id=outsourcing_work_order_line.work_order_id), '无需发料') AS "issuedQty",
                   trim_scale(received_qty)::text AS "receivedQty",
                   trim_scale(qty - received_qty)::text AS "remainingQty",
                   COALESCE(to_char(plan_delivery_date, 'YYYY-MM-DD'), '') AS "planDeliveryDate"
            FROM outsourcing_work_order_line
            WHERE work_order_id = ?::uuid
            ORDER BY line_no
            """, workOrderId));
        row.put("components", jdbcTemplate.queryForList("""
            SELECT line_no AS "lineNo",
                   product_code_snapshot AS "productCode",
                   product_name_snapshot AS "productName",
                   product_spec_snapshot AS spec,
                   product_unit_snapshot AS unit,
                   warehouse_code_snapshot AS "warehouseCode",
                   trim_scale(unit_qty)::text AS "unitQty",
                   trim_scale(required_qty)::text AS qty,
                   trim_scale(issued_qty)::text AS "issuedQty"
            FROM outsourcing_work_order_component
            WHERE work_order_id = ?::uuid
            ORDER BY line_no
            """, workOrderId));
        return row;
    }

    private static String sourceFilter(String raw) {
        SearchTerms.rejectNul(raw);
        if (raw == null) return "";
        if (raw.length() > 200) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "筛选条件限 200 个字符");
        return raw.replace("\u200B", "").replace("\uFEFF", "")
            .replaceAll("^[\\p{javaWhitespace}\\p{Z}]+|[\\p{javaWhitespace}\\p{Z}]+$", "");
    }

    // 委外只能关联产品入库单。任务和销售号仅供查找，不能代替入库号参与数量校验。
    @TenantTransactional(readOnly = true)
    public List<Map<String, Object>> completionSources(String q, String productCode) {
        TenantContext.requireTenant();
        String keyword = sourceFilter(q);
        String code = sourceFilter(productCode);
        boolean tasks = permissions.hasPermission("production.task.read");
        boolean sales = tasks && permissions.hasPermission("sales.order.read");
        return jdbcTemplate.queryForList("""
            WITH candidates AS (
                SELECT c.bill_no, c.created_at,
                       CASE WHEN ? THEN h.bill_no END AS task_no,
                       CASE WHEN ? THEN pl.source_sales_order_no END AS sale_no,
                       l.product_code_snapshot AS product_code, l.product_name_snapshot AS product_name
                FROM production_completion c
                JOIN production_completion_line l ON l.completion_id=c.id
                JOIN production_task t ON t.id=c.task_id
                LEFT JOIN production_task_parent_line parent ON parent.id=t.id
                LEFT JOIN production_task h ON h.id=parent.task_id
                LEFT JOIN production_plan_line pl ON pl.id=t.plan_line_id AND pl.plan_id=t.plan_id
                WHERE c.status='AUDITED' AND c.red_source_bill_id IS NULL
                  AND l.qty > 0 AND c.close_status = 'OPEN' AND c.frozen_status = 'NORMAL'
                  AND NOT EXISTS (SELECT FROM production_completion red WHERE red.red_source_bill_id=c.id AND red.status<>'VOID')
                  AND (?='' OR l.product_code_snapshot=?)
            )
            SELECT DISTINCT bill_no AS code, task_no AS "taskNo", sale_no AS "saleNo",
                   product_code AS "productCode", product_name AS "productName", created_at AS "createdAt"
            FROM candidates
            WHERE strpos(lower(concat_ws(' ',bill_no,task_no,sale_no,product_code,product_name)),lower(?))>0
            ORDER BY "createdAt" DESC, code, "productCode" LIMIT 50
            """, tasks, sales, code, code, keyword);
    }

    private SourceCompletion sourceCompletion(String sourceCompletionId, String sourceBillNo,
                                              String productId, BigDecimal qty, String billNo) {
        var idText = validationService.optionalText(sourceCompletionId);
        var billNoText = validationService.optionalText(sourceBillNo);
        if (idText == null && billNoText == null) {
            return null;
        }
        var rows = jdbcTemplate.queryForList("""
            SELECT id::text AS id, bill_no AS "billNo" FROM production_completion
            WHERE status = 'AUDITED' AND (?::text IS NULL OR id::text = ?)
              AND (?::text IS NULL OR bill_no = ?) FOR UPDATE
            """, idText, idText, billNoText, billNoText);
        if (rows.size() != 1) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "来源产品入库单不存在或不可下推委外加工");
        }
        var row = rows.get(0);
        if (Boolean.TRUE.equals(jdbcTemplate.queryForObject("""
            SELECT EXISTS(SELECT FROM production_completion WHERE red_source_bill_id=?::uuid AND status<>'VOID')
            """, Boolean.class, row.get("id")))) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "来源完工单已有未作废红单");
        }
        var available = jdbcTemplate.queryForObject("""
            SELECT COALESCE((SELECT SUM(qty) FROM production_completion_line
                WHERE completion_id = ?::uuid AND product_id = ?::uuid), 0)
              - COALESCE((SELECT SUM(l.qty) FROM outsourcing_work_order h
                JOIN outsourcing_work_order_line l ON l.work_order_id = h.id
                WHERE h.source_completion_id = ?::uuid AND h.status <> 'VOID'
                  AND h.bill_no <> ? AND l.product_id = ?::uuid), 0)
            """, BigDecimal.class, row.get("id"), productId, row.get("id"), billNo, productId);
        if (available == null || available.compareTo(qty) < 0) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "来源产品不匹配或可委外数量不足");
        }
        return new SourceCompletion(String.valueOf(row.get("id")), String.valueOf(row.get("billNo")));
    }

    private Map<String, Object> detailForLineDocument(
        String table,
        String lineTable,
        String fkColumn,
        String sourceBillColumn,
        String billNo,
        String missingMessage
    ) {
        var row = single("""
            SELECT id::text AS id,
                   bill_no AS "billNo",
                   %s AS "sourceBillNo",
                   supplier_code_snapshot AS "supplierCode",
                   supplier_name_snapshot AS "supplierName",
                   to_char(bill_date, 'YYYY-MM-DD') AS "billDate",
                   status, version
            FROM %s
            WHERE bill_no = ?
            """.formatted(sourceBillColumn, table), billNo, missingMessage);
        com.bld.erp.shared.application.DocumentHeader.enrich(jdbcTemplate,table,row);
        row.put("lines", jdbcTemplate.queryForList("""
            SELECT line_no AS "lineNo",
                   product_code_snapshot AS "productCode",
                   product_name_snapshot AS "productName",
                   product_spec_snapshot AS spec,
                   product_unit_snapshot AS unit,
                   warehouse_code_snapshot AS "warehouseCode",
                   warehouse_id AS "warehouseId", %s AS "remainingQty",
                   trim_scale(qty)::text AS qty
            FROM %s
            WHERE %s = ?::uuid
            ORDER BY line_no
            """.formatted(table.equals("outsourcing_receipt") ? "qty - returned_qty - scrapped_qty" : "qty",
                lineTable, fkColumn), row.get("id")));
        if (table.equals("outsourcing_receipt")) {
            row.putAll(jdbcTemplate.queryForMap("SELECT supply_mode AS \"supplyMode\",remark FROM outsourcing_receipt WHERE bill_no=?",billNo));
            var usage=consumptions(row.get("id"));
            usage.forEach(item->item.remove("qty")); // BigDecimal alias is internal to posting.
            row.put("consumptions",usage);
        } else if (table.equals("outsourcing_material_issue")) {
            row.putAll(jdbcTemplate.queryForMap("""
                SELECT h.remark, bool_or(c.issued_qty + CASE WHEN h.status='DRAFT' THEN l.qty ELSE 0 END > c.required_qty) AS "overIssued"
                FROM outsourcing_material_issue h JOIN outsourcing_material_issue_line l ON l.issue_id=h.id
                LEFT JOIN outsourcing_work_order_component c ON c.id=l.source_component_id WHERE h.bill_no=? GROUP BY h.id
                """,billNo));
        }
        return row;
    }

    private Map<String, Object> auditedWorkOrder(String billNo) {
        return single("""
            SELECT id::text AS id, bill_no AS "billNo", supply_mode,
                   supplier_id::text AS "supplierId",
                   supplier_code_snapshot AS "supplierCode",
                   supplier_name_snapshot AS "supplierName"
            FROM outsourcing_work_order
            WHERE bill_no = ? AND status = 'AUDITED' AND close_status='OPEN' FOR UPDATE
            """, billNo, "委外加工单不存在、未审核或已结案");
    }

    private Map<String, Object> auditedReceipt(String billNo) {
        lockOrder("outsourcing_receipt", billNo);
        return single("""
            SELECT id::text AS id, bill_no AS "billNo", supply_mode,
                   supplier_id::text AS "supplierId",
                   supplier_code_snapshot AS "supplierCode",
                   supplier_name_snapshot AS "supplierName"
            FROM outsourcing_receipt
            WHERE bill_no = ? AND status = 'AUDITED'
            FOR UPDATE
            """, billNo, "委外产品入库单不存在或未审核");
    }

    private Map<String, Object> workOrderLine(String workOrderId) {
        return single("""
            SELECT id::text AS id,
                   product_id::text AS "productId",
                   product_code_snapshot AS "productCode",
                   product_name_snapshot AS "productName",
                   product_spec_snapshot AS spec,
                   product_unit_snapshot AS unit,
                   net_weight_snapshot AS "netWeight",
                   gross_weight_snapshot AS "grossWeight",
                   warehouse_id::text AS "warehouseId",
                   warehouse_code_snapshot AS "warehouseCode",
                   qty,
                   received_qty AS "receivedQty"
            FROM outsourcing_work_order_line
            WHERE work_order_id = ?::uuid
            ORDER BY line_no
            LIMIT 1
            """, workOrderId, "委外加工单分录不存在");
    }

    private Map<String, Object> receiptLine(String receiptId) {
        return single("""
            SELECT id::text AS id,
                   product_id::text AS "productId",
                   product_code_snapshot AS "productCode",
                   product_name_snapshot AS "productName",
                   product_spec_snapshot AS spec,
                   product_unit_snapshot AS unit,
                   net_weight_snapshot AS "netWeight",
                   gross_weight_snapshot AS "grossWeight",
                   warehouse_id::text AS "warehouseId",
                   warehouse_code_snapshot AS "warehouseCode",
                   qty,
                   returned_qty AS "returnedQty",
                   scrapped_qty AS "scrappedQty"
            FROM outsourcing_receipt_line
            WHERE receipt_id = ?::uuid
            ORDER BY line_no
            LIMIT 1
            FOR UPDATE
            """, receiptId, "委外产品入库单分录不存在");
    }

    private void insertReceiptLikeLine(String table, String fkColumn, String headerId, Map<String, Object> line, BigDecimal qty) {
        jdbcTemplate.update("""
            INSERT INTO %s (
                %s, line_no, source_work_order_line_id, product_id,
                product_code_snapshot, product_name_snapshot, product_spec_snapshot, product_unit_snapshot,
                net_weight_snapshot, gross_weight_snapshot, warehouse_id, warehouse_code_snapshot, qty
            )
            VALUES (?::uuid, 1, ?::uuid, ?::uuid, ?, ?, ?, ?, ?, ?, ?::uuid, ?, ?)
            """.formatted(table, fkColumn),
            headerId,
            line.get("id"),
            line.get("productId"),
            line.get("productCode"),
            line.get("productName"),
            line.get("spec"),
            line.get("unit"),
            line.get("netWeight"),
            line.get("grossWeight"),
            line.get("warehouseId"),
            line.get("warehouseCode"),
            qty
        );
    }

    // Only a new commitment needs this flag. Downstream documents use the audited snapshot.
    private void requireSubcontractParent(Map<String, Object> line) {
        products.resolveForReference(line.get("productId").toString(), null, "委外母件", Capability.SUBCONTRACT);
    }

    private Map<String, Object> product(String productCode, boolean supplied) {
        var sql = """
            SELECT %s p.id::text AS "productId", p.code AS "productCode", p.name AS "productName",
                   COALESCE(p.spec, '') AS spec, COALESCE(p.unit, '') AS unit,
                   p.net_weight AS "netWeight", p.gross_weight AS "grossWeight",
                   p.default_warehouse_id::text AS "defaultWarehouseId", p.default_warehouse_code AS "defaultWarehouseCode"
            FROM md_product p %s
            WHERE p.code=? AND p.enabled AND p.audit_status='AUDITED' FOR SHARE
            """.formatted(supplied?"":"b.id::text AS id,b.code AS \"bomCode\",b.version_no AS \"bomVersionNo\",",
                supplied?"":"JOIN prod_bom b ON b.product_id=p.id AND b.enabled AND b.is_current AND b.audit_status='AUDITED'");
        var rows = jdbcTemplate.queryForList(sql, validationService.required(productCode, "母件物料编码"));
        if (rows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, supplied?"母件不存在、未启用或未审核":"母件没有当前可用 BOM");
        }
        return rows.get(0);
    }

    private Supplier supplier(String supplierCode) {
        var supplierId = lookupService.lookupEnabledIdForReference("md_supplier", supplierCode, "供应商");
        var row = jdbcTemplate.queryForMap("SELECT code, name FROM md_supplier WHERE id = ?::uuid", supplierId);
        return new Supplier(supplierId, String.valueOf(row.get("code")), String.valueOf(row.get("name")));
    }

    private Map<String, Object> single(String sql, Object arg, String message) {
        var rows = jdbcTemplate.queryForList(sql, arg);
        if (rows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, message);
        }
        return rows.get(0);
    }

    private long activeCount(String sql, Object... args) {
        var count = jdbcTemplate.queryForObject(sql, Long.class, args);
        return count == null ? 0 : count;
    }

    private LocalDate parseOptionalDate(String value) {
        var text = validationService.optionalText(value);
        return text == null ? null : LocalDate.parse(text);
    }

    private BigDecimal positive(BigDecimal value, String label) {
        if (value == null || value.signum() <= 0 || (long)value.precision()-value.scale()>14 || value.stripTrailingZeros().scale() > 4) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, label + "必须大于 0 且整数最多十四位、小数最多四位");
        }
        return value;
    }

    private void postInventory(
        Map<String, Object> header,
        Map<String, Object> line,
        BigDecimal qty,
        String txnType,
        String sourceBillType,
        PostingAction postingAction
    ) {
        postingPipeline.post(PostingContext.inventory(InventoryPostingCommand.document(
            String.valueOf(line.get("productCode")),
            String.valueOf(line.get("warehouseCode")),
            qty,
            txnType,
            sourceBillType,
            header.get("id"),
            line.get("id"),
            String.valueOf(header.get("billNo")),
            header.get("billDate"),
            postingAction
        )));
    }

    private record Supplier(String id, String code, String name) {
    }

    private record SourceCompletion(String id, String billNo) {
    }

    public record WorkOrderRequest(
        String billNo,
        String supplierCode,
        String productCode,
        BigDecimal qty,
        String planDeliveryDate,
        String remark,
        String sourceBillNo,
        String sourceCompletionId,
        Long expectedVersion, String supplyMode, LocalDate billDate
    ) {
        public WorkOrderRequest(String no, String supplier, String product, BigDecimal qty, String date,
                                String remark, String source, String completion, Long version, String mode) {
            this(no,supplier,product,qty,date,remark,source,completion,version,mode,null);
        }
        public WorkOrderRequest(String no, String supplier, String product, BigDecimal qty, String date,
                                String remark, String source, String completion, Long version) {
            this(no,supplier,product,qty,date,remark,source,completion,version,null);
        }
    }

    public record QtyRequest(BigDecimal qty) {
    }

    public record Batch(Long expectedVersion, LocalDate billDate, String remark, String supplyMode,
                        UUID warehouseId, BigDecimal qty, List<Item> lines, List<Item> consumptions) {}
    public static class ItemQuantity extends com.fasterxml.jackson.databind.JsonDeserializer<BigDecimal> {
        @Override
        public BigDecimal deserialize(com.fasterxml.jackson.core.JsonParser parser,
                                      com.fasterxml.jackson.databind.DeserializationContext context) throws java.io.IOException {
            var text=parser.getText();
            if (!text.matches("[0-9]{1,14}([.][0-9]{1,4})?"))
                return context.reportInputMismatch(BigDecimal.class,"数量整数最多十四位、小数最多四位");
            return new BigDecimal(text);
        }
    }

    public record Item(int lineNo, UUID warehouseId,
                       @com.fasterxml.jackson.databind.annotation.JsonDeserialize(using=ItemQuantity.class) BigDecimal qty, BigDecimal actualQty, UUID materialId,
                       String productCode, String remark, String reason) {}

    private ResponseStatusException bad(String message) {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST,message);
    }

    private String mode(String value) {
        if (value == null) return "VENDOR_POOL";
        if (!List.of("VENDOR_POOL","BACKFLUSH_WAREHOUSE","VENDOR_SUPPLIED").contains(value)) throw bad("请选择供料方式");
        return value;
    }

    private void requirePool(Map<String,Object> order) {
        if (!"VENDOR_POOL".equals(order.get("supply_mode"))) throw bad("仅核销外协已发毛坯的加工单允许发料");
    }

    @TenantTransactional
    public Map<String,Object> close(String no, Long version, boolean close, String reason) {
        TenantContext.requireTenant();
        var order = lockOrder("outsourcing_work_order",no);
        checkVersion(order,version);
        if (!"AUDITED".equals(order.get("status")) || close != "OPEN".equals(order.get("close_status"))) throw conflict();
        jdbcTemplate.update("""
            UPDATE outsourcing_work_order SET close_status=?,closed_at=CASE WHEN ? THEN now() END,
            closed_by=?,close_reason=?,updated_at=now(),version=version+1 WHERE bill_no=?
            """,close?"CLOSED":"OPEN",close,close?session.currentUsername():null,close?reason:null,no);
        operationLogService.logCurrent(OperationLogCommand.success("OUTSOURCING",close?"CLOSE":"REOPEN",
            "outsourcing_work_order",UUID.fromString(order.get("id").toString()),no,Map.of(),Map.of()));
        return workOrderDetail(no);
    }

    @TenantTransactional
    public Map<String,Object> quick(String no, Long version) {
        TenantContext.requireTenant();
        auditLockedWorkOrder(no,version,true);
        var issue = pushIssue(no).get("billNo").toString();
        auditIssue(issue,0L);
        var result = workOrderDetail(no);
        result.put("issueBillNo",issue);
        return result;
    }

    private Map<String,Object> lockBatch(String table, String no, Long version, Map<String,Object> order, boolean forward) {
        var head = single("SELECT * FROM "+table+" WHERE bill_no=? FOR UPDATE",no,"单据不存在");
        checkVersion(head,version);
        if (!order.get("supplier_id").equals(head.get("supplier_id"))) throw conflict();
        if (!"OPEN".equals(order.get("close_status"))) {
            if (forward) throw bad("加工单已结案，请先反结案");
            throw new ResponseStatusException(HttpStatus.CONFLICT,"所属委外加工单已结案，请先反结案后再反审核");
        }
        return head;
    }

    private String warehouse(Object id) {
        return single("SELECT code FROM md_warehouse WHERE id=?::uuid AND enabled AND audit_status='AUDITED' FOR SHARE",
            id,"请选择启用且已审核的仓库").get("code").toString();
    }

    @TenantTransactional
    public Map<String,Object> saveBatch(String no, Batch b, boolean issue) {
        TenantContext.requireTenant();
        BomIntegrity.beginReference(jdbcTemplate);
        jdbcTemplate.lockInventoryState();
        String table = issue?"outsourcing_material_issue":"outsourcing_receipt";
        var order = lockOrder(table,no);
        var h = lockBatch(table,no,b==null?null:b.expectedVersion(),order,true);
        if (!"DRAFT".equals(h.get("status"))) throw conflict();
        dateGuard.check(table,no,b.billDate());
        jdbcTemplate.update("UPDATE "+table+" SET bill_date=coalesce(?,bill_date), remark=?,version=version+1,updated_at=now() WHERE bill_no=?",
            b.billDate(),b.remark(),no);
        var id = h.get("id");
        operationLogService.logCurrent(OperationLogCommand.success("OUTSOURCING","SAVE_DRAFT",table,
            (UUID)id,no,Map.of(),OperationLogCommand.state(OperationLogCommand.StateField.STATUS,"DRAFT")));
        if (issue) {
            requirePool(order);
            if (b.lines()==null || b.lines().isEmpty()) throw bad("至少保留一行发料");
            var seen = new java.util.HashSet<Integer>();
            for (var l:b.lines()) {
                if (l == null || !seen.add(l.lineNo()) || jdbcTemplate.update("""
                    UPDATE outsourcing_material_issue_line SET qty=?,warehouse_id=?,warehouse_code_snapshot=?
                    WHERE issue_id=? AND line_no=? AND (?::uuid IS NULL OR product_id=?)
                    AND (?::text IS NULL OR product_code_snapshot=?)
                    AND source_component_id IN (SELECT id FROM outsourcing_work_order_component WHERE work_order_id=?::uuid)
                    """,positive(l.qty(),"实发量"),l.warehouseId(),warehouse(l.warehouseId()),id,l.lineNo(),
                    l.materialId(),l.materialId(),l.productCode(),l.productCode(),order.get("id"))!=1) throw bad("只能选择加工单原有子件");
            }
            for (int n:jdbcTemplate.queryForList("SELECT line_no FROM outsourcing_material_issue_line WHERE issue_id=?",Integer.class,id))
                if (!seen.contains(n)) jdbcTemplate.update("DELETE FROM outsourcing_material_issue_line WHERE issue_id=? AND line_no=?",id,n);
            return issueDetail(no);
        }
        var line = workOrderLine(order.get("id").toString());
        if (positive(b.qty(),"入库量").add((BigDecimal)line.get("receivedQty")).compareTo((BigDecimal)line.get("qty"))>0)
            throw bad("入库数量超过未入余量");
        jdbcTemplate.update("UPDATE outsourcing_receipt_line SET warehouse_id=?,warehouse_code_snapshot=?,qty=? WHERE receipt_id=?",
            b.warehouseId(),warehouse(b.warehouseId()),b.qty(),id);
        snapshot(id,order.get("id"),b.qty(),mode(b.supplyMode()==null?(String)h.get("supply_mode"):b.supplyMode()),b.consumptions());
        return receiptDetail(no);
    }

    // Save and audit use the same snapshot group. Each prior line contributes
    // both its batch quantity and its theoretical usage, even when usage is zero.
    private void recalculateConsumption(Object receipt,BigDecimal batch) {
        jdbcTemplate.update("""
            WITH basis AS (
                SELECT c.id,coalesce(c.required_snapshot,m.required_qty) AS required,
                       l.qty AS plan,?::numeric + prior.received AS cumulative,prior.used
                FROM outsourcing_receipt_consumption c
                JOIN outsourcing_receipt r ON r.id=c.receipt_id
                JOIN outsourcing_work_order_line l ON l.work_order_id=r.source_work_order_id
                LEFT JOIN outsourcing_work_order_component m ON m.id=c.source_component_id
                CROSS JOIN LATERAL (
                    SELECT coalesce(sum(rl.qty),0) AS received,coalesce(sum(old.theoretical_qty),0) AS used
                    FROM outsourcing_receipt h
                    JOIN outsourcing_receipt_line rl ON rl.receipt_id=h.id
                    JOIN outsourcing_receipt_consumption old ON old.receipt_id=h.id
                    WHERE h.source_work_order_id=r.source_work_order_id AND h.id<>r.id
                      AND h.status='AUDITED' AND h.supply_mode<>'VENDOR_SUPPLIED'
                      AND old.material_id=c.material_id AND old.line_no=c.line_no
                      AND (old.source_component_id=c.source_component_id OR
                           (c.source_component_id IS NULL AND old.source_component_id IS NULL
                            AND h.source_bom_id=r.source_bom_id AND old.required_snapshot=c.required_snapshot))
                ) prior
                WHERE c.receipt_id=?::uuid
            ), targets AS (
                SELECT id,greatest(0,CASE WHEN cumulative=plan THEN required
                    -- Positive quantities: exact HALF_UP in ten-thousandths without double rounding.
                    ELSE div(required*cumulative*20000+plan,2*plan)*0.0001 END-used) AS delta
                FROM basis WHERE required IS NOT NULL
            )
            UPDATE outsourcing_receipt_consumption c SET theoretical_qty=t.delta,
                actual_qty=CASE WHEN c.manual_actual THEN c.actual_qty ELSE t.delta END
            FROM targets t WHERE c.id=t.id
            """,batch,receipt);
    }

    // A reversed draft can change line count, material and order. Keep the original
    // UUID -> line number for posted rows before replacing the editable details.
    private void preservePostedLines(boolean receipt,Object id) {
        var head=receipt?"outsourcing_receipt":"outsourcing_material_return";
        var lines=receipt?"outsourcing_receipt_consumption":"outsourcing_material_return_line";
        var fk=receipt?"receipt_id":"document_id";
        var type=receipt?"OUTSOURCING_BACKFLUSH":"OUTSOURCING_MATERIAL_RETURN";
        jdbcTemplate.update("""
            UPDATE %s h SET posted_line_numbers=h.posted_line_numbers || archived.entries
            FROM (
                SELECT jsonb_object_agg(l.id::text,l.line_no) AS entries
                FROM %s l WHERE l.%s=?::uuid AND EXISTS (
                    SELECT FROM inv_stock_txn t WHERE t.source_bill_type=?
                      AND t.source_bill_id=?::uuid AND t.source_bill_line_id=l.id AND t.trace_quality='EXACT'
                )
            ) archived WHERE h.id=?::uuid AND archived.entries IS NOT NULL
            """.formatted(head,lines,fk),id,type,id,id);
    }

    private void snapshot(Object id,Object order,BigDecimal qty,String mode,List<Item> edits) {
        jdbcTemplate.update("UPDATE outsourcing_receipt SET supply_mode=?,source_bom_id=NULL WHERE id=?::uuid",mode,id);
        preservePostedLines(true,id);
        jdbcTemplate.update("DELETE FROM outsourcing_receipt_consumption WHERE receipt_id=?::uuid",id);
        if (mode.equals("VENDOR_SUPPLIED")) return;
        var line = workOrderLine(order.toString());
        var plan = (BigDecimal)line.get("qty");
        var components = jdbcTemplate.queryForList("""
            SELECT id,line_no AS "lineNo",product_id AS "productId",warehouse_id AS "warehouseId",required_qty AS "requiredQty"
            FROM outsourcing_work_order_component WHERE work_order_id=?::uuid ORDER BY line_no
            """,order);
        if (components.isEmpty()) {
            var bom=product((String)line.get("productCode"),false);
            components=expand(bom,plan);
            jdbcTemplate.update("UPDATE outsourcing_receipt SET source_bom_id=?::uuid WHERE id=?::uuid",bom.get("id"),id);
        }
        var explicitZeros=new java.util.HashSet<Integer>();
        var changes = new java.util.HashMap<Integer,Item>();
        if (edits!=null) for (var item:edits)
            if (item==null || changes.put(item.lineNo(),item)!=null) throw bad("核销明细重复");
        for (var comp:components) {
            var n = (Integer)comp.get("lineNo");
            var edit = changes.remove(n);
            if (edit!=null && edit.materialId()!=null && !edit.materialId().toString().equals(comp.get("productId").toString()))
                throw bad("毛坯已变更，请重新核对");
            var required=((BigDecimal)comp.get("requiredQty")).setScale(4,java.math.RoundingMode.HALF_UP);
            if (required.signum()!=0) positive(required,"计划耗用量");
            boolean manual=edit!=null && edit.actualQty()!=null && edit.actualQty().signum()!=0;
            if (edit!=null && edit.actualQty()!=null && !manual) explicitZeros.add(n);
            var actual=manual?positive(edit.actualQty(),"实际耗用量"):BigDecimal.ZERO;
            var wh = edit!=null && edit.warehouseId()!=null?edit.warehouseId():comp.get("warehouseId");
            if (mode.equals("BACKFLUSH_WAREHOUSE")) warehouse(wh);
            jdbcTemplate.update("""
                INSERT INTO outsourcing_receipt_consumption(receipt_id,line_no,material_id,warehouse_id,theoretical_qty,actual_qty,source_component_id,manual_actual,required_snapshot)
                VALUES (?::uuid,?,?::uuid,?::uuid,?,?,?,?,?)
                """,id,n,comp.get("productId"),wh,BigDecimal.ZERO,actual,comp.get("id"),manual,required);
        }
        if (!changes.isEmpty()) throw bad("核销明细与加工单不符");
        recalculateConsumption(id,qty);
        if (!explicitZeros.isEmpty() && jdbcTemplate.queryForList("""
            SELECT line_no FROM outsourcing_receipt_consumption WHERE receipt_id=?::uuid AND theoretical_qty>0
            """,Integer.class,id).stream().anyMatch(explicitZeros::contains))
            throw bad("实际耗用量须大于零");
    }

    private List<Map<String,Object>> consumptions(Object id) {
        return jdbcTemplate.queryForList("""
            SELECT c.id,c.material_id,c.material_id AS "materialId",c.line_no AS "lineNo",c.warehouse_id AS "warehouseId",w.code AS "warehouseCode",
            p.code AS "productCode",p.name AS "productName",c.theoretical_qty::text AS "theoreticalQty",c.manual_actual AS "manualActual",c.actual_qty::text AS "actualQty",c.actual_qty AS qty
            FROM outsourcing_receipt_consumption c JOIN md_product p ON p.id=c.material_id
            LEFT JOIN md_warehouse w ON w.id=c.warehouse_id WHERE c.receipt_id=?::uuid ORDER BY c.material_id,c.warehouse_id,c.line_no
            """,id);
    }

    private void prelock(Map<String,Object> head) {
        for (var key:jdbcTemplate.queryForList("""
            SELECT product_id,warehouse_id FROM outsourcing_receipt_line WHERE receipt_id=?
            UNION SELECT material_id,warehouse_id FROM outsourcing_receipt_consumption WHERE receipt_id=? AND actual_qty>0
            ORDER BY 1,2
            """,head.get("id"),head.get("id"))) {
            if (key.get("warehouse_id") == null) throw bad("委外入库或倒冲发料仓库未配置");
            Object[] args={key.get("product_id"),key.get("warehouse_id")};
            jdbcTemplate.update("""
                INSERT INTO inv_stock_balance(product_id,warehouse_id,qty_on_hand,qty_available,qty_reserved)
                VALUES (?,?,0,0,0) ON CONFLICT DO NOTHING
                """,args);
            jdbcTemplate.queryForMap("""
                SELECT version FROM inv_stock_balance WHERE product_id=? AND warehouse_id=? FOR UPDATE
                """,args);
        }
    }

    private void consume(Map<String,Object> h,boolean reverse) {
        if ("VENDOR_SUPPLIED".equals(h.get("supply_mode"))) return;
        var lines = consumptions(h.get("id"));
        if (lines.isEmpty()) throw bad("请先保存毛坯消耗明细");
        lines=lines.stream().filter(l->((BigDecimal)l.get("qty")).signum()>0).toList();
        if ("VENDOR_POOL".equals(h.get("supply_mode"))) pool(h,lines,"RECEIPT_CONSUME",reverse);
        else for (var l:lines) {
            warehouse(l.get("warehouseId"));
            var qty = (BigDecimal)l.get("qty");
            postInventory(header(h),l,reverse?qty:qty.negate(),reverse?"OUTSOURCING_BACKFLUSH_REVERSE":"OUTSOURCING_BACKFLUSH",
                "OUTSOURCING_BACKFLUSH",reverse?PostingAction.REVERSE:PostingAction.AUDIT);
        }
        jdbcTemplate.update("UPDATE outsourcing_receipt SET consumption_posted=? WHERE id=?",!reverse,h.get("id"));
    }

    private Map<String,Object> header(Map<String,Object> h) {
        return Map.of("id",h.get("id"),"billDate",h.get("bill_date"),"billNo",h.get("bill_no"));
    }

    // Callers select lines in material UUID order. Insert in the same order before locking.
    private void lockPool(Map<String,Object> h,List<Map<String,Object>> lines) {
        var supplier = h.get("supplier_id");
        var materials = lines.stream().map(l->l.get("material_id")).distinct().toList();
        for (var id:materials) jdbcTemplate.update("""
            INSERT INTO outsourcing_vendor_pool_balance(supplier_id,material_id) VALUES (?,?) ON CONFLICT DO NOTHING
            """,supplier,id);
        for (var id:materials) jdbcTemplate.queryForMap("""
            SELECT qty_balance FROM outsourcing_vendor_pool_balance WHERE supplier_id=? AND material_id=?
            ORDER BY supplier_id,material_id FOR UPDATE
            """,supplier,id);
    }

    private void pool(Map<String,Object> h,List<Map<String,Object>> lines,String type,boolean reverse) {
        lockPool(h,lines);
        String counter = switch(type) {
            case "OPENING_INIT" -> "total_opening_qty";
            case "ISSUE" -> "total_issued_qty";
            case "MATERIAL_RETURN" -> "total_returned_qty";
            case "POOL_SCRAP" -> "total_scrap_qty";
            case "RECEIPT_CONSUME" -> "total_consumed_qty";
            default -> throw conflict();
        };
        String source = switch(type) {
            case "ISSUE" -> "OUTSOURCING_MATERIAL_ISSUE";
            case "RECEIPT_CONSUME" -> "OUTSOURCING_RECEIPT";
            default -> "OUTSOURCING_"+type;
        };
        var supplier = h.get("supplier_id");
        for (var line:lines) {
            var material = line.get("material_id");
            var amount = positive((BigDecimal)line.get("qty"),"毛坯数量");
            var change = reverse?amount.negate():amount;
            var delta = (type.equals("ISSUE") || type.equals("OPENING_INIT"))?change:change.negate();
            var after = jdbcTemplate.queryForList("""
                UPDATE outsourcing_vendor_pool_balance SET qty_balance=qty_balance+?,%s=%s+?,
                    updated_at=clock_timestamp(),version=version+1
                WHERE supplier_id=? AND material_id=? AND qty_balance+?>=0 AND %s + ? >= 0 RETURNING qty_balance
                """.formatted(counter,counter,counter),BigDecimal.class,delta,change,supplier,material,delta,change);
            if (after.isEmpty()) {
                var info = jdbcTemplate.queryForObject("""
                    SELECT s.name||' · '||p.name||'，当前在制余额 '||trim_scale(b.qty_balance)
                    FROM outsourcing_vendor_pool_balance b JOIN md_supplier s ON s.id=b.supplier_id
                    JOIN md_product p ON p.id=b.material_id WHERE supplier_id=? AND material_id=?
                    """,String.class,supplier,material);
                throw new ResponseStatusException(HttpStatus.CONFLICT,info+(reverse?"，本次反审量 ":"，本次需核销量 ")+amount+(reverse?"，毛坯已被后续入库、退料或核销占用，请先反审相关单据":"，请先补录委外发料单"));
            }
            jdbcTemplate.update("""
                INSERT INTO outsourcing_vendor_pool_txn(supplier_id,material_id,txn_type,delta_qty,balance_after,
                    source_doc_type,source_bill_no,work_order_bill_no,biz_date,remark,created_by)
                VALUES (?,?,?,?,?,?,?,?,?,?,?)
                """,supplier,material,type+(reverse?"_REVERSE":""),delta,after.getFirst(),source,h.get("bill_no"),
                h.get("source_work_order_no"),h.get("bill_date"),line.get("reason")!=null?line.get("reason"):h.get("remark"),session.currentUsername());
        }
    }

    public record Opening(String workOrderNo,List<Item> lines,String remark) {}

    @TenantTransactional
    public Map<String,Object> opening(Opening request) {
        TenantContext.requireTenant();
        var order=lockOrder("outsourcing_work_order",request.workOrderNo());
        if (request.lines()==null || request.lines().isEmpty() || !"AUDITED".equals(order.get("status"))
            || !"OPEN".equals(order.get("close_status")) || Boolean.TRUE.equals(order.get("legacy_wip_reconciled")))
            throw new ResponseStatusException(HttpStatus.CONFLICT,"请选择尚未核实的已审核未结案加工单并填写期初明细");
        var limits=new java.util.HashMap<UUID,BigDecimal>();
        jdbcTemplate.query("""
            SELECT l.product_id,sum(l.qty) FROM outsourcing_material_issue h
            JOIN outsourcing_material_issue_line l ON l.issue_id=h.id
            WHERE h.source_work_order_id=?::uuid AND h.status='AUDITED' AND NOT h.pool_posted
            GROUP BY l.product_id
            """,rs->{ limits.put(rs.getObject(1,UUID.class),rs.getBigDecimal(2)); },order.get("id"));
        var rows=new java.util.ArrayList<Map<String,Object>>();
        var seen=new java.util.HashSet<UUID>();
        for (var item:request.lines()) {
            if (item==null || !limits.containsKey(item.materialId())) throw bad("请核对历史未入池发料物料");
            if (!seen.add(item.materialId())) throw bad("同一物料不能重复录入期初在制");
            var qty=positive(item.qty(),"期初数量");
            if (qty.compareTo(limits.get(item.materialId()))>0) throw bad("期初在制数量不能超过该物料历史已发量");
            rows.add(Map.of("material_id",item.materialId(),"qty",qty));
        }
        rows.sort(java.util.Comparator.comparing(row->row.get("material_id").toString()));
        var head=new java.util.HashMap<>(order);
        head.put("source_work_order_no",request.workOrderNo());
        head.put("bill_date",LocalDate.now());
        head.put("remark",request.remark());
        pool(head,rows,"OPENING_INIT",false);
        jdbcTemplate.update("UPDATE outsourcing_work_order SET legacy_wip_reconciled=true WHERE id=?::uuid",order.get("id"));
        return Map.of("billNo",request.workOrderNo(),"initialized",rows.size());
    }

    public record Settlement(Long expectedVersion,UUID supplierId,UUID sourceWorkOrderId,LocalDate billDate,
                             String remark,List<Item> lines) {}

    private String settlementTable(boolean scrap) {
        return scrap?"outsourcing_pool_scrap":"outsourcing_material_return";
    }

    @TenantTransactional
    public Map<String,Object> saveSettlement(boolean scrap,String no,Settlement request) {
        TenantContext.requireTenant();
        String table = settlementTable(scrap);
        if (request==null || (no!=null && request.expectedVersion()==null)) throw conflict();
        // Match settle(): lock both old and new parents first, including when detaching the source.
        if (!scrap && no!=null) jdbcTemplate.queryForList("""
            SELECT id FROM outsourcing_work_order
            WHERE id=? OR id=(SELECT source_work_order_id FROM outsourcing_material_return WHERE bill_no=?)
            ORDER BY id FOR UPDATE
            """,UUID.class,request.sourceWorkOrderId(),no);
        var supplier = request.supplierId();
        if (request.sourceWorkOrderId()!=null) {
            if (scrap || !single("SELECT supplier_id FROM outsourcing_work_order WHERE id=? AND status='AUDITED' FOR UPDATE",
                request.sourceWorkOrderId(),"加工单未审核").get("supplier_id").equals(supplier)) throw bad("外协厂与加工单不一致");
        }
        if (no!=null) checkVersion(single("SELECT version FROM "+table+" WHERE bill_no=? FOR UPDATE",no,"单据不存在"),request.expectedVersion());
        dateGuard.check(table,no,request.billDate());
        single("SELECT id FROM md_supplier WHERE id=? AND enabled AND audit_status='AUDITED' FOR SHARE",supplier,"请选择有效外协厂");
        if (no==null) {
            if (request.expectedVersion()!=null) throw conflict();
            no = numberingService.nextBillNo(scrap?"outsourcingPoolScrap":"outsourcingMaterialReturn");
            jdbcTemplate.update("INSERT INTO "+table+"(bill_no,supplier_id,bill_date,remark,created_by) VALUES (?,?,?,?,?)",
                no,supplier,request.billDate()==null?com.bld.erp.shared.application.AccountTimeZone.today():request.billDate(),request.remark(),session.currentUsername());
        } else if (jdbcTemplate.update("UPDATE "+table+" SET supplier_id=?,bill_date=coalesce(?,bill_date),remark=?,updated_at=now(),version=version+1 WHERE bill_no=? AND status='DRAFT' AND version=?",
            supplier,request.billDate(),request.remark(),no,request.expectedVersion())!=1) throw conflict();
        if (!scrap) jdbcTemplate.update("UPDATE outsourcing_material_return SET source_work_order_id=? WHERE bill_no=?",request.sourceWorkOrderId(),no);
        var id = jdbcTemplate.queryForObject("SELECT id FROM "+table+" WHERE bill_no=?",UUID.class,no);
        if (!scrap) preservePostedLines(false,id);
        jdbcTemplate.update("DELETE FROM "+table+"_line WHERE document_id=?",id);
        if (request.lines()==null || request.lines().isEmpty()) throw bad("请填写毛坯明细");
        if (request.lines().stream().anyMatch(l -> l==null || l.materialId()==null)) throw bad("请填写毛坯明细");
        var materials=request.lines().stream().map(Item::materialId).distinct().toArray(UUID[]::new);
        var locked=jdbcTemplate.queryForList("""
            SELECT id FROM md_product WHERE id=ANY(?::uuid[]) AND enabled AND audit_status='AUDITED'
            ORDER BY id ASC FOR SHARE
            """,UUID.class,(Object)materials);
        if (locked.size()!=materials.length) throw bad("请选择有效毛坯");
        int n=0;
        for (var l:request.lines()) {
            positive(l.qty(),"数量");
            if (scrap) jdbcTemplate.update("""
                INSERT INTO outsourcing_pool_scrap_line(document_id,line_no,material_id,qty,reason) VALUES (?,?,?,?,?)
                """,id,++n,l.materialId(),l.qty(),validationService.required(l.reason(),"报废原因"));
            else {
                warehouse(l.warehouseId());
                jdbcTemplate.update("""
                    INSERT INTO outsourcing_material_return_line(document_id,line_no,material_id,qty,warehouse_id,remark) VALUES (?,?,?,?,?,?)
                    """,id,++n,l.materialId(),l.qty(),l.warehouseId(),l.remark());
            }
        }
        operationLogService.logCurrent(OperationLogCommand.success("OUTSOURCING","SAVE_DRAFT",table,id,no,Map.of(),Map.of()));
        return settlementDetail(scrap,no);
    }

    private List<Map<String,Object>> settlementLines(boolean scrap,Object id) {
        return jdbcTemplate.queryForList("""
            SELECT l.*,l.material_id AS "materialId",p.name AS "productName",p.code AS "productCode",%s
            FROM %s_line l JOIN md_product p ON p.id=l.material_id %s
            WHERE document_id=? ORDER BY l.material_id,%s l.line_no
            """.formatted(scrap?"l.reason":"l.warehouse_id AS \"warehouseId\",w.code AS \"warehouseCode\"",
            settlementTable(scrap),scrap?"":"JOIN md_warehouse w ON w.id=l.warehouse_id",scrap?"":"l.warehouse_id,"),id);
    }

    @TenantTransactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Map<String,Object> settlementDetail(boolean scrap,String no) {
        TenantContext.requireTenant();
        var h = single("""
            SELECT h.id,h.status,h.version,h.remark,h.bill_no AS "billNo",h.supplier_id AS "supplierId",s.code AS "supplierCode",s.name AS "supplierName",h.bill_date AS "billDate",%s
            FROM %s h JOIN md_supplier s ON s.id=h.supplier_id WHERE h.bill_no=?
            """.formatted(scrap?"NULL AS \"sourceWorkOrderId\"":"source_work_order_id AS \"sourceWorkOrderId\"",settlementTable(scrap)),no,"单据不存在");
        com.bld.erp.shared.application.DocumentHeader.enrich(jdbcTemplate,settlementTable(scrap),h);
        var lines=settlementLines(scrap,h.get("id"));
        lines.forEach(l->l.put("qty",((BigDecimal)l.get("qty")).toPlainString()));
        h.put("lines",lines);
        return h;
    }

    @TenantTransactional
    public Map<String,Object> settle(boolean scrap,String no,Long version,String action) {
        TenantContext.requireTenant();
        FitmentWriteLock.acquire(jdbcTemplate);
        jdbcTemplate.lockInventoryState();
        String table = settlementTable(scrap);
        var source = scrap?List.<String>of():jdbcTemplate.queryForList("""
            SELECT w.bill_no FROM outsourcing_work_order w JOIN outsourcing_material_return h ON h.source_work_order_id=w.id
            WHERE h.bill_no=? FOR UPDATE OF w
            """,String.class,no);
        var h = single("SELECT * FROM "+table+" WHERE bill_no=? FOR UPDATE",no,"单据不存在");
        checkVersion(h,version);
        if (!source.isEmpty()) h.put("source_work_order_no",source.getFirst());
        if (!List.of("audit","reverse","void").contains(action)) throw bad("单据操作无效");
        if (action.equals("void")) return transition(table,no,"DRAFT","VOID","VOID_DRAFT");
        boolean reverse = action.equals("reverse");
        transition(table,no,reverse?"AUDITED":"DRAFT",reverse?"DRAFT":"AUDITED",reverse?"REVERSE":"AUDIT");
        var lines = settlementLines(scrap,h.get("id"));
        if (lines.isEmpty()) throw conflict();
        pool(h,lines,scrap?"POOL_SCRAP":"MATERIAL_RETURN",reverse);
        if (!scrap) for (var l:lines) {
            warehouse(l.get("warehouseId"));
            var qty = (BigDecimal)l.get("qty");
            postInventory(header(h),l,reverse?qty.negate():qty,reverse?"OUTSOURCING_MATERIAL_RETURN_REVERSE":"OUTSOURCING_MATERIAL_RETURN",
                "OUTSOURCING_MATERIAL_RETURN",reverse?PostingAction.REVERSE:PostingAction.AUDIT);
        }
        jdbcTemplate.update("UPDATE "+table+" SET audited_by=?,audited_at=CASE WHEN ? THEN now() END WHERE bill_no=?",
            reverse?null:session.currentUsername(),!reverse,no);
        return settlementDetail(scrap,no);
    }
}

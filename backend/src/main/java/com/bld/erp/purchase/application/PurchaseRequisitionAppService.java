package com.bld.erp.purchase.application;

import java.math.BigDecimal;
import com.bld.erp.shared.application.OperationLogCommand;
import com.bld.erp.shared.application.OperationLogService;
import static com.bld.erp.shared.application.OperationLogCommand.StateField.*;
import com.bld.erp.shared.application.DocumentPermissionPolicy;
import com.bld.erp.shared.application.DocumentAction;
import com.bld.erp.shared.application.TradeSnapshots;
import com.bld.erp.shared.application.DocumentFxCalculator;
import com.fasterxml.jackson.databind.annotation.JsonDeserialize;
import com.bld.erp.masterdata.application.PartnerPriceWriter.DecimalLiteral;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import com.bld.erp.shared.application.LookupService;
import com.bld.erp.shared.application.BillLifecycleService.BillLifecycleTarget;
import com.bld.erp.shared.application.NumberingService;
import com.bld.erp.shared.application.ProductSnapshotService;
import com.bld.erp.shared.application.ProductSnapshotService.Capability;
import com.bld.erp.shared.application.ValidationService;
import com.bld.erp.shared.domain.BillStatus;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import com.bld.erp.system.tenant.TenantContext;
import com.bld.erp.system.tenant.TenantJdbc;
import com.bld.erp.system.tenant.TenantTransactional;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

@Service
public class PurchaseRequisitionAppService {
    private static final SupplierSnapshot NO_SUPPLIER = new SupplierSnapshot(null, null, null);
    private static final BillLifecycleTarget CAPABILITY_TARGET = new BillLifecycleTarget(
        "purchase_requisition", "purchase_requisition_line", "requisition_id", "PURCHASE", "purchase_requisition");

    private static final TradeSnapshots.Kind KIND = TradeSnapshots.Kind.PURCHASE_REQUISITION;
    private final com.bld.erp.system.security.CurrentSessionService currentSessionService;
    private final OperationLogService logs;
    private final TradeSnapshots snapshots;
    private final TenantJdbc jdbcTemplate;
    private final LookupService lookupService;
    private final ValidationService validationService;
    private final NumberingService numberingService;
    private final ProductSnapshotService productSnapshotService;

    private final DocumentPermissionPolicy permissions;

    public PurchaseRequisitionAppService(
        com.bld.erp.system.security.CurrentSessionService currentSessionService, DocumentPermissionPolicy permissions,
        OperationLogService logs, TradeSnapshots snapshots, TenantJdbc jdbcTemplate,
        LookupService lookupService,
        ValidationService validationService,
        NumberingService numberingService,
        ProductSnapshotService productSnapshotService
    ) {
        this.currentSessionService=currentSessionService;
        this.permissions = permissions;
        this.logs = logs;
        this.snapshots = snapshots;
        this.jdbcTemplate = jdbcTemplate;
        this.lookupService = lookupService;
        this.validationService = validationService;
        this.numberingService = numberingService;
        this.productSnapshotService = productSnapshotService;
    }

    /**
     * Read the exact requisition sources affected by a production-task quantity
     * change. Production owns the plan lock; this query never writes its tables.
     */
    public List<Map<String, Object>> productionTaskQuantityBlockers(
        String planId, String planLineId, List<String> taskIds
    ) {
        TenantContext.requireTenant();
        if (taskIds.isEmpty()) {
            return List.of();
        }
        var placeholders = String.join(", ", java.util.Collections.nCopies(taskIds.size(), "?::uuid"));
        var arguments = new ArrayList<Object>();
        arguments.addAll(taskIds);
        arguments.add(planLineId);
        arguments.add(planId);
        var rows = jdbcTemplate.queryForList("""
            SELECT 'PURCHASE_REQUISITION' AS "documentType",
                   requisition.bill_no AS "billNo", requisition.status,
                   CASE
                       WHEN line.source_task_id IS NOT NULL THEN '采购申请已关联本任务或其下级任务'
                       WHEN line.source_plan_line_id IS NOT NULL THEN '采购申请沿用同一生产计划分录的历史来源'
                       ELSE '采购申请历史来源待复核，暂不能单独修改任务数量'
                   END AS reason,
                   line.line_no AS "sourceLineNo"
            FROM purchase_requisition requisition
            LEFT JOIN purchase_requisition_line line ON line.requisition_id = requisition.id
            WHERE requisition.status <> 'VOID' AND (line.source_task_id IN (%s)
               OR (line.source_task_id IS NULL AND line.source_plan_line_id = ?::uuid)
               OR (line.source_task_id IS NULL AND line.source_plan_line_id IS NULL
                   AND requisition.source_plan_id = ?::uuid))
            ORDER BY requisition.bill_no, line.line_no
            """.formatted(placeholders), arguments.toArray());
        for (var row : rows) {
            if (row.get("sourceLineNo") == null) {
                row.remove("sourceLineNo");
            }
        }
        return rows;
    }

    /**
     * Creates the single editable requisition generated by one production-plan
     * push-down.  The caller owns the surrounding production transaction; this
     * method joins that transaction and deliberately does not use an isolated
     * transaction or auto-audit the document.
     */
    @TenantTransactional
    public Map<String, Object> createFromProductionPlan(
        String planId,
        String planNo,
        List<GeneratedLine> generatedLines
    ) {
        snapshots.lock();
        return createLocked(planId,planNo,generatedLines);
    }

    @TenantTransactional(propagation=org.springframework.transaction.annotation.Propagation.MANDATORY)
    public Map<String,Object> createLocked(String planId,String planNo,List<GeneratedLine> generatedLines) {
        TenantContext.requireTenant();
        if (generatedLines == null || generatedLines.isEmpty()) {
            return Map.of();
        }

        var normalizedPlanId = requiredUuid(planId, "生产计划主键");
        var normalizedPlanNo = validationService.required(planNo, "生产计划单号");
        var planRows = jdbcTemplate.queryForList("""
            SELECT id::text AS id
            FROM production_plan
            WHERE id = ?::uuid
              AND bill_no = ?
            FOR UPDATE
            """, normalizedPlanId, normalizedPlanNo);
        if (planRows.isEmpty()) {
            throw badRequest("生产计划来源不存在或与单号不匹配");
        }

        var existing = jdbcTemplate.queryForObject("""
            SELECT COUNT(*)
            FROM purchase_requisition
            WHERE source_plan_id = ?::uuid AND status <> 'VOID'
            """, Integer.class, normalizedPlanId);
        if (existing != null && existing > 0) {
            throw conflict("生产计划已生成采购申请，不能重复下推");
        }

        var resolvedLines = new ArrayList<ResolvedGeneratedLine>();
        var sequence = 1;
        for (var generatedLine : generatedLines) {
            resolvedLines.add(resolveGeneratedLine(normalizedPlanId, sequence, generatedLine));
            sequence += 1;
        }

        var commonSupplier = commonSupplier(resolvedLines.stream()
            .map(ResolvedGeneratedLine::supplier)
            .toList());
        var department = commonDepartment(resolvedLines);
        var billNo = numberingService.nextBillNo("purchaseRequisition");
        var header = jdbcTemplate.queryForMap("""
            INSERT INTO purchase_requisition (
                source_type, bill_no, source_plan_id, source_plan_no, supplier_id,
                supplier_code_snapshot, supplier_name_snapshot, bill_date,
                department, status, total_amount, owner_name
            )
            VALUES ('PRODUCTION_PLAN', ?, ?::uuid, ?, ?::uuid, ?, ?, ?, ?, ?, 0, ?)
            RETURNING id::text AS id, bill_no AS "billNo", status
            """,
            billNo,
            normalizedPlanId,
            normalizedPlanNo,
            commonSupplier.id(),
            commonSupplier.code(),
            commonSupplier.name(),
            com.bld.erp.shared.application.AccountTimeZone.today(),
            department,
            BillStatus.DRAFT.name(),
            "系统生成"
        );

        var requisitionId = String.valueOf(header.get("id"));
        for (var line : resolvedLines) {
            jdbcTemplate.update("""
                INSERT INTO purchase_requisition_line (
                    requisition_id, line_no, source_plan_id, source_plan_line_id,
                    source_plan_no, source_bom_line_id, source_task_id,
                    source_level, source_bom_code_snapshot,
                    source_bom_version_no, source_bom_line_no, source_bom_path,
                    product_id, product_code_snapshot, product_name_snapshot,
                    product_spec_snapshot, product_unit_snapshot,
                    net_weight_snapshot, gross_weight_snapshot, warehouse_id,
                    supplier_id, supplier_code_snapshot, supplier_name_snapshot,
                    qty, ordered_qty, planned_qty, plan_delivery_date
                )
                VALUES (
                    ?::uuid, ?, ?::uuid, ?::uuid, ?, ?::uuid, ?::uuid,
                    ?, ?, ?, ?, ?, ?::uuid, ?, ?, ?, ?, ?, ?, ?::uuid,
                    ?::uuid, ?, ?, ?, 0, 0, ?
                )
                """,
                requisitionId,
                line.lineNo(),
                normalizedPlanId,
                line.sourcePlanLineId(),
                normalizedPlanNo,
                line.sourceBomLineId(),
                line.sourceTaskId(),
                line.sourceLevel(),
                line.sourceBomCode(),
                line.sourceBomVersionNo(),
                line.sourceBomLineNo(),
                line.sourceBomPath(),
                line.productId(),
                line.productCode(),
                line.productName(),
                line.productSpec(),
                line.productUnit(),
                line.netWeight(),
                line.grossWeight(),
                line.warehouseId(),
                line.supplier().id(),
                line.supplier().code(),
                line.supplier().name(),
                line.qty(),
                line.planDeliveryDate()
            );
        }
        snapshots.save(KIND, billNo, null, List.of(), Map.of());
        var totalQty = resolvedLines.stream()
            .map(ResolvedGeneratedLine::qty)
            .reduce(BigDecimal.ZERO, BigDecimal::add);
        logs.logCurrent(OperationLogCommand.success("PURCHASE","GENERATE","purchase_requisition",
            java.util.UUID.fromString(requisitionId.toString()),billNo,Map.of(),
            OperationLogCommand.state(VERSION,0,STATUS,"DRAFT",CHANGE_REASON,"生产计划生成请购",
                LINE_COUNT,resolvedLines.size(),SOURCE_NOS,List.of(normalizedPlanNo),
                QUANTITY_DELTA,totalQty,CORRELATION_ID,java.util.UUID.randomUUID())));
        var summary = new LinkedHashMap<String, Object>();
        summary.put("id", requisitionId);
        summary.put("billNo", billNo);
        summary.put("sourcePlanNo", normalizedPlanNo);
        summary.put("supplierId", commonSupplier.id());
        summary.put("supplierCode", commonSupplier.code());
        summary.put("supplierName", commonSupplier.name());
        summary.put("supplier", commonSupplier.name());
        summary.put("status", BillStatus.DRAFT.name());
        summary.put("lineCount", resolvedLines.size());
        summary.put("totalQty", totalQty);
        return summary;
    }

    public Map<String, Object> detail(String billNo) {
        TenantContext.requireTenant();
        var normalizedBillNo = validationService.required(billNo, "采购申请单号");
        var headers = jdbcTemplate.queryForList("""
            SELECT requisition.id::text AS id,
                   requisition.bill_no AS "billNo",
                   requisition.source_type AS "sourceType", requisition.remark,
                   (SELECT count(*) FROM purchase_requisition_line x WHERE x.requisition_id=requisition.id
                       AND x.unit_price IS NULL) AS "unpricedLineCount",
                   requisition.source_plan_id::text AS "sourcePlanId",
                   requisition.source_plan_no AS "sourcePlanNo",
                   requisition.supplier_id::text AS "supplierId",
                   COALESCE(requisition.supplier_code_snapshot, supplier.code) AS "supplierCode",
                   COALESCE(requisition.supplier_name_snapshot, supplier.name) AS "supplierName",
                   to_char(requisition.bill_date, 'YYYY-MM-DD') AS "billDate",
                   requisition.department,
                   requisition.status,
                   requisition.total_amount AS "totalAmount",
                   requisition.owner_name AS "ownerName",
                   requisition.version
            FROM purchase_requisition requisition
            LEFT JOIN md_supplier supplier ON supplier.id = requisition.supplier_id
            WHERE requisition.bill_no = ?
            """, normalizedBillNo);
        if (headers.isEmpty()) {
            throw notFound("采购申请不存在");
        }
        var lines = jdbcTemplate.queryForList("""
            SELECT line.id::text AS id,
                   line.line_no AS "lineNo",
                   line.source_plan_id::text AS "sourcePlanId",
                   line.source_plan_line_id::text AS "sourcePlanLineId",
                   plan_line.line_no AS "sourcePlanLineNo",
                   line.source_plan_no AS "sourcePlanNo",
                   line.source_task_id::text AS "sourceTaskId",
                   line.source_level AS "sourceLevel", line.need_date AS "needDate", line.line_remark AS "lineRemark",
                   CASE WHEN requisition.source_type='PRODUCTION_PLAN' THEN coalesce((
                       SELECT (a.after_state->>'quantityDelta')::numeric FROM sys_operation_log a
                       WHERE a.target_id=line.id AND a.action_code='SOURCE_LIMIT' LIMIT 1),line.qty) END AS "sourceLimit",
                   line.source_bom_line_id::text AS "sourceBomLineId",
                   line.source_bom_code_snapshot AS "sourceBomCode",
                   line.source_bom_version_no AS "sourceBomVersionNo",
                   line.source_bom_line_no AS "sourceBomLineNo",
                   line.source_bom_path AS "sourceBomPath",
                   line.product_id::text AS "productId",
                   COALESCE(line.product_code_snapshot, product.code) AS "productCode",
                   COALESCE(line.product_name_snapshot, product.name) AS "productName",
                   COALESCE(line.product_spec_snapshot, product.spec, '') AS spec,
                   COALESCE(line.product_unit_snapshot, product.unit, '') AS unit,
                   trim_scale(COALESCE(line.net_weight_snapshot, product.net_weight))::text AS "netWeight",
                   trim_scale(COALESCE(line.gross_weight_snapshot, product.gross_weight))::text AS "grossWeight",
                   line.warehouse_id::text AS "warehouseId",
                   COALESCE(line.warehouse_code_snapshot,warehouse.code) AS "warehouseCode",
                   line.supplier_id::text AS "supplierId",
                   COALESCE(line.supplier_code_snapshot, supplier.code) AS "supplierCode",
                   COALESCE(line.supplier_name_snapshot, supplier.name) AS "supplierName",
                   line.qty,
                   COALESCE(line.ordered_qty, 0) AS "orderedQty",
                   COALESCE(line.planned_qty, 0) AS "plannedQty",
                   GREATEST(
                       line.qty - COALESCE(line.ordered_qty, 0) - COALESCE(line.planned_qty, 0),
                       0
                   ) AS "remainingQty",
                   to_char(line.plan_delivery_date, 'YYYY-MM-DD') AS "planDeliveryDate"
            FROM purchase_requisition requisition
            JOIN purchase_requisition_line line ON line.requisition_id = requisition.id
            JOIN md_product product ON product.id = line.product_id
            LEFT JOIN production_plan_line plan_line ON plan_line.id = line.source_plan_line_id
            LEFT JOIN md_warehouse warehouse ON warehouse.id = line.warehouse_id
            LEFT JOIN md_supplier supplier ON supplier.id = line.supplier_id
            WHERE requisition.bill_no = ?
            ORDER BY line.line_no
            """, normalizedBillNo);
        return snapshots.detail(KIND, normalizedBillNo, Map.of(
            "action", "DETAIL",
            "document", headers.get(0),
            "lines", lines
        ));
    }

    @TenantTransactional
    public Map<String, Object> saveDraft(PurchaseRequisitionDraftRequest request) {
        var previous = snapshots.before(KIND, request);
        TenantContext.requireTenant();
        if (request == null || request.lines() == null || request.lines().isEmpty()) {
            throw badRequest("采购申请至少需要保留一条分录");
        }
        boolean create=request.billNo()==null;
        String billNo=create ? numberingService.nextBillNo("purchaseRequisition")
            : validationService.required(request.billNo(),"请购单号");
        if (create) jdbcTemplate.update("""
            INSERT INTO purchase_requisition(source_type,bill_no,status,owner_name,bill_date) VALUES ('MANUAL',?,'DRAFT',?,?)
            """,billNo,currentSessionService.currentDisplayName(),com.bld.erp.shared.application.AccountTimeZone.today());
        var header=lockRequisition(billNo);
        boolean manual="MANUAL".equals(header.get("source_type"));
        requireStatus(header,BillStatus.DRAFT,"只有草稿可保存");
        long version=numberValue(header.get("version")).longValue();
        if (!create && (request.version()==null || request.version()!=version)) throw conflict("请购版本已变化");
        guardDownstream(header);
        var currentLines = lockRequisitionLines(header.get("id"));
        var currentById = new LinkedHashMap<String, Map<String, Object>>();
        for (var line : currentLines) {
            currentById.put(String.valueOf(line.get("id")), line);
        }

        productSnapshotService.lockReferences(request.lines(), line -> {
            if (manual && (line.id()==null || line.productId()!=null || line.productCode()!=null)) return line.productId();
            var storedLine = currentById.get(line.id());
            return storedLine == null ? null : storedLine.get("productId").toString();
        }, line -> manual ? line.productCode() : null);
        var requestedIds = new HashSet<String>();
        var changes = new ArrayList<DraftLineChange>();
        var inputs=new ArrayList<PurchaseRequisitionLineDraftRequest>();
        int next=currentLines.stream().mapToInt(l->((Number)l.get("lineNo")).intValue()).max().orElse(0);
        for (var line:request.lines()) {
            var qty=validationService.positive(line.qty(),"请购数量");
            if (qty.stripTrailingZeros().scale()>4 || line.lineRemark()!=null && line.lineRemark().length()>200)
                throw badRequest("数量最多四位小数，行备注最多200字");
            boolean added=line.id()==null;
            String id=added?UUID.randomUUID().toString():requiredUuid(line.id(),"行标识");
            var current=currentById.get(id);
            if (!requestedIds.add(id) || added && !manual || !added && current==null)
                throw badRequest("分录重复或不属于当前请购");
            if (!manual && (line.productId()!=null || line.productCode()!=null))
                throw badRequest("生产来源不可替换");
            var product=productSnapshotService.resolveForReference(manual && (added || line.productId()!=null || line.productCode()!=null)
                ?line.productId():current.get("productId").toString(),
                manual?line.productCode():null,"物料",Capability.PURCHASE);
            if (line.productId()!=null && line.productCode()!=null && !product.code().equals(line.productCode().trim()))
                throw conflict("物料标识与编码不一致");
            var warehouse=line.warehouseCode()==null && current!=null ? (String)current.get("warehouseId") :
                validationService.optionalText(line.warehouseCode())==null ? null :
                lookupService.lookupEnabledId("md_warehouse",line.warehouseCode(),"仓库");
            var supplier=resolveDraftSupplier(line);
            if (added) jdbcTemplate.update("""
                INSERT INTO purchase_requisition_line(id,requisition_id,line_no,product_id,qty,source_level)
                VALUES (?::uuid,?::uuid,?,?::uuid,?,0)
                """,id,header.get("id"),++next,product.id(),qty);
            if (manual) {
                jdbcTemplate.update("""
                    UPDATE purchase_requisition_line SET product_id=?::uuid, product_code_snapshot=?,
                        product_name_snapshot=?, product_spec_snapshot=?, product_unit_snapshot=?,
                        net_weight_snapshot=?, gross_weight_snapshot=?,supplier_material_code=NULL WHERE id=?::uuid
                    """,product.id(),product.code(),product.name(),product.spec(),product.unit(),
                    product.netWeight(),product.grossWeight(),id);
            } else {
                var limits=jdbcTemplate.queryForList("""
                    SELECT (after_state->>'quantityDelta')::numeric FROM sys_operation_log
                    WHERE target_id=?::uuid AND action_code='SOURCE_LIMIT'
                    """,BigDecimal.class,id);
                var limit=limits.isEmpty()?decimalValue(current.get("qty")):limits.getFirst();
                if (qty.compareTo(limit)>0) throw conflict("数量超过生产来源上限 "+limit);
                if (limits.isEmpty()) logs.logCurrent(OperationLogCommand.success("PURCHASE","SOURCE_LIMIT",
                    "purchase_requisition_line",UUID.fromString(id),billNo+"/"+current.get("lineNo"),Map.of(),
                    OperationLogCommand.state(QUANTITY_DELTA,limit)));
            }
            jdbcTemplate.update("""
                UPDATE purchase_requisition_line SET warehouse_id=?::uuid,need_date=?,plan_delivery_date=?,
                line_remark=? WHERE id=?::uuid
                """,warehouse,line.needDate(),line.planDeliveryDate(),line.lineRemark(),id);
            changes.add(new DraftLineChange(id,qty,supplier));
            inputs.add(line.identified(id));
        }

        for (var current : currentLines) {
            var id = String.valueOf(current.get("id"));
            if (requestedIds.contains(id)) {
                continue;
            }
            var occupied = decimalValue(current.get("orderedQty")).add(decimalValue(current.get("plannedQty")));
            if (occupied.compareTo(BigDecimal.ZERO) > 0) {
                throw conflict("第 " + current.get("lineNo") + " 行已被下游占用，不能删除");
            }
            if (!jdbcTemplate.queryForList("""
                    SELECT 1 FROM purchase_plan_line WHERE source_requisition_line_id=?::uuid
                    UNION ALL SELECT 1 FROM purchase_order_line WHERE source_requisition_line_id=?::uuid
                    """,id,id).isEmpty()) throw conflict("明细存在历史引用，不能删除");
            jdbcTemplate.update("""
                DELETE FROM purchase_requisition_line
                WHERE id = ?::uuid
                  AND requisition_id = ?::uuid
                """, id, header.get("id"));
        }
        for (var change : changes) {
            jdbcTemplate.update("""
                UPDATE purchase_requisition_line
                SET qty = ?,
                    supplier_id = ?::uuid,
                    supplier_code_snapshot = ?,
                    supplier_name_snapshot = ?,
                    updated_at = now()
                WHERE id = ?::uuid
                  AND requisition_id = ?::uuid
                """,
                change.qty(),
                change.supplier().id(),
                change.supplier().code(),
                change.supplier().name(),
                change.id(),
                header.get("id")
            );
        }

        var commonSupplier = commonSupplier(changes.stream().map(DraftLineChange::supplier).toList());
        var updated = jdbcTemplate.update("""
            UPDATE purchase_requisition
            SET supplier_id = ?::uuid,
                supplier_code_snapshot = ?,
                supplier_name_snapshot = ?,
                updated_at = now(),
                version = version + ?, remark = ?
            WHERE id = ?::uuid
              AND status = 'DRAFT'
              AND version = ?
            """,
            commonSupplier.id(),
            commonSupplier.code(),
            commonSupplier.name(), create?0:1, request.remark(),
            header.get("id"), version
        );
        if (updated != 1) {
            throw conflict("采购申请已被其他操作修改，本次保存已回滚");
        }
        snapshots.save(KIND,billNo,new PurchaseRequisitionDraftRequest(billNo,version,inputs,request.currency(),
            request.exchangeRate(),request.fxStatus(),request.remark()),previous,header);
        var response=new LinkedHashMap<>(detail(billNo));
        response.put("billNo",billNo);
        return response;
    }

    @TenantTransactional
    public Map<String, Object> audit(String rawBillNo) {
        var billNo = rawBillNo.trim();
        snapshots.known(KIND, billNo);
        TenantContext.requireTenant();
        var normalizedBillNo = validationService.required(billNo, "采购申请单号");
        var header = lockRequisition(normalizedBillNo);
        requireStatus(header, BillStatus.DRAFT, "只有草稿采购申请可以审核");
        productSnapshotService.requireForBill(CAPABILITY_TARGET, normalizedBillNo, Capability.PURCHASE);
        var lines = lockRequisitionLines(header.get("id"));
        if (lines.isEmpty()) {
            throw badRequest("采购申请至少需要一条分录");
        }
        for (var line : lines) {
            validationService.positive((BigDecimal) line.get("qty"), "第 " + line.get("lineNo") + " 行数量");
        }
        transitionLocked(header, BillStatus.DRAFT, BillStatus.AUDITED, "采购申请状态已变化，本次审核已回滚");
        return detail(normalizedBillNo);
    }

    @TenantTransactional
    public Map<String, Object> reverse(String billNo) {
        snapshots.lock();
        TenantContext.requireTenant();
        var normalizedBillNo = validationService.required(billNo, "采购申请单号");
        var header = lockRequisition(normalizedBillNo);
        requireStatus(header, BillStatus.AUDITED, "只有已审核且未下推的采购申请可以反审核");
        lockRequisitionLines(header.get("id"));
        guardDownstream(header);
        jdbcTemplate.update("""
            UPDATE purchase_requisition_line
            SET ordered_qty = 0,
                planned_qty = 0,
                updated_at = now()
            WHERE requisition_id = ?::uuid
              AND (COALESCE(ordered_qty, 0) <> 0 OR COALESCE(planned_qty, 0) <> 0)
            """, header.get("id"));
        transitionLocked(header, BillStatus.AUDITED, BillStatus.DRAFT, "采购申请状态已变化，本次反审核已回滚");
        return detail(normalizedBillNo);
    }

    private void guardDownstream(Map<String,Object> header) {
        var blockers = jdbcTemplate.queryForList("""
            WITH req AS (SELECT id, bill_no FROM purchase_requisition WHERE id = ?::uuid),
            detail AS (SELECT l.id FROM purchase_requisition_line l JOIN req ON l.requisition_id=req.id),
            plans AS (
                SELECT DISTINCT p.id, p.bill_no, p.retired_at FROM purchase_plan p
                LEFT JOIN purchase_plan_line l ON l.plan_id=p.id CROSS JOIN req
                WHERE p.source_requisition_id=req.id OR p.source_requisition_no=req.bill_no
                   OR l.source_requisition_no=req.bill_no OR l.source_requisition_line_id IN (SELECT id FROM detail)
            )
            SELECT bill_no FROM plans WHERE retired_at IS NULL
            UNION
            SELECT o.bill_no FROM purchase_order o JOIN purchase_order_line l ON l.order_id=o.id CROSS JOIN req
            WHERE o.status <> 'VOID' AND (l.source_requisition_no=req.bill_no
                OR l.source_requisition_line_id IN (SELECT id FROM detail)
                OR l.source_purchase_plan_id IN (SELECT id FROM plans)
                OR l.source_purchase_plan_no IN (SELECT bill_no FROM plans)
                OR l.source_purchase_plan_line_id IN (SELECT id FROM purchase_plan_line WHERE plan_id IN (SELECT id FROM plans)))
            ORDER BY bill_no
            """, header.get("id"));
        if (!blockers.isEmpty()) {
            var numbers = permissions.hasPermission("purchaseOrder", DocumentAction.READ)
                && permissions.hasPermission("purchasePlan", DocumentAction.READ)
                ? blockers.stream().map(row -> row.get("bill_no").toString()).toList().toString() : "";
            throw conflict("已有采购计划或订单引用" + numbers + "，请先处理下游订单或联系账套管理员退役旧计划");
        }
    }

    @TenantTransactional
    public Map<String,Object> delete(String billNo) {
        billNo=validationService.required(billNo,"请购单号").trim();
        snapshots.lock();
        var header=lockRequisition(billNo);
        guardDownstream(header);
        requireStatus(header,BillStatus.DRAFT,"仅可删除草稿");
        if (!"MANUAL".equals(header.get("source_type"))) throw conflict("生产请购请作废保留来源");
        if (!jdbcTemplate.queryForList("""
                SELECT 1 FROM purchase_plan p LEFT JOIN purchase_plan_line pl ON p.id=pl.plan_id
                WHERE p.source_requisition_id=?::uuid OR p.source_requisition_no=? OR pl.source_requisition_no=?
                    OR pl.source_requisition_line_id IN (SELECT id FROM purchase_requisition_line WHERE requisition_id=?::uuid)
                UNION ALL SELECT 1 FROM purchase_requisition_line l JOIN purchase_order_line o
                    ON o.source_requisition_line_id=l.id OR o.source_requisition_no=?
                    WHERE l.requisition_id=?::uuid
                """,header.get("id"),billNo,billNo,header.get("id"),billNo,header.get("id")).isEmpty())
            throw conflict("存在历史引用，请改用作废");
        jdbcTemplate.update("DELETE FROM purchase_requisition WHERE id=?::uuid",header.get("id"));
        return Map.of("billNo",billNo,"status","DELETED");
    }

    @TenantTransactional
    public Map<String,Object> voidBill(String billNo,String reason) {
        billNo=validationService.required(billNo,"请购单号").trim();
        snapshots.lock();
        var header=lockRequisition(billNo);
        guardDownstream(header);
        requireStatus(header,BillStatus.DRAFT,"请先反审核");
        return jdbcTemplate.queryForMap("""
            UPDATE purchase_requisition SET status='VOID',void_reason=?,voided_at=now(),updated_at=now(),version=version+1
            WHERE id=?::uuid RETURNING bill_no AS "billNo",status,version
            """,validationService.required(reason,"作废原因"),header.get("id"));
    }

    private ResolvedGeneratedLine resolveGeneratedLine(String planId, int lineNo, GeneratedLine line) {
        if (line == null) {
            throw badRequest("第 " + lineNo + " 行采购需求不能为空");
        }
        var sourcePlanLineId = requiredUuid(line.sourcePlanLineId(), "第 " + lineNo + " 行生产计划分录主键");
        var sourcePlanLineNo = positiveInteger(line.sourcePlanLineNo(), "第 " + lineNo + " 行生产计划分录序号");
        var sourcePlanLine = jdbcTemplate.queryForObject("""
            SELECT COUNT(*)
            FROM production_plan_line
            WHERE id = ?::uuid
              AND plan_id = ?::uuid
              AND line_no = ?
            """, Integer.class, sourcePlanLineId, planId, sourcePlanLineNo);
        if (sourcePlanLine == null || sourcePlanLine != 1) {
            throw badRequest("第 " + lineNo + " 行生产计划分录来源不匹配");
        }

        var sourceTaskId = optionalUuid(line.sourceTaskId(), "第 " + lineNo + " 行生产任务主键");
        if (sourceTaskId != null) {
            var task = jdbcTemplate.queryForObject("""
                SELECT COUNT(*)
                FROM production_task
                WHERE id = ?::uuid
                  AND plan_id = ?::uuid
                """, Integer.class, sourceTaskId, planId);
            if (task == null || task != 1) {
                throw badRequest("第 " + lineNo + " 行生产任务来源不匹配");
            }
        }

        var sourceBomLineId = requiredUuid(line.sourceBomLineId(), "第 " + lineNo + " 行 BOM 分录主键");
        var sourceBomLine = jdbcTemplate.queryForObject(
            "SELECT COUNT(*) FROM prod_bom_line WHERE id = ?::uuid",
            Integer.class,
            sourceBomLineId
        );
        if (sourceBomLine == null || sourceBomLine != 1) {
            throw badRequest("第 " + lineNo + " 行 BOM 分录不存在");
        }

        var productId = requiredUuid(line.productId(), "第 " + lineNo + " 行物料主键");
        productSnapshotService.resolveForReference(productId, null, "第 " + lineNo + " 行物料", Capability.PURCHASE);

        var warehouseId = optionalUuid(line.warehouseId(), "第 " + lineNo + " 行仓库主键");
        if (warehouseId != null) {
            var warehouses = jdbcTemplate.queryForList("""
                SELECT id::text AS id
                FROM md_warehouse
                WHERE id = ?::uuid
                  AND audit_status = 'AUDITED'
                  AND enabled = TRUE
                FOR SHARE
                """, warehouseId);
            if (warehouses.isEmpty()) {
                throw conflict("第 " + lineNo + " 行发料仓不存在、未审核或已禁用");
            }
        }

        var sourceLevel = line.sourceLevel() == null ? 0 : line.sourceLevel();
        if (sourceLevel < 0) {
            throw badRequest("第 " + lineNo + " 行来源层级不能小于 0");
        }
        return new ResolvedGeneratedLine(
            lineNo,
            sourcePlanLineId,
            sourceTaskId,
            sourceLevel,
            sourceBomLineId,
            validationService.required(line.sourceBomCode(), "第 " + lineNo + " 行来源 BOM 编码"),
            positiveInteger(line.sourceBomVersionNo(), "第 " + lineNo + " 行来源 BOM 版本"),
            positiveInteger(line.sourceBomLineNo(), "第 " + lineNo + " 行来源 BOM 行号"),
            validationService.optionalText(line.sourceBomPath()),
            productId,
            validationService.required(line.productCode(), "第 " + lineNo + " 行物料编码"),
            validationService.required(line.productName(), "第 " + lineNo + " 行物料名称"),
            validationService.optionalText(line.productSpec()),
            validationService.optionalText(line.productUnit()),
            line.netWeight(),
            line.grossWeight(),
            warehouseId,
            resolveGeneratedSupplier(line.supplierId(), line.supplierCode()),
            validationService.positive(line.qty(), "第 " + lineNo + " 行采购数量"),
            line.planDeliveryDate(),
            validationService.optionalText(line.department())
        );
    }

    private SupplierSnapshot resolveGeneratedSupplier(String supplierId, String supplierCode) {
        var normalizedId = validationService.optionalText(supplierId);
        var normalizedCode = validationService.optionalText(supplierCode);
        if (normalizedId == null && normalizedCode == null) {
            return NO_SUPPLIER;
        }
        if (normalizedId != null) {
            try {
                normalizedId = UUID.fromString(normalizedId).toString();
            } catch (IllegalArgumentException exception) {
                return NO_SUPPLIER;
            }
            var rows = jdbcTemplate.queryForList("""
                SELECT id::text AS id, code, name
                FROM md_supplier
                WHERE id = ?::uuid
                  AND enabled = TRUE
                  AND audit_status = 'AUDITED'
                  AND (?::text IS NULL OR code = ?)
                FOR KEY SHARE
                """, normalizedId, normalizedCode, normalizedCode);
            return rows.isEmpty() ? NO_SUPPLIER : supplierSnapshot(rows.get(0));
        }
        var rows = jdbcTemplate.queryForList("""
            SELECT id::text AS id, code, name
            FROM md_supplier
            WHERE code = ?
              AND enabled = TRUE
              AND audit_status = 'AUDITED'
            FOR KEY SHARE
            """, normalizedCode);
        return rows.isEmpty() ? NO_SUPPLIER : supplierSnapshot(rows.get(0));
    }

    private SupplierSnapshot resolveDraftSupplier(PurchaseRequisitionLineDraftRequest line) {
        String supplierCode=line.supplierCode();
        if (line.supplierId()!=null) {
            var codes=jdbcTemplate.queryForList("SELECT code FROM md_supplier WHERE id=? FOR SHARE",String.class,line.supplierId());
            if (codes.isEmpty() || supplierCode!=null && !supplierCode.isBlank() && !codes.getFirst().equals(supplierCode.trim()))
                throw conflict("供应商标识与编码不一致");
            supplierCode=codes.getFirst();
        }
        var normalizedCode = validationService.optionalText(supplierCode);
        if (normalizedCode == null) {
            return NO_SUPPLIER;
        }
        var supplierId = lookupService.lookupEnabledIdForReference("md_supplier", normalizedCode, "供应商");
        var rows = jdbcTemplate.queryForList("""
            SELECT id::text AS id, code, name
            FROM md_supplier
            WHERE id = ?::uuid
            """, supplierId);
        if (rows.size() != 1) {
            throw badRequest("供应商不存在、未审核或已禁用");
        }
        return supplierSnapshot(rows.get(0));
    }

    private Map<String, Object> lockRequisition(String billNo) {
        var rows = jdbcTemplate.queryForList("""
            SELECT id::text AS id,
                   bill_no AS "billNo",
                   bill_date AS "billDate",
                   department,
                   owner_name AS "ownerName",
                   status, source_type,
                   version
            FROM purchase_requisition
            WHERE bill_no = ?
            FOR UPDATE
            """, billNo);
        if (rows.isEmpty()) {
            throw notFound("采购申请不存在");
        }
        if ("LEGACY_UNKNOWN".equals(rows.getFirst().get("source_type")))
            throw conflict("历史请购来源不明，仅可查询");
        return rows.get(0);
    }

    private List<Map<String, Object>> lockRequisitionLines(Object requisitionId) {
        return jdbcTemplate.queryForList("""
            SELECT id::text AS id,
                   line_no AS "lineNo",
                   product_id::text AS "productId", warehouse_id::text AS "warehouseId",
                   qty,
                   COALESCE(ordered_qty, 0) AS "orderedQty",
                   COALESCE(planned_qty, 0) AS "plannedQty"
            FROM purchase_requisition_line
            WHERE requisition_id = ?::uuid
            ORDER BY id
            FOR UPDATE
            """, requisitionId);
    }

    private void transitionLocked(
        Map<String, Object> header,
        BillStatus from,
        BillStatus to,
        String conflictMessage
    ) {
        var updated = jdbcTemplate.update("""
            UPDATE purchase_requisition
            SET status = ?,
                updated_at = now(),
                version = version + 1
            WHERE id = ?::uuid
              AND status = ?
              AND version = ?
            """,
            to.name(),
            header.get("id"),
            from.name(),
            numberValue(header.get("version")).longValue()
        );
        if (updated != 1) {
            throw conflict(conflictMessage);
        }
    }

    private void requireStatus(Map<String, Object> header, BillStatus expected, String message) {
        if (!expected.name().equals(String.valueOf(header.get("status")))) {
            throw conflict(message);
        }
    }

    private SupplierSnapshot commonSupplier(List<SupplierSnapshot> suppliers) {
        if (suppliers == null || suppliers.isEmpty() || suppliers.get(0).id() == null) {
            return NO_SUPPLIER;
        }
        var first = suppliers.get(0);
        for (var supplier : suppliers) {
            if (supplier.id() == null || !first.id().equals(supplier.id())) {
                return NO_SUPPLIER;
            }
        }
        return first;
    }

    private String commonDepartment(List<ResolvedGeneratedLine> lines) {
        if (lines.isEmpty() || lines.get(0).department() == null) {
            return null;
        }
        var first = lines.get(0).department();
        for (var line : lines) {
            if (!first.equals(line.department())) {
                return null;
            }
        }
        return first;
    }

    private SupplierSnapshot supplierSnapshot(Map<String, Object> row) {
        return new SupplierSnapshot(
            String.valueOf(row.get("id")),
            String.valueOf(row.get("code")),
            String.valueOf(row.get("name"))
        );
    }

    private String requiredUuid(String value, String label) {
        var normalized = validationService.required(value, label);
        try {
            return UUID.fromString(normalized).toString();
        } catch (IllegalArgumentException exception) {
            throw badRequest(label + "格式不正确");
        }
    }

    private String optionalUuid(String value, String label) {
        var normalized = validationService.optionalText(value);
        if (normalized == null) {
            return null;
        }
        try {
            return UUID.fromString(normalized).toString();
        } catch (IllegalArgumentException exception) {
            throw badRequest(label + "格式不正确");
        }
    }

    private Integer positiveInteger(Integer value, String label) {
        if (value == null || value <= 0) {
            throw badRequest(label + "必须大于 0");
        }
        return value;
    }

    private static BigDecimal decimalValue(Object value) {
        if (value instanceof BigDecimal decimal) {
            return decimal;
        }
        if (value instanceof Number number) {
            return new BigDecimal(number.toString());
        }
        throw new IllegalStateException("数量字段不是数值");
    }

    private Number numberValue(Object value) {
        if (value instanceof Number number) {
            return number;
        }
        throw new IllegalStateException("version 字段不是数值");
    }

    private ResponseStatusException badRequest(String message) {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, message);
    }

    private ResponseStatusException conflict(String message) {
        return new ResponseStatusException(HttpStatus.CONFLICT, message);
    }

    private ResponseStatusException notFound(String message) {
        return new ResponseStatusException(HttpStatus.NOT_FOUND, message);
    }

    public record GeneratedLine(
        String sourcePlanLineId,
        Integer sourcePlanLineNo,
        String sourceTaskId,
        Integer sourceLevel,
        String sourceBomLineId,
        String sourceBomCode,
        Integer sourceBomVersionNo,
        Integer sourceBomLineNo,
        String sourceBomPath,
        String productId,
        String productCode,
        String productName,
        String productSpec,
        String productUnit,
        BigDecimal netWeight,
        BigDecimal grossWeight,
        String warehouseId,
        String supplierId,
        String supplierCode,
        String supplierName,
        BigDecimal qty,
        LocalDate planDeliveryDate,
        String department
    ) {
    }

    public record PurchaseRequisitionDraftRequest(
        String billNo,
        @com.fasterxml.jackson.annotation.JsonAlias("expectedVersion") Long version,
        List<PurchaseRequisitionLineDraftRequest> lines,
        @com.fasterxml.jackson.annotation.JsonAlias("currencyCode") String currency,
        @JsonDeserialize(using=DecimalLiteral.class) BigDecimal exchangeRate,
        String fxStatus, String remark
    ) implements TradeSnapshots.Draft {
        public PurchaseRequisitionDraftRequest(String billNo,
                Long version,
                List<PurchaseRequisitionLineDraftRequest> lines) {
            this(billNo, version, lines, null, null, null, null);
        }

        public PurchaseRequisitionDraftRequest {
            if (lines == null || lines.isEmpty()) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "采购申请至少需要一条分录");
            }
        }
    }

    public record PurchaseRequisitionLineDraftRequest(
        String id,
        @JsonDeserialize(using=DecimalLiteral.class) BigDecimal qty,
        String supplierCode,
        @JsonDeserialize(using=DecimalLiteral.class) BigDecimal unitPrice,
        @JsonDeserialize(using=DecimalLiteral.class) BigDecimal taxRate,
        Boolean taxIncluded,
        @JsonDeserialize(using=DecimalLiteral.class) BigDecimal originalUnitPrice,
        @JsonDeserialize(using=TradeSnapshots.MappingId.class) java.util.UUID partnerMappingId,
        Long mappingVersion,
        Long priceVersion,
        String priceSource,
        String partnerMaterialCode,
        String partnerMaterialName,
        @com.fasterxml.jackson.annotation.JsonAlias("currency") String currencyCode,
        @JsonDeserialize(using=DecimalLiteral.class) BigDecimal exchangeRate,
        String fxStatus,
        java.util.UUID supplierId, String productId, String productCode, String warehouseCode,
        LocalDate needDate, LocalDate planDeliveryDate, String lineRemark
    ) implements TradeSnapshots.Line {
        public PurchaseRequisitionLineDraftRequest(String id,
                BigDecimal qty,
                String supplierCode) {
            this(id, qty, supplierCode, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null);
        }

        PurchaseRequisitionLineDraftRequest identified(String key) {
            return new PurchaseRequisitionLineDraftRequest(key,qty,supplierCode,unitPrice,taxRate,taxIncluded,
                originalUnitPrice,partnerMappingId,mappingVersion,priceVersion,priceSource,partnerMaterialCode,
                partnerMaterialName,currencyCode,exchangeRate,fxStatus,supplierId,productId,productCode,
                warehouseCode,needDate,planDeliveryDate,lineRemark);
        }
    }

    private record SupplierSnapshot(String id, String code, String name) {
    }

    private record ResolvedGeneratedLine(
        int lineNo,
        String sourcePlanLineId,
        String sourceTaskId,
        int sourceLevel,
        String sourceBomLineId,
        String sourceBomCode,
        Integer sourceBomVersionNo,
        Integer sourceBomLineNo,
        String sourceBomPath,
        String productId,
        String productCode,
        String productName,
        String productSpec,
        String productUnit,
        BigDecimal netWeight,
        BigDecimal grossWeight,
        String warehouseId,
        SupplierSnapshot supplier,
        BigDecimal qty,
        LocalDate planDeliveryDate,
        String department
    ) {
    }

    private record DraftLineChange(String id, BigDecimal qty, SupplierSnapshot supplier) {
    }

}

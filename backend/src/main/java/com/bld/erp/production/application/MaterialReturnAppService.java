package com.bld.erp.production.application;
import com.bld.erp.masterdata.application.PartnerPriceWriter.DecimalLiteral;
import com.fasterxml.jackson.databind.annotation.JsonDeserialize;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import com.bld.erp.inventory.application.InventoryPostingCommand;
import com.bld.erp.inventory.application.InventoryPostingCommand.PostingAction;
import com.bld.erp.inventory.application.InventoryTraceLifecycleService;
import com.bld.erp.shared.application.DocumentSourceProjection;
import com.bld.erp.shared.application.BillLifecycleService;
import com.bld.erp.shared.application.BillLifecycleService.SourceLineIdQuantityDemand;
import com.bld.erp.shared.application.BillLifecycleService.SourceLineIdQuantityGuard;
import com.bld.erp.shared.application.NumberingService;
import com.bld.erp.shared.application.OperationLogCommand;
import com.bld.erp.shared.application.OperationLogService;
import com.bld.erp.shared.application.PostingContext;
import com.bld.erp.shared.application.PostingPipeline;
import com.bld.erp.shared.application.ValidationService;
import org.springframework.http.HttpStatus;
import com.bld.erp.system.tenant.TenantContext;
import com.bld.erp.system.tenant.TenantJdbc;
import com.bld.erp.system.tenant.TenantTransactional;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

@Service
public class MaterialReturnAppService {
    @org.springframework.beans.factory.annotation.Autowired
    private com.bld.erp.shared.application.DocumentDateGuard dateGuard;

    public static final String TABLE = "production_material_return";
    private static final String SOURCE_TYPE = "PRODUCTION_MATERIAL_RETURN";
    private static final SourceLineIdQuantityGuard QUANTITY_GUARD = new SourceLineIdQuantityGuard(
        "production_material_issue", "production_material_issue_line", "issue_id", "id", "qty",
        TABLE, "production_material_return_line", "return_id", "source_issue_line_id", "qty",
        "来源领料未审核、已冻结/关闭或来源行已变化，不能退料", "退料数量不能超过来源领料行剩余可退量");
    private final TenantJdbc jdbc;
    private final ValidationService validation;
    private final NumberingService numbering;
    private final BillLifecycleService lifecycle;
    private final PostingPipeline posting;
    private final OperationLogService log;
    private final InventoryTraceLifecycleService trace;
    private final MaterialIssueAppService issues;
    private final ProductionMaterialQuantityService quantities;

    public MaterialReturnAppService(TenantJdbc jdbc, ValidationService validation, NumberingService numbering,
            BillLifecycleService lifecycle, PostingPipeline posting, OperationLogService log,
            InventoryTraceLifecycleService trace, MaterialIssueAppService issues, ProductionMaterialQuantityService quantities) {
        this.jdbc=jdbc; this.validation=validation; this.numbering=numbering; this.lifecycle=lifecycle;
        this.posting=posting; this.log=log; this.trace=trace; this.issues=issues; this.quantities=quantities;
    }

    /** Shared by preview and SQL source selector. Aliases i (issue) and t (task) are fixed. */
    public static String eligibleSourceSql() {
        return """
            i.status='AUDITED' AND i.close_status='OPEN' AND i.frozen_status='NORMAL'
            AND i.red_source_bill_id IS NULL AND t.status='AUDITED' AND t.close_status='OPEN'
            AND t.frozen_status='NORMAL'
            AND NOT EXISTS (SELECT FROM production_task_parent_line line WHERE line.id=t.id AND (line.closed OR line.frozen))
            AND NOT EXISTS (SELECT 1 FROM production_material_issue red WHERE red.red_source_bill_id=i.id AND red.status<>'VOID')
            AND NOT EXISTS (SELECT 1 FROM production_material_scrap scrap WHERE scrap.source_issue_id=i.id AND scrap.status<>'VOID')
            """;
    }

    public static String sourceLinesSql() {
        return sourceLinesSql(true);
    }

    private static String sourceLinesSql(boolean display) {
        return ProductionSnapshotSql.project("""
            SELECT l.id::text AS id, l.id::text AS "sourceIssueLineId", i.id::text AS "sourceIssueId",
                i.bill_no AS "billNo", i.bill_no AS "sourceOrderNo", (SELECT h.bill_no FROM production_task_parent_line x JOIN production_task h ON h.id=x.task_id WHERE x.id=t.id) AS "taskNo",t.id::text AS "parentLineId",
                (SELECT x.line_no FROM production_task_parent_line x WHERE x.id=t.id) AS "parentLineNo",
                to_char(i.created_at AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD') AS "billDate",
                l.line_no AS "lineNo", l.line_no AS "sourceLineNo", l.product_id::text AS "productId",
                l.warehouse_id::text AS "warehouseId", p.code AS "currentProductCode", w.code AS "currentWarehouseCode",
                {display:l.product_code_snapshot} AS "productCode", {display:l.product_name_snapshot} AS "productName",
                {display:l.product_spec_snapshot} AS spec, {display:l.product_unit_snapshot} AS unit,
                l.warehouse_code_snapshot AS "warehouseCode",{current:p.name:currentProductName},{current:w.name:currentWarehouseName},
                {display:l.warehouse_name_snapshot} AS "warehouseName", l.qty AS "issueQty", l.unit_price AS "unitPrice",
                t.qty AS "taskQty", t.completed_qty AS "completedQty", s.issued_qty AS "taskNetIssuedQty",
                retained.consumed_retained AS "minimumRetainedQty", l.qty-COALESCE(returned.qty,0) AS "sourceRemainingQty",
                CASE WHEN retained.consumed_retained IS NOT NULL THEN GREATEST(s.issued_qty-retained.consumed_retained-retained.task_loss,0) END AS "taskReturnableQty",
                quota.remaining_qty AS "remainingQty", COALESCE(returned.qty,0) AS "returnedQty",
                COALESCE(l.line_remark,'') AS "lineRemark", {display:i.workshop_name_snapshot} AS department,
                   (SELECT name FROM md_production_department WHERE code=t.department_code) AS "currentDepartmentName"
            FROM production_material_issue_line l JOIN production_material_issue i ON i.id=l.issue_id
            JOIN production_task t ON t.id=i.task_id JOIN md_product p ON p.id=l.product_id JOIN md_warehouse w ON w.id=l.warehouse_id
            JOIN production_task_material_snapshot s ON s.task_id=t.id AND s.issue_strategy='ISSUE' AND s.line_no=l.line_no AND s.product_id=l.product_id
            CROSS JOIN LATERAL (SELECT t.completed_qty+%s AS effective, %s AS task_loss) output
            LEFT JOIN LATERAL (SELECT CASE WHEN t.qty>0 AND output.effective BETWEEN 0 AND
                CASE WHEN t.completion_policy_version IS NOT NULL THEN GREATEST(t.qty,t.completion_limit) ELSE t.qty END
                AND s.required_qty>=0 AND s.issued_qty>=0
                AND (s.issued_qty-output.task_loss)*t.qty>=s.required_qty*output.effective
                AND NOT EXISTS (SELECT 1 FROM production_task_material_snapshot other
                    WHERE other.task_id=t.id AND other.issue_strategy='ISSUE' AND (other.required_qty<0 OR other.issued_qty<0
                        OR (other.issued_qty-%s)*t.qty<other.required_qty*output.effective))
                THEN greatest(s.reconciled_qty,%s) END AS consumed_retained, output.task_loss) retained ON TRUE
            LEFT JOIN LATERAL (SELECT SUM(rl.qty) AS qty FROM production_material_return_line rl
                JOIN production_material_return r ON r.id=rl.return_id
                WHERE rl.source_issue_line_id=l.id AND r.status='AUDITED') returned ON TRUE
            -- Attribute reconciled consumption to older lots first. A later reissue
            -- must not reopen the consumed portion of an earlier source line.
            LEFT JOIN LATERAL (
                SELECT coalesce(sum(prev.qty-coalesce(ret.qty,0)-(
                    SELECT coalesce(sum(sl.scrap_qty),0) FROM production_material_scrap_line sl
                    JOIN production_material_scrap sh ON sh.id=sl.scrap_id AND sh.status='AUDITED'
                    WHERE sl.source_issue_line_id=prev.id AND sh.source_issue_id=older.id)),0) AS qty
                FROM production_material_issue older JOIN production_material_issue_line prev ON prev.issue_id=older.id
                LEFT JOIN LATERAL (SELECT sum(rl.qty) AS qty FROM production_material_return_line rl
                    JOIN production_material_return r ON r.id=rl.return_id
                    WHERE rl.source_issue_line_id=prev.id AND r.status='AUDITED') ret ON TRUE
                WHERE older.task_id=t.id AND older.status='AUDITED' AND older.red_source_bill_id IS NULL
                  AND (older.created_at,older.id)<(i.created_at,i.id) AND prev.line_no=l.line_no AND prev.product_id=l.product_id
                  AND NOT EXISTS (SELECT FROM production_material_issue red WHERE red.red_source_bill_id=older.id AND red.status='AUDITED')
            ) earlier ON TRUE
            LEFT JOIN LATERAL (SELECT CASE WHEN retained.consumed_retained IS NOT NULL
                THEN GREATEST(LEAST(l.qty-COALESCE(returned.qty,0)-greatest(retained.consumed_retained-earlier.qty,0),s.issued_qty-retained.consumed_retained-retained.task_loss),0)
                END AS remaining_qty) quota ON TRUE
            """,display).formatted(ProductionMaterialQuantityService.scrapSql("t"),
                ProductionMaterialQuantityService.lossSql("s"),ProductionMaterialQuantityService.lossSql("other"),
                ProductionMaterialQuantityService.minimumRetainedSql("s.required_qty","output.effective","t.qty"));
    }

    public Map<String,Object> preview(String sourceBillNo) {
        TenantContext.requireTenant();
        var source = sourceByBillNo(sourceBillNo);
        requireEligible(source);
        var rows=jdbc.queryForList(sourceLinesSql()+" WHERE i.id=?::uuid AND l.qty>0 AND quota.remaining_qty>0 ORDER BY l.line_no",source.get("id"));
        if(rows.isEmpty()) throw conflict("来源领料单没有剩余可退行，已核销用料不能退回");
        for(var row:rows) { row.put("qty",row.get("remainingQty")); row.put("lineRemark",""); }
        return Map.of("action","PREVIEW","parentLineId",source.get("parentLineId"),
            "document",DocumentSourceProjection.projectRow("material-return-preview-document",Map.of("billNo","","sourceOrderNo",source.get("billNo"),
                "taskNo",source.get("taskNo"),"billDate",com.bld.erp.shared.application.AccountTimeZone.today().toString(),
                "status","DRAFT","department",source.get("department"))),
            "productInfo",parentProduct(source.get("parentLineId")),
            "lines",DocumentSourceProjection.projectRows("material-return-source-selector",rows));
    }

    public Map<String,Object> detail(String billNo) {
        TenantContext.requireTenant();
        var header=header(billNo,false);
        return Map.of("action","DETAIL","document", com.bld.erp.shared.application.DocumentHeader.enrich(jdbc,"production_material_return",header),"productInfo",parentProduct(header.get("parentLineId")),"lines",lines(header.get("id")));
    }

    private Map<String,Object> parentProduct(Object parentLineId) {
        return jdbc.queryForMap(ProductionSnapshotSql.read("""
            SELECT {display:t.product_code_snapshot} AS "productCode",{display:t.product_name_snapshot} AS "productName",
                   {display:t.product_spec_snapshot} AS spec,{display:t.product_unit_snapshot} AS unit,
                   t.warehouse_code_snapshot AS "warehouseCode",{display:t.warehouse_name_snapshot} AS "warehouseName",
                   {current:w.name:currentWarehouseName},{current:p.name:currentProductName},
                   t.qty AS "taskQty",greatest(0,t.qty-t.completed_qty-%s) AS "remainingQty",
                   {display:t.bom_code_snapshot} AS "bomCode",t.bom_version_no AS "bomVersionNo"
            FROM production_task t JOIN md_product p ON p.id=t.product_id JOIN md_warehouse w ON w.id=t.warehouse_id
            WHERE t.id=?::uuid
            """.formatted(ProductionMaterialQuantityService.scrapSql("t"))),parentLineId);
    }

    @TenantTransactional
    public Map<String,Object> saveDraft(ReturnDraftRequest request) {
        TenantContext.requireTenant();
        if(request==null) throw bad("退料草稿不能为空");
        var source=sourceByBillNo(request.sourceOrderNo());
        var requestedBillNo=validation.optionalText(request.billNo());
        var existing=requestedBillNo==null ? List.<Map<String,Object>>of() : jdbc.queryForList(
            "SELECT id::text AS id,source_issue_id::text AS source,status FROM production_material_return WHERE bill_no=?",requestedBillNo);
        if(!existing.isEmpty() && (!"DRAFT".equals(existing.getFirst().get("status")) || !source.get("id").equals(existing.getFirst().get("source"))))
            throw conflict("只能保存同一来源的退料草稿，已保存单据不能更换来源");
        var requested=validatedLines(request.lines());
        var currentId=existing.isEmpty()?null:String.valueOf(existing.getFirst().get("id"));
        lockSource(source,requested.stream().map(line->new SourceLineIdQuantityDemand(line.sourceIssueLineId(),line.qty())).toList(),currentId);
        dateGuard.check("production_material_return",request.billNo(),request.billDate());
        var sourceRows=jdbc.queryForList(sourceLinesSql(false)+" WHERE i.id=?::uuid ORDER BY l.line_no",source.get("id"));
        var validated=new ArrayList<Map<String,Object>>();
        for(var line:requested) {
            var original=sourceRows.stream().filter(row->row.get("sourceIssueLineId").equals(line.sourceIssueLineId())).findFirst()
                .orElseThrow(()->conflict("退料来源行不属于所选领料单"));
            var productCode=ProductionSnapshots.requiredSource(original.get("productCode"));
            var warehouseCode=ProductionSnapshots.requiredSource(original.get("warehouseCode"));
            if(!java.util.Objects.equals(productCode,line.productCode()) || !java.util.Objects.equals(warehouseCode,line.warehouseCode())
                    || (line.unit()!=null && !line.unit().equals(original.get("unit")))
                    || (line.productId()!=null && !line.productId().isBlank() && !line.productId().equals(original.get("productId")))
                    || (line.warehouseId()!=null && !line.warehouseId().equals(original.get("warehouseId"))))
                throw bad("退料物料、单位和仓库必须保持原领料来源，不能替换");
            var copy=new LinkedHashMap<String,Object>(original); copy.put("qty",line.qty());
            copy.put("lineRemark",validation.optionalText(line.lineRemark())); validated.add(copy);
        }
        validateTaskAdjustment(source.get("taskId"),validated,false);
        final String billNo,id;
        if(currentId==null) {
            billNo=numbering.assignBillNo("materialReturn",requestedBillNo);
            id=jdbc.queryForObject("INSERT INTO production_material_return(bill_no,bill_date,source_issue_id,remark) VALUES (?,?,?::uuid,?) RETURNING id::text",
                String.class,billNo,request.billDate()==null?com.bld.erp.shared.application.AccountTimeZone.today():request.billDate(),source.get("id"),validation.optionalText(request.remark()));
        } else {
            var locked=header(requestedBillNo,true);
            if(!"DRAFT".equals(locked.get("status"))) throw conflict("退料单已被其他操作审核，请刷新");
            billNo=requestedBillNo; id=currentId;
            trace.assertNoPostingHistory(id);
            jdbc.update("DELETE FROM production_material_return_line WHERE return_id=?::uuid",id);
            jdbc.update("UPDATE production_material_return SET bill_date=coalesce(?,bill_date),remark=?,updated_at=now(),version=version+1 WHERE id=?::uuid",
                request.billDate(),validation.optionalText(request.remark()),id);
        }
        int lineNo=0;
        for(var row:validated) {
            var qty=(BigDecimal)row.get("qty"); var price=(BigDecimal)row.get("unitPrice");
            jdbc.update("""
                INSERT INTO production_material_return_line(return_id,line_no,source_issue_line_id,source_line_no,product_id,warehouse_id,
                    product_code_snapshot,product_name_snapshot,product_spec_snapshot,product_unit_snapshot,warehouse_code_snapshot,
                    issue_qty_snapshot,qty,unit_price,amount,line_remark)
                VALUES (?::uuid,?,?::uuid,?,?::uuid,?::uuid,?,?,?,?,?,?,?,?,?,?)
                """,id,++lineNo,row.get("sourceIssueLineId"),row.get("sourceLineNo"),row.get("productId"),row.get("warehouseId"),
                ProductionSnapshots.requiredSource(row.get("productCode")),
                ProductionSnapshots.requiredSource(row.get("productName")),
                ProductionSnapshots.optionalSource(row.get("spec")),
                ProductionSnapshots.requiredSource(row.get("unit")),
                ProductionSnapshots.requiredSource(row.get("warehouseCode")),row.get("issueQty"),qty,price,
                qty.multiply(price).setScale(2,RoundingMode.HALF_UP),row.get("lineRemark"));
        }
        log(id,billNo,"SAVE_MATERIAL_RETURN_DRAFT", "DRAFT");
        return header(billNo,false);
    }

    @TenantTransactional
    public Map<String,Object> audit(String billNo) {
        TenantContext.requireTenant();
        ProductionPostingLocks.enter(jdbc);
        var preliminary=header(billNo,false);
        if(!"DRAFT".equals(preliminary.get("status"))) throw conflict("只有草稿可以审核");
        var rows=lines(preliminary.get("id"));
        var source=sourceByBillNo(String.valueOf(preliminary.get("sourceOrderNo")));
        lockSource(source,demands(rows,false),String.valueOf(preliminary.get("id")));
        var locked=header(billNo,true);
        if(!"DRAFT".equals(locked.get("status"))) throw conflict("只有草稿可以审核");
        if(!locked.get("version").equals(preliminary.get("version"))) throw conflict("退料草稿已变化，请刷新");
        rows=lines(locked.get("id"));
        validateSavedSource(rows,source);
        adjustTask(source.get("taskId"),rows,false);
        post(locked,rows,false);
        jdbc.update("UPDATE production_material_return SET status='AUDITED',audited_at=now(),updated_at=now(),version=version+1 WHERE id=?::uuid",locked.get("id"));
        log(String.valueOf(locked.get("id")),billNo,"AUDIT_MATERIAL_RETURN","AUDITED");
        return header(billNo,false);
    }

    @TenantTransactional
    public Map<String,Object> reverse(String billNo) {
        TenantContext.requireTenant();
        ProductionPostingLocks.enter(jdbc);
        var preliminary=header(billNo,false);
        if(!"AUDITED".equals(preliminary.get("status"))) throw conflict("只有已审核退料单可以反审核");
        var rows=lines(preliminary.get("id"));
        var source=sourceByBillNo(String.valueOf(preliminary.get("sourceOrderNo")));
        lockSource(source,demands(rows,true),String.valueOf(preliminary.get("id")));
        var locked=header(billNo,true);
        if(!"AUDITED".equals(locked.get("status")) || !locked.get("version").equals(preliminary.get("version"))) throw conflict("退料单状态已变化，请刷新");
        validateSavedSource(rows,source);
        adjustTask(source.get("taskId"),rows,true);
        post(locked,rows,true);
        jdbc.update("UPDATE production_material_return SET status='DRAFT',reversed_at=now(),updated_at=now(),version=version+1 WHERE id=?::uuid",locked.get("id"));
        ProductionMaterialQuantityService.checkReplacement(jdbc,source.get("taskId"));
        log(String.valueOf(locked.get("id")),billNo,"REVERSE_MATERIAL_RETURN","DRAFT");
        return header(billNo,false);
    }

    @TenantTransactional
    public Map<String,Object> deleteDraft(String billNo) {
        TenantContext.requireTenant();
        var row=header(billNo,true);
        if(!"DRAFT".equals(row.get("status"))) throw conflict("只有草稿可以删除");
        trace.assertNoPostingHistory(row.get("id"));
        jdbc.update("DELETE FROM production_material_return WHERE id=?::uuid",row.get("id"));
        log(String.valueOf(row.get("id")),billNo,"DELETE_MATERIAL_RETURN_DRAFT","DELETED");
        return Map.of("billNo",billNo,"deleted",true);
    }

    private void lockSource(Map<String,Object> source,List<SourceLineIdQuantityDemand> demands,String currentId) {
        lifecycle.guardSourceLineIdQuantities(QUANTITY_GUARD,String.valueOf(source.get("id")),demands,currentId);
        var lockedSource=sourceByBillNo(String.valueOf(source.get("billNo")));
        if(!source.get("id").equals(lockedSource.get("id")) || !source.get("taskId").equals(lockedSource.get("taskId")))
            throw conflict("来源领料关联的任务已变化，请刷新后重新选择");
        quantities.lockExecutableTask(source.get("taskId"));
        requireEligible(sourceByBillNo(String.valueOf(source.get("billNo"))));
    }

    private List<SourceLineIdQuantityDemand> demands(List<Map<String,Object>> rows,boolean zero) {
        if(rows.isEmpty()) throw conflict("退料单没有分录");
        return rows.stream().map(row->new SourceLineIdQuantityDemand(String.valueOf(row.get("sourceIssueLineId")),
            zero?BigDecimal.ZERO:(BigDecimal)row.get("qty"))).toList();
    }

    private List<ReturnLineRequest> validatedLines(List<ReturnLineRequest> lines) {
        if(lines==null || lines.isEmpty()) throw bad("请选择退料来源行");
        var ids=new HashSet<String>();
        for(var line:lines) {
            if(line==null || line.sourceIssueLineId()==null) throw bad("退料来源行UUID不能为空");
            try { UUID.fromString(line.sourceIssueLineId()); } catch(IllegalArgumentException error) { throw bad("退料来源行UUID格式不正确"); }
            if(!ids.add(line.sourceIssueLineId())) throw bad("不能重复选择同一领料来源行");
            if(line.qty()==null || line.qty().signum()<=0 || line.qty().stripTrailingZeros().scale()>4 || line.qty().precision()-line.qty().scale()>14)
                throw bad("退料数量必须大于0，最多4位小数且不超过14位整数");
        }
        return List.copyOf(lines);
    }

    private void validateSavedSource(List<Map<String,Object>> rows,Map<String,Object> source) {
        for(var row:rows) {
            var count=jdbc.queryForObject("""
                SELECT count(*) FROM production_material_issue_line l
                WHERE l.id=?::uuid AND l.issue_id=?::uuid AND l.product_id=?::uuid AND l.warehouse_id=?::uuid AND l.line_no=? AND l.qty>0 AND l.product_unit_snapshot IS NOT DISTINCT FROM ?
                """,Integer.class,row.get("sourceIssueLineId"),source.get("id"),row.get("productId"),row.get("warehouseId"),row.get("sourceLineNo"),row.get("unit"));
            if(count==null || count!=1) throw conflict("退料分录与原领料来源不一致");
        }
    }

    private void validateTaskAdjustment(Object taskId,List<Map<String,Object>> rows,boolean reverse) {
        if (!reverse) {
            var available=new java.util.HashMap<String,BigDecimal>();
            for (var line:jdbc.queryForList(sourceLinesSql(false)+" WHERE i.task_id=?::uuid AND i.status='AUDITED' AND l.qty>0",taskId))
                available.put((String)line.get("sourceIssueLineId"),(BigDecimal)line.get("remainingQty"));
            for (var row:rows) {
                var quota=available.get(row.get("sourceIssueLineId"));
                if (quota==null || quota.compareTo((BigDecimal)row.get("qty"))<0)
                    throw conflict("原领料行剩余可退数量不足，已核销用料不能退回");
            }
        }
        quantities.assertMaterialDeltas(taskId,rows.stream().map(row -> new ProductionMaterialQuantityService.MaterialDelta(
            ((Number)row.get("sourceLineNo")).intValue(),String.valueOf(row.get("productId")),
            reverse ? (BigDecimal)row.get("qty") : ((BigDecimal)row.get("qty")).negate())).toList());
    }

    private void adjustTask(Object taskId,List<Map<String,Object>> rows,boolean reverse) {
        validateTaskAdjustment(taskId,rows,reverse);
        for(var row:rows) {
            var qty=(BigDecimal)row.get("qty"); var delta=reverse?qty:qty.negate();
            int updated=jdbc.update("""
                UPDATE production_task_material_snapshot SET issued_qty=issued_qty+?
                WHERE task_id=?::uuid AND line_no=? AND product_id=?::uuid
                  AND issue_strategy='ISSUE' AND issued_qty+? >= reconciled_qty
                """,delta,taskId,row.get("sourceLineNo"),row.get("productId"),delta);
            if(updated!=1) throw conflict(reverse?"退料后已再次领料或任务数量已变化，反审核会超出需领量":"任务净已领量不足或来源快照已变化，不能退料");
        }
        issues.refreshTaskIssuedSets(taskId);
    }

    private void post(Map<String,Object> header,List<Map<String,Object>> rows,boolean reverse) {
        ProductionPostingLocks.RETURN.acquire(jdbc,String.valueOf(header.get("billNo")),"PRODUCTION_RETURN");
        for(var row:rows) {
            var quantity=(BigDecimal)row.get("qty");
            posting.post(PostingContext.inventory(InventoryPostingCommand.document(
                String.valueOf(row.get("currentProductCode")),String.valueOf(row.get("currentWarehouseCode")),
                reverse?quantity.negate():quantity, reverse?"PRODUCTION_RETURN_REVERSE":"PRODUCTION_RETURN",SOURCE_TYPE,
                header.get("id"),row.get("id"),String.valueOf(header.get("billNo")),header.get("billDate"),
                reverse?PostingAction.REVERSE:PostingAction.AUDIT)));
        }
    }

    private Map<String,Object> sourceByBillNo(String billNo) {
        var rows=jdbc.queryForList(ProductionSnapshotSql.read("""
            SELECT i.id::text AS id,i.bill_no AS "billNo",i.task_id::text AS "taskId",(SELECT h.bill_no FROM production_task_parent_line x JOIN production_task h ON h.id=x.task_id WHERE x.id=t.id) AS "taskNo",t.id::text AS "parentLineId",
                (SELECT x.line_no FROM production_task_parent_line x WHERE x.id=t.id) AS "parentLineNo",
                {display:t.department_name_snapshot} AS department,(%s) AS eligible
            FROM production_material_issue i JOIN production_task t ON t.id=i.task_id WHERE i.bill_no=?
            """).formatted(eligibleSourceSql()),validation.required(billNo,"来源领料单号"));
        if(rows.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND,"来源领料单不存在");
        return rows.getFirst();
    }

    private void requireEligible(Map<String,Object> source) {
        if(!Boolean.TRUE.equals(source.get("eligible"))) throw conflict("来源领料或任务未审核、已关闭或冻结，请先反关闭或解冻；报废或红冲关联的领料不能退料");
    }

    private Map<String,Object> header(String billNo,boolean lock) {
        var rows=jdbc.queryForList(ProductionSnapshotSql.read("""
            SELECT r.id::text AS id,r.bill_no AS "billNo",r.version,r.source_issue_id::text AS "sourceIssueId",
                i.bill_no AS "sourceOrderNo",(SELECT h.bill_no FROM production_task_parent_line x JOIN production_task h ON h.id=x.task_id WHERE x.id=t.id) AS "taskNo",t.id::text AS "parentLineId",
                (SELECT x.line_no FROM production_task_parent_line x WHERE x.id=t.id) AS "parentLineNo",to_char(r.bill_date,'YYYY-MM-DD') AS "billDate",
                {display:r.workshop_name_snapshot} AS department,
                   (SELECT name FROM md_production_department WHERE code=t.department_code) AS "currentDepartmentName",COALESCE(r.remark,'') AS remark,
                r.status,r.close_status AS "closeStatus",r.frozen_status AS "frozenStatus",
                {display:r.workshop_name_snapshot} AS customer,'' AS "customerCode",{display:r.operator_name_snapshot} AS "ownerName",
                {display:r.auditor_name_snapshot} AS "auditorName"
            FROM production_material_return r JOIN production_material_issue i ON i.id=r.source_issue_id
            JOIN production_task t ON t.id=i.task_id WHERE r.bill_no=?
            """)+(lock?" FOR UPDATE OF r":""),validation.required(billNo,"退料单号"));
        if(rows.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND,"生产退料单不存在");
        return rows.getFirst();
    }

    private List<Map<String,Object>> lines(Object id) {
        return jdbc.queryForList(ProductionSnapshotSql.read("""
            SELECT i.bill_no AS "sourceOrderNo",l.id::text AS id,l.line_no AS "lineNo",l.source_issue_line_id::text AS "sourceIssueLineId",
                l.source_line_no AS "sourceLineNo",l.product_id::text AS "productId",l.warehouse_id::text AS "warehouseId",
                l.product_code_snapshot AS "productCode",{display:l.product_name_snapshot} AS "productName",{display:l.product_spec_snapshot} AS spec,
                {display:l.product_unit_snapshot} AS unit,l.warehouse_code_snapshot AS "warehouseCode",l.issue_qty_snapshot AS "issueQty",
                facts."taskQty",facts."completedQty",facts."taskNetIssuedQty",facts."minimumRetainedQty",
                facts."sourceRemainingQty",facts."taskReturnableQty",facts."remainingQty",facts."returnedQty",
                l.qty,l.unit_price AS "unitPrice",l.amount,
                COALESCE(l.line_remark,'') AS "lineRemark",p.code AS "currentProductCode",w.code AS "currentWarehouseCode",
                {display:l.warehouse_name_snapshot} AS "warehouseName",
                {current:p.name:currentProductName},{current:w.name:currentWarehouseName}
            FROM production_material_return_line l JOIN md_product p ON p.id=l.product_id JOIN md_warehouse w ON w.id=l.warehouse_id
            JOIN production_material_return h ON h.id=l.return_id JOIN production_material_issue i ON i.id=h.source_issue_id
            LEFT JOIN (%s) facts ON facts."sourceIssueLineId"=l.source_issue_line_id::text
                AND facts."sourceIssueId"=h.source_issue_id::text AND facts."productId"=l.product_id::text
                AND facts."warehouseId"=l.warehouse_id::text AND facts."sourceLineNo"=l.source_line_no
            WHERE l.return_id=?::uuid ORDER BY l.line_no
            """).formatted(sourceLinesSql()),id);
    }

    private void log(String id,String billNo,String action,String status) {
        log.logCurrent(OperationLogCommand.success("PRODUCTION",action,TABLE,UUID.fromString(id),billNo,Map.of(),
            OperationLogCommand.state(OperationLogCommand.StateField.STATUS,status)));
    }
    private static ResponseStatusException bad(String message) { return new ResponseStatusException(HttpStatus.BAD_REQUEST,message); }
    private static ResponseStatusException conflict(String message) { return new ResponseStatusException(HttpStatus.CONFLICT,message); }
    public record ReturnDraftRequest(String billNo,String sourceOrderNo,LocalDate billDate,String remark,List<ReturnLineRequest> lines) { }
    public record ReturnLineRequest(String sourceIssueLineId,String productCode,String warehouseCode,@JsonDeserialize(using=DecimalLiteral.Measurement.class) BigDecimal qty,String lineRemark,
                                    String unit,String productId,String warehouseId) {
        public ReturnLineRequest(String id,String product,String warehouse,BigDecimal qty,String remark) {
            this(id,product,warehouse,qty,remark,null,null,null);
        }
    }
}

package com.jdy.erp.production.application;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.jdy.erp.production.application.ProductionNetting.Step;
import com.jdy.erp.purchase.application.PurchaseRequisitionAppService;
import com.jdy.erp.purchase.application.PurchaseRequisitionAppService.GeneratedLine;
import com.jdy.erp.system.tenant.TenantJdbc;
import com.jdy.erp.system.tenant.TenantTransactional;
import java.math.BigDecimal;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.web.server.ResponseStatusException;

@Service
public class ProductionConfirmationService {
    private final TenantJdbc db;
    private final ProductionPreviewService previews;
    private final ProductionTaskAppService tasks;
    private final PurchaseRequisitionAppService purchases;
    private final ObjectMapper json;

    public ProductionConfirmationService(TenantJdbc db,ProductionPreviewService previews,
            ProductionTaskAppService tasks,PurchaseRequisitionAppService purchases,ObjectMapper json) {
        this.db=db;
        this.previews=previews;
        this.tasks=tasks;
        this.purchases=purchases;
        this.json=json;
    }

    static ResponseStatusException retired() {
        return new ResponseStatusException(HttpStatus.CONFLICT,"请从生产计划净缺口试算确认生成任务，已有任务不得更改来源或数量");
    }

    private static ResponseStatusException conflict() {
        return new ResponseStatusException(HttpStatus.CONFLICT,"计划、来源或供需已变化，请核对后重新试算");
    }

    @TenantTransactional(propagation=Propagation.MANDATORY)
    public Map<String,Object> generate(String no,JsonNode body,boolean purchase) {
        tasks.requireStandardPlan(no);
        var input=body.path("preview");
        String id=input.path("targetPlanId").asText("").toLowerCase(Locale.ROOT);
        if (!Boolean.TRUE.equals(db.queryForObject("""
            SELECT EXISTS(SELECT FROM production_plan p WHERE p.id::text=? AND p.bill_no=?
              AND p.status='AUDITED' AND p.close_status='OPEN' AND p.frozen_status='NORMAL'
              AND NOT EXISTS(SELECT FROM production_plan_line l
                LEFT JOIN sales_order_line s ON s.id=l.source_sales_order_line_id
                LEFT JOIN sales_order o ON o.id=s.order_id
                WHERE l.plan_id=p.id AND (l.line_close_status<>'OPEN' OR l.line_frozen_status<>'NORMAL'
                  OR l.bom_revision IS NULL OR (p.source_type='SALES' AND (o.id IS NULL
                  OR o.id<>l.source_sales_order_id OR o.bill_no<>l.source_sales_order_no
                  OR o.status<>'AUDITED' OR o.close_status<>'OPEN' OR o.frozen_status<>'NORMAL'
                  OR s.line_close_status<>'OPEN' OR s.line_frozen_status<>'NORMAL'
                  OR s.product_id<>l.product_id OR s.product_unit_snapshot IS DISTINCT FROM l.product_unit_snapshot
                  OR s.qty<(SELECT sum(x.planned_qty) FROM production_plan_line x JOIN production_plan h
                    ON h.id=x.plan_id WHERE h.status<>'VOID' AND x.source_sales_order_line_id=s.id))))))
            """,Boolean.class,id,no))) throw conflict();
        try {
            var steps=previews.confirmed(input,body.path("previewToken").textValue(),purchase);
            return purchase ? requisition(id,no,steps) : release(id,no,steps);
        } catch (BomQuantityPolicy.InvalidQuantity ex) {
            throw conflict();
        }
    }

    private Map<String,Object> product(Step s) {
        return db.queryForMap("""
            SELECT p.id AS "productId",p.code AS "productCode",p.name AS "productName",p.spec,p.unit,
              p.net_weight AS "netWeight",p.gross_weight AS "grossWeight",d.code AS "departmentCode",
              p.default_supplier_id AS "supplierId"
            FROM md_product p LEFT JOIN md_production_department d
              ON d.id=p.default_workshop_id AND d.enabled AND d.audit_status='AUDITED'
            WHERE p.id=?
            """,s.key().product());
    }

    private Map<String,Object> requisition(String id,String no,List<Step> steps) {
        if (Boolean.TRUE.equals(db.queryForObject("""
            SELECT EXISTS(SELECT FROM purchase_requisition r LEFT JOIN purchase_requisition_line l ON l.requisition_id=r.id
              LEFT JOIN production_plan_line pl ON pl.id=l.source_plan_line_id WHERE r.status<>'VOID'
              AND ?::uuid IN (r.source_plan_id,l.source_plan_id,pl.plan_id))
            """,Boolean.class,id))) throw conflict();
        var lines=new ArrayList<GeneratedLine>();
        for (var s:steps) {
            if (!s.purchased() || s.gap().numerator().signum()==0) continue;
            if (s.path().length()>1000 || s.header()==null) throw conflict();
            if (Boolean.TRUE.equals(db.queryForObject("""
                SELECT EXISTS(SELECT FROM purchase_requisition_line l JOIN purchase_requisition r ON r.id=l.requisition_id
                  WHERE r.status='DRAFT' AND l.product_id=? AND l.warehouse_id=?)
                """,Boolean.class,s.key().product(),s.key().warehouse())))
                throw new ResponseStatusException(HttpStatus.CONFLICT,"同物料同仓库已有待审请购，请先核对");
            var p=product(s);
            lines.add(new GeneratedLine(s.planLineId().toString(),s.lineNo(),Objects.toString(s.taskId(),null),
                s.path().split("/").length-1,s.edge().get("edge").toString(),(String)s.header().get("bom_code"),
                (Integer)s.header().get("version_no"),(Integer)s.edge().get("edge_no"),s.path(),
                s.key().product().toString(),(String)p.get("productCode"),(String)p.get("productName"),
                (String)p.get("spec"),(String)p.get("unit"),(BigDecimal)p.get("netWeight"),(BigDecimal)p.get("grossWeight"),
                s.key().warehouse().toString(),Objects.toString(p.get("supplierId"),null),null,null,
                ProductionNetting.executable(s.gap()),s.due(),s.department()));
        }
        if (lines.isEmpty()) throw new ResponseStatusException(HttpStatus.CONFLICT,"没有可请购的外购净缺口");
        var result=purchases.createLocked(id,no,lines);
        return Map.of("planNo",no,"requisitionNo",result.get("billNo"));
    }

    private Map<String,Object> release(String id,String no,List<Step> steps) {
        var batch=UUID.randomUUID();
        var ids=new HashMap<String,String>();
        var created=new ArrayList<Map<String,Object>>();
        for (var s:steps) {
            if (s.taskId()!=null) continue;
            var path=s.path();
            int slash=path.lastIndexOf('/');
            String parent=slash<0?null:ids.get(path.substring(0,slash));
            if (path.length()>1000 || slash>=0 && parent==null) throw conflict();
            boolean create=s.child()!=null && s.release().numerator().signum()>0;
            String owner=parent;
            if (create) {
                var source=new LinkedHashMap<>(product(s));
                if (slash<0) {
                    source.put("departmentCode",s.department());
                    source.putAll(db.queryForMap("""
                        SELECT product_code_snapshot AS "productCode",product_name_snapshot AS "productName",
                          product_spec_snapshot AS spec,product_unit_snapshot AS unit,
                          net_weight_snapshot AS "netWeight",gross_weight_snapshot AS "grossWeight"
                        FROM production_plan_line WHERE id=?
                        """,s.planLineId()));
                }
                source.put("planId",id);
                source.put("planLineId",s.planLineId());
                source.put("planLineNo",s.lineNo());
                source.put("bomId",s.child());
                source.put("warehouseId",s.key().warehouse());
                source.put("bomCode",s.header().get("bom_code"));
                source.put("bomVersionNo",s.header().get("version_no"));
                source.put("taskQty",ProductionNetting.executable(s.release()));
                // Carry the exact basis to child edges. The four-place task quantity is a write boundary.
                source.put("exactRelease",s.release());
                source.put("sourceKind",slash<0?"PLAN_ROOT":"BOM_CHILD");
                source.put("parentTaskId",parent);
                source.put("rootTaskId",ids.get(s.planLineId().toString()));
                source.put("sourceBomLineId",slash<0?null:s.edge().get("edge"));
                source.put("sourceLevel",path.split("/").length-1);
                source.put("bomPath",path);
                var task=tasks.releaseTask(new ProductionTaskAppService.Release(source,s.due()));
                owner=task.get("id").toString();
                if (ids.put(path,owner)!=null) throw conflict();
                created.add(Map.of("id",owner,"billNo",task.get("billNo")));
            }
            var record=json.createObjectNode().put("event",create?"RELEASE":"ALLOCATION")
                .put("planLineId",s.planLineId().toString()).put("bomPath",path)
                .put("releaseId",batch.toString()).put("taskId",owner);
            if (s.header()!=null) record.put("bomId",s.header().get("id").toString())
                .put("bomVersion",s.header().get("version_no").toString()).put("revision",s.header().get("revision").toString());
            amount(record,"required",s.need());
            amount(record,"netGap",s.gap());
            amount(record,"releaseQty",s.release());
            amount(record,"projectedSurplus",ProductionNetting.minus(s.release(),s.gap()));
            amount(record,"decoupled",ProductionNetting.minus(s.need(),s.gap()));
            append(db,s.planLineId(),record.toString());
        }
        if (created.isEmpty()) throw new ResponseStatusException(HttpStatus.CONFLICT,"没有可释放的计划余量");
        return Map.of("planNo",no,"productionTasks",created);
    }

    private static void amount(com.fasterxml.jackson.databind.node.ObjectNode node,String key,BomQuantityPolicy.Fraction f) {
        node.put(key,f.display().toPlainString()).put(key+"Numerator",f.numerator().toString())
            .put(key+"Denominator",f.denominator().toString());
    }

    static void cancel(TenantJdbc db,UUID task) {
        var events=db.queryForList("""
            SELECT l.id,(r || '{"event":"VOID"}'::jsonb)::text payload
            FROM production_plan_line l,jsonb_array_elements(l.release_plan_snapshot->'releases') r
            WHERE r->>'event'='RELEASE' AND r->>'taskId'=?::text
            """,task);
        for (var row:events) append(db,(UUID)row.get("id"),(String)row.get("payload"));
    }

    private static void append(TenantJdbc db,UUID line,String payload) {
        if (db.update("""
            UPDATE production_plan_line SET
            release_plan_snapshot=coalesce(release_plan_snapshot,'{}') || jsonb_build_object('schemaVersion',1,
              'releases',coalesce(release_plan_snapshot->'releases','[]') || jsonb_build_array(?::jsonb)),
            decouple_snapshot=coalesce(decouple_snapshot,'{}') || jsonb_build_object('schemaVersion',1,
              'releases',coalesce(decouple_snapshot->'releases','[]') || jsonb_build_array(?::jsonb))
            WHERE id=? AND coalesce(release_plan_snapshot->>'schemaVersion','1')='1'
              AND coalesce(decouple_snapshot->>'schemaVersion','1')='1'
            """,payload,payload,line)!=1) throw conflict();
    }
}

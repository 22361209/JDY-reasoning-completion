package com.bld.erp.purchase.application;

import java.math.BigDecimal;
import com.bld.erp.shared.application.AccountTimeZone;
import java.util.*;
import org.springframework.stereotype.Service;
import com.bld.erp.shared.application.*;
import com.bld.erp.system.tenant.TenantJdbc;
import com.bld.erp.purchase.application.PurchaseOrderAppService.*;
import static com.bld.erp.shared.application.PurchaseWriteCoordinator.conflict;
import static com.bld.erp.shared.application.OperationLogCommand.StateField.*;

/** Called within the coordinator's locked requisition transaction. */
@Service
public class RequisitionOrders {
    public record Pick(UUID lineId,
        @com.fasterxml.jackson.databind.annotation.JsonDeserialize(using=com.bld.erp.masterdata.application.PartnerPriceWriter.DecimalLiteral.class)
        BigDecimal qty) {}
    public record Selection(boolean allRemaining,List<Pick> lines,boolean confirmDrafts) {}
    private record Key(UUID supplierId,String currencyCode,BigDecimal exchangeRate) {
        Key { exchangeRate=exchangeRate.setScale(6); }
    }
    private record Group(Key key,String supplierCode,String supplierName,List<PurchaseOrderLineRequest> lines,
                         BigDecimal total) {}
    private final TenantJdbc db;
    private final PurchaseOrderAppService orders;
    private final PurchaseAudit audit;
    private final OperationLogService logs;
    private final TaxAmountCalculator tax;

    public RequisitionOrders(TenantJdbc db,PurchaseOrderAppService orders,PurchaseAudit audit,
                             OperationLogService logs,TaxAmountCalculator tax) {
        this.db=db;
        this.orders=orders;
        this.audit=audit;
        this.logs=logs;
        this.tax=tax;
    }

    public Map<String,Object> convert(String no,Selection request,boolean preview) {
        var picks=new HashMap<UUID,BigDecimal>();
        if (request.lines()!=null) for (var pick:request.lines()) {
            if (pick==null || pick.lineId()==null || pick.qty()==null || pick.qty().signum()<=0
                    || pick.qty().scale()>4 || picks.put(pick.lineId(),pick.qty())!=null)
                throw new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.BAD_REQUEST,"请选择不同分录并填写正数，最多四位小数");
        }
        if (request.allRemaining()!=picks.isEmpty()) throw new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.BAD_REQUEST,"请选择分录或整单剩余");
        var groups=new LinkedHashMap<Key,Group>();
        var blockers=new ArrayList<Object>();
        var drafts=new ArrayList<Map<String,Object>>();
        var rows=db.queryForList("""
            SELECT l.*,r.bill_no,r.status,r.source_type,r.currency_code AS currency,r.exchange_rate AS fx,
                r.fx_status AS header_fx,s.code AS supplier,w.code AS warehouse,p.id AS valid_product,
                coalesce(l.supplier_name_snapshot,s.name) AS supplier_name,
                l.qty-coalesce((SELECT sum(d.qty) FROM purchase_order_line d JOIN purchase_order o ON o.id=d.order_id
                    WHERE o.status='AUDITED' AND (d.source_requisition_line_id=l.id OR
                        (d.source_requisition_line_id IS NULL AND d.source_requisition_no=r.bill_no
                         AND d.source_requisition_line_no=l.line_no))),0)-l.planned_qty AS available,
                EXISTS(SELECT FROM purchase_plan p LEFT JOIN purchase_plan_line pl ON pl.plan_id=p.id
                    WHERE p.retired_at IS NULL AND (p.source_requisition_id=r.id OR p.source_requisition_no=r.bill_no
                        OR pl.source_requisition_line_id=l.id OR pl.source_requisition_no=r.bill_no)) AS legacy
            FROM purchase_requisition r JOIN purchase_requisition_line l ON l.requisition_id=r.id
            LEFT JOIN md_product p ON p.id=l.product_id AND p.enabled AND p.audit_status='AUDITED' AND p.is_purchase
            LEFT JOIN md_supplier s ON s.id=l.supplier_id AND s.enabled AND s.audit_status='AUDITED'
            LEFT JOIN md_warehouse w ON w.id=l.warehouse_id AND w.enabled AND w.audit_status='AUDITED'
            WHERE r.bill_no=? ORDER BY l.supplier_id,r.currency_code,r.exchange_rate,l.line_no
            """,no);
        for (var r:rows) {
            UUID id=(UUID)r.get("id");
            var remaining=(BigDecimal)r.get("available");
            var qty=request.allRemaining()?remaining:picks.remove(id);
            if (qty==null || qty.signum()==0) continue;
            var number=(Integer)r.get("line_no");
            drafts.addAll(db.queryForList("""
                SELECT o.bill_no AS "billNo",?::int AS "lineNo",sum(d.qty) AS qty
                FROM purchase_order_line d JOIN purchase_order o ON o.id=d.order_id
                WHERE o.status='DRAFT' AND (d.source_requisition_line_id=? OR
                    (d.source_requisition_line_id IS NULL AND d.source_requisition_no=? AND d.source_requisition_line_no=?))
                GROUP BY o.bill_no ORDER BY o.bill_no
                """,number,id,no,number));
            var reasons=new ArrayList<String>();
            if (!"AUDITED".equals(r.get("status"))) reasons.add("请先审核");
            if ("LEGACY_UNKNOWN".equals(r.get("source_type")) || !"OPEN".equals(r.get("line_close_status"))
                    || !"NORMAL".equals(r.get("line_frozen_status"))) reasons.add("来源不可执行");
            if (r.get("valid_product")==null) reasons.add("物料未审核、已停用或不可采购");
            if (r.get("supplier")==null) reasons.add("缺供应商");
            if (r.get("warehouse_id")!=null && r.get("warehouse")==null) reasons.add("仓库不可用");
            var price=(BigDecimal)r.get("original_unit_price");
            if (price==null) price=(BigDecimal)r.get("unit_price");
            if (r.get("unit_price")==null || "UNPRICED".equals(r.get("price_source"))) reasons.add("待定价");
            if (!"KNOWN".equals(r.get("header_fx")) || !"KNOWN".equals(r.get("fx_status"))
                    || !Objects.equals(r.get("currency"),r.get("currency_code"))
                    || !(r.get("fx") instanceof BigDecimal fx) || !(r.get("exchange_rate") instanceof BigDecimal rateValue) || fx.compareTo(rateValue)!=0) reasons.add("汇率不明或不一致");
            if (qty.signum()<0 || qty.compareTo(remaining)>0) reasons.add("超过余量 "+remaining);
            if (Boolean.TRUE.equals(r.get("legacy"))) reasons.add("旧采购计划尚未退役");
            if (!reasons.isEmpty()) {
                blockers.add(Map.of("lineId",id,"lineNo",number,"reasons",reasons));
                continue;
            }
            var key=new Key((UUID)r.get("supplier_id"),(String)r.get("currency"),(BigDecimal)r.get("fx"));
            var group=groups.computeIfAbsent(key,k->new Group(k,(String)r.get("supplier"),
                (String)r.get("supplier_name"),new ArrayList<>(),BigDecimal.ZERO));
            var rate=(BigDecimal)r.get("tax_rate");
            boolean included=Boolean.TRUE.equals(r.get("tax_included"));
            group.lines.add(new PurchaseOrderLineRequest(r.get("product_id").toString(),null,(String)r.get("warehouse"),
                qty,price,rate,(String)r.get("line_remark"),null,no,number,Objects.toString(r.get("plan_delivery_date"),null),
                null,null,null,null,included,price,null,null,null,"SOURCE",null,null,null,null,null,id));
            groups.put(key,new Group(key,group.supplierCode,group.supplierName,group.lines,
                group.total.add(tax.calculate(qty,price,rate,included).priceTaxTotal())));
        }
        if (!picks.isEmpty()) throw conflict("请购行已变化");
        if (preview) return Map.of("groups",groups.values(),"blockers",blockers,"drafts",drafts);
        if (!blockers.isEmpty() || groups.isEmpty()) throw conflict("没有可转分录或存在阻断，请重新预览");
        if (!drafts.isEmpty() && !request.confirmDrafts()) throw conflict("存在在途草稿，请重新预览并确认");
        var ids=new ArrayList<String>();
        for (var g:groups.values()) {
            var result=orders.saveDraft(new PurchaseOrderDraftRequest(null,g.supplierCode,AccountTimeZone.today().toString(),
                null,null,g.key.currencyCode,null,g.lines,g.key.exchangeRate,"KNOWN"));
            String id=result.get("id").toString();
            ids.add(id);
            logs.logCurrent(OperationLogCommand.success("PURCHASE","SAVE","purchase_order",UUID.fromString(id),
                result.get("billNo").toString(),Map.of(),OperationLogCommand.state(VERSION,0L,STATUS,"DRAFT",
                SOURCE_NOS,List.of(no),LINE_COUNT,g.lines.size())));
        }
        return Map.of("orders",audit.orderResults(ids),"resultIds",ids,"confirmedDrafts",
            drafts.stream().map(d->d.get("billNo").toString()).distinct().sorted().toList());
    }
}

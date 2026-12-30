package com.bld.erp.production.application;

import com.bld.erp.system.tenant.*;
import java.util.*;
import java.math.BigDecimal;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;
import com.bld.erp.production.application.ProductionTaskAppService.PlanLineRequest;

@org.springframework.stereotype.Service
public class ProductionPlanSourceQuery {
    private final TenantJdbc db;
    public ProductionPlanSourceQuery(TenantJdbc db) { this.db=db; }

    private static final String SQL = """
        SELECT s.id::text AS "sourceSalesOrderId", s.bill_no AS "sourceSalesOrderNo",
          l.id::text AS "sourceSalesOrderLineId", l.line_no AS "lineNo", p.id::text AS "productId",
          p.code AS "productCode", l.product_name_snapshot AS "productName", l.product_spec_snapshot AS spec, p.unit,
          l.plan_delivery_date AS "needDate", l.qty-COALESCE(a.used,0) AS "allocatableQty"
        FROM sales_order s JOIN sales_order_line l ON l.order_id=s.id JOIN md_product p ON p.id=l.product_id
        LEFT JOIN LATERAL (
          SELECT sum(x.planned_qty) AS used FROM production_plan_line x JOIN production_plan h ON h.id=x.plan_id
          WHERE x.source_sales_order_line_id=l.id AND h.status<>'VOID' AND h.bill_no IS DISTINCT FROM ?
        ) a ON true
        WHERE s.status='AUDITED' AND s.close_status='OPEN' AND s.frozen_status='NORMAL'
          AND l.line_close_status='OPEN' AND l.line_frozen_status='NORMAL'
          AND p.audit_status='AUDITED' AND p.enabled AND p.is_produce AND p.unit=l.product_unit_snapshot
        """;

    @TenantTransactional(readOnly=true)
    public Map<String,Object> page(int page,int size,String[] terms) {
        if (page<1 || size<1 || size>100) throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"分页无效");
        var rows=db.queryForList("SELECT * FROM ("+SQL+"""
            ) t WHERE "allocatableQty">0 AND NOT EXISTS (SELECT FROM unnest(?::text[]) AS search(term)
                WHERE strpos(lower(concat_ws(' ',"sourceSalesOrderNo","productCode","productName")),lower(search.term))=0)
            ORDER BY "needDate","sourceSalesOrderNo","lineNo","sourceSalesOrderLineId" LIMIT ? OFFSET ?
            """,(Object)null,terms,size+1,(long)(page-1)*size);
        rows.forEach(row->row.put("allocatableQty",((BigDecimal)row.get("allocatableQty")).toPlainString()));
        return Map.of("rows",rows.stream().limit(size).toList(),"hasNext",rows.size()>size);
    }

    static void validate(TenantJdbc db,String no,String type,List<PlanLineRequest> lines,List<Map<String,Object>> resolved) {
        if (!Set.of("SALES","SELF").contains(type)) throw invalid();
        var sums=new HashMap<String,BigDecimal>();
        for (int i=0;i<lines.size();i++) {
            var line=lines.get(i);
            String id=line.sourceSalesOrderLineId();
            if ("SELF".equals(type)) {
                if (id!=null || line.sourceSalesOrderNo()!=null || line.sourceSalesOrderId()!=null) throw invalid();
                continue;
            }
            if (id==null || line.sourceSalesOrderNo()==null || line.sourceSalesOrderId()==null) throw invalid();
            if (!id.matches("[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}")) throw invalid();
            var rows=db.queryForList(SQL+" AND l.id=?::uuid",no,id);
            var target=resolved.get(i);
            if (rows.isEmpty() || !line.sourceSalesOrderNo().equals(rows.getFirst().get("sourceSalesOrderNo"))
                || !line.sourceSalesOrderId().equalsIgnoreCase((String)rows.getFirst().get("sourceSalesOrderId"))
                || !Objects.equals(target.get("productId"),rows.getFirst().get("productId"))
                || !Objects.equals(target.get("unit"),rows.getFirst().get("unit"))
                || sums.merge(id.toLowerCase(Locale.ROOT),line.qty(),BigDecimal::add).compareTo((BigDecimal)rows.getFirst().get("allocatableQty"))>0)
                throw new ResponseStatusException(HttpStatus.CONFLICT,"销售来源已变化或分配量超过剩余数量");
        }
    }
    private static ResponseStatusException invalid() {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST,"请核对计划来源和销售订单行");
    }
}

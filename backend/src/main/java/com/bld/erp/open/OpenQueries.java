package com.bld.erp.open;

import com.bld.erp.shared.application.StockSnapshotQueryService;
import com.bld.erp.system.security.OpenAccess;
import com.bld.erp.system.tenant.*;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

@Service
public class OpenQueries {
    private final TenantJdbc db;
    private final StockSnapshotQueryService stocks;
    public OpenQueries(TenantJdbc db,StockSnapshotQueryService stocks) { this.db=db; this.stocks=stocks; }

    public record Page(int page,int size,List<Map<String,Object>> items) {}

    private static final String STOCK="""
        SELECT p.id::text AS "productId",p.code,p.name,p.unit,w.code AS "warehouseCode"
        FROM md_product p LEFT JOIN md_warehouse w ON w.code=? AND w.enabled
        WHERE p.enabled AND p.audit_status='AUDITED' AND (?='' OR w.id IS NOT NULL)
        AND strpos(lower(concat_ws(' ',p.code,p.name,p.spec)),lower(?))>0 ORDER BY p.code LIMIT ? OFFSET ?
        """;
    private static final String MATERIALS="""
        SELECT p.code,p.name,p.spec,p.unit,coalesce(c.name,p.category) AS category,
            p.default_warehouse_code AS "warehouseCode",p.default_sale_price AS "defaultSalePrice"
        FROM md_product p LEFT JOIN md_product_category c ON c.id=p.product_category_id
        WHERE p.enabled AND p.audit_status='AUDITED'
        AND strpos(lower(concat_ws(' ',p.code,p.name,p.spec)),lower(?))>0 ORDER BY p.code LIMIT ? OFFSET ?
        """;
    private static final String PRODUCTION="""
        SELECT h.bill_no AS "billNo",l.line_no AS "lineNo",t.product_code_snapshot AS "productCode",
            t.product_name_snapshot AS "productName",t.qty,t.completed_qty AS "completedQty",
            t.issued_qty AS "issuedQty",w.name AS workshop,t.due_date AS "dueDate",t.status
        FROM production_task_parent_line l JOIN production_task h ON l.task_id=h.id
        JOIN production_task t ON l.id=t.id LEFT JOIN md_production_department w ON w.id=t.workshop_id
        WHERE strpos(lower(concat_ws(' ',h.bill_no,t.product_code_snapshot,t.product_name_snapshot,w.name)),lower(?))>0
        AND (?='' OR t.status=?) ORDER BY h.bill_no DESC,l.line_no LIMIT ? OFFSET ?
        """;
    private static final String SALES="""
        SELECT h.bill_no AS "billNo",h.bill_date AS "billDate",b.code AS "partnerCode",b.name AS partner,
            h.status,h.close_status AS "closeStatus",h.total_amount AS "totalAmount",h.currency,
            min(l.plan_delivery_date) AS "dueDate"
        FROM sales_order h JOIN md_customer b ON b.id=h.customer_id
        JOIN sales_order_line l ON l.order_id=h.id
        WHERE strpos(lower(h.bill_no),lower(?))>0 AND strpos(lower(b.code||' '||b.name),lower(?))>0
        AND (?='' OR h.status=?) GROUP BY h.id,b.id ORDER BY h.bill_date DESC,h.bill_no DESC LIMIT ? OFFSET ?
        """;
    private static final String CUSTOMER="""
        SELECT x.source,x.date,x.code,x.name,x.partner,x."partnerCode",x."unitPrice",x."taxIncluded",x.currency
        FROM (
            SELECT '交易' AS source,h.bill_date AS date,p.code,p.name,b.name AS partner,b.code AS "partnerCode",
                coalesce(l.original_unit_price,l.unit_price) AS "unitPrice",coalesce(l.tax_included,false) AS "taxIncluded",
                l.currency_code AS currency,l.id
            FROM sales_out h JOIN sales_out_line l ON l.bill_id=h.id JOIN md_product p ON p.id=l.product_id
            JOIN md_customer b ON b.id=h.customer_id
            WHERE ? AND h.status='AUDITED' AND h.fx_status='KNOWN' AND h.red_source_bill_id IS NULL
                AND l.qty>0 AND l.fx_status='KNOWN' AND l.currency_code=h.currency
                AND NOT EXISTS(SELECT FROM sales_out r WHERE r.red_source_bill_id=h.id AND r.status='AUDITED')
            UNION ALL
            SELECT '价目',null,p.code,p.name,b.name,b.code,r.unit_price,r.tax_included,r.currency_code,r.id
            FROM md_product_partner_price r JOIN md_product_partner_code m ON m.id=r.mapping_id
            JOIN md_product p ON p.id=m.product_id JOIN md_customer b ON b.id=m.customer_id
            WHERE m.enabled AND p.enabled AND b.enabled AND p.audit_status='AUDITED' AND b.audit_status='AUDITED'
        ) x WHERE strpos(lower(x.code||' '||x.name),lower(?))>0
            AND strpos(lower(x."partnerCode"||' '||x.partner),lower(?))>0
        ORDER BY x.date DESC NULLS FIRST,x.id LIMIT ? OFFSET ?
        """;
    private static final String PURCHASE="""
        SELECT h.bill_no AS "billNo",h.bill_date AS "billDate",b.code AS "partnerCode",b.name AS partner,
            h.status,h.close_status AS "closeStatus",h.total_amount AS "totalAmount",h.currency,
            min(l.plan_delivery_date) AS "dueDate",
            CASE WHEN h.status='AUDITED' THEN sum(greatest(0,l.qty-l.received_qty)) ELSE 0 END AS "inTransit"
        FROM purchase_order h JOIN md_supplier b ON b.id=h.supplier_id
        JOIN purchase_order_line l ON l.order_id=h.id
        WHERE strpos(lower(h.bill_no),lower(?))>0 AND strpos(lower(b.code||' '||b.name),lower(?))>0
        AND (?='' OR h.status=?) GROUP BY h.id,b.id ORDER BY h.bill_date DESC,h.bill_no DESC LIMIT ? OFFSET ?
        """;
    private static final String SUPPLIER="""
        SELECT x.source,x.date,x.code,x.name,x.partner,x."partnerCode",x."unitPrice",x."taxIncluded",x.currency
        FROM (
            SELECT '交易' AS source,h.bill_date AS date,p.code,p.name,b.name AS partner,b.code AS "partnerCode",
                coalesce(l.original_unit_price,l.unit_price) AS "unitPrice",coalesce(l.tax_included,false) AS "taxIncluded",
                l.currency_code AS currency,l.id
            FROM purchase_in h JOIN purchase_in_line l ON l.bill_id=h.id JOIN md_product p ON p.id=l.product_id
            JOIN md_supplier b ON b.id=h.supplier_id
            WHERE ? AND h.status='AUDITED' AND h.fx_status='KNOWN' AND h.red_source_bill_id IS NULL
                AND l.qty>0 AND l.fx_status='KNOWN' AND l.currency_code=h.currency
                AND NOT EXISTS(SELECT FROM purchase_in r WHERE r.red_source_bill_id=h.id AND r.status='AUDITED')
            UNION ALL
            SELECT '价目',null,p.code,p.name,b.name,b.code,r.unit_price,r.tax_included,r.currency_code,r.id
            FROM md_product_partner_price r JOIN md_product_partner_code m ON m.id=r.mapping_id
            JOIN md_product p ON p.id=m.product_id JOIN md_supplier b ON b.id=m.supplier_id
            WHERE m.enabled AND p.enabled AND b.enabled AND p.audit_status='AUDITED' AND b.audit_status='AUDITED'
        ) x WHERE strpos(lower(x.code||' '||x.name),lower(?))>0
            AND strpos(lower(x."partnerCode"||' '||x.partner),lower(?))>0
        ORDER BY x.date DESC NULLS FIRST,x.id LIMIT ? OFFSET ?
        """;

    private static ResponseStatusException invalid() {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST,"请核对筛选与分页参数");
    }

    @TenantTransactional(readOnly=true)
    public Page query(String path,Map<String,String> params) {
        var token=OpenAccess.require();
        if (params.values().stream().anyMatch(v->v.length()>100 || v.indexOf(0)>=0)) throw invalid();
        int page,size;
        try {
            page=Integer.parseInt(params.getOrDefault("page","1"));
            size=Integer.parseInt(params.getOrDefault("size","20"));
        } catch (NumberFormatException e) { throw invalid(); }
        if (page<1 || page>200 || size<1 || size>100) throw invalid();
        int offset=(page-1)*size;
        String q=params.getOrDefault("q","").strip(),warehouse=params.getOrDefault("warehouseCode","").strip();
        String partner=params.getOrDefault("partner","").strip(),status=params.getOrDefault("status","").strip();
        if (!path.equals("prices/history")) token.check(OpenAccess.ROUTES.get(path));
        var rows=switch(path) {
            case "stock" -> {
                var items=db.queryForList(STOCK,warehouse,warehouse,q,size,offset);
                stocks.attach(items);
                items.forEach(row->row.remove("productId"));
                yield items;
            }
            case "materials" -> db.queryForList(MATERIALS,q,size,offset);
            case "production-tasks" -> db.queryForList(PRODUCTION,q,status,status,size,offset);
            case "sales-orders","purchase-orders" -> db.queryForList(path.equals("sales-orders")?SALES:PURCHASE,
                params.getOrDefault("billNo",q).strip(),params.getOrDefault(path.equals("sales-orders")?"customer":"supplier",partner).strip(),
                status,status,size,offset);
            case "prices/history" -> {
                String kind=params.getOrDefault("partnerType","customer");
                if (!Set.of("customer","supplier").contains(kind)) throw invalid();
                token.check("master."+kind+"MaterialPrice.read");
                boolean customer=kind.equals("customer");
                yield db.queryForList(customer?CUSTOMER:SUPPLIER,
                    token.scopes().contains(customer?"sales.out.read":"purchase.in.read"),q,partner,size,offset);
            }
            default -> throw invalid();
        };
        return new Page(page,size,rows);
    }
}

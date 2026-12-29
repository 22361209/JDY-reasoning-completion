package com.bld.erp.open;

import com.bld.erp.purchase.application.PurchaseOrderExecutionQuery;
import com.bld.erp.shared.application.StockSnapshotQueryService;
import com.bld.erp.system.security.OpenAccess;
import com.bld.erp.system.tenant.*;
import java.util.*;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import org.springframework.transaction.annotation.Isolation;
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
        SELECT p.id::text AS "productId",p.code,p.name,p.spec,p.unit,w.code AS "warehouseCode"
        FROM md_product p LEFT JOIN md_warehouse w ON w.code=? AND w.enabled
        WHERE p.enabled AND p.audit_status='AUDITED' AND (?='' OR w.id IS NOT NULL)
        AND strpos(lower(concat_ws(' ',p.code,p.name,p.spec)),lower(?))>0 ORDER BY p.code LIMIT ? OFFSET ?
        """;
    // The general stock snapshot also reads purchase orders. Shortage must only read
    // enabled balances here, leaving both supply sources behind their own checks.
    private static final String BALANCES="WITH page AS ("+STOCK+"""
        )
        SELECT p.*,q.* FROM page p CROSS JOIN LATERAL (
            SELECT coalesce(sum(b.qty_on_hand),0) AS "onHandQty",coalesce(sum(b.qty_reserved),0) AS "lockedQty",
                   coalesce(sum(b.qty_available),0) AS "availableQty"
            FROM inv_stock_balance b JOIN md_warehouse w ON w.id=b.warehouse_id AND w.enabled
            WHERE b.product_id=p."productId"::uuid AND (p."warehouseCode" IS NULL OR w.code=p."warehouseCode")
        ) q ORDER BY p.code
        """;
    private static final String MATERIALS="""
        SELECT p.code,p.name,p.spec,p.unit,coalesce(c.name,p.category) AS category,
            p.default_warehouse_code AS "warehouseCode",p.default_sale_price AS "defaultSalePrice"
        FROM md_product p LEFT JOIN md_product_category c ON c.id=p.product_category_id
        WHERE p.enabled AND p.audit_status='AUDITED'
        AND strpos(lower(concat_ws(' ',p.code,p.name,p.spec)),lower(?))>0 ORDER BY p.code LIMIT ? OFFSET ?
        """;
    private static final String PRODUCTION="""
        SELECT h.bill_no AS "billNo",l.line_no AS "lineNo",coalesce(nullif(t.product_code_snapshot,''),p.code) AS "productCode",
            coalesce(nullif(t.product_name_snapshot,''),p.name) AS "productName",coalesce(t.product_spec_snapshot,p.spec,'') AS spec,t.qty,t.completed_qty AS "completedQty",
            t.issued_qty AS "issuedQty",w.name AS workshop,t.due_date AS "dueDate",t.status
        FROM production_task_parent_line l JOIN production_task h ON l.task_id=h.id
        JOIN production_task t ON l.id=t.id LEFT JOIN md_production_department w ON w.id=t.workshop_id
        LEFT JOIN md_product p ON p.id=t.product_id
        WHERE strpos(lower(concat_ws(' ',h.bill_no,coalesce(nullif(t.product_code_snapshot,''),p.code),coalesce(nullif(t.product_name_snapshot,''),p.name),coalesce(t.product_spec_snapshot,p.spec,''),w.name)),lower(?))>0
        AND (?='' OR t.status=?) ORDER BY h.bill_no DESC,l.line_no LIMIT ? OFFSET ?
        """;
    static final String PRODUCT_FIELDS="""
        coalesce(nullif(l.product_code_snapshot,''),p.code) AS "productCode",
        coalesce(nullif(l.product_name_snapshot,''),p.name) AS "productName",
        coalesce(l.product_spec_snapshot,p.spec,'') AS spec,
        coalesce(nullif(l.product_unit_snapshot,''),p.unit) AS unit
        """;
    private static final String ORDER_FILTER="""
        JOIN md_product p ON p.id=l.product_id
        WHERE strpos(lower(h.bill_no),lower(?))>0 AND strpos(lower(b.code||' '||b.name),lower(?))>0
        AND (?='' OR h.status=?) AND h.bill_date BETWEEN coalesce(?::date,'-infinity') AND coalesce(?::date,'infinity')
        GROUP BY h.id,b.id
        HAVING bool_or(strpos(lower(concat_ws(' ',coalesce(nullif(l.product_code_snapshot,''),p.code),
            coalesce(nullif(l.product_name_snapshot,''),p.name),coalesce(l.product_spec_snapshot,p.spec))),lower(?))>0)
        ORDER BY h.bill_date DESC,h.bill_no DESC LIMIT ? OFFSET ?
        """;
    private static final String SALES="""
        SELECT h.id AS "orderId",h.bill_no AS "billNo",h.bill_date AS "billDate",b.code AS "partnerCode",b.name AS partner,
            h.status,h.close_status AS "closeStatus",h.total_amount AS "totalAmount",h.currency,
            count(*) AS "lineCount",min(l.plan_delivery_date) AS "dueDate"
        FROM sales_order h JOIN md_customer b ON b.id=h.customer_id
        JOIN sales_order_line l ON l.order_id=h.id
        """+ORDER_FILTER;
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
    static final String EXECUTABLE_PURCHASE="WITH executable AS ("+PurchaseOrderExecutionQuery.supply()+")";
    static final String PURCHASE_SUPPLY=EXECUTABLE_PURCHASE+"""
        , supply AS (
            SELECT e.* FROM executable e LEFT JOIN md_warehouse w ON w.id=e.warehouse_id
            WHERE e.warehouse_id IS NULL OR w.enabled
        )
        """;
    static final String SALES_PENDING="""
        CASE WHEN h.status='AUDITED' AND h.voided_at IS NULL AND h.close_status='OPEN' AND h.frozen_status='NORMAL'
            AND l.line_close_status='OPEN' AND NOT l.line_closed AND l.line_frozen_status='NORMAL'
            AND (l.warehouse_id IS NULL OR w.enabled) AND l.qty>0
            THEN greatest(l.qty+l.reship_qty-l.closed_short_qty-l.shipped_qty,0) ELSE 0 END
        """;
    private static final String PURCHASE=PURCHASE_SUPPLY+"""
        SELECT h.id AS "orderId",h.bill_no AS "billNo",h.bill_date AS "billDate",b.code AS "partnerCode",b.name AS partner,
            h.status,h.close_status AS "closeStatus",h.total_amount AS "totalAmount",h.currency,
            count(*) AS "lineCount",min(l.plan_delivery_date) AS "dueDate",
            coalesce(sum(s.qty),0) AS "inTransit"
        FROM purchase_order h JOIN md_supplier b ON b.id=h.supplier_id
        JOIN purchase_order_line l ON l.order_id=h.id LEFT JOIN supply s ON s.id=l.id
        """+ORDER_FILTER;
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

    private static final String LINE_FIELDS="""
        lines AS (
        SELECT row_number() OVER (PARTITION BY l.order_id ORDER BY l.line_no) AS rn,
               l.order_id AS "orderId",l.line_no AS "lineNo",w.code AS "warehouseCode",l.qty,
               l.unit_price AS "unitPrice",l.amount,l.plan_delivery_date AS "dueDate",
        """+PRODUCT_FIELDS;
    private static final String LINE_FILTER="""
        JOIN md_product p ON p.id=l.product_id LEFT JOIN md_warehouse w ON w.id=l.warehouse_id
        WHERE l.order_id=ANY(string_to_array(?,',')::uuid[])
        ), capped AS (
            SELECT lines.*,sum(octet_length(to_jsonb(lines)::text)) OVER (PARTITION BY "orderId" ORDER BY rn) AS bytes
            FROM lines WHERE rn<=50
        )
        SELECT * FROM capped WHERE bytes<=30720 ORDER BY "orderId",rn
        """;
    private static final String SALES_LINES="WITH "+LINE_FIELDS+", "+SALES_PENDING+"""
        AS "pendingQty",l.shipped_qty AS "shippedQty"
        FROM sales_order_line l JOIN sales_order h ON h.id=l.order_id
        """+LINE_FILTER;
    private static final String PURCHASE_LINES=PURCHASE_SUPPLY+","+LINE_FIELDS+"""
        ,coalesce(l.qty-s.qty,l.received_qty) AS "receivedQty",coalesce(s.qty,0) AS "inTransitQty"
        FROM purchase_order_line l LEFT JOIN supply s ON s.id=l.id
        """+LINE_FILTER;

    private List<Map<String,Object>> orders(boolean sales,Map<String,String> params,String q,String partner,
                                            String status,int size,int offset) {
        LocalDate from=date(params,"dateFrom"),to=date(params,"dateTo");
        if (from!=null && to!=null && (from.isAfter(to) || to.isAfter(from.plusYears(5)))) throw invalid();
        var rows=db.queryForList(sales?SALES:PURCHASE,params.getOrDefault("billNo",q).strip(),
            params.getOrDefault(sales?"customer":"supplier",partner).strip(),status,status,from,to,
            params.getOrDefault("product","").strip(),size,offset);
        if (rows.isEmpty()) return rows;
        var byOrder=new HashMap<Object,List<Map<String,Object>>>();
        for (var row:rows) {
            var lines=new ArrayList<Map<String,Object>>();
            byOrder.put(row.remove("orderId"),lines);
            row.put("lines",lines);
        }
        var ids=String.join(",",byOrder.keySet().stream().map(Object::toString).toList());
        for (var line:db.queryForList(sales?SALES_LINES:PURCHASE_LINES,ids)) {
            line.remove("rn");
            line.remove("bytes");
            byOrder.get(line.remove("orderId")).add(line);
        }
        for (var row:rows) row.put("linesTruncated",
            ((Number)row.get("lineCount")).longValue()>((List<?>)row.get("lines")).size());
        return rows;
    }

    static LocalDate date(Map<String,String> params,String key) {
        String value=params.get(key);
        if (value==null) return null;
        if (!value.matches("[0-9]{4}-[0-9]{2}-[0-9]{2}") || value.startsWith("0000")) throw invalid();
        try { return LocalDate.parse(value); }
        catch (DateTimeParseException ex) { throw invalid(); }
    }

    static ResponseStatusException invalid() {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST,"请核对筛选与分页参数");
    }

    private static OpenAccess authorize(String path,Map<String,String> params) {
        var token=OpenAccess.require();
        token.checkRoute(path);
        if (params.values().stream().anyMatch(v->v.length()>100 || v.indexOf(0)>=0)) throw invalid();
        return token;
    }

    @TenantTransactional(readOnly=true,isolation=Isolation.REPEATABLE_READ)
    public Object analytics(Map<String,String> params) {
        var token=authorize("analytics/sales",params);
        return SalesAnalytics.query(db,token,params);
    }

    @TenantTransactional(readOnly=true,isolation=Isolation.REPEATABLE_READ)
    public Page query(String path,Map<String,String> params) {
        var token=authorize(path,params);
        int page,size;
        try {
            page=Integer.parseInt(params.getOrDefault("page","1"));
            size=Integer.parseInt(params.getOrDefault("size","20"));
        } catch (NumberFormatException e) { throw invalid(); }
        if (page<1 || page>200 || size<1 || size>100) throw invalid();
        int offset=(page-1)*size;
        String q=params.getOrDefault("q","").strip(),warehouse=params.getOrDefault("warehouseCode","").strip();
        String partner=params.getOrDefault("partner","").strip(),status=params.getOrDefault("status","").strip();
        if (warehouse.length()>80) throw invalid();
        var rows=switch(path) {
            case "stock","shortage" -> {
                boolean shortage=path.equals("shortage");
                var items=db.queryForList(shortage?BALANCES:STOCK,warehouse,warehouse,q,size,offset);
                if (shortage) Shortage.attach(db,token,items,warehouse);
                else stocks.attach(items);
                items.forEach(row->row.remove("productId"));
                yield items;
            }
            case "materials" -> db.queryForList(MATERIALS,q,size,offset);
            case "production-tasks" -> db.queryForList(PRODUCTION,q,status,status,size,offset);
            case "sales-orders","purchase-orders" -> orders(path.equals("sales-orders"),params,q,partner,status,size,offset);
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

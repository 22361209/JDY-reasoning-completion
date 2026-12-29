package com.bld.erp.open;

import com.bld.erp.shared.application.AccountTimeZone;
import com.bld.erp.system.security.OpenAccess;
import com.bld.erp.system.tenant.TenantJdbc;
import java.time.*;
import java.util.*;
import static com.bld.erp.open.OpenAnalytics.*;

final class BossBrief {
    private BossBrief() {}

    // Never infer a new audit from a document date or an unrelated last edit.
    private static final String AUDITS="""
        WITH audits AS (
          SELECT target_id FROM sys_operation_log
          WHERE success AND target_type=? AND action_code=?
          GROUP BY target_id HAVING (max(operated_at) AT TIME ZONE ?)::date BETWEEN ? AND ?
        )
        """;

    private static Map<String,Object> sales(TenantJdbc db,LocalDate from,LocalDate today) {
        var rows=db.queryForList(AUDITS+", signed AS ("+SalesAnalytics.ORDER+"""
            )
            SELECT h.currency,count(DISTINCT h.id) AS "orderCount",coalesce(sum(s.qty),0) AS qty,
                   coalesce(sum(s.amount),0) AS amount
            FROM sales_order h JOIN audits a ON a.target_id=h.id
            LEFT JOIN signed s ON s.order_id=h.id AND (s.positive IS NOT NULL OR s.day<=?)
            WHERE h.status='AUDITED' AND h.voided_at IS NULL AND h.frozen_status='NORMAL'
            GROUP BY h.currency ORDER BY h.currency LIMIT 101
            ""","sales_order","AUDIT",AccountTimeZone.currentZone().getId(),from,today,today);
        var result=new LinkedHashMap<>(db.queryForMap("""
            SELECT (SELECT count(*) FROM sales_order WHERE status='DRAFT') AS "draftOrderCount",
                   count(DISTINCT h.id) AS "overdueOrderCount"
            FROM sales_order h JOIN sales_order_line l ON l.order_id=h.id
            LEFT JOIN md_warehouse w ON w.id=l.warehouse_id WHERE l.plan_delivery_date<? AND
            """+OpenQueries.SALES_PENDING+">0",today));
        totals(result,rows);
        return result;
    }

    private static void totals(Map<String,Object> result,List<Map<String,Object>> rows) {
        capped(result,"byCurrency",rows);
        // A partial list must never be mistaken for a complete total.
        result.put("orderCount",rows.size()>100?null:rows.stream().mapToLong(r->((Number)r.get("orderCount")).longValue()).sum());
        result.put("netQty",rows.size()>100?null:rows.stream().map(r->decimal(r,"qty")).reduce(java.math.BigDecimal.ZERO,java.math.BigDecimal::add));
    }

    private static Object outbound(TenantJdbc db,LocalDate from,LocalDate today) {
        var result=new LinkedHashMap<String,Object>();
        var rows=db.queryForList(SalesAnalytics.filtered(SalesAnalytics.OUTBOUND)+"""
            SELECT currency,count(DISTINCT positive) AS "orderCount",sum(qty) AS qty,sum(amount) AS amount
            FROM facts GROUP BY currency ORDER BY currency LIMIT 101
            """,from,today,"","","","");
        totals(result,rows);
        return result;
    }

    private static Object purchase(TenantJdbc db,LocalDate from,LocalDate today) {
        var result=new LinkedHashMap<>(db.queryForMap(AUDITS+"""
            SELECT count(*) AS "orderCount",(SELECT count(*) FROM purchase_order WHERE status='DRAFT') AS "draftOrderCount"
            FROM purchase_order h JOIN audits a ON a.target_id=h.id
            WHERE h.status='AUDITED' AND h.voided_at IS NULL AND h.frozen_status='NORMAL'
            ""","purchase_order","AUDIT",AccountTimeZone.currentZone().getId(),from,today));
        result.put("overdueOrderCount",db.queryForObject(PurchaseAnalytics.LATE+"SELECT count(*) FROM late",Long.class,
            today,today,"","","",""));
        return result;
    }

    private static Object production(TenantJdbc db,LocalDate from,LocalDate today) {
        var result=new LinkedHashMap<>(db.queryForMap(ProductionAnalytics.TASKS+"""
            SELECT count(DISTINCT id) AS "openTaskCount",count(DISTINCT id) FILTER (WHERE due_date<?) AS "overdueTaskCount"
            FROM tasks WHERE active AND remaining>0
            ""","","",today));
        result.put("newTaskCount",db.queryForObject(AUDITS+"""
            SELECT count(DISTINCT l.task_id) FROM audits a JOIN production_task_parent_line l ON l.id=a.target_id
            JOIN production_task h ON h.id=l.task_id WHERE h.status='AUDITED' AND h.frozen_status='NORMAL' AND NOT l.frozen
            """,Long.class,"production_task","AUDIT_TASK",AccountTimeZone.currentZone().getId(),from,today));
        return result;
    }

    private static Object outsourcing(TenantJdbc db,LocalDate today) {
        var result=new LinkedHashMap<>(db.queryForMap(OutsourcingAnalytics.WORK+"""
            SELECT count(*) AS "openWorkOrderCount",count(*) FILTER (WHERE "overdueQty">0) AS "overdueWorkOrderCount" FROM work
            """,today,"",""));
        result.put("balanceCount",db.queryForObject(OutsourcingAnalytics.POOL+"SELECT count(*) FROM balances",Long.class,"",""));
        return result;
    }

    private static Object inventory(TenantJdbc db) {
        return db.queryForMap("""
            SELECT count(DISTINCT s.product_id) FILTER (WHERE coalesce(b.qty_available,0)<s.safety_qty) AS "belowSafetyCount",
                   count(DISTINCT s.product_id) FILTER (WHERE coalesce(b.qty_available,0)>s.max_qty) AS "aboveMaxCount"
            FROM inv_safety_stock_setting s JOIN md_warehouse w ON w.id=s.warehouse_id
            LEFT JOIN inv_stock_balance b ON b.product_id=s.product_id AND b.warehouse_id=s.warehouse_id
            WHERE w.enabled
            """);
    }

    private static Object quality(TenantJdbc db,LocalDate from,LocalDate today) {
        var result=new LinkedHashMap<>(QualityAnalytics.summary(db,new Params(Map.of("dateFrom",from.toString(),"dateTo",today.toString()))));
        result.keySet().retainAll(Set.of("totalAuditedReports","failedCount","passRate"));
        result.put("openFailedTodoCount",QualityAnalytics.openCount(db));
        return result;
    }

    static Object query(TenantJdbc db,OpenAccess token,Params p) {
        var today=AccountTimeZone.today();
        String window=p.values().getOrDefault("window","TODAY");
        var from=switch(window) {
            case "TODAY" -> today;
            case "WEEK" -> today.with(DayOfWeek.MONDAY);
            case "MONTH" -> today.withDayOfMonth(1);
            default -> throw OpenQueries.invalid();
        };
        var result=new LinkedHashMap<String,Object>();
        result.put("window",window);
        result.put("dateFrom",from.toString());
        result.put("dateTo",today.toString());
        result.put("asOfDate",today.toString());
        var included=new ArrayList<String>();
        var excluded=new ArrayList<String>();
        for (var name:List.of("sales","outbound","inventory","purchase","production","outsourcing","quality")) {
            boolean visible=token.scopes().contains(OpenAccess.BRIEF.get(name));
            (visible?included:excluded).add(name);
            result.put(name+"Included",visible);
            result.put(name,null);
        }
        // An outbound-only token has no sales envelope. Keep an independent outbound entry point.
        Object outbound=included.contains("outbound")?outbound(db,from,today):null;
        result.put("outbound",outbound);
        if (included.contains("sales")) {
            var sales=sales(db,from,today);
            section(sales,"outbound","outbound",outbound);
            result.put("sales",sales);
        }
        if (included.contains("inventory")) result.put("inventory",inventory(db));
        if (included.contains("purchase")) result.put("purchase",purchase(db,from,today));
        if (included.contains("production")) result.put("production",production(db,from,today));
        if (included.contains("outsourcing")) result.put("outsourcing",outsourcing(db,today));
        if (included.contains("quality")) result.put("quality",quality(db,from,today));
        result.put("includedSections",included);
        result.put("excludedSections",excluded);
        return result;
    }
}

package com.bld.erp.workbench;

import com.bld.erp.purchase.application.PurchaseOrderExecutionQuery;
import com.bld.erp.reports.application.ReportQuerySpec;
import com.bld.erp.shared.application.*;
import com.bld.erp.system.application.list.PendingTodoQuery;
import com.bld.erp.system.security.CurrentPermissionService;
import com.bld.erp.system.tenant.TenantJdbc;
import com.bld.erp.system.tenant.TenantTransactional;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.*;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;

@Service
public class WorkbenchService {
    public record Deadline(String billNo, String date, long days) {}
    public record Approval(String type, String label, long total, List<String> bills) {}
    public record Summary(String today, String timeZone, Map<String,String> metrics,
                          Map<String,List<Deadline>> deadlines, List<Approval> approvals) {}

    private final TenantJdbc db;
    private final CurrentPermissionService user;
    private final DocumentPermissionPolicy documents;
    private final ReportQuerySpec sales;

    public WorkbenchService(TenantJdbc db, CurrentPermissionService user, DocumentPermissionPolicy documents,
                            @Qualifier("salesSummaryReportQuerySpec") ReportQuerySpec sales) {
        this.db = db;
        this.user = user;
        this.documents = documents;
        this.sales = sales;
    }

    @TenantTransactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Summary summary() {
        LocalDate today = AccountTimeZone.today();
        var metrics = new LinkedHashMap<String,String>();
        var deadlines = new LinkedHashMap<String,List<Deadline>>();
        if (user.hasPermission(sales.requiredPermission())) {
            // Signed sales-out less returns. Never add mixed currencies or show a partial total.
            metrics.put("sales", db.queryForObject("""
                SELECT CASE WHEN count(*) <> count("knownBaseNetAmount") THEN '汇率待核'
                       ELSE round(coalesce(sum("knownBaseNetAmount"),0),2)::text END
                FROM (%s) sales WHERE "billDate" BETWEEN ? AND ?
                """.formatted(sales.sourceSql()), String.class, today.withDayOfMonth(1), today));
        }
        if (user.hasPermission("sales.order.read")) {
            metrics.put("pending", count("FROM sales_order so WHERE " + PendingTodoQuery.SALES_HEADER));
            deadlines.put("salesOrder", due(today, """
                SELECT so.bill_no, l.plan_delivery_date AS due
                FROM sales_order so JOIN sales_order_line l ON l.order_id=so.id
                WHERE l.plan_delivery_date <= ? AND %s
                """.formatted(PendingTodoQuery.SALES_DETAIL)));
        }
        if (user.hasPermission("production.task.read")) {
            deadlines.put("productionTask", due(today, """
                SELECT doc.bill_no, b.due_date AS due
                FROM production_task_parent_balance b JOIN production_task doc ON doc.id=b.task_id
                JOIN production_task t ON t.id=b.id
                WHERE b.due_date <= ? AND t.status='AUDITED' AND t.close_status='OPEN' AND t.frozen_status='NORMAL'
                    AND NOT b.closed AND NOT b.frozen AND b.completed_qty + b.scrap_qty < b.planned_qty
                """));
        }
        if (user.hasPermission("purchase.order.read")) {
            deadlines.put("purchaseOrder", due(today, """
                SELECT po.bill_no, l.plan_delivery_date AS due
                FROM purchase_order po JOIN purchase_order_line l ON l.order_id=po.id
                JOIN (%s) q ON q.order_line_id=l.id WHERE l.plan_delivery_date <= ? AND %s
                """.formatted(PurchaseOrderExecutionQuery.receiptSources(), PendingTodoQuery.PURCHASE_LINE)));
        }
        if (user.hasPermission("inventory.stock.view")) {
            metrics.put("stock", count("""
                FROM (SELECT DISTINCT s.product_id FROM inv_safety_stock_setting s
                      JOIN inv_stock_balance b USING(product_id,warehouse_id)
                      WHERE b.qty_available<s.safety_qty) shortages
                """));
        }
        if (user.hasPermission("sales.shipment_photo.view")) {
            metrics.put("photos", count("FROM shipment_photo_task WHERE status IN ('PENDING','BLOCKED')"));
        }
        // Only the dispatch list grant allows a global count. Receiving and variance grants do not.
        if (user.hasPermission("inventory.stock_transfer.audit")) {
            metrics.put("transit", count("""
                FROM (SELECT DISTINCT dispatch_id FROM inv_transfer_dispatch_line
                      WHERE state='DISPATCHED_IN_TRANSIT') in_transit
                """));
        }
        return new Summary(today.toString(), AccountTimeZone.currentZone().getId(), metrics, deadlines, approvals());
    }

    private String count(String source) {
        return db.queryForObject("SELECT count(*)::text " + source, String.class);
    }

    static Deadline deadline(String billNo, LocalDate due, LocalDate today) {
        return new Deadline(billNo, due.toString(), ChronoUnit.DAYS.between(today, due));
    }

    private List<Deadline> due(LocalDate today, String source) {
        return db.query("""
            SELECT bill_no,min(due) AS due FROM (%s) lines
            GROUP BY bill_no ORDER BY min(due),bill_no LIMIT 8
            """.formatted(source), (rs,i) -> deadline(rs.getString(1), rs.getObject(2, LocalDate.class), today),
            today.plusDays(3));
    }

    private boolean mayAudit(String type) {
        return switch (type) {
            case "purchasePlan", "bom", "salesQuote" -> false; // No open workbench audit route.
            case "outsourcingWorkOrder", "outsourcingIssue", "outsourcingReceipt", "outsourcingReturn",
                 "outsourcingScrap", "outsourcingPoolScrap", "outsourcingMaterialReturn" ->
                user.hasPermission("production.document.read") && user.hasPermission("production.document.audit");
            default -> documents.hasPermission(type, DocumentAction.AUDIT);
        };
    }

    private List<Approval> approvals() {
        // Only trusted registry table names can enter SQL. Exclude secondary lines of a multi-parent task.
        var selects = new StringJoiner(" UNION ALL ");
        var args = new ArrayList<String>();
        for (var rule : NumberingService.workspaceRules()) {
            if (!mayAudit(rule.documentType())) continue;
            var parent = rule.documentType().equals("productionTask")
                ? " AND EXISTS (SELECT FROM production_task_parent_line l WHERE l.id=d.id AND l.task_id=d.id)" : "";
            selects.add("""
                (SELECT ?::text AS kind, ?::text AS label, count(*) OVER() AS total, bill_no
                 FROM %s d WHERE status='DRAFT'%s ORDER BY bill_no LIMIT 8)
                """.formatted(rule.tableName(), parent));
            args.add(rule.documentType());
            args.add(rule.label());
        }
        if (args.isEmpty()) return null;
        var groups = new LinkedHashMap<String,Approval>();
        db.query(selects + " ORDER BY kind,bill_no", rs -> {
            var type = rs.getString("kind");
            if (!groups.containsKey(type)) {
                groups.put(type, new Approval(type, rs.getString("label"), rs.getLong("total"), new ArrayList<>()));
            }
            groups.get(type).bills().add(rs.getString("bill_no"));
        }, args.toArray());
        return List.copyOf(groups.values());
    }
}

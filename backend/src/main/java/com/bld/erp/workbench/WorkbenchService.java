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
    public record Workshop(String workshopCode, String workshopName, long overdueCount, long dueSoonCount,
                           long totalCount, List<Deadline> items) {}
    public record ProductionDeadlines(long overdueCount, long dueSoonCount, long totalCount, List<Workshop> workshops) {}
    public record Summary(String today, String timeZone, Map<String,String> metrics,
                          Map<String,List<Deadline>> deadlines, List<Approval> approvals,
                          @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
                          ProductionDeadlines productionTaskDeadlines) {}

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
        ProductionDeadlines production = null;
        if (user.hasPermission("production.task.read")) {
            var firstEight = new ArrayList<Deadline>();
            production = productionDeadlines(today, firstEight);
            deadlines.put("productionTask", firstEight);
        }
        if (user.hasPermission("purchase.order.read")) {
            deadlines.put("purchaseOrder", due(today, """
                SELECT po.bill_no, l.plan_delivery_date AS due
                FROM (%s) q JOIN purchase_order_line l ON l.id=q.order_line_id
                JOIN purchase_order po ON po.id=l.order_id WHERE %s
                """.formatted(PurchaseOrderExecutionQuery.dueReceiptSources(), PendingTodoQuery.PURCHASE_LINE)));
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
        return new Summary(today.toString(), AccountTimeZone.currentZone().getId(), metrics, deadlines, approvals(), production);
    }

    private ProductionDeadlines productionDeadlines(LocalDate today, List<Deadline> firstEight) {
        // Group on the execution's workshop, but link to the parent document. The rollup counts
        // each document once globally even when it has outstanding lines in several workshops.
        record Ranked(String code, String name, long overdue, long total, Deadline item) {}
        var rows = db.query("""
            WITH pending AS (
                SELECT doc.bill_no, b.due_date,
                    coalesce(current_dept.code, nullif(btrim(t.workshop_code_snapshot),''),
                             nullif(btrim(t.department_code),''), nullif(btrim(t.department_code_snapshot),''), '') AS workshop_key,
                    coalesce(nullif(btrim(t.workshop_name_snapshot),''), nullif(btrim(t.department_name_snapshot),'')) AS label
                FROM (%s) b JOIN production_task doc ON doc.id=b.task_id
                JOIN production_task t ON t.id=b.id
                LEFT JOIN md_production_department current_dept ON current_dept.id=t.workshop_id
                WHERE b.due_date <= ?
            ), bills AS (
                SELECT workshop_key, bill_no, min(due_date) AS due, max(label) AS historical_name
                FROM pending GROUP BY GROUPING SETS ((workshop_key,bill_no), (bill_no))
            ), ranked AS (
                SELECT bills.*, row_number() OVER (PARTITION BY workshop_key ORDER BY due,bill_no) AS rn,
                    count(*) FILTER (WHERE due < ?) OVER (PARTITION BY workshop_key) AS overdue,
                    count(*) OVER (PARTITION BY workshop_key) AS total
                FROM bills
            )
            SELECT coalesce(r.workshop_key,d.code) AS code,
                   CASE WHEN r.workshop_key='' THEN '其他/未分车间'
                        ELSE coalesce(d.name,r.historical_name,r.workshop_key) END AS name,
                   r.bill_no, r.due, r.overdue, r.total
            FROM (SELECT * FROM ranked WHERE rn<=8) r
            FULL JOIN md_production_department d ON d.code=r.workshop_key
            WHERE r.bill_no IS NOT NULL OR (d.enabled AND d.audit_status='AUDITED')
            ORDER BY CASE WHEN d.enabled AND d.audit_status='AUDITED' THEN 0 ELSE 1 END,
                     d.system_no, r.workshop_key, r.rn
            """.formatted(PendingTodoQuery.PRODUCTION_PENDING_LINES), (rs,i) -> {
                var due = rs.getObject("due", LocalDate.class);
                return new Ranked(rs.getString("code"), rs.getString("name"), rs.getLong("overdue"),
                    rs.getLong("total"), due==null ? null : deadline(rs.getString("bill_no"), due, today));
            }, today.plusDays(3), today);
        var groups = new LinkedHashMap<String,Workshop>();
        long overdue = 0, total = 0;
        for (var row : rows) {
            // SQL NULL is the global grouping set. Empty string is a real unassigned group.
            if (row.code()==null) {
                overdue = row.overdue();
                total = row.total();
                firstEight.add(row.item());
            } else {
                var workshop = groups.computeIfAbsent(row.code(), code -> new Workshop(code, row.name(),
                    row.overdue(), row.total()-row.overdue(), row.total(), new ArrayList<>()));
                if (row.item()!=null) workshop.items().add(row.item());
            }
        }
        return new ProductionDeadlines(overdue, total-overdue, total, List.copyOf(groups.values()));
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

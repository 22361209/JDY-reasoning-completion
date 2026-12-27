package com.bld.erp.production.application;

import com.bld.erp.system.tenant.TenantJdbc;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

/** Call after the graph lock. Never disclose a downstream number through an upstream permission. */
public final class ProductionLinks {
    private ProductionLinks() {}

    public static boolean hasDirectDispatch(TenantJdbc db,Object completion) {
        return db.queryForObject("""
            SELECT EXISTS(SELECT FROM inv_transfer_dispatch h JOIN inv_transfer_dispatch_line l ON l.dispatch_id=h.id
                WHERE h.completion_id=?::uuid AND l.state<>'CANCELLED')
            """,Boolean.class,completion);
    }

    public static void check(TenantJdbc db, String table, String number) {
        if ("production_completion".equals(table) && hasDirectDispatch(db,db.queryForObject(
                "SELECT id FROM production_completion WHERE bill_no=?",java.util.UUID.class,number)))
            throw new ResponseStatusException(HttpStatus.CONFLICT,"存在完工直送下游，不允许反审或红冲");
        String references = switch (table) {
            case "sales_order" -> """
                SELECT FROM production_plan_line l JOIN production_plan p ON p.id=l.plan_id
                WHERE l.source_sales_order_id=h.id AND p.status<>'VOID'
                """;
            case "production_plan" -> """
                SELECT FROM production_plan_line released WHERE released.plan_id=h.id
                    AND released.release_plan_snapshot->'releases' IS NOT NULL
                UNION ALL SELECT FROM production_task t WHERE t.status<>'VOID' AND (t.plan_id=h.id OR
                    t.plan_line_id IN (SELECT id FROM production_plan_line WHERE plan_id=h.id))
                UNION ALL SELECT FROM purchase_requisition r LEFT JOIN purchase_requisition_line l ON l.requisition_id=r.id
                WHERE r.status<>'VOID' AND (r.source_plan_id=h.id OR l.source_plan_id=h.id OR
                    l.source_plan_line_id IN (SELECT id FROM production_plan_line WHERE plan_id=h.id))
                """;
            case "production_task" -> """
                SELECT FROM production_task t WHERE t.id<>h.id AND t.status<>'VOID' AND
                  (t.parent_task_id=h.id OR t.root_task_id=h.id OR t.source_scrap_completion_id IN
                    (SELECT id FROM production_completion WHERE task_id=h.id))
                UNION ALL SELECT FROM purchase_requisition_line l JOIN purchase_requisition r ON r.id=l.requisition_id
                    WHERE l.source_task_id=h.id AND r.status<>'VOID'
                UNION ALL SELECT FROM production_material_issue i WHERE i.task_id=h.id AND i.status<>'VOID'
                UNION ALL SELECT FROM production_completion c WHERE c.task_id=h.id AND c.status<>'VOID'
                UNION ALL SELECT FROM production_material_return r JOIN production_material_issue i ON r.source_issue_id=i.id
                    WHERE i.task_id=h.id AND r.status<>'VOID'
                UNION ALL SELECT FROM production_material_scrap s JOIN production_material_issue i ON s.source_issue_id=i.id
                    WHERE i.task_id=h.id AND s.status<>'VOID'
                """;
            case "production_material_issue" -> """
                SELECT FROM production_material_issue WHERE red_source_bill_id=h.id AND status<>'VOID'
                UNION ALL SELECT FROM production_completion WHERE source_issue_id=h.id AND status<>'VOID'
                UNION ALL SELECT FROM production_material_return WHERE source_issue_id=h.id AND status<>'VOID'
                UNION ALL SELECT FROM production_material_scrap WHERE source_issue_id=h.id AND status<>'VOID'
                """;
            case "production_completion" -> """
                SELECT FROM production_completion WHERE red_source_bill_id=h.id AND status<>'VOID'
                UNION ALL SELECT FROM outsourcing_work_order WHERE (source_completion_id=h.id OR source_bill_no=h.bill_no) AND status<>'VOID'
                UNION ALL SELECT FROM production_task WHERE source_scrap_completion_id=h.id AND status<>'VOID'
                """;
            default -> null;
        };
        if (references != null && Boolean.TRUE.equals(db.queryForObject(
                "SELECT EXISTS(SELECT FROM " + table + " h WHERE h.bill_no=? AND EXISTS (" + references + "))",
                Boolean.class, number))) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "存在未作废的下游单据，请先处理下游单据");
        }
    }
}

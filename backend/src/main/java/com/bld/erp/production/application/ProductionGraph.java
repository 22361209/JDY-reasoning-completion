package com.bld.erp.production.application;

import com.fasterxml.jackson.databind.JsonNode;
import com.bld.erp.system.tenant.TenantJdbc;
import java.util.UUID;

/** Resolve only lock hints here. Business validation uses the rows read after locking. */
final class ProductionGraph {
    private ProductionGraph() {}

    private static void lockMaster(TenantJdbc db,JsonNode body,String table,String... fields) {
        var codes=new java.util.TreeSet<String>();
        for (String field:fields) {
            for (var value:body.findValues(field)) if (value.isTextual() && !value.asText().isBlank())
                codes.add(value.asText().strip());
        }
        if (codes.isEmpty()) return;
        String params=String.join(",",java.util.Collections.nCopies(codes.size(),"?"));
        db.queryForList("SELECT id FROM "+table+" WHERE code IN ("+params+") ORDER BY id FOR SHARE",codes.toArray());
    }

    // The signed queue is tenant-wide. Obtain all its reference locks before the
    // non-participating writer tables. Never wait for a table lock while holding rows.
    static void lockQueue(TenantJdbc db, JsonNode body) {
        try {
            for (String master:java.util.List.of("md_supplier","md_product","md_warehouse","md_production_department"))
                db.queryForList("SELECT id FROM "+master+" ORDER BY id FOR SHARE");
            var incoming=body.findValues("sourceSalesOrderLineId").stream().map(n->n.asText(""))
                .collect(java.util.stream.Collectors.joining(","));
            db.queryForList("""
                SELECT s.id FROM sales_order_line s JOIN sales_order o ON o.id=s.order_id
                WHERE s.id::text=ANY(string_to_array(lower(?),','))
                   OR EXISTS (SELECT FROM production_plan_line l WHERE l.source_sales_order_line_id=s.id)
                ORDER BY o.id,s.id FOR SHARE OF o FOR UPDATE OF s
                """,incoming);
            db.queryForList("SELECT id FROM production_plan ORDER BY id FOR UPDATE");
            db.queryForList("SELECT id FROM production_plan_line ORDER BY plan_id,id FOR UPDATE");
            db.queryForList("SELECT id FROM production_task ORDER BY source_level,id FOR UPDATE");
            db.queryForList("""
                SELECT m.id FROM production_task_material_snapshot m JOIN production_task t ON t.id=m.task_id
                ORDER BY t.source_level,t.id,m.line_no FOR UPDATE OF m
                """);
            com.bld.erp.shared.application.PurchaseWriteCoordinator.lockProductionSupply(db);
            db.queryForList("SELECT product_id FROM inv_stock_balance ORDER BY product_id,warehouse_id FOR SHARE");
            db.execute("""
                LOCK TABLE inv_stock_balance, md_production_department, md_warehouse,
                  outsourcing_material_issue, outsourcing_material_issue_line, outsourcing_receipt, outsourcing_receipt_consumption IN SHARE MODE NOWAIT
                """);
        } catch (org.springframework.dao.DataAccessException failure) {
            for (Throwable cause=failure;cause!=null;cause=cause.getCause()) {
                if (cause instanceof java.sql.SQLException sql && "55P03".equals(sql.getSQLState()))
                    throw new ProductionWriteCoordinator.QueueBusy();
            }
            throw failure;
        }
    }

    // Replenishment has no client-supplied master codes. Lock the original task's actual candidates.
    static void lockReplenishmentMasters(TenantJdbc db,String number) {
        String task=" FROM production_task t JOIN production_completion c ON t.id=c.task_id WHERE c.bill_no=?";
        db.queryForList("SELECT id FROM md_product WHERE id IN (SELECT t.product_id"+task+
            " UNION SELECT material_id FROM prod_bom_line WHERE bom_id IN (SELECT t.bom_id"+task+")) ORDER BY id FOR SHARE",number,number);
        db.queryForList("SELECT id FROM md_warehouse WHERE id IN (SELECT t.warehouse_id"+task+
            " UNION SELECT issue_warehouse_id FROM prod_bom_line WHERE bom_id IN (SELECT t.bom_id"+task+")"+
            " UNION SELECT default_warehouse_id FROM md_product WHERE id IN (SELECT material_id FROM prod_bom_line"+
            " WHERE bom_id IN (SELECT t.bom_id"+task+"))) ORDER BY id FOR SHARE",number,number,number);
        db.queryForList("SELECT id FROM md_production_department WHERE code IN (SELECT t.department_code"+task+") ORDER BY id FOR SHARE",number);
    }

    static void lockParents(TenantJdbc db,String table,String number,JsonNode body) {
        lockMaster(db,body,"md_product","productCode");
        lockMaster(db,body,"md_warehouse","warehouseCode","materialWarehouseCode","targetWarehouseCode");
        lockMaster(db,body,"md_production_department","departmentCode","workshopCode");
        String taskNo=body.path("sourceOrderNo").asText("");
        String issueNo=body.path("sourceIssueNo").asText("");
        String planNo=body.path("planNo").asText("");
        UUID issue=null;
        UUID task=null;
        switch (table) {
            case "production_plan" -> planNo=number;
            case "production_task" -> taskNo=number;
            case "production_material_issue" -> issueNo=number;
            case "production_material_return" -> issueNo=taskNo;
            default -> { }
        }
        if (!number.isEmpty()) {
            if (table.equals("production_material_return") || table.equals("production_material_scrap") ||
                    table.equals("production_completion")) {
                issue=db.queryForList("SELECT source_issue_id FROM "+table+" WHERE bill_no=?",UUID.class,number)
                    .stream().filter(java.util.Objects::nonNull).findFirst().orElse(null);
            }
            if (table.equals("production_completion"))
                task=db.queryForList("SELECT task_id FROM production_completion WHERE bill_no=?",UUID.class,number)
                    .stream().findFirst().orElse(null);
        }
        var issues=db.queryForList("""
            SELECT id,task_id,red_source_bill_id FROM production_material_issue
            WHERE id=?::uuid OR bill_no=? ORDER BY id
            """,issue,issueNo);
        if (!issues.isEmpty()) {
            issue=(UUID)issues.getFirst().get("id");
            task=(UUID)issues.getFirst().get("task_id");
        }
        var tasks=db.queryForList("""
            SELECT id,plan_id,coalesce(root_task_id,id) AS root FROM production_task
            WHERE id=?::uuid OR bill_no=? ORDER BY id
            """,task,taskNo);
        UUID plan=tasks.isEmpty() ? null : (UUID)tasks.getFirst().get("plan_id");
        var plans=db.queryForList("SELECT id FROM production_plan WHERE id=?::uuid OR bill_no=? ORDER BY id",UUID.class,plan,planNo);
        var incoming = body.findValues("sourceSalesOrderLineId").stream()
            .filter(JsonNode::isTextual).map(JsonNode::asText).filter(id->id.matches("[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}"))
            .collect(java.util.stream.Collectors.joining(","));
        db.queryForList("""
            SELECT s.id FROM sales_order_line s JOIN sales_order o ON o.id=s.order_id
            WHERE s.id=ANY(string_to_array(?,',')::uuid[])
               OR EXISTS (SELECT FROM production_plan_line l JOIN production_plan p ON p.id=l.plan_id
                   WHERE l.source_sales_order_line_id=s.id AND (p.id=?::uuid OR p.bill_no=?))
            ORDER BY o.id,s.id FOR SHARE OF o FOR UPDATE OF s
            """,incoming,plan,planNo);
        for (UUID id:plans) {
            db.queryForList("SELECT id FROM production_plan WHERE id=? FOR UPDATE",id);
            db.queryForList("SELECT id FROM production_plan_line WHERE plan_id=? ORDER BY id FOR UPDATE",id);
        }
        for (var row:tasks) {
            db.queryForList("""
                SELECT t.id FROM production_task_parent_line source
                JOIN production_task_parent_line l ON l.task_id=source.task_id
                JOIN production_task t ON t.id=l.id WHERE source.id=? AND source.managed
                ORDER BY l.line_no FOR UPDATE OF t,l
                """,row.get("id"));
            db.queryForList("""
                SELECT m.id FROM production_task_parent_line source
                JOIN production_task_parent_line l ON l.task_id=source.task_id
                JOIN production_task_material_snapshot m ON m.parent_line_id=l.id
                WHERE source.id=? AND source.managed ORDER BY l.line_no,m.line_no FOR UPDATE OF m
                """,row.get("id"));
            var root=row.get("root");
            db.queryForList("""
                SELECT id FROM production_task WHERE id=? OR root_task_id=? OR id=?
                ORDER BY source_level,id FOR UPDATE
                """,root,root,row.get("id"));
            db.queryForList("""
                SELECT m.id FROM production_task_material_snapshot m JOIN production_task t ON t.id=m.task_id
                WHERE t.id=? OR t.root_task_id=? OR t.id=? ORDER BY t.source_level,t.id,m.line_no FOR UPDATE OF m
                """,root,root,row.get("id"));
        }
        if (issue!=null) {
            db.queryForList("""
                SELECT id FROM production_material_issue WHERE id=? OR id=(
                    SELECT red_source_bill_id FROM production_material_issue WHERE id=?)
                ORDER BY red_source_bill_id NULLS FIRST,id FOR UPDATE
                """,issue,issue);
            db.queryForList("SELECT id FROM production_material_issue_line WHERE issue_id=? ORDER BY line_no FOR UPDATE",issue);
        }
    }
}

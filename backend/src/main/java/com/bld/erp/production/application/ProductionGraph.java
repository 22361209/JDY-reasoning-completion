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
        if (table.equals("md_production_department")) {
            // Prelock every code and name candidate together before resolving any individual line.
            var values=new java.util.ArrayList<>(codes);
            values.addAll(codes);
            db.lockRows("SELECT id FROM md_production_department WHERE code IN ("+params+
                ") OR name IN ("+params+") ORDER BY id FOR SHARE",values.toArray());
        } else {
            db.lockRows("SELECT id FROM "+table+" WHERE code IN ("+params+") ORDER BY id FOR SHARE",codes.toArray());
        }
    }

    // The signed queue is tenant-wide. Obtain all its reference locks before the
    // non-participating writer tables. Never wait for a table lock while holding rows.
    static void lockQueue(TenantJdbc db, JsonNode body) {
        try {
            for (String master:java.util.List.of("md_supplier","md_product","md_warehouse","md_production_department"))
                db.lockRows("SELECT id FROM "+master+" ORDER BY id FOR SHARE");
            var incoming=body.findValues("sourceSalesOrderLineId").stream().map(n->n.asText(""))
                .collect(java.util.stream.Collectors.joining(","));
            db.lockRows("""
                SELECT s.id FROM sales_order_line s JOIN sales_order o ON o.id=s.order_id
                WHERE s.id::text=ANY(string_to_array(lower(?),','))
                   OR EXISTS (SELECT FROM production_plan_line l WHERE l.source_sales_order_line_id=s.id)
                ORDER BY o.id,s.id FOR SHARE OF o FOR UPDATE OF s
                """,incoming);
            db.lockRows("SELECT id FROM production_plan ORDER BY id FOR UPDATE");
            db.lockRows("SELECT id FROM production_plan_line ORDER BY plan_id,id FOR UPDATE");
            db.lockRows("SELECT id FROM production_task ORDER BY id FOR UPDATE");
            db.lockRows("SELECT id FROM production_task_parent_line ORDER BY id FOR UPDATE");
            db.lockRows("""
                SELECT m.id FROM production_task_material_snapshot m JOIN production_task t ON t.id=m.task_id
                ORDER BY t.id,m.id FOR UPDATE OF m
                """);
            com.bld.erp.shared.application.PurchaseWriteCoordinator.lockProductionSupply(db);
            db.lockRows("SELECT product_id FROM inv_stock_balance ORDER BY product_id,warehouse_id FOR SHARE");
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
        db.lockRows("SELECT id FROM md_product WHERE id IN (SELECT t.product_id"+task+
            " UNION SELECT material_id FROM prod_bom_line WHERE bom_id IN (SELECT t.bom_id"+task+")) ORDER BY id FOR SHARE",number,number);
        db.lockRows("SELECT id FROM md_warehouse WHERE id IN (SELECT t.warehouse_id"+task+
            " UNION SELECT issue_warehouse_id FROM prod_bom_line WHERE bom_id IN (SELECT t.bom_id"+task+")"+
            " UNION SELECT default_warehouse_id FROM md_product WHERE id IN (SELECT material_id FROM prod_bom_line"+
            " WHERE bom_id IN (SELECT t.bom_id"+task+"))) ORDER BY id FOR SHARE",number,number,number);
        db.lockRows("SELECT id FROM md_production_department WHERE code IN (SELECT t.department_code"+task+") ORDER BY id FOR SHARE",number);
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
        String sourceNumbers=table.equals("production_material_return") ?
            body.path("parentLines").findValues("sourceOrderNo").stream().map(n->n.asText("").strip())
                .collect(java.util.stream.Collectors.joining(",")) : "";
        var issues=db.queryForList("""
            SELECT id,task_id,red_source_bill_id FROM production_material_issue
            WHERE id=?::uuid OR bill_no=? OR bill_no=ANY(string_to_array(?,',')) ORDER BY id
            """,issue,issueNo,sourceNumbers);
        if (!issues.isEmpty()) {
            issue=(UUID)issues.getFirst().get("id");
            task=(UUID)issues.getFirst().get("task_id");
        }
        var tasks=db.queryForList("""
            SELECT id,plan_id,coalesce(root_task_id,id) AS root FROM production_task
            WHERE id=?::uuid OR bill_no=? OR id=ANY(string_to_array(?,',')::uuid[]) ORDER BY id
            """,task,taskNo,ids(issues,"task_id"));
        String plan=ids(tasks,"plan_id");
        var plans=db.queryForList("SELECT id FROM production_plan WHERE id=ANY(string_to_array(?,',')::uuid[]) OR bill_no=? ORDER BY id",UUID.class,plan,planNo);
        var incoming = body.findValues("sourceSalesOrderLineId").stream()
            .filter(JsonNode::isTextual).map(JsonNode::asText).filter(id->id.matches("[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}"))
            .collect(java.util.stream.Collectors.joining(","));
        db.lockRows("""
            SELECT s.id FROM sales_order_line s JOIN sales_order o ON o.id=s.order_id
            WHERE s.id=ANY(string_to_array(?,',')::uuid[])
               OR EXISTS (SELECT FROM production_plan_line l JOIN production_plan p ON p.id=l.plan_id
                   WHERE l.source_sales_order_line_id=s.id AND (p.id=ANY(string_to_array(?,',')::uuid[]) OR p.bill_no=?))
            ORDER BY o.id,s.id FOR SHARE OF o FOR UPDATE OF s
            """,incoming,plan,planNo);
        for (UUID id:plans) {
            db.lockRows("SELECT id FROM production_plan WHERE id=? FOR UPDATE",id);
            db.lockRows("SELECT id FROM production_plan_line WHERE plan_id=? ORDER BY id FOR UPDATE",id);
        }
        // Lock each class once for the complete batch. PostgreSQL uuid ordering is
        // unsigned and matches the queue and relay paths even for reversed inputs.
        if (!tasks.isEmpty()) {
            var locked=db.queryForList("""
                WITH roots AS (
                    SELECT DISTINCT coalesce(t.root_task_id,t.id) AS root
                    FROM production_task_parent_line src JOIN production_task_parent_line l ON l.task_id=src.task_id
                    JOIN production_task t ON t.id=l.id WHERE src.id=ANY(string_to_array(?,',')::uuid[])
                )
                SELECT id FROM production_task WHERE id IN (SELECT root FROM roots)
                   OR root_task_id IN (SELECT root FROM roots)
                   OR id=ANY(string_to_array(?,',')::uuid[]) ORDER BY id FOR UPDATE
                """,ids(tasks,"id"),ids(tasks,"id"));
            String executions=ids(locked,"id");
            db.lockRows("SELECT id FROM production_task_parent_line WHERE id=ANY(string_to_array(?,',')::uuid[]) ORDER BY id FOR UPDATE",executions);
            db.lockRows("SELECT id FROM production_task_material_snapshot WHERE task_id=ANY(string_to_array(?,',')::uuid[]) ORDER BY task_id,id FOR UPDATE",executions);
        }
        if (!table.equals("production_task") && !tasks.isEmpty() && (task!=null || !body.hasNonNull("parentLineId")) && db.queryForObject("""
            SELECT EXISTS(SELECT FROM production_task_parent_line
                WHERE id=ANY(string_to_array(?,',')::uuid[]) AND (closed OR frozen))
            """,Boolean.class,ids(tasks,"id"))) throw ProductionParents.conflict();
        if (!issues.isEmpty()) {
            var locked=db.queryForList("""
                SELECT id FROM production_material_issue WHERE id=ANY(string_to_array(?,',')::uuid[])
                    OR id=ANY(string_to_array(?,',')::uuid[]) ORDER BY id FOR UPDATE
                """,ids(issues,"id"),ids(issues,"red_source_bill_id"));
            db.lockRows("""
                SELECT id FROM production_material_issue_line WHERE issue_id=ANY(string_to_array(?,',')::uuid[])
                ORDER BY issue_id,id FOR UPDATE
                """,ids(locked,"id"));
        }
    }

    private static String ids(java.util.List<java.util.Map<String,Object>> rows,String key) {
        return rows.stream().map(r->r.get(key)).filter(java.util.Objects::nonNull)
            .map(Object::toString).distinct().collect(java.util.stream.Collectors.joining(","));
    }
}

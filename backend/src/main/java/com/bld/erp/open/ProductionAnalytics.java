package com.bld.erp.open;

import com.bld.erp.shared.application.AccountTimeZone;
import com.bld.erp.system.security.OpenAccess;
import com.bld.erp.system.tenant.TenantJdbc;
import java.util.*;
import static com.bld.erp.open.OpenAnalytics.*;

final class ProductionAnalytics {
    private ProductionAnalytics() {}

    static final String TASKS="""
        WITH tasks AS (
          SELECT h.id,h.bill_no,l.product_id,d.name AS workshop,d.code AS workshop_code,
                 h.created_at,l.planned_qty,l.completed_qty,l.scrap_qty,l.due_date,
                 greatest(l.planned_qty-l.completed_qty-l.scrap_qty,0) AS remaining,
                 h.close_status='OPEN' AND t.close_status='OPEN' AND NOT l.closed AS active
          FROM production_task_parent_balance l JOIN production_task h ON h.id=l.task_id
          JOIN production_task t ON t.id=l.id LEFT JOIN md_production_department d ON d.id=t.workshop_id
          JOIN md_product p ON p.id=l.product_id
          WHERE h.status='AUDITED' AND t.status='AUDITED' AND h.voided_at IS NULL AND t.voided_at IS NULL
            AND h.frozen_status='NORMAL' AND t.frozen_status='NORMAL' AND NOT l.frozen
            AND strpos(lower(concat_ws(' ',d.code,d.name)),lower(?))>0
            AND strpos(lower(concat_ws(' ',p.code,p.name,p.spec)),lower(?))>0
        )
        """;

    private static void tasks(TenantJdbc db,Params p,Map<String,Object> result) {
        var period=p.period();
        var today=AccountTimeZone.today();
        var workshop=p.get("workshop");
        var product=p.get("product");
        var output=db.queryForList(TASKS+"""
            SELECT workshop,workshop_code AS "workshopCode",sum(planned_qty) AS "plannedQty",
                   sum(completed_qty) AS "completedQty",sum(scrap_qty) AS "finalScrapQty",
                   round(100*sum(completed_qty)/nullif(sum(planned_qty),0),4) AS "achievementRate"
            FROM tasks WHERE (created_at AT TIME ZONE ?)::date BETWEEN ? AND ?
            GROUP BY workshop_code,workshop ORDER BY sum(completed_qty) DESC,workshop_code LIMIT ?
            """,workshop,product,AccountTimeZone.currentZone().getId(),period.dateFrom(),period.dateTo(),p.top()+1);
        ranked(result,"workshopOutput",output,p.top());
        var late=db.queryForList(TASKS+"""
            SELECT bill_no AS "billNo",min(due_date) AS "dueDate",?::date-min(due_date) AS "overdueDays",
                   sum(remaining) AS "remainingQty",count(*) OVER () AS total
            FROM tasks WHERE active AND remaining>0 AND due_date<?
            GROUP BY bill_no ORDER BY "overdueDays" DESC,bill_no LIMIT 50
            """,workshop,product,today,today);
        long count=late.isEmpty()?0:((Number)late.getFirst().get("total")).longValue();
        late.forEach(row->row.remove("total"));
        result.put("overdueTasks",late);
        result.put("overdueTaskCount",count);
        result.put("overdueTasksTruncated",count>late.size());
    }

    // External scrap has no workshop. A workshop filter cannot attribute it to an internal department.
    private static final String SCRAP="""
        WITH source(kind,day,workshop_code,workshop,product_id,qty) AS (
          SELECT 'MATERIAL',h.bill_date,h.workshop_code_snapshot,h.workshop_name_snapshot,l.product_id,l.scrap_qty
          FROM production_material_scrap h JOIN production_material_scrap_line l ON l.scrap_id=h.id
          WHERE h.status='AUDITED'
          UNION ALL
          SELECT 'COMPLETION_FINAL',(h.created_at AT TIME ZONE ?)::date,h.workshop_code_snapshot,
                 h.workshop_name_snapshot,l.product_id,l.scrap_qty
          FROM production_completion h JOIN production_completion_line l ON l.completion_id=h.id
          WHERE h.status='AUDITED' AND l.is_final_scrap_output
          UNION ALL
          SELECT 'OUTSOURCING',h.bill_date,NULL,NULL,l.product_id,l.qty
          FROM outsourcing_scrap h JOIN outsourcing_scrap_line l ON l.scrap_id=h.id WHERE h.status='AUDITED'
          UNION ALL
          SELECT 'OUTSOURCING_POOL',h.bill_date,NULL,NULL,l.material_id,l.qty
          FROM outsourcing_pool_scrap h JOIN outsourcing_pool_scrap_line l ON l.document_id=h.id WHERE h.status='AUDITED'
        ), groups AS (
          SELECT kind,workshop_code AS "workshopCode",workshop,p.code AS "productCode",p.name AS "productName",p.spec,p.unit,
                 sum(qty) AS "scrapQty"
          FROM source JOIN md_product p ON p.id=product_id WHERE day BETWEEN ? AND ? AND qty>0
            AND strpos(lower(concat_ws(' ',workshop_code,workshop)),lower(?))>0
            AND strpos(lower(concat_ws(' ',p.code,p.name,p.spec)),lower(?))>0
          GROUP BY kind,workshop_code,workshop,p.id
        ), ranked AS (
          SELECT *,sum("scrapQty") OVER (PARTITION BY kind) AS total,
                 row_number() OVER (PARTITION BY kind ORDER BY "scrapQty" DESC,"workshopCode","productCode") AS rn
          FROM groups
        ) SELECT * FROM ranked WHERE rn<=? ORDER BY kind,rn
        """;

    private static Object scrap(TenantJdbc db,Params p) {
        var period=p.period();
        var rows=db.queryForList(SCRAP,AccountTimeZone.currentZone().getId(),period.dateFrom(),period.dateTo(),
            p.get("workshop"),p.get("product"),p.top()+1);
        var summary=new LinkedHashMap<String,Object>();
        for (var kind:List.of("MATERIAL","COMPLETION_FINAL","OUTSOURCING","OUTSOURCING_POOL")) {
            var items=rows.stream().filter(r->kind.equals(r.get("kind"))).toList();
            var group=new LinkedHashMap<String,Object>();
            group.put("totalQty",items.isEmpty()?0:items.getFirst().get("total"));
            items.forEach(row->{row.remove("rn");row.remove("total");});
            ranked(group,"topProducts",items,p.top());
            summary.put(kind,group);
        }
        return summary;
    }

    private static Object routing(TenantJdbc db,Params p,boolean taskRead) {
        var result=new LinkedHashMap<String,Object>();
        result.put("enabledRoutingCount",db.queryForObject("""
            SELECT count(*) FROM prod_routing r WHERE r.status='ENABLED'
              AND (?='' OR EXISTS (SELECT 1 FROM prod_product_routing a JOIN md_product p ON p.id=a.product_id
                WHERE a.routing_id=r.id AND strpos(lower(concat_ws(' ',p.code,p.name,p.spec)),lower(?))>0))
              AND (?='' OR EXISTS (SELECT 1 FROM prod_routing_step s WHERE s.routing_id=r.id
                AND strpos(lower(s.workshop),lower(?))>0))
            """,Long.class,p.get("product"),p.get("product"),p.get("workshop"),p.get("workshop")));
        result.put("stepsIncluded",taskRead);
        if (taskRead) {
            var rows=db.queryForList(TASKS+"""
                SELECT s.step_name AS "stepName",s.exec_mode AS "execMode",count(DISTINCT t.id) AS "taskCount"
                FROM tasks t JOIN prod_product_routing a ON a.product_id=t.product_id
                JOIN prod_routing r ON r.id=a.routing_id JOIN prod_routing_step s ON s.routing_id=r.id
                WHERE t.active AND t.remaining>0 AND r.status='ENABLED'
                GROUP BY s.step_name,s.exec_mode ORDER BY 3 DESC,1,2 LIMIT ?
                """,p.get("workshop"),p.get("product"),p.top()+1);
            ranked(result,"steps",rows,p.top());
        } else {
            result.put("steps",null);
            result.put("stepsTruncated",null);
        }
        return result;
    }

    static Object query(TenantJdbc db,OpenAccess token,Params p) {
        p.period();
        var result=new LinkedHashMap<String,Object>();
        boolean taskRead=token.scopes().contains("production.task.read");
        result.put("tasksIncluded",taskRead);
        if (taskRead) tasks(db,p,result);
        else for (String key:List.of("workshopOutput","workshopOutputTruncated","overdueTasks","overdueTasksTruncated","overdueTaskCount"))
            result.put(key,null);
        section(result,"scrap","scrapSummary",token.scopes().contains("production.document.read")?scrap(db,p):null);
        section(result,"routing","routingSummary",token.scopes().contains("production.routing.read")?routing(db,p,taskRead):null);
        return result;
    }
}

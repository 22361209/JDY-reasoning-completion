package com.bld.erp.open;

import com.bld.erp.shared.application.AccountTimeZone;
import com.bld.erp.system.tenant.TenantJdbc;
import java.util.*;
import static com.bld.erp.open.OpenAnalytics.*;

final class QualityAnalytics {
    private QualityAnalytics() {}

    private static final String REPORTS="""
        WITH reports AS (
          SELECT h.id,h.status,h.snapshot,coalesce((h.report->>'edition')::bigint,0) AS edition,s.product_id,
                 'JY-'||h.report_no AS "reportNo",coalesce(h.snapshot#>>'{product,code}',p.code) AS "productCode",
                 coalesce(h.snapshot#>>'{product,name}',p.name) AS "productName",
                 coalesce(h.snapshot#>>'{product,spec}',p.spec) AS spec,
                 coalesce(h.report->>'auditedAt',h.snapshot->>'openedAt') AS "inspectedAt"
          FROM quality_inspection h JOIN quality_spec s ON s.id=h.spec_id JOIN md_product p ON p.id=s.product_id
          WHERE NOT EXISTS(SELECT FROM quality_receipt WHERE payload->>'discardedDraft'=h.id::text)
            AND strpos(lower(concat_ws(' ',p.code,p.name,p.spec,h.snapshot#>>'{product,code}',
                    h.snapshot#>>'{product,name}',h.snapshot#>>'{product,spec}')),lower(?))>0
        )
        """;
    private static final String PERIOD=REPORTS+"""
        , selected AS (SELECT * FROM reports WHERE ("inspectedAt"::timestamptz AT TIME ZONE ?)::date BETWEEN ? AND ?)
        """;
    private static final String TODOS=REPORTS+"""
        , todos AS (
          SELECT r."reportNo",'质检不合格 · '||r."productName" AS summary,t.due_date AS "dueDate",t.id,t.created_at
          FROM reports r JOIN collab_task t ON t.summary_params->>'link'='/api/quality/inspections/'||r.id
          WHERE r.status='FAILED' AND t.summary_code='QUALITY_FAILED' AND t.status='OPEN' AND t.task_type='TODO'
        )
        """;
    private static Object[] args(Params p) {
        var period=p.period();
        return new Object[]{p.get("product"),AccountTimeZone.currentZone().getId(),period.dateFrom(),period.dateTo()};
    }
    static Map<String,Object> summary(TenantJdbc db,Params p) {
        return db.queryForMap(PERIOD+"""
            SELECT count(*) FILTER (WHERE status IN ('PASSED','FAILED')) AS "totalAuditedReports",
                   count(*) FILTER (WHERE status='PASSED') AS "passedCount",
                   count(*) FILTER (WHERE status='FAILED') AS "failedCount",
                   count(*) FILTER (WHERE status='VOIDED') AS "voidedCount",
                   count(*) FILTER (WHERE status='DRAFT') AS "draftCount",
                   round(100.0*count(*) FILTER (WHERE status='PASSED')/
                     nullif(count(*) FILTER (WHERE status IN ('PASSED','FAILED')),0),4) AS "passRate"
            FROM selected
            """,args(p));
    }
    static Long openCount(TenantJdbc db) {
        return db.queryForObject(TODOS+"SELECT count(*) FROM todos",Long.class,"");
    }

    static Object query(TenantJdbc db,Params p) {
        var args=args(p);
        var result=new LinkedHashMap<String,Object>();
        result.put("summary",summary(db,p));
        var failed=db.queryForList(PERIOD+"""
            SELECT "reportNo","productCode","productName",spec,"inspectedAt" FROM selected WHERE status='FAILED'
            ORDER BY "inspectedAt"::timestamptz DESC,"reportNo" LIMIT 51
            """,args);
        ranked(result,"failedReports",failed,50);
        result.put("truncated",failed.size()>50);
        var top=Arrays.copyOf(args,args.length+1);
        top[args.length]=p.top()+1;
        ranked(result,"topDefectiveProducts",db.queryForList(PERIOD+"""
            SELECT p.code AS "productCode",p.name AS "productName",p.spec,count(*) AS "auditedCount",
                   count(*) FILTER (WHERE status='FAILED') AS "failedCount",
                   round(100.0*count(*) FILTER (WHERE status='FAILED')/count(*),4) AS "defectRate"
            FROM selected r JOIN md_product p ON p.id=r.product_id WHERE r.status IN ('PASSED','FAILED')
            GROUP BY p.id HAVING bool_or(r.status='FAILED') ORDER BY "failedCount" DESC,p.code LIMIT ?
            """,top),p.top());
        ranked(result,"topOutOfToleranceItems",db.queryForList(PERIOD+"""
            , latest AS (
              SELECT DISTINCT ON (m.inspection_id,m.item_id,m.sample_no) m.inspection_id,m.item_id,m.passed
              FROM selected r JOIN quality_measurement m ON m.inspection_id=r.id AND m.edition=r.edition
              WHERE r.status='FAILED' ORDER BY m.inspection_id,m.item_id,m.sample_no,m.round_no DESC
            )
            SELECT r."productCode",m.item_id AS "itemId",max(item->>'name') AS "itemName",
                   count(*) AS "outOfToleranceCount",count(DISTINCT m.inspection_id) AS "failedReportCount"
            FROM latest m JOIN selected r ON r.id=m.inspection_id
            LEFT JOIN LATERAL jsonb_array_elements(r.snapshot->'items') item ON item->>'id'=m.item_id
            WHERE NOT m.passed GROUP BY r."productCode",m.item_id
            ORDER BY "outOfToleranceCount" DESC,1,2 LIMIT ?
            """,top),p.top());
        var rows=db.queryForList(TODOS+"""
            SELECT "reportNo",summary,"dueDate",count(*) OVER () AS total FROM todos
            ORDER BY "dueDate",created_at DESC,id LIMIT 20
            """,p.get("product"));
        long count=rows.isEmpty()?0:((Number)rows.getFirst().get("total")).longValue();
        rows.forEach(row->row.remove("total"));
        result.put("openFailedTodos",Map.of("count",count,"items",rows,"truncated",count>rows.size()));
        return result;
    }
}

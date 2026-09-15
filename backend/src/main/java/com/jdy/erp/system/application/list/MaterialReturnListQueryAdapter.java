package com.jdy.erp.system.application.list;

import java.util.List;
import com.jdy.erp.production.application.MaterialReturnAppService;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

@Component
public class MaterialReturnListQueryAdapter implements ListQueryAdapter {
    private final JdbcTemplate jdbc;
    public MaterialReturnListQueryAdapter(JdbcTemplate jdbc) { this.jdbc=jdbc; }
    @Override public String key() { return "materialReturn"; }
    @Override public ListQueryResult query(ListQueryRequest request,ListQueryContract contract,ListQuerySupport support,ListSeedRowsProvider provider) {
        String sql;
        if("material-return-source-selector".equals(request.listKey())) {
            sql=MaterialReturnAppService.sourceLinesSql()+" WHERE "+MaterialReturnAppService.eligibleSourceSql()+
                " AND l.qty>0 AND l.qty-COALESCE(returned.qty,0)>0 ORDER BY i.created_at DESC,l.line_no";
        } else if("material-return-form-list".equals(request.listKey())) {
            if("detail".equals(contract.view())) {
                sql="""
                    SELECT l.id::text AS id,r.bill_no AS "billNo",to_char(r.bill_date,'YYYY-MM-DD') AS "billDate",
                        i.bill_no AS "sourceOrderNo",t.bill_no AS "taskNo",l.line_no AS "lineNo",l.source_line_no AS "sourceLineNo",
                        l.product_code_snapshot AS "productCode",l.product_name_snapshot AS "productName",
                        COALESCE(l.product_spec_snapshot,'') AS spec,l.warehouse_code_snapshot AS warehouse,l.qty,
                        COALESCE(l.line_remark,'') AS "lineRemark",COALESCE(r.remark,'') AS remark,
                        CASE r.status WHEN 'DRAFT' THEN '草稿' WHEN 'AUDITED' THEN '已审核' ELSE '已作废' END AS status
                    FROM production_material_return r JOIN production_material_return_line l ON l.return_id=r.id
                    JOIN production_material_issue i ON i.id=r.source_issue_id JOIN production_task t ON t.id=i.task_id
                    ORDER BY r.bill_date DESC,r.bill_no,l.line_no
                    """;
            } else {
                sql="""
                    SELECT r.id::text AS id,r.bill_no AS "billNo",to_char(r.bill_date,'YYYY-MM-DD') AS "billDate",
                        i.bill_no AS "sourceOrderNo",t.bill_no AS "taskNo",SUM(l.qty) AS qty,
                        STRING_AGG(DISTINCT l.product_code_snapshot,'、') AS "productCode",
                        STRING_AGG(DISTINCT l.product_name_snapshot,'、') AS "productName",
                        STRING_AGG(DISTINCT COALESCE(l.product_spec_snapshot,''),'、') AS spec,
                        STRING_AGG(DISTINCT l.warehouse_code_snapshot,'、') AS warehouse,COALESCE(r.remark,'') AS remark,
                        CASE r.status WHEN 'DRAFT' THEN '草稿' WHEN 'AUDITED' THEN '已审核' ELSE '已作废' END AS status
                    FROM production_material_return r JOIN production_material_return_line l ON l.return_id=r.id
                    JOIN production_material_issue i ON i.id=r.source_issue_id JOIN production_task t ON t.id=i.task_id
                    GROUP BY r.id,i.bill_no,t.bill_no ORDER BY r.bill_date DESC,r.bill_no
                    """;
            }
        } else throw new IllegalArgumentException("Unsupported material return list");
        return ListSqlQuery.query(jdbc,new ListSqlQuery.Source(sql,List.of(),false),request,contract,support);
    }
}

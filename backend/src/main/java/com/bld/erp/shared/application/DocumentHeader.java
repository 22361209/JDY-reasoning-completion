package com.bld.erp.shared.application;

import com.bld.erp.system.tenant.TenantJdbc;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

/** Internal identifiers only. Bill numbers may be reused after a draft is deleted. */
public final class DocumentHeader {
    private DocumentHeader() {}
    private static final Set<String> TABLES = Set.of(
        "sales_quote", "sales_order", "delivery_notice", "sales_out",
        "sales_return", "purchase_order", "purchase_requisition", "purchase_plan",
        "purchase_in", "purchase_return", "other_stock_in", "other_stock_out",
        "stock_transfer", "inv_transfer_bill", "stock_count", "stock_count_gain", "stock_count_loss",
        "production_plan", "production_task", "production_material_issue", "production_material_return",
        "production_completion", "production_material_scrap", "cash_transfer", "outsourcing_work_order",
        "outsourcing_material_issue", "outsourcing_receipt", "outsourcing_return", "outsourcing_scrap",
        "outsourcing_material_return", "outsourcing_pool_scrap");

    static String checked(String table) {
        if (!TABLES.contains(table)) throw new IllegalArgumentException("未知业务单据");
        return table;
    }

    private static String printType(String table) {
        return switch (checked(table)) {
            case "production_completion" -> "product-in";
            case "production_material_issue", "production_material_return", "production_material_scrap" ->
                table.substring("production_".length()).replace('_','-');
            default -> table.replace('_','-');
        };
    }

    // Used by both detail and print queries. The document table must be aliased as b.
    public static String maker(String table) {
        return """
            coalesce(b.document_maker, nullif(to_jsonb(b)->>'created_by_name',''),
                nullif(to_jsonb(b)->>'operator_name_snapshot',''),
                (SELECT log.actor_display_name FROM sys_operation_log log
                 WHERE log.target_type='%s' AND log.target_id=b.id AND log.success AND log.action_code IN ('CREATE','CREATE_DRAFT')
                 ORDER BY log.operated_at LIMIT 1),'历史未留存') AS "createdByName"
            """.formatted(checked(table));
    }

    public static Map<String,Object> enrich(TenantJdbc db, String table, Map<String,Object> header) {
        var type = printType(table);
        var row = db.queryForMap("""
            SELECT (SELECT count(*) FROM document_print_event p WHERE p.document_type=? AND p.document_id=b.id) AS "printCount",
                   %s FROM %s b WHERE b.bill_no=?
            """.formatted(maker(table),table),type,header.get("billNo"));
        header.putAll(row);
        return header;
    }

    public static long printed(TenantJdbc db,String type,String no,UUID request,UUID expectedId,String digest,java.util.List<String> allowed) {
        String table = checked(switch (type) {
            case "product-in" -> "production_completion";
            case "material-issue","material-return","material-scrap" -> "production_" + type.replace('-','_');
            default -> type.replace('-','_');
        });
        var ids = db.queryForList("SELECT id,status FROM "+table+" WHERE bill_no=? FOR UPDATE", no.trim());
        if (ids.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND,"单据不存在");
        var row=ids.getFirst();
        UUID id=(UUID)row.get("id");
        if(!id.equals(expectedId))
            throw new ResponseStatusException(HttpStatus.CONFLICT,"单据已更换，请重新预览");
        if(!allowed.contains(row.get("status")))
            throw new ResponseStatusException(HttpStatus.CONFLICT,"当前单据状态不允许打印");
        int added=db.update("""
            INSERT INTO document_print_event(document_type,document_id,request_id,request_digest)
            VALUES (?,?,?,?) ON CONFLICT (request_id) DO NOTHING
            """,type,id,request,digest);
        if(added==0 && !Boolean.TRUE.equals(db.queryForObject("""
                SELECT EXISTS(SELECT FROM document_print_event WHERE request_id=?
                    AND document_type=? AND document_id=? AND request_digest=?)
                """,Boolean.class,request,type,id,digest)))
            throw new ResponseStatusException(HttpStatus.CONFLICT,"同一打印请求不能更换单据、操作或打印参数");
        return db.queryForObject("SELECT count(*) FROM document_print_event WHERE document_type=? AND document_id=?",Long.class,type,id);
    }
}

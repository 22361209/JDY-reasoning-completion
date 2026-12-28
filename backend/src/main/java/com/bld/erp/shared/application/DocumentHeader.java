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
        "stock_transfer", "stock_count", "stock_count_gain", "stock_count_loss",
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

    public static Map<String,Object> enrich(TenantJdbc db, String table, Map<String,Object> header) {
        var type = printType(table);
        var row = db.queryForMap("""
            SELECT (SELECT count(*) FROM document_print_event p WHERE p.document_type=? AND p.document_id=d.id) AS "printCount",
                   coalesce(d.document_maker, nullif(to_jsonb(d)->>'created_by_name',''),
                     nullif(to_jsonb(d)->>'operator_name_snapshot',''),
                     (SELECT log.actor_display_name FROM sys_operation_log log
                      WHERE log.target_type=? AND log.target_id=d.id AND log.success AND log.action_code IN ('CREATE','CREATE_DRAFT')
                      ORDER BY log.operated_at LIMIT 1),'历史未留存') AS "createdByName"
            FROM %s d WHERE d.bill_no=?
            """.formatted(table),type,table,header.get("billNo"));
        header.putAll(row);
        return header;
    }

    public static long printed(TenantJdbc db,String type,String no,UUID request) {
        String table = checked(switch (type) {
            case "product-in" -> "production_completion";
            case "material-issue","material-return","material-scrap" -> "production_" + type.replace('-','_');
            default -> type.replace('-','_');
        });
        var ids = db.queryForList("SELECT id FROM "+table+" WHERE bill_no=? FOR UPDATE", UUID.class, no.trim());
        if (ids.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND,"单据不存在");
        UUID id=ids.getFirst();
        db.update("INSERT INTO document_print_event(document_type,document_id,request_id) VALUES (?,?,?) ON CONFLICT DO NOTHING",
            type,id,request);
        return db.queryForObject("SELECT count(*) FROM document_print_event WHERE document_type=? AND document_id=?",Long.class,type,id);
    }
}

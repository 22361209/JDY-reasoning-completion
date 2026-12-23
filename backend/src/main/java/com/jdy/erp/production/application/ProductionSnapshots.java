package com.jdy.erp.production.application;

import com.jdy.erp.system.tenant.TenantJdbc;
import java.util.UUID;

final class ProductionSnapshots {
    private ProductionSnapshots() {}

    // V1 requires code, name, unit and warehouse on inherited return/scrap lines.
    // Reject incomplete sources before a database constraint can turn the error into a 500.
    static String requiredSource(Object value) {
        if (!(value instanceof String text) || text.isBlank() || "历史未留存".equals(text.strip()))
            throw new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.CONFLICT,
                "来源领料单缺少必填历史快照，不能生成退料或报废分录");
        return text;
    }

    static String optionalSource(Object value) {
        return value instanceof String text && !"历史未留存".equals(text.strip()) ? text : null;
    }

    static void capture(TenantJdbc db, String table, UUID id, boolean create) {
        if (table.equals("production_material_issue") || table.equals("production_completion")) {
            db.update("""
                UPDATE %1$s h SET workshop_code_snapshot=t.workshop_code_snapshot,workshop_name_snapshot=t.workshop_name_snapshot,
                    workshop_snapshot_origin=CASE WHEN t.workshop_snapshot_origin='CAPTURED' THEN 'INHERITED'
                        ELSE t.workshop_snapshot_origin END FROM production_task t WHERE h.id=? AND t.id=h.task_id
                """.formatted(table),id);
        }
        if (table.equals("production_material_return") || table.equals("production_material_scrap")) {
            boolean scrap=table.endsWith("scrap");
            if (scrap) db.update("UPDATE production_material_scrap SET workshop_snapshot_origin='CAPTURED' WHERE id=?",id);
            else db.update("""
                UPDATE production_material_return r SET workshop_code_snapshot=i.workshop_code_snapshot,
                    workshop_name_snapshot=i.workshop_name_snapshot,workshop_snapshot_origin=CASE
                    WHEN i.workshop_snapshot_origin='CAPTURED' THEN 'INHERITED' ELSE i.workshop_snapshot_origin END
                FROM production_material_issue i WHERE i.id=r.source_issue_id AND r.id=?
                """,id);
        }
        switch (table) {
            case "production_plan", "production_task" -> {
                captureParent(db,table,"id",id);
                if ("production_plan".equals(table)) captureParent(db,"production_plan_line","plan_id",id);
                else {
                    warehouse(db,"production_task_material_snapshot","task_id","issue_warehouse",id);
                    db.update("""
                        UPDATE production_task SET workshop_id=(SELECT id FROM md_production_department WHERE code=department_code),
                          workshop_code_snapshot=department_code,workshop_name_snapshot=department_name_snapshot,
                          workshop_snapshot_origin=department_snapshot_origin WHERE id=?
                        """,id);
                }
            }
            case "production_material_issue" -> warehouse(db,table+"_line","issue_id","warehouse",id);
            case "production_completion" -> warehouse(db,table+"_line","completion_id","warehouse",id);
            case "production_material_return" -> warehouse(db,table+"_line","return_id","warehouse",id);
            case "production_material_scrap" -> {
                warehouse(db,table+"_line","scrap_id","source_warehouse",id);
                warehouse(db,table+"_line","scrap_id","target_warehouse",id);
            }
            default -> throw new IllegalArgumentException();
        }
        if (table.equals("production_material_return") || table.equals("production_material_scrap")) {
            boolean scrap=table.endsWith("scrap");
            db.update("""
                UPDATE %s_line l SET %s_name_snapshot=s.warehouse_name_snapshot,
                    %s_snapshot_origin=CASE WHEN NULLIF(btrim(s.warehouse_name_snapshot),'') IS NULL THEN 'LEGACY_UNKNOWN' ELSE 'INHERITED' END,
                    product_snapshot_origin=CASE WHEN NULLIF(btrim(s.product_name_snapshot),'') IS NULL THEN 'LEGACY_UNKNOWN' ELSE 'INHERITED' END
                FROM production_material_issue_line s WHERE s.id=l.source_issue_line_id AND l.%s=?
                """.formatted(table,scrap?"source_warehouse":"warehouse",scrap?"source_warehouse":"warehouse",scrap?"scrap_id":"return_id"),id);
        }
    }

    // Save before the domain services rebuild lines. Restore only fields whose referenced identity stayed the same.
    record Frozen(String table,String key,String identity,String fields,java.util.List<java.util.Map<String,Object>> rows) {
        void restore(TenantJdbc db,UUID id) {
            for (var row:rows) {
                String line=key.equals("id")?"":" AND h.line_no=s.line_no";
                db.update("UPDATE "+table+" h SET ("+fields+")=(SELECT s."+fields.replace(",",",s.")+
                    ") FROM jsonb_populate_record(NULL::"+table+",?::jsonb) s WHERE h."+key+"=?"+line+
                    " AND h."+identity+" IS NOT DISTINCT FROM s."+identity,row.get("val"),id);
            }
        }
    }

    static java.util.List<Frozen> freeze(TenantJdbc db,String table,UUID id) {
        var result=new java.util.ArrayList<Frozen>();
        if (id==null) return result;
        if (table.equals("production_plan") || table.equals("production_task")) {
            remember(db,result,table,"id",id,"warehouse","warehouse_id");
            remember(db,result,table,"id",id,"department","department_code");
            remember(db,result,table,"id",id,"product","product_id");
            remember(db,result,table,"id",id,"bom","bom_id");
            if (table.equals("production_task")) remember(db,result,table,"id",id,"workshop","department_code");
        } else remember(db,result,table,"id",id,"workshop",table.endsWith("scrap")?"workshop_id":table.endsWith("return")?"source_issue_id":"task_id");
        String key=switch(table) {
            case "production_plan" -> "plan_id";
            case "production_task" -> "task_id";
            case "production_material_issue" -> "issue_id";
            case "production_material_return" -> "return_id";
            case "production_material_scrap" -> "scrap_id";
            default -> "completion_id";
        };
        String child=key.equals("task_id")?table+"_material_snapshot":table+"_line";
        remember(db,result,child,key,id,"product","product_id");
        if (key.equals("plan_id")) {
            remember(db,result,child,key,id,"bom","bom_id");
            remember(db,result,child,key,id,"department","department_code");
        }
        for (String prefix:key.equals("scrap_id")?java.util.List.of("source_warehouse","target_warehouse"):
                java.util.List.of(key.equals("task_id")?"issue_warehouse":"warehouse"))
            remember(db,result,child,key,id,prefix,prefix+"_id");
        return result;
    }

    private static void remember(TenantJdbc db,java.util.List<Frozen> result,String table,String key,UUID id,String field,String identity) {
        String columns=field+"_code_snapshot,"+field+"_name_snapshot,"+field+"_snapshot_origin";
        if (field.equals("product")) {
            columns+=",product_spec_snapshot,product_unit_snapshot";
            if (!table.contains("return") && !table.contains("scrap")) columns+=",net_weight_snapshot,gross_weight_snapshot";
        }
        if (field.equals("bom")) columns+=",bom_revision,bom_version_no";
        result.add(new Frozen(table,key,identity,columns,db.queryForList("SELECT to_jsonb(h)::text AS val FROM "+table+" h WHERE "+key+"=?",id)));
    }

    static void mirror(TenantJdbc db,String table,UUID source,UUID target) {
        for (var frozen:freeze(db,table,source)) frozen.restore(db,target);

    }

    private static void captureParent(TenantJdbc db,String table,String key,UUID id) {
        warehouse(db,table,key,"warehouse",id);
        db.update("""
            UPDATE %s h SET bom_revision=%s, bom_snapshot_origin='CAPTURED',
                bom_code_snapshot=b.code, bom_version_no=b.version_no,
                department_code_snapshot=h.department_code,
                department_name_snapshot=(SELECT d.name FROM md_production_department d WHERE d.code=h.department_code),
                department_snapshot_origin=CASE WHEN h.department_code IS NULL THEN 'NOT_APPLICABLE'
                    WHEN EXISTS(SELECT FROM md_production_department d WHERE d.code=h.department_code) THEN 'CAPTURED'
                    ELSE 'LEGACY_UNKNOWN' END
            FROM prod_bom b WHERE b.id=h.bom_id AND h.%s=?
            """.formatted(table,BomIntegrity.REVISION,key),id);
    }

    private static void warehouse(TenantJdbc db,String table,String key,String prefix,UUID id) {
        db.update("UPDATE "+table+" SET product_snapshot_origin=CASE WHEN NULLIF(btrim(product_name_snapshot),'')"
            +" IS NULL THEN 'LEGACY_UNKNOWN' ELSE 'CAPTURED' END WHERE "+key+"=?",id);
        db.update("UPDATE "+table+" SET "+prefix+"_snapshot_origin='NOT_APPLICABLE' WHERE "+key+"=? AND "+prefix+"_id IS NULL",id);
        db.update("""
            UPDATE %1$s h SET %2$s_code_snapshot=w.code,%2$s_name_snapshot=w.name,
                %2$s_snapshot_origin='CAPTURED'
            FROM md_warehouse w WHERE w.id=h.%2$s_id AND h.%3$s=?
            """.formatted(table,prefix,key),id);
    }
}

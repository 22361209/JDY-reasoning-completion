package com.jdy.erp.production.application;

import com.jdy.erp.system.tenant.TenantJdbc;
import java.util.UUID;

final class ProductionSnapshots {
    private ProductionSnapshots() {}

    static void capture(TenantJdbc db, String table, UUID id, boolean create) {
        switch (table) {
            case "production_plan", "production_task" -> {
                if (create) captureParent(db,table,"id",id);
                if ("production_plan".equals(table)) captureParent(db,"production_plan_line","plan_id",id);
                else warehouse(db,"production_task_material_snapshot","task_id","issue_warehouse",id);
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
    }

    private static void captureParent(TenantJdbc db,String table,String key,UUID id) {
        warehouse(db,table,key,"warehouse",id);
        db.update("""
            UPDATE %s h SET bom_revision=%s, bom_snapshot_origin='CAPTURED',
                bom_code_snapshot=b.code, bom_version_no=b.version_no,
                department_name_snapshot=(SELECT d.name FROM md_production_department d WHERE d.code=h.department_code),
                department_snapshot_origin=CASE WHEN h.department_code IS NULL THEN 'NOT_APPLICABLE'
                    WHEN EXISTS(SELECT FROM md_production_department d WHERE d.code=h.department_code) THEN 'CAPTURED'
                    ELSE 'LEGACY_UNKNOWN' END
            FROM prod_bom b WHERE b.id=h.bom_id AND h.%s=?
            """.formatted(table,BomIntegrity.REVISION,key),id);
    }

    private static void warehouse(TenantJdbc db,String table,String key,String prefix,UUID id) {
        db.update("""
            UPDATE %1$s h SET %2$s_code_snapshot=w.code,%2$s_name_snapshot=w.name,
                %2$s_snapshot_origin='CAPTURED',
                product_snapshot_origin=CASE WHEN h.product_name_snapshot IS NULL THEN 'LEGACY_UNKNOWN' ELSE 'CAPTURED' END
            FROM md_warehouse w WHERE w.id=h.%2$s_id AND h.%3$s=?
            """.formatted(table,prefix,key),id);
    }
}

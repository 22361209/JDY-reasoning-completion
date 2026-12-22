package com.jdy.erp.masterdata.application;

import com.jdy.erp.system.security.CurrentPermissionService;
import com.jdy.erp.system.tenant.*;
import java.util.*;
import org.springframework.stereotype.Service;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;
import static com.jdy.erp.masterdata.application.FitmentNormalizer.*;

@Service
public class ProductFitmentQueryService {
    final TenantJdbc db;
    final CurrentPermissionService permissions;
    final FitmentNormalizer keys;

    public ProductFitmentQueryService(TenantJdbc db,CurrentPermissionService permissions,FitmentNormalizer keys) {
        this.db=db;
        this.permissions=permissions;
        this.keys=keys;
    }

    void manage() { permissions.requirePermission("master.fitment.manage"); }

    void read() {
        if (!permissions.hasPermission("master.fitment.read")) manage();
    }

    public record Row(UUID id,UUID modelId,String nameZh,String nameEn,String oeNo,
                      boolean primary,int sortNo,String remark,boolean createModel) {}
    public record Detail(UUID id,String code,long version,boolean enabled,List<Row> vehicles,List<Row> oes) {}
    public record Change(Long expectedVersion,List<Row> vehicles,List<Row> oes,String confirmation) {}

    @TenantTransactional(readOnly=true,isolation=org.springframework.transaction.annotation.Isolation.REPEATABLE_READ)
    public Detail detail(UUID id) {
        read();
        return load(id,false);
    }

    Detail load(UUID id,boolean lock) {
        var rows=db.queryForList("SELECT code,version,enabled,audit_status FROM md_product WHERE id=?"+(lock?" FOR UPDATE":""),id);
        if (rows.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND,"未找到物料");
        var p=rows.getFirst();
        boolean enabled=Boolean.TRUE.equals(p.get("enabled"));
        if (lock) {
            check(enabled,"停用物料只读");
            check(Set.of("DRAFT","AUDITED","APPROVED").contains(p.get("audit_status")),"物料状态不允许修改");
        }
        return new Detail(id,p.get("code").toString(),((Number)p.get("version")).longValue(),enabled,
            db.query("SELECT * FROM md_product_vehicle WHERE product_id=? ORDER BY sort_no,id",
                (r,i)->new Row(r.getObject("id",UUID.class),r.getObject("model_id",UUID.class),
                r.getString("name_zh"),r.getString("name_en"),null,r.getBoolean("is_primary"),
                r.getInt("sort_no"),r.getString("remark"),false),id),
            db.query("SELECT * FROM md_product_oe WHERE product_id=? ORDER BY sort_no,id",
                (r,i)->new Row(r.getObject("id",UUID.class),null,null,null,r.getString("oe_no"),
                r.getBoolean("is_primary"),r.getInt("sort_no"),r.getString("remark"),false),id));
    }

    public List<Map<String,Object>> conflicts(String oe,UUID exclude) {
        manage();
        return sources(Set.of(keys.oe(oe)),exclude);
    }

    List<Map<String,Object>> sources(Set<String> norms,UUID exclude) {
        if (norms.isEmpty()) return List.of();
        return db.queryForList("""
            SELECT o.oe_no_norm,p.id,p.code,p.name,p.enabled FROM md_product_oe o JOIN md_product p ON p.id=o.product_id
            WHERE o.oe_no_norm=ANY(?::text[]) AND p.id IS DISTINCT FROM ? ORDER BY o.oe_no_norm,p.id
            """,norms.toArray(String[]::new),exclude);
    }

    public List<Map<String,Object>> inspect() {
        manage();
        return db.queryForList("""
            SELECT oe_no_norm,string_agg(p.code,', ' ORDER BY p.code) AS codes,count(*) AS total
            FROM md_product_oe o JOIN md_product p ON p.id=o.product_id
            GROUP BY oe_no_norm HAVING count(*)>1 ORDER BY oe_no_norm
            """);
    }
}

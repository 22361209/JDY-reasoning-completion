package com.bld.erp.masterdata.application;

import com.bld.erp.shared.application.SearchTerms;
import com.bld.erp.system.security.CurrentPermissionService;
import com.bld.erp.system.tenant.*;
import java.util.*;
import org.springframework.stereotype.Service;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;
import static com.bld.erp.masterdata.application.FitmentNormalizer.*;

@Service
public class ProductFitmentQueryService {
    final TenantJdbc db;
    final CurrentPermissionService permissions;
    final FitmentNormalizer keys;

    public ProductFitmentQueryService(TenantJdbc db,CurrentPermissionService permissions,FitmentNormalizer keys, FitmentReads reads) {
        this.reads = reads;
        this.db=db;
        this.permissions=permissions;
        this.keys=keys;
    }

    private final FitmentReads reads;

    public Map<String,Map<String,Object>> details(List<UUID> ids) {
        read();
        require(ids.size()<=500,"请缩小查询范围");
        return reads.summaries(ids.stream().map(UUID::toString).toList(),true);
    }

    public List<Map<String,Object>> dictionary() {
        read();
        return db.queryForList("""
            SELECT m.id,m.name_zh AS "nameZh",m.name_en AS "nameEn",m.enabled,m.version,
                   array_to_string(m.aliases,', ') AS aliases,count(v.id) AS uses
            FROM md_vehicle_model m LEFT JOIN md_product_vehicle v ON v.model_id=m.id
            GROUP BY m.id ORDER BY m.zh_key,m.en_key
            """);
    }

    @TenantTransactional(readOnly=true,isolation=org.springframework.transaction.annotation.Isolation.REPEATABLE_READ)
    public List<Map<String,Object>> products(List<String> explicit,String q,List<String> missing,Boolean enabled,int page,boolean grouped) {
        read();
        if (grouped || missing.contains("collision")) manage();
        explicit = SearchTerms.parse(explicit);
        var terms = SearchTerms.whole(explicit,q);
        var flags = new ArrayList<String>();
        for (var key : missing) flags.add(switch(key) {
            case "vehicle" -> "NOT EXISTS (SELECT FROM md_product_vehicle WHERE product_id=source.id)";
            case "en" -> "EXISTS (SELECT FROM md_product_vehicle WHERE product_id=source.id AND en_key='')";
            case "oe" -> "NOT EXISTS (SELECT FROM md_product_oe WHERE product_id=source.id)";
            case "model" -> "EXISTS (SELECT FROM md_product_vehicle WHERE product_id=source.id AND model_id IS NULL)";
            case "collision" -> "EXISTS (SELECT FROM md_product_oe JOIN collisions USING(oe_no_norm) WHERE product_id=source.id)";
            default -> "FALSE";
        });
        String sql = """
            WITH collisions AS (SELECT oe_no_norm FROM md_product_oe GROUP BY oe_no_norm HAVING count(*)>1),
            matches AS (SELECT source.id FROM md_product source WHERE (?::boolean IS NULL OR source.enabled=?)
            AND NOT EXISTS (SELECT FROM unnest(?::text[], ?::text[]) AS search(term, key_term)
                WHERE NOT (strpos(lower(source.code),lower(search.term))>0 OR strpos(lower(source.name),lower(search.term))>0 OR
            """ + "(search.key_term IS NULL AND (" + FitmentReads.LITERAL.replace("?", "search.term") + ")) OR " +
            "(search.key_term IS NOT NULL AND (" + FitmentReads.VEHICLE.replace("?", "search.key_term") +
            " OR " + FitmentReads.OE.replace("?", "search.key_term") + ")))) AND ("+
            (flags.isEmpty()?"TRUE":String.join(" OR ",flags))+")) ";
        sql += grouped ? """
            , groups AS (SELECT DISTINCT oe_no_norm FROM collisions JOIN md_product_oe USING(oe_no_norm)
                JOIN matches ON matches.id=product_id ORDER BY oe_no_norm LIMIT 20 OFFSET ?)
            SELECT p.id,p.code,p.name,p.spec,p.enabled,o.oe_no AS original,
                dense_rank() OVER (ORDER BY oe_no_norm) AS bucket
            FROM groups JOIN md_product_oe o USING(oe_no_norm) JOIN md_product p ON p.id=o.product_id
            ORDER BY oe_no_norm,p.code
            """ : """
            SELECT p.id,p.code,p.name,p.spec,p.enabled,v.name_en AS "nameEn"
            FROM matches JOIN md_product p USING(id)
            LEFT JOIN md_product_vehicle v ON v.product_id=p.id AND v.is_primary
            ORDER BY p.code,p.id LIMIT 20 OFFSET ?
            """;
        var rows=db.queryForList(sql,enabled,enabled,terms,SearchTerms.fitmentKeys(terms,!explicit.isEmpty()),20L*Math.max(0L,(long)page-1));
        var data=reads.summaries(rows.stream().map(r->r.get("id").toString()).toList(),false);
        for (var row:rows) row.putAll(data.getOrDefault(row.get("id").toString(),Map.of()));
        return rows;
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
            db.query("SELECT * FROM md_product_oe WHERE product_id=? AND number_kind='OE' ORDER BY sort_no,id",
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

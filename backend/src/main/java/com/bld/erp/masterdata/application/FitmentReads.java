package com.bld.erp.masterdata.application;

import com.bld.erp.system.security.CurrentPermissionService;
import com.bld.erp.system.tenant.TenantJdbc;
import java.util.*;
import org.springframework.stereotype.Service;

@Service
public class FitmentReads {
    private final TenantJdbc db;
    private final CurrentPermissionService permissions;

    public FitmentReads(TenantJdbc db, CurrentPermissionService permissions) {
        this.db = db;
        this.permissions = permissions;
    }

    public boolean allowed() {
        return permissions.hasPermission("master.fitment.read") || permissions.hasPermission("master.fitment.manage");
    }

    public static final String OE = """
        EXISTS (SELECT FROM md_product_oe o WHERE o.product_id=source.id::uuid
            AND strpos(o.oe_no_norm,nullif(oe_key_v1(?),''))>0)
        """;
    public static final String VEHICLE = """
        EXISTS (SELECT FROM md_product_vehicle v LEFT JOIN md_vehicle_model m ON m.id=v.model_id
            WHERE v.product_id=source.id::uuid AND (strpos(v.zh_key,nullif(vehicle_key_v1(?),''))>0
            OR strpos(v.en_key,nullif(vehicle_key_v1(?),''))>0
            OR EXISTS (SELECT FROM unnest(m.aliases) a WHERE strpos(a,nullif(vehicle_key_v1(?),''))>0)))
        """;

    public static final String LITERAL = """
        EXISTS (SELECT FROM md_product_oe o WHERE o.product_id=source.id::uuid AND strpos(lower(o.oe_no),lower(?))>0)
        OR EXISTS (SELECT FROM md_product_vehicle v LEFT JOIN md_vehicle_model m ON m.id=v.model_id
            WHERE v.product_id=source.id::uuid AND (strpos(lower(v.name_zh),lower(?))>0
            OR strpos(lower(v.name_en),lower(?))>0
            OR EXISTS (SELECT FROM unnest(m.aliases) a WHERE strpos(lower(a),lower(?))>0)))
        """;

    public static String searchClause(String term, boolean explicit, List<Object> args) {
        args.addAll(Collections.nCopies(4,term));
        if (explicit && com.bld.erp.shared.application.SearchTerms.literalOnly(term)) return LITERAL;
        return VEHICLE + " OR " + OE;
    }

    public Map<String,Map<String,Object>> summaries(Collection<String> ids, boolean full) {
        var result = new HashMap<String,Map<String,Object>>();
        if (ids.isEmpty() || !allowed()) return result;
        var keys = ids.stream().distinct().toArray(String[]::new);
        for (String kind : List.of("vehicle","oe")) {
            boolean vehicle = kind.equals("vehicle");
            String label = vehicle ? "coalesce(nullif(name_zh,''),name_en)" : "oe_no";
            String detail = vehicle
                ? "concat_ws(' / ',nullif(btrim(name_zh),''),nullif(btrim(name_en),''),nullif(btrim(remark),''))"
                : "concat_ws(' / ',nullif(btrim(oe_no),''),nullif(btrim(remark),''))";
            String sql = """
                SELECT product_id, count(*) AS n, max(%s) FILTER (WHERE is_primary) AS label,
                       %s AS details
                FROM md_product_%s WHERE product_id = ANY(?::uuid[]) GROUP BY product_id
                """.formatted(label,full ? "string_agg("+detail+",chr(10) ORDER BY is_primary DESC,sort_no,id)" : "NULL",kind);
            for (var row : db.queryForList(sql,(Object)keys)) {
                var item = result.computeIfAbsent(row.get("product_id").toString(), k -> new LinkedHashMap<>());
                long count = ((Number)row.get("n")).longValue();
                item.put(kind+"Count",count);
                item.put(kind+"Summary",row.get("label")+(count>1 ? " 等"+count+(vehicle?"款":"个") : ""));
                if (full) item.put(kind+"Details",row.get("details"));
            }
        }
        return result;
    }

    public void enrich(Collection<Map<String,Object>> rows) {
        var ids = new HashSet<String>();
        for (var row : rows) for (String key : List.of("productId","childProductId"))
            if (row.get(key)!=null) ids.add(row.get(key).toString());
        var data = summaries(ids,true);
        for (var row : rows) {
            row.putAll(data.getOrDefault(String.valueOf(row.get("productId")),Map.of()));
            var child = data.get(String.valueOf(row.get("childProductId")));
            if (child!=null) row.put("childFitment",child);
        }
    }
}

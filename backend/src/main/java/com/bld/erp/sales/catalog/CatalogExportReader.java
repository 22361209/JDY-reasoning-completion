package com.bld.erp.sales.catalog;

import com.bld.erp.system.tenant.TenantJdbc;
import com.bld.erp.system.tenant.TenantTransactional;
import java.util.*;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;

/** Only the current page and its photos share a snapshot. Return before decoding or writing. */
@Service
public class CatalogExportReader {
    private final TenantJdbc db;

    public CatalogExportReader(TenantJdbc db) { this.db=db; }

    public record Cursor(String code,UUID id) {}

    @TenantTransactional(readOnly=true,isolation=Isolation.REPEATABLE_READ)
    public List<Map<String,Object>> batch(CatalogService.Filter filter,boolean prices,boolean photos,Cursor after) {
        var args=CatalogService.parameters(filter);
        if (after!=null) {
            args.add(after.code());
            args.add(after.id());
        }
        // Each material may carry 11 MiB before Base64 encoding. Bound the raw payload too.
        args.add(photos?4:128);
        var rows=db.queryForList(CatalogService.query(prices,false,after!=null)+" LIMIT ?",args.toArray());
        if (!photos) return rows;
        var requested=new HashMap<UUID,Map<String,Object>>();
        for (var row:rows) {
            if (Boolean.TRUE.equals(row.get("hasImage"))) requested.put((UUID)row.get("productId"),row);
        }
        if (!requested.isEmpty()) {
            var images=db.queryForList("""
                SELECT p.id,p.image_file_names,p.image_file_data FROM md_product p
                WHERE p.id=ANY(?::uuid[]) AND p.catalog_visible AND p.audit_status='AUDITED' AND p.enabled
                """,(Object)requested.keySet().toArray(UUID[]::new));
            for (var image:images) requested.get(image.get("id")).putAll(image);
        }
        return rows;
    }
}

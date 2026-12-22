package com.jdy.erp.masterdata.application;

import com.jdy.erp.system.tenant.TenantJdbc;
import java.util.UUID;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.http.HttpStatus;

final class PartnerWriteLock {
    static void acquire(TenantJdbc db) {
        FitmentWriteLock.acquire(db);
    }

    static void group(TenantJdbc db, String side, UUID partner, UUID product, boolean requireEnabled) {
        for (String table : new String[]{side.equals("CUSTOMER") ? "md_customer" : "md_supplier","md_product"}) {
            var rows = db.queryForList("SELECT enabled AND audit_status='AUDITED' FROM "+table+" WHERE id=? FOR UPDATE",
                Boolean.class, table.equals("md_product") ? product : partner);
            if (rows.isEmpty() || requireEnabled && !rows.getFirst())
                throw new ResponseStatusException(HttpStatus.CONFLICT,"往来方或物料不存在、未审核或已停用");
        }
        db.queryForList("""
            SELECT id FROM md_product_partner_code WHERE partner_type=? AND partner_id=? AND product_id=?
            ORDER BY id FOR UPDATE
            """,side,partner,product);
    }
}

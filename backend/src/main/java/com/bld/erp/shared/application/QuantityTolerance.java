package com.bld.erp.shared.application;

import com.bld.erp.system.tenant.TenantJdbc;

/** The same exact numeric expression is used for draft, audit and source projections. */
public final class QuantityTolerance {
    private QuantityTolerance() {}

    public static boolean lockPolicy(TenantJdbc db) {
        // Policy writers update only this singleton and append the audit, never acquire document locks.
        return db.queryForObject("SELECT allow_direct_purchase_in FROM sys_business_params WHERE id=1 FOR SHARE",Boolean.class);
    }

    public static final String PURCHASE = limit("ol.qty","purchase_over_receipt");
    public static final String PRODUCTION = limit("t.qty","production_over_completion");

    private static String limit(String qty,String domain) {
        return """
            (%1$s + CASE WHEN bp.%2$s_enabled AND product.%2$s_pct_override IS DISTINCT FROM 0
              THEN greatest(bp.%2$s_fixed, trunc(%1$s * coalesce(product.%2$s_pct_override,bp.%2$s_pct) * 0.01,4))
              ELSE 0 END)
            """.formatted(qty,domain);
    }
}

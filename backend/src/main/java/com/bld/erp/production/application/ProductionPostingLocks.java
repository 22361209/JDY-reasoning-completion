package com.bld.erp.production.application;

import com.bld.erp.system.tenant.TenantJdbc;
import java.util.Locale;

/** Acquire the same fact keys as InventoryPostingService, then lock balances in UUID order. */
enum ProductionPostingLocks {
    ISSUE("production_material_issue","issue_id","warehouse_id"),
    RETURN("production_material_return","return_id","warehouse_id"),
    SCRAP("production_material_scrap","scrap_id","target_warehouse_id"),
    COMPLETION("production_completion","completion_id","warehouse_id");

    private final String table,key,warehouse;

    ProductionPostingLocks(String table,String key,String warehouse) {
        this.table=table;
        this.key=key;
        this.warehouse=warehouse;
    }

    // Services are also callable without the HTTP write coordinator.
    // Both locks are transaction-scoped and reentrant for coordinated writes.
    static void enter(TenantJdbc db) {
        com.bld.erp.masterdata.application.FitmentWriteLock.acquire(db);
        db.lockInventoryState();
    }

    void acquire(TenantJdbc db,String billNo,String txnType) {
        String from=" FROM "+table+"_line l JOIN "+table+" h ON h.id=l."+key+
            " WHERE h.bill_no=?"+(this==SCRAP?" AND l.is_stock_in AND l.scrap_qty>0":"");
        String type=txnType.replaceFirst("_REVERSE$","");
        for (var row:db.queryForList("SELECT h.id AS head,l.id AS line"+from+" ORDER BY l.id",billNo)) {
            String fact=table.toUpperCase(Locale.ROOT)+":"+row.get("head")+":"+row.get("line")+":"+type;
            db.queryForList("SELECT pg_advisory_xact_lock(hashtextextended(?,0))",fact);
        }
        String keys="SELECT DISTINCT l.product_id,l."+warehouse+" AS warehouse_id"+from;
        db.update("""
            INSERT INTO inv_stock_balance(product_id,warehouse_id,qty_on_hand,qty_available,qty_reserved)
            SELECT product_id,warehouse_id,0,0,0 FROM (%s) k ORDER BY product_id,warehouse_id
            ON CONFLICT (product_id,warehouse_id) DO NOTHING
            """.formatted(keys),billNo);
        db.queryForList("""
            SELECT b.product_id FROM inv_stock_balance b JOIN (%s) k USING(product_id,warehouse_id)
            ORDER BY b.product_id,b.warehouse_id FOR UPDATE OF b
            """.formatted(keys),billNo);
    }
}

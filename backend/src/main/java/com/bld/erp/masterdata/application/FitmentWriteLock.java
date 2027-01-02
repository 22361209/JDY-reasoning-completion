package com.bld.erp.masterdata.application;

import com.bld.erp.system.tenant.TenantJdbc;

/** One database per tenant. Acquire before dictionary and product rows, including legacy writes. */
public final class FitmentWriteLock {
    private FitmentWriteLock() {}

    public static boolean requiredFor(String type) {
        return java.util.Set.of("product","unit","productCategory","productName","customer","supplier","warehouse","productionDepartment","employee").contains(type);
    }

    public static void acquire(TenantJdbc db) {
        db.execute("SET LOCAL lock_timeout = '5s'");
        db.queryForList("SELECT pg_advisory_xact_lock(71010, 1)");
    }
}

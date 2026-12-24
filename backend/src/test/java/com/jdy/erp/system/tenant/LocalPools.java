package com.jdy.erp.system.tenant;

import java.time.Duration;
import java.util.List;

public final class LocalPools {
    private LocalPools() {}

    public static List<String> summaries(TenantDataSourceRegistry registry) {
        return registry.localPoolSummaries();
    }

    public static boolean close(TenantDataSourceRegistry registry, String account, String database,
                                String name, long version, Duration timeout) {
        return registry.closeLocalRoute(account, database, name, version, timeout);
    }
}

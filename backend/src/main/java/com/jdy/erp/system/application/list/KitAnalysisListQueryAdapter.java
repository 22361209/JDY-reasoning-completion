package com.jdy.erp.system.application.list;

import com.jdy.erp.production.application.ProductionKitQuery;
import java.util.List;
import java.util.Locale;
import org.springframework.http.HttpStatus;
import com.jdy.erp.system.tenant.TenantContext;
import com.jdy.erp.system.tenant.TenantJdbc;
import com.jdy.erp.system.tenant.TenantTransactional;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.web.server.ResponseStatusException;

/** Plan estimates remain compatible; task reads share one database snapshot across validation and paging. */
@Component
public class KitAnalysisListQueryAdapter implements ListQueryAdapter {
    private final TenantJdbc jdbc;

    public KitAnalysisListQueryAdapter(TenantJdbc jdbc) {
        this.jdbc = jdbc;
    }

    @Override public String key() { return "kitAnalysis"; }

    @Override
    @TenantTransactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public ListQueryResult query(ListQueryRequest request, ListQueryContract contract,
                                 ListQuerySupport support, ListSeedRowsProvider provider) {
        TenantContext.requireTenant();
        var mode = request.analysisMode() == null || request.analysisMode().isBlank()
            ? "PLAN" : request.analysisMode().trim().toUpperCase(Locale.ROOT);
        if ("PLAN".equals(mode)) return provider.queryPage(request, contract, support);
        if (!"TASK".equals(mode)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "齐套分析口径只支持 PLAN 或 TASK");
        }
        ProductionKitQuery.validateTaskData(jdbc);
        var detail = "detail".equals(contract.view());
        var source = new ListSqlQuery.Source(ProductionKitQuery.taskSql(detail),
            List.of(), false);
        return ListSqlQuery.query(jdbc, source, request, contract, support);
    }
}

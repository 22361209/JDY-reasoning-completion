package com.jdy.erp.system.application.list;

import com.jdy.erp.production.application.ProductionKitQuery;
import com.jdy.erp.system.tenant.TenantDataScopeService;
import java.util.List;
import java.util.Locale;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

/** Plan estimates remain compatible; task reads share one database snapshot across validation and paging. */
@Component
public class KitAnalysisListQueryAdapter implements ListQueryAdapter {
    private final JdbcTemplate jdbc;
    private final TenantDataScopeService scopes;

    public KitAnalysisListQueryAdapter(JdbcTemplate jdbc, TenantDataScopeService scopes) {
        this.jdbc = jdbc;
        this.scopes = scopes;
    }

    @Override public String key() { return "kitAnalysis"; }

    @Override
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public ListQueryResult query(ListQueryRequest request, ListQueryContract contract,
                                 ListQuerySupport support, ListSeedRowsProvider provider) {
        TenantDataScopeService.requireExclusiveSchema(jdbc);
        var mode = request.analysisMode() == null || request.analysisMode().isBlank()
            ? "PLAN" : request.analysisMode().trim().toUpperCase(Locale.ROOT);
        if ("PLAN".equals(mode)) return provider.queryPage(request, contract, support);
        if (!"TASK".equals(mode)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "齐套分析口径只支持 PLAN 或 TASK");
        }
        var accountSetId = scopes.currentScopeId("inventory");
        ProductionKitQuery.validateTaskData(jdbc, accountSetId);
        var detail = "detail".equals(contract.view());
        var source = new ListSqlQuery.Source(ProductionKitQuery.taskSql(detail),
            detail ? List.of() : List.of(accountSetId), false);
        return ListSqlQuery.query(jdbc, source, request, contract, support);
    }
}

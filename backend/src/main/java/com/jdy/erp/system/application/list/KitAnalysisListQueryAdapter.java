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
        ListQueryContractRegistry.validateProductionReport(request);
        var mode = request.analysisMode() == null || request.analysisMode().isBlank()
            ? "PLAN" : request.analysisMode().trim().toUpperCase(Locale.ROOT);
        var fields = new java.util.HashSet<>(List.of("planNo","bomCode","productCode","productName",
            "currentProductName","currentMaterialName","currentWarehouseName","materialCode","materialName",
            "spec","unit","issueWarehouseCode","issueWarehouse","requiredQty"));
        boolean detail = "detail".equals(contract.view());
        if ("PLAN".equals(mode)) fields.addAll(List.of("lineNo","planLineNo","planProductCode"));
        else {
            fields.addAll(List.of("taskNo","groupKey","taskBillNo","analysisMode","loss","lossShortage","unreconciled","netIssuedQty","unissuedQty"));
            fields.addAll(detail ? List.of("planLineNo","sourceKind","sourceLevel","rootTaskNo",
                "parentTaskNo","bomVersionNo","sourceLineNo") : List.of("taskCount","sourceCount","materialSets","supportedSets","bottleneck"));
        }
        if ("PLAN".equals(mode) || !detail) fields.addAll(List.of("status","availableQty","shortageQty"));
        if (!fields.containsAll(support.columnFilters(request).keySet())
            || support.hasText(request.sortField()) && !fields.contains(request.sortField())
            || support.hasText(request.sortOrder()) && !List.of("asc","desc").contains(request.sortOrder().toLowerCase(Locale.ROOT)))
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"齐套分析筛选或排序字段无效");
        if ("PLAN".equals(mode)) return provider.queryPage(request, contract, support);
        if (!"TASK".equals(mode)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "齐套分析口径只支持 PLAN 或 TASK");
        }
        var filters=support.columnFilters(request);
        String taskNo="";
        for (var key:List.of("taskBillNo","groupKey")) {
            if (!filters.containsKey(key)) continue;
            var filter=filters.get(key);
            String value=filter.getOrDefault("value","");
            if (!"等于".equals(filter.get("operator")) || value.isBlank() || value.length()>128
                    || key.equals("groupKey") && !value.matches("[0-9a-f]{64}"))
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"请指定准确的任务或需求分组");
            if (key.equals("taskBillNo")) taskNo=value;
        }
        ProductionKitQuery.validateTaskData(jdbc,taskNo);
        var source = new ListSqlQuery.Source(ProductionKitQuery.taskSql(detail),
            detail ? List.of(taskNo) : List.of(taskNo,ProductionKitQuery.simulation(jdbc,taskNo)), false);
        return ListSqlQuery.query(jdbc, source, request, contract, support);
    }
}

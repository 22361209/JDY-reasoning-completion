package com.bld.erp.system.application.list;

import java.util.List;
import java.util.Map;
import java.util.function.Function;
import java.util.stream.Collectors;

import org.springframework.stereotype.Service;

@Service
public class ListQueryService {
    private final ListQueryContractRegistry contractRegistry;
    private final ListQuerySupport support;
    private final Map<String, ListQueryAdapter> adapters;

    public ListQueryService(
        ListQueryContractRegistry contractRegistry,
        ListQuerySupport support,
        List<ListQueryAdapter> adapters
    ) {
        this.contractRegistry = contractRegistry;
        this.support = support;
        this.adapters = adapters.stream().collect(Collectors.toMap(ListQueryAdapter::key, Function.identity()));
    }

    public java.util.function.Consumer<java.io.OutputStream> prepareTrackingExport(ListQueryRequest request, String mode) {
        return ((PurchaseOrderTrackingQuery) adapters.get(PurchaseOrderTrackingQuery.KEY)).prepareExport(request, mode);
    }

    @com.bld.erp.system.tenant.TenantTransactional(readOnly = true,
        isolation = org.springframework.transaction.annotation.Isolation.REPEATABLE_READ)
    public void export(ListQueryRequest request, ListSeedRowsProvider provider, BatchWriter writer)
            throws java.io.IOException {
        writePages(request, provider, writer);
    }

    void writePages(ListQueryRequest request, ListSeedRowsProvider provider, BatchWriter writer)
            throws java.io.IOException {
        var contract = contractRegistry.contractFor(request.listKey(), request.normalizedView());
        try {
            if (provider.streamReport(request.exportPage(1), contract, support, writer)) return;
        } catch (java.io.UncheckedIOException failure) {
            throw failure.getCause();
        }
        long written = 0;
        long total = -1;
        for (int page = 1; ; page++) {
            var batch = query(request.exportPage(page), provider);
            if (batch.total() > com.bld.erp.reports.application.SqlReportQueryExecutor.EXPORT_ROW_LIMIT)
                throw new org.springframework.web.server.ResponseStatusException(
                    org.springframework.http.HttpStatus.BAD_REQUEST, "列表引出最多允许 20000 行，请缩小筛选范围");
            if (page == 1) total = batch.total();
            if (total != batch.total() || batch.rows().size() != Math.min(500L, total - written))
                throw new IllegalStateException("列表引出期间数据已变化，请重新引出");
            writer.write(batch);
            written += batch.rows().size();
            if (written == total) return;
        }
    }

    @FunctionalInterface
    public interface BatchWriter {
        void write(ListQueryResult batch) throws java.io.IOException;
    }

    public ListQueryResult query(ListQueryRequest request, ListSeedRowsProvider seedRowsProvider) {
        var contract = contractRegistry.contractFor(request.listKey(), request.normalizedView());
        var adapter = adapters.get(contract.adapterKey());
        if (adapter == null) {
            throw new IllegalStateException("Missing list query adapter: " + contract.adapterKey() + " for " + contract.listKey() + "/" + contract.view());
        }
        return adapter.query(request, contract, support, seedRowsProvider);
    }
}

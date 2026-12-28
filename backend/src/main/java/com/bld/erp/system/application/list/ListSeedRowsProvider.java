package com.bld.erp.system.application.list;

import java.util.List;
import java.util.Map;

@FunctionalInterface
public interface ListSeedRowsProvider {
    List<Map<String, ?>> seedRows(String listKey, String view, int pageSize);

    default boolean streamReport(ListQueryRequest request, ListQueryContract contract,
                                 ListQuerySupport support, ListQueryService.BatchWriter writer) {
        return false;
    }

    default ListQueryResult queryPage(ListQueryRequest request, ListQueryContract contract, ListQuerySupport support) {
        throw new IllegalStateException("SQL paging is not implemented for this list provider");
    }
}

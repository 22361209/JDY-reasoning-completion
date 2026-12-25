package com.bld.erp.system.application.list;

import org.springframework.stereotype.Component;

@Component
public class DefaultStubListQueryAdapter implements ListQueryAdapter {
    @Override
    public String key() {
        return "default";
    }

    @Override
    public ListQueryResult query(ListQueryRequest request, ListQueryContract contract, ListQuerySupport support, ListSeedRowsProvider seedRowsProvider) {
        return seedRowsProvider.queryPage(request, contract, support);
    }
}

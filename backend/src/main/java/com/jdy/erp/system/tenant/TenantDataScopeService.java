package com.jdy.erp.system.tenant;

import org.springframework.stereotype.Service;

@Service
public class TenantDataScopeService {
    public String currentScopeId(String namespace) {
        return TenantContext.requireTenant().accountSetId();
    }
}

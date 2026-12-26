package com.bld.erp.system.application;

import com.bld.erp.system.tenant.TenantContext;
import com.bld.erp.system.tenant.TenantJdbc;
import java.util.Map;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/** One routed SELECT per account, with no platform transaction or connection retained. */
@Component
public record RoleReferenceQuery(TenantJdbc tenant) {
    public String find(Map<String,Object> account,String code) {
        if(TransactionSynchronizationManager.isActualTransactionActive() ||
                TenantContext.current().map(TenantContext.Snapshot::isTenant).orElse(false))
            throw new IllegalStateException("用户组引用核验必须在独立平台请求中执行");
        var previous=TenantContext.current();
        try {
            TenantContext.setTenant(account);
            return tenant.queryForObject("""
                SELECT CASE
                  WHEN EXISTS(SELECT FROM sys_list_filter_preset WHERE role_code=?) THEN '筛选预设'
                  WHEN EXISTS(SELECT FROM sys_print_template WHERE role_code=? AND archived_at IS NULL) THEN '打印模板'
                  ELSE '' END
                """,String.class,code,code);
        } finally {
            if(previous.isPresent()) TenantContext.setPlatform();
            else TenantContext.clear();
        }
    }
}

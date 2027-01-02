package com.bld.erp.system.tenant;

import java.sql.Connection;
import java.util.*;
import javax.sql.DataSource;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

class NewTenantTest {
    private final TenantJdbc tenant = mock(TenantJdbc.class);
    private final Connection connection = mock(Connection.class);
    private final UUID account=UUID.randomUUID(), database=UUID.randomUUID();

    private void setup(int inserted) throws Exception {
        var source=mock(DataSource.class);
        when(tenant.getDataSource()).thenReturn(source);
        when(source.getConnection()).thenReturn(connection);
        when(connection.getAutoCommit()).thenReturn(true);
        when(tenant.update(contains("NOT EXISTS (SELECT FROM tenant_runtime_state)"),
            eq(account),eq(database),anyString(),eq("erp_t_"+database.toString().replace("-","")))).thenReturn(inserted);
    }

    @Test void onlyBusinessRowsRemovedInOneTransaction() throws Exception {
        setup(1);
        AccountLifecycle.initializeNewTenant(tenant,account,database,"FIRST",false);
        var order=inOrder(connection,tenant);
        order.verify(connection).setAutoCommit(false);
        order.verify(tenant).update(contains("INSERT INTO tenant_runtime_state"),eq(account),eq(database),eq("FIRST"),anyString());
        for (var table:List.of("inv_safety_stock_setting","md_product","md_product_name","md_customer","md_supplier",
                "md_product_category","md_warehouse","md_production_department","md_unit"))
            order.verify(tenant).update("DELETE FROM "+table);
        for (var table:List.of("md_product","md_customer","md_supplier","md_warehouse","md_production_department"))
            order.verify(tenant).execute("ALTER SEQUENCE "+table+"_system_no_seq RESTART");
        order.verify(connection).commit();
        verify(tenant,times(9)).update(anyString());
    }

    @Test void existingIdentityRejectsAndFirstKeepsSeeds() throws Exception {
        setup(0);
        assertThatThrownBy(()->AccountLifecycle.initializeNewTenant(tenant,account,database,"OLD",false))
            .isInstanceOf(ResponseStatusException.class);
        verify(connection).rollback();
        setup(1);
        AccountLifecycle.initializeNewTenant(tenant,account,database,"FIRST_1",true);
        verify(connection).commit();
        verify(tenant,never()).update(anyString());
        verify(tenant,never()).execute(anyString());
    }

    @Test void cleanupFailureRollsBackIdentityAndAllDeletes() throws Exception {
        setup(1);
        when(tenant.update("DELETE FROM md_unit")).thenThrow(new IllegalStateException());
        assertThatThrownBy(()->AccountLifecycle.initializeNewTenant(tenant,account,database,"FIRST",false))
            .isInstanceOf(IllegalStateException.class);
        verify(connection).rollback();
        verify(connection,never()).commit();
    }
}

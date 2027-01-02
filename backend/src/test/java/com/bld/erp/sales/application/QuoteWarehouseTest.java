package com.bld.erp.sales.application;

import com.bld.erp.system.tenant.TenantJdbc;
import org.junit.jupiter.api.Test;
import static org.mockito.Mockito.*;

class QuoteWarehouseTest {
    @Test void quoteDetailRetainsDisabledWarehouseAndBlankWithoutSubstitution() {
        var db=mock(TenantJdbc.class);
        var snapshots=mock(com.bld.erp.shared.application.TradeSnapshots.class);
        var quotes=new SalesQuoteAppService(snapshots,db,null,null,null,null,null,null,null);
        when(db.queryForList(contains("FROM sales_quote sq"),eq("Q"))).thenReturn(java.util.List.of(java.util.Map.of("billNo","Q")));
        var lines=java.util.List.of(java.util.Map.<String,Object>of("warehouseCode","停用仓"),java.util.Map.<String,Object>of("warehouseCode",""));
        when(db.queryForList(contains("FROM sales_quote_line l"),eq("Q"))).thenReturn(lines);
        quotes.detail("Q");
        verify(db).queryForList(argThat(sql->sql.contains("COALESCE(w.code, '')")
            && sql.contains("LEFT JOIN md_warehouse w ON w.id = l.warehouse_id")
            && !sql.contains("w.enabled") && !sql.contains("w.audit_status") && !sql.contains("default_w")),eq("Q"));
        verify(snapshots).detail(any(),eq("Q"),argThat(result->lines.equals(result.get("lines"))));
    }

    @Test void quoteUsesApprovedSourceThenProductWarehouseOrBlank() {
        var db=mock(TenantJdbc.class);
        var quotes=new SalesQuoteAppService(null,db,null,null,null,null,null,null,null);
        quotes.selectableLines("A");
        verify(db).queryForList(argThat(sql->sql.contains("COALESCE(w.code, default_w.code, '')")
            && sql.contains("w.id = l.warehouse_id AND w.enabled AND w.audit_status='AUDITED'")
            && sql.contains("default_w.id=p.default_warehouse_id")
            && sql.contains("default_w.enabled AND default_w.audit_status='AUDITED'")),eq("A"),eq("AUDITED"));
    }
}

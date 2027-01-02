package com.bld.erp.sales.application;

import com.bld.erp.system.tenant.TenantJdbc;
import org.junit.jupiter.api.Test;
import static org.mockito.Mockito.*;

class QuoteWarehouseTest {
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

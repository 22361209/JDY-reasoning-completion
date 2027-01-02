package com.bld.erp.masterdata.application;

import com.bld.erp.masterdata.api.MasterDataController;
import com.bld.erp.system.tenant.TenantJdbc;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

class UnitDeletionTest {
    private final TenantJdbc db=mock(TenantJdbc.class);
    private final MasterDataController controller=new MasterDataController(db,null,null,null);
    private final UUID id=UUID.randomUUID();

    private void locked(String audit) {
        Map<String,Object> row=Map.of("id",id.toString(),"code","卷","audit_status",audit,"version",2L,"enabled",true);
        when(db.queryForList(contains("FROM md_unit WHERE code = ? FOR UPDATE"),eq("卷"))).thenReturn(List.of(row));
    }

    private void rejected(long version,String reason) {
        var ex=catchThrowableOfType(()->controller.delete("unit","卷",version,id.toString()),ResponseStatusException.class);
        assertThat(ex.getStatusCode().value()).isEqualTo(409);
        assertThat(ex.getReason()).contains(reason);
        verify(db,never()).queryForList(startsWith("DELETE"),any(Object[].class));
    }

    @Test void checkedDraftDeleteReturnsOriginalVersion() {
        locked("DRAFT");
        var row=Map.<String,Object>of("id",id.toString(),"version",2L,"code","卷");
        when(db.queryForList(startsWith("DELETE FROM md_unit WHERE id=?::uuid AND audit_status='DRAFT' AND version=?"),
            eq(id.toString()),eq(2L))).thenReturn(List.of(row));
        assertThat(controller.delete("unit","卷",2L,id.toString())).isEqualTo(row);
        verify(db).queryForObject(contains("FROM md_unit u"),eq(Boolean.class),eq(id));
    }

    @Test void staleOrAuditedCannotDelete() {
        locked("DRAFT");
        rejected(1,"资料已变化");
        locked("AUDITED");
        rejected(2,"请先反审核后再删除");
    }

    @Test void materialCategoryAndDocumentReferencesConflict() {
        locked("DRAFT");
        when(db.queryForObject(anyString(),eq(Boolean.class),eq(id))).thenAnswer(call->{
            String sql=call.getArgument(0);
            assertThat(sql).contains("unit_id=u.id","unit,sale_unit,purchase_unit,bom_unit","default_unit_code=u.code",
                "inv_transfer_item WHERE unit=u.code","sales_quote_line WHERE product_unit_snapshot=u.code");
            assertThat(sql.split("product_unit_snapshot=u.code")).hasSize(31);
            return true;
        });
        rejected(2,"该单位已被物料或业务单据引用，不可删除；如需不再使用请点击停用");
    }

    @Test void allDeletesRequireTheSameEntityEvenIfCodeAndVersionWereReused() {
        for (var type:List.of("product","productName","productCategory","unit","warehouse","supplier","customer","productionDepartment")) {
            var row=Map.<String,Object>of("id",id.toString(),"code","A","audit_status","DRAFT","version",0L);
            when(db.queryForList(contains("WHERE code = ? FOR UPDATE"),eq("A"))).thenReturn(List.of(row));
            var missing=catchThrowableOfType(()->controller.delete(type,"A",0L),ResponseStatusException.class);
            assertThat(missing.getStatusCode().value()).isEqualTo(400);
            var stale=catchThrowableOfType(()->controller.delete(type,"A",0L,UUID.randomUUID().toString()),ResponseStatusException.class);
            assertThat(stale.getStatusCode().value()).isEqualTo(409);
        }
        verify(db,never()).queryForList(startsWith("DELETE"),any(Object[].class));
    }

    @Test void routeWorkshopAndExportCustomerAreProtectedWithoutForeignKeys() {
        var row=Map.<String,Object>of("id",id.toString(),"code","A","name","一车间","audit_status","DRAFT","version",2L);
        when(db.queryForList(contains("FOR UPDATE"),eq("A"))).thenReturn(List.of(row));
        when(db.queryForObject(contains("s.workshop=btrim(d.name)"),eq(Boolean.class),eq("A"))).thenReturn(true);
        when(db.queryForObject(contains("sales_export_consignee WHERE customer_id=?"),eq(Boolean.class),eq(id))).thenReturn(true);
        for (var type:List.of("customer","productionDepartment")) {
            var error=catchThrowableOfType(()->controller.delete(type,"A",2L,id.toString()),ResponseStatusException.class);
            assertThat(error.getStatusCode().value()).isEqualTo(409);
        }
        var patch=new MasterDataPatchService(db,null,null);
        assertThatThrownBy(()->patch.patch("productionDepartment","A",2L,
            Map.of("name",new com.fasterxml.jackson.databind.node.TextNode("新车间")))).hasMessageContaining("工艺路线");
        assertThatThrownBy(()->controller.updateStatus("productionDepartment","A",Map.of("status","禁用"),2L))
            .hasMessageContaining("工艺路线");
        verify(db,never()).queryForList(startsWith("DELETE"),any(Object[].class));
    }

    @Test void explicitStatusChangesDoNotDeleteReferencedUnits() {
        locked("AUDITED");
        for (boolean enabled:List.of(false,true)) {
            var changed=Map.<String,Object>of("enabled",enabled);
            when(db.queryForList(startsWith("UPDATE md_unit SET enabled"),eq(enabled),eq("卷"),eq(true))).thenReturn(List.of(changed));
            assertThat(controller.updateStatus("unit","卷",Map.of("status",enabled?"启用":"禁用"),2L)).isEqualTo(changed);
        }
        verify(db,never()).queryForList(startsWith("DELETE"),any(Object[].class));
    }
}

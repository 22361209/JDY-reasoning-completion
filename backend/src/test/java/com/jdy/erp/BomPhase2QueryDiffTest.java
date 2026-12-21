package com.jdy.erp;

import com.jdy.erp.production.application.*;
import com.jdy.erp.production.application.ProductionTaskAppService.*;
import com.jdy.erp.system.security.CurrentSessionService;
import com.jdy.erp.system.tenant.TenantContext;
import java.math.BigDecimal;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import static java.math.BigDecimal.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;

class BomPhase2QueryDiffTest extends BomTestFixture {
    @Autowired BomQueryService query;
    @Autowired BomDiffService diff;

    @Test void differences() {
        var base = app.saveBom(new BomRequest(null,null,"P","P",ONE,null,null,
            List.of(line("Q",ONE,null),line("R",ONE,null))));
        var huge = new BigDecimal("10000000000000.0001");
        var draft = new BomRequest(null,null,"P","P",TEN,null,"修改",List.of(line("Q",huge,null)));
        var preview = diff.compare(id(base),null,draft);
        assertThat(preview.toString()).contains("baseQtyText","remark","MODIFIED","REMOVED",huge.toPlainString());
        var saved = app.saveBom(draft);
        assertThat(diff.compare(id(saved),id(base),null).toString()).contains("ADDED",huge.toPlainString());
        assertThat(diff.compare(id(base),id(base),null).toString()).contains("UNCHANGED");
        tenant();
        rejects(404,()->diff.compare(id(base),id(saved),null));
    }

    @Test void paths() {
        db.update("""
            insert into md_product(code,name,unit,unit_id,product_category_id,audit_status)
            select 'Z','=危险','PCS',unit_id,product_category_id,'AUDITED' from md_product where code='P'
            """);
        audit(save("R","Z",1));
        audit(save("Q","R",1));
        var root = audit(app.saveBom(new BomRequest(null,null,"P","P",ONE,null,null,List.of(line("Q",ONE,"Q")))));
        db.update("update prod_bom_line set loss_rate=0.005 where material_id=(select id from md_product where code='Z')");
        var result = query.query(false,id(root),null,null,"current",ONE);
        assertThat(result.nodes()).extracting(r->r.get("linkType")).containsExactly("EXPLICIT","IMPLICIT","LEAF");
        assertThat(result.leafSummary().iterator().next()).containsEntry("totalQtyText","1.0001");
        assertThat(BomCsv.export(result,false)).contains("'=危险","规格型号","1.0001").doesNotContain("revision");
        var z = str("select id from md_product where code='Z'");
        var reverse = query.query(true,null,z,null,"current",ONE);
        assertThat(reverse.directParents()).hasSize(1);
        assertThat(reverse.nodes().getLast()).containsEntry("path","P@v1 → Q@v1 → R@v1 → Z");
        assertThat(BomCsv.export(reverse,true)).contains("规格型号","IMPLICIT","EXPLICIT").doesNotContain("revision");
        save("P","Z",2);
        assertThat(query.query(true,null,z,null,"all",ONE).directParents()).hasSize(2);
        assertThat(query.query(true,null,z,null,"current",ONE).directParents()).hasSize(1);
        db.update("update prod_bom_line set material_id=(select id from md_product where code='P') where material_id=?::uuid",z);
        for (boolean up : List.of(true,false)) rejects(409,()->query.query(up,null,null,"P","current",ONE));
        tenant();
        rejects(404,()->query.query(false,id(root),null,null,"current",ONE));
        rejects(404,()->query.query(true,null,z,null,"current",ONE));
    }

    @Test void depth() {
        db.update("""
            insert into md_product(code,name,unit,unit_id,product_category_id,is_produce,audit_status)
            select 'N'||n,'N'||n,'PCS',unit_id,product_category_id,true,'AUDITED'
            from md_product,generate_series(1,22) n where code='P'
            """);
        db.update("insert into prod_bom(code,product_id,audit_status,is_current) select code,id,'AUDITED',true from md_product where code like 'N%'");
        db.update("""
            insert into prod_bom_line(bom_id,line_no,material_id,qty)
            select b.id,1,m.id,1 from prod_bom b join md_product m on m.code='N'||(substring(b.code,2)::int+1)
            """);
        rejects(409,()->query.query(false,null,null,"N1","current",ONE));
        rejects(409,()->query.query(true,null,null,"N22","current",ONE));
    }

    @Test void widthAndDemand() {
        var root = audit(save("P","Q",1));
        db.update("""
            insert into prod_bom_line(bom_id,line_no,material_id,qty)
            select b.id,n,m.id,1 from prod_bom b,md_product m,generate_series(2,501) n where m.code='Q'
            """);
        rejects(409,()->query.query(false,id(root),null,null,"current",ONE));
        rejects(409,()->query.query(true,null,null,"Q","current",ONE));
        for (var invalid : List.of(ZERO,new BigDecimal("1.00001")))
            rejects(400,()->query.query(false,id(root),null,null,"current",invalid));
    }

    @Test void previewHttp() throws Exception {
        var base = audit(save("P","Q",1));
        when(session.currentAccountSet()).thenReturn(tenants.getFirst());
        when(session.isAuthenticated()).thenReturn(true);
        TenantContext.clear();
        var response = http.perform(post("/api/production/boms/diff-preview").param("baseId",id(base))
            .sessionAttr(CurrentSessionService.SESSION_USERNAME,user).contentType("application/json")
            .content("""
                {"productCode":"P","code":"P","qty":"1.2500","lines":[{"materialCode":"Q","materialQty":"1","productQty":"1"}]}
                """)).andReturn().getResponse();
        assertThat(response.getStatus()).isEqualTo(200);
        assertThat(response.getContentAsString()).contains("UNCHANGED","1.0000").doesNotContain("revision");
    }

    @Test void oldClient() {
        var b = audit(save("P","Q",1));
        for (String change : List.of("enabled=false,is_current=false","enabled=true,is_current=true,code='NEW'")) {
            db.update("update prod_bom set "+change);
            for (String code : Arrays.asList(null,"P")) for (boolean expected : List.of(true,false)) {
                var line = new PlanLineRequest(null,code,"P","CK-001",ONE,null,null,false,false,null,
                    expected ? 1 : null, expected ? id(b) : null,expected ? rev(b) : null);
                rejects(expected ? 409 : 400,()->app.createPlan(new PlanRequest(null,null,null,null,null,null,null,null,List.of(line))));
            }
        }
    }

    @Test void permissions() throws Exception {
        var b = audit(save("P","Q",1));
        String role = "B_"+UUID.randomUUID();
        when(session.currentRoleCode()).thenReturn(role);
        when(session.currentAccountSet()).thenReturn(tenants.getFirst());
        when(session.isAuthenticated()).thenReturn(true);
        var roleId = registry.queryForObject("insert into sys_role(code,name) values (?,?) returning id",UUID.class,role,role);
        try {
            TenantContext.clear();
            registry.update("insert into sys_permission(role_id,permission_code) values (?,'inventory.stock.view')",roleId);
            String path="/api/production/boms/";
            assertThat(http.perform(post(path+"diff-preview").param("baseId",id(b))
                .sessionAttr(CurrentSessionService.SESSION_USERNAME,user).contentType("application/json")
                .content("{\"qty\":1,\"lines\":[{\"materialCode\":\"Q\",\"qty\":1}]}"))
                .andReturn().getResponse().getStatus()).isEqualTo(403);
            for (String route : List.of("explosion","where-used.csv","where-used?scope=all",id(b)+"/diff?baseId="+id(b))) {
                var response = http.perform(get(path+route).param("productCode","P").sessionAttr(CurrentSessionService.SESSION_USERNAME,user))
                    .andReturn().getResponse();
                assertThat(response.getStatus()).as(route).isEqualTo(route.contains("?") ? 403 : 200);
            }
        } finally {
            registry.update("delete from sys_permission where role_id=?",roleId);
            registry.update("delete from sys_role where id=?",roleId);
        }
    }
}

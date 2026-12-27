package com.bld.erp;

import com.bld.erp.production.application.*;
import com.bld.erp.production.application.ProductionTaskAppService.*;
import com.bld.erp.system.security.CurrentSessionService;
import com.bld.erp.system.tenant.TenantContext;
import java.math.BigDecimal;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import static java.math.BigDecimal.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

class BomPhase2QueryDiffTest extends BomTestFixture {


    @Autowired BomQueryService query;
    @Autowired BomDiffService diff;

    private BomRequest fraction(int n, int d) {
        return new BomRequest(null,null,null,"P",ONE,null,null,List.of(
            new BomLineRequest("Q",valueOf(n),valueOf(d),valueOf(n),null,null,null,ZERO,ZERO,null)));
    }

    @Test void exactDifferences() {
        var base = app.saveBom(fraction(1,3));
        assertThat(diff.compare(id(base),null,fraction(2,6)).toString()).contains("UNCHANGED");
        var mapper = new com.fasterxml.jackson.databind.ObjectMapper();
        var result = mapper.valueToTree(diff.compare(id(base),null,fraction(3333,10000)));
        var line = result.path("lineDiffs").get(0);
        assertThat(line.path("type").asText()).isEqualTo("MODIFIED");
        for (var side : List.of("before","after"))
            assertThat(line.path(side).path("unitUsageText").asText()).isEqualTo("0.3333");
        assertThat(result.toString()).doesNotContain("ratio","numerator","denominator");
        db.update("update prod_bom_line set material_qty=null,product_qty=1");
        assertThat(diff.compare(id(base),null,fraction(1,3)).toString()).contains("UNCHANGED");
        db.update("update prod_bom_line set qty_numerator=9007199254740993,qty_denominator=9007199254740994");
        var detail = mapper.valueToTree(app.bomDetail(id(base))).path("lines").get(0);
        assertThat(detail.has("missingBasis")).isFalse();
        assertThat(detail.path("qtyNumerator").textValue()).isEqualTo("9007199254740993");
        db.update("update prod_bom_line set material_qty=1");
        rejects(409, () -> diff.compare(id(base),null,fraction(1,3)));
    }

    @Test void tinySummaryIsDisplayOnly() throws Exception {
        var sub = new BomLineRequest("R",ONE,valueOf(1000),ONE,null,null,null,ZERO,ZERO,null);
        audit(app.saveBom(new BomRequest(null,null,null,"Q",ONE,null,null,List.of(sub))));
        var root = audit(app.saveBom(fraction(1,100)));
        authenticated();
        var response = http.perform(get(ROOT+"explosion").param("bomId",id(root)).param("demandQty","1")
            .header("X-Account-Set-Id",session.currentAccountSet().get("id")).sessionAttr(CurrentSessionService.SESSION_USERNAME,user))
            .andReturn().getResponse();
        assertThat(response.getStatus()).isEqualTo(200);
        assertThat(response.getContentAsString()).contains("0.0000");
    }

    @Test void repeatedThirdsRoundAfterMerge() {
        var third = fraction(1,3).lines().getFirst();
        var root = audit(app.saveBom(new BomRequest(null,null,null,"P",ONE,null,null,
            List.of(third,third,third))));
        var result = query.query(false,id(root),null,null,"current",ONE);
        assertThat(result.leafSummary()).singleElement().satisfies(row ->
            assertThat(row).containsEntry("appearCount",3).containsEntry("totalQtyText","1.0000"));
    }

    @Test void recursiveLoss() {
        audit(save("Q","R",10000));
        var root = audit(save("P","Q",1));
        db.update("update prod_bom_line set loss_rate=0.004 where bom_id=?::uuid",id(root));
        var result = query.query(false,id(root),null,null,"current",ONE);
        assertThat(result.leafSummary().iterator().next()).containsEntry("totalQtyText","10000.4000");
        assertThat(query.query(true,null,null,"R","current",ONE).nodes()).hasSize(2);
    }

    @Test void differences() {
        var base = app.saveBom(new BomRequest(null,null,null,"P",ONE,null,null,
            List.of(line("Q",ONE,null),line("R",ONE,null))));
        var huge = new BigDecimal("10000000000000.0001");
        var draft = new BomRequest(null,null,null,"P",TEN,null,"修改",List.of(line("Q",huge,null)));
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
            insert into md_product(code,name,unit,unit_id,product_category_id,audit_status,default_warehouse_id,default_warehouse_code)
            select 'Z','=危险','PCS',unit_id,product_category_id,'AUDITED',default_warehouse_id,default_warehouse_code from md_product where code='P'
            """);
        audit(app.saveBom(new BomRequest(null,null,null,"R",BigDecimal.valueOf(125,2),null,null,List.of(line("Z",ONE,null)))));
        audit(app.saveBom(new BomRequest(null,null,null,"Q",BigDecimal.valueOf(125,2),null,null,List.of(line("R",ONE,null)))));
        var root = audit(app.saveBom(new BomRequest(null,null,null,"P",ONE,null,null,List.of(line("Q",ONE,"BOM000002")))));
        db.update("update prod_bom_line set loss_rate=0.005 where material_id=(select id from md_product where code='Z')");
        var result = query.query(false,id(root),null,null,"current",ONE);
        assertThat(result.nodes()).extracting(r->r.get("linkType")).containsExactly("EXPLICIT","IMPLICIT","LEAF");
        assertThat(result.leafSummary().iterator().next()).containsEntry("totalQtyText","1.0001");
        assertThat(BomCsv.export(result,false)).contains("'=危险","规格型号","1.0001").doesNotContain("revision");
        var z = str("select id from md_product where code='Z'");
        var reverse = query.query(true,null,z,null,"current",ONE);
        assertThat(reverse.directParents()).hasSize(1);
        assertThat(reverse.nodes().getLast()).containsEntry("path","BOM000003@v1 → BOM000002@v1 → BOM000001@v1 → Z");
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
        when(session.currentAccountSet()).thenReturn(firstTenant);
        when(session.isAuthenticated()).thenReturn(true);
        TenantContext.clear();
        var response = http.perform(post("/api/production/boms/diff-preview").param("baseId",id(base))
            .header("X-Account-Set-Id",session.currentAccountSet().get("id")).sessionAttr(CurrentSessionService.SESSION_USERNAME,user).contentType("application/json")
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
        when(session.currentAccountSet()).thenReturn(firstTenant);
        when(session.isAuthenticated()).thenReturn(true);
        var roleId = registry.queryForObject("insert into sys_role(code,name) values (?,?) returning id",UUID.class,role,role);
        try {
            TenantContext.clear();
            registry.update("insert into sys_permission(role_id,permission_code) values (?,'inventory.stock.view')",roleId);
            String path="/api/production/boms/";
            assertThat(http.perform(post(path+"diff-preview").param("baseId",id(b))
                .header("X-Account-Set-Id",session.currentAccountSet().get("id")).sessionAttr(CurrentSessionService.SESSION_USERNAME,user).contentType("application/json")
                .content("{\"qty\":1,\"lines\":[{\"materialCode\":\"Q\",\"qty\":1}]}"))
                .andReturn().getResponse().getStatus()).isEqualTo(403);
            for (String route : List.of("explosion","where-used/export.csv","where-used?scope=all",id(b)+"/diff?baseId="+id(b))) {
                var response = http.perform(get(path+route).param("productCode","P").header("X-Account-Set-Id",session.currentAccountSet().get("id")).sessionAttr(CurrentSessionService.SESSION_USERNAME,user))
                    .andReturn().getResponse();
                assertThat(response.getStatus()).as(route).isEqualTo(route.contains("?") ? 403 : 200);
            }
        } finally {
            registry.update("delete from sys_permission where role_id=?",roleId);
            registry.update("delete from sys_role where id=?",roleId);
        }
    }

    private static final String ROOT = "/api/production/boms/";
    private static final String DRAFT = """
        {"qty":1,"lines":[{"materialCode":"Q","qty":1}]}
        """;

    private void authenticated() {
        when(session.currentAccountSet()).thenReturn(firstTenant);
        when(session.isAuthenticated()).thenReturn(true);
        TenantContext.clear();
    }

    private int previewStatus(String id, String json) throws Exception {
        return http.perform(post(ROOT+"diff-preview").param("baseId",id)
            .header("X-Account-Set-Id",session.currentAccountSet().get("id")).sessionAttr(CurrentSessionService.SESSION_USERNAME,user).contentType("application/json").content(json))
            .andReturn().getResponse().getStatus();
    }

    @Test void queryAccountHeaders() throws Exception {
        var key = id(audit(save("P","Q",1)));
        authenticated();
        for (String route : List.of(key+"/diff?baseId="+key, "explosion?bomId="+key,
            "explosion/export.csv?bomId="+key, "where-used?productCode=Q", "where-used/export.csv?productCode=Q")) {
            for (String header : List.of("", UUID.randomUUID().toString(), session.currentAccountSet().get("id").toString())) {
                var request = get(ROOT+route).sessionAttr(CurrentSessionService.SESSION_USERNAME,user);
                if (!header.isEmpty()) request.header("X-Account-Set-Id",header);
                var response = http.perform(request).andReturn().getResponse();
                boolean current = header.equals(session.currentAccountSet().get("id").toString());
                assertThat(response.getStatus()).as(route).isEqualTo(current ? 200 : 409);
                if (!current) assertThat(response.getHeader("X-Account-Conflict")).isEqualTo("true");
            }
        }
    }

    @Test void anonymous() throws Exception {
        TenantContext.clear();
        when(session.isAuthenticated()).thenReturn(false);
        for (String route : List.of("explosion","explosion/export.csv","where-used","where-used/export.csv","x/diff")) {
            assertThat(http.perform(get(ROOT+route).param("baseId","x")).andReturn().getResponse().getStatus())
                .as(route).isEqualTo(401);
        }
        assertThat(http.perform(post(ROOT+"diff-preview").contentType("application/json").content(DRAFT)
            .param("baseId","x")).andReturn().getResponse().getStatus()).isEqualTo(401);
    }

    @Test void boundedPreview() throws Exception {
        var base = id(audit(save("P","Q",1)));
        authenticated();
        assertThat(previewStatus(base,DRAFT+" ".repeat(262144-DRAFT.length()))).isEqualTo(200);
        assertThat(previewStatus(base,DRAFT+" ".repeat(262145-DRAFT.length()))).isEqualTo(413);
        var line = "{\"materialCode\":\"Q\",\"qty\":1}";
        for (int count : List.of(500,501)) {
            var body = "{\"qty\":1,\"lines\":["+String.join(",",Collections.nCopies(count,line))+"]}";
            assertThat(previewStatus(base,body)).isEqualTo(count==500 ? 200 : 400);
        }
        assertThat(previewStatus(base,DRAFT.replace("Q","Q".repeat(81)))).isEqualTo(400);
    }

    @Test void onlyMaintainersSeeInactiveVersions() throws Exception {
        var active = id(audit(save("P","Q",1)));
        var draft = id(save("P","Q",2));
        var old = id(save("P","Q",3));
        var disabled = id(save("P","Q",4));
        db.update("update prod_bom set audit_status='AUDITED',enabled=id<>?::uuid,is_current=false where id in (?::uuid,?::uuid)",
            disabled, old, disabled);
        String role = "B_"+UUID.randomUUID();
        var roleId = registry.queryForObject("insert into sys_role(code,name) values (?,?) returning id",UUID.class,role,role);
        try {
            when(session.currentRoleCode()).thenReturn(role);
            authenticated();
            registry.update("insert into sys_permission(role_id,permission_code) values (?,'production.task.read')",roleId);
            for (String key : List.of(active,draft,old,disabled)) {
                int status = key.equals(active) ? 200 : 403;
                for (String route : List.of("explosion?bomId="+key,"explosion/export.csv?bomId="+key,
                    key+"/diff?baseId="+active,active+"/diff?baseId="+key)) {
                    var response = http.perform(get(ROOT+route).header("X-Account-Set-Id",session.currentAccountSet().get("id")).sessionAttr(CurrentSessionService.SESSION_USERNAME,user))
                        .andReturn().getResponse();
                    assertThat(response.getStatus()).as(route).isEqualTo(status);
                    assertThat(response.getContentAsString()).doesNotContain("revision");
                }
                assertThat(previewStatus(key,DRAFT)).isEqualTo(status);
                assertThat(previewStatus(active,DRAFT.replace("{\"qty\"","{\"id\":\""+key+"\",\"qty\""))).isEqualTo(status);
            }
            assertThat(http.perform(get(ROOT+"where-used/export.csv").param("scope","all").param("productCode","Q")
                .header("X-Account-Set-Id",session.currentAccountSet().get("id")).sessionAttr(CurrentSessionService.SESSION_USERNAME,user)).andReturn().getResponse().getStatus()).isEqualTo(403);
        } finally {
            registry.update("delete from sys_permission where role_id=?",roleId);
            registry.update("delete from sys_role where id=?",roleId);
        }
    }

    @Test void explicitSnapshotAndIntermediateState() {
        var middle = id(audit(save("Q","R",1)));
        var top = id(audit(app.saveBom(new BomRequest(null,null,null,"P",ONE,null,null,List.of(line("Q",ONE,"Q"))))));
        for (String update : List.of("audit_status='DRAFT',is_current=false",
            "audit_status='AUDITED',enabled=false,is_current=false","enabled=true,is_current=false")) {
            db.update("update prod_bom set "+update+" where id=?::uuid",middle);
            rejects(409,()->query.query(false,top,null,null,"current",ONE));
            for (String code : List.of("R","Q"))
                assertThat(query.query(true,null,null,code,"current",ONE).nodes()).isEmpty();
            assertThat(query.query(true,null,null,"R","all",ONE).nodes()).hasSize(2);
        }
        db.update("update prod_bom set is_current=true where id=?::uuid",middle);
        for (String update : List.of("child_bom_version_no=99","child_bom_version_no=1,material_id=(select id from md_product where code='R')")) {
            db.update("update prod_bom_line set "+update+" where bom_id=?::uuid",top);
            rejects(409,()->query.query(false,top,null,null,"current",ONE));
            assertThat(query.query(true,null,null,"R","current",ONE).nodes()).hasSize(1);
        }
    }

    private void assertExplosion(List<String> roots, int status) throws Exception {
        authenticated();
        try {
            for (String root : roots) {
                for (String route : List.of("explosion","explosion/export.csv")) {
                    var response = http.perform(get(ROOT+route).param("bomId",root)
                        .header("X-Account-Set-Id",session.currentAccountSet().get("id")).sessionAttr(CurrentSessionService.SESSION_USERNAME,user)).andReturn().getResponse();
                    assertThat(response.getStatus()).as("%s %s",route,root).isEqualTo(status);
                    if (status == 200) assertThat(response.getContentAsString()).contains("EXPLICIT");
                }
            }
        } finally {
            TenantContext.setTenant(firstTenant);
        }
    }

    @Test void nonCurrentRootsStillRequireValidExplicitChildren() throws Exception {
        var child = id(audit(save("Q","R",1)));
        var request = new BomRequest(null,null,null,"P",ONE,null,null,List.of(line("Q",ONE,"Q")));
        var history = id(app.saveBom(request));
        db.update("update prod_bom set audit_status='AUDITED',is_current=false where id=?::uuid",history);
        var roots = List.of(history,id(app.saveBom(request)));
        var replacement = id(save("Q","R",2));
        assertExplosion(roots,200);

        db.update("update prod_bom_line set child_bom_version_no=99 where child_bom_id=?::uuid",child);
        assertExplosion(roots,409);
        db.update("update prod_bom_line set child_bom_version_no=1 where child_bom_id=?::uuid",child);
        db.update("update prod_bom set enabled=false,is_current=false where id=?::uuid",child);
        assertExplosion(roots,409);
        db.update("update prod_bom set enabled=true where id=?::uuid",child);
        db.update("update prod_bom set audit_status='AUDITED',is_current=true where id=?::uuid",replacement);
        assertExplosion(roots,409);
    }

    @Test void diamond() {
        db.update("""
            insert into md_product(code,name,unit,unit_id,product_category_id,audit_status,default_warehouse_id,default_warehouse_code)
            select 'D','D','PCS',unit_id,product_category_id,'AUDITED',default_warehouse_id,default_warehouse_code from md_product where code='P'
            """);
        audit(save("Q","D",2));
        audit(save("R","D",3));
        var root = audit(app.saveBom(new BomRequest(null,null,null,"P",ONE,null,null,
            List.of(line("Q",TEN,"Q"),line("R",ONE,null)))));
        var result = query.query(false,id(root),null,null,"current",ONE);
        assertThat(result.nodes()).hasSize(4);
        assertThat(result.leafSummary()).singleElement().satisfies(row ->
            assertThat(row).containsEntry("code","D").containsEntry("appearCount",2).containsEntry("totalQtyText","23.0000"));
        assertThat(query.query(true,null,null,"D","current",ONE).nodes()).hasSize(4);
    }

    @Test void repeatedComponents() {
        var base = app.saveBom(new BomRequest(null,null,null,"P",ONE,null,null,List.of(line("Q",ONE,null),line("Q",TEN,null))));
        var draft = new BomRequest(null,null,null,"P",ONE,null,null,
            List.of(line("Q",TEN,null),line("Q",valueOf(2),null),line("Q",TEN,null)));
        var rows = new com.fasterxml.jackson.databind.ObjectMapper().valueToTree(diff.compare(id(base),null,draft)).path("lineDiffs");
        assertThat(rows.size()).isEqualTo(3);
        assertThat(rows.get(0).path("type").asText()).isEqualTo("UNCHANGED");
        assertThat(rows.get(1).path("before").path("qtyText").asText()).isEqualTo("1.0000");
        assertThat(rows.get(1).path("after").path("qtyText").asText()).isEqualTo("2.0000");
        assertThat(rows.get(2).path("type").asText()).isEqualTo("ADDED");
        assertThat(rows.get(2).path("after").path("qtyText").asText()).isEqualTo("10.0000");
    }

    @Test void subcontractParentIsNotAProductionTask() {
        db.update("UPDATE md_product SET is_produce=false,is_subcontract=true WHERE code='P'");
        audit(save("P","Q",1));
        assertThat(app.currentBom("P")).isNotEmpty();
        assertThat(app.taskBom("P")).isEmpty();
        db.update("UPDATE md_product SET is_subcontract=false WHERE code='P'");
        rejects(400,()->app.saveBom(fraction(1,3)));
    }
}

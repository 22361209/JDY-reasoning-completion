package com.bld.erp;

import java.util.*;
import org.junit.jupiter.api.*;
import org.springframework.mock.web.MockHttpSession;
import static org.assertj.core.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class ProductionHttpTest extends HttpSecurityFixture {
    @Test void productionBoundaries() throws Exception {
        var target=NativeFixture.create(lifecycle,platform,owner,"S1FIX");
        var raw=new org.springframework.jdbc.core.JdbcTemplate(new org.springframework.jdbc.datasource.DriverManagerDataSource(
            NativeFixture.tenantUrl(target.get("databaseName").toString()),
            System.getenv("BLD_MAINTENANCE_DB_USERNAME"),System.getenv("BLD_MAINTENANCE_DB_PASSWORD")));
        var json=new com.fasterxml.jackson.databind.ObjectMapper();
        var login=json.writeValueAsString(Map.of("username",owner,"password",System.getenv("BLD_BOOTSTRAP_PASSWORD"),"accountSetCode","S1FIX"));
        session=(MockHttpSession)mvc.perform(post("/api/system/login").contentType("application/json").content(login))
            .andExpect(status().isOk()).andReturn().getRequest().getSession(false);
        var other=id;
        id=target.get("id").toString();
        raw.update("update tenant_runtime_state set initialized=true");
        platform.update("update sys_account_set set initialized=true where id=?::uuid",id);
        raw.update("insert into prod_bom(code,product_id) select 'S1-B',id from md_product where code='CP-001'");
        var kit="/api/lists/kit-analysis-list";
        for (String suffix : List.of("","/export.csv")) {
            mvc.perform(get(kit+suffix).session(session).header(HEADER,id)).andExpect(status().isOk());
            for (String bad : List.of("{","[]","null","1","{\"bad\":{\"value\":\"X\"}}","{\"status\":null}",
                    "{\"status\":{\"operator\":null,\"value\":\"齐套\"}}"))
                mvc.perform(get(kit+suffix).session(session).header(HEADER,id).param("columnFilters",bad))
                    .andExpect(status().isBadRequest());
            mvc.perform(get(kit+suffix).session(session).header(HEADER,id).param("sortField","unknown"))
                .andExpect(status().isBadRequest());
        }
        raw.update("""
            insert into prod_bom_line(bom_id,line_no,material_id,qty,material_qty,product_qty)
            select b.id,n,p.id,0.3333,1,3 from prod_bom b,md_product p,generate_series(1,3) n
            where b.code='S1-B' and p.code='PJ-014'
            """);
        raw.update("""
            insert into production_plan(bill_no,bom_id,product_id,warehouse_id,planned_qty,status)
            select 'KIT-'||n,b.id,b.product_id,w.id,n,'AUDITED' from prod_bom b,md_warehouse w,
            unnest(array[10,2,1]) n where b.code='S1-B' and w.code='CK-001'
            """);
        raw.update("""
            insert into production_plan_line(plan_id,line_no,bom_id,product_id,warehouse_id,planned_qty,
                product_code_snapshot,product_name_snapshot,bom_code_snapshot,bom_version_no)
            select id,1,bom_id,product_id,warehouse_id,planned_qty,'P','P','S1-B',1 from production_plan where bill_no like 'KIT-%'
            """);
        int page=0;
        for (var expected : List.of("1.0000","2.0000","10.0000")) {
            mvc.perform(get(kit).session(session).header(HEADER,id).param("page",String.valueOf(++page))
                .param("pageSize","1").param("sortField","requiredQty"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.total").value(3))
                .andExpect(jsonPath("$.rows[0].requiredQty").value(expected))
                .andExpect(jsonPath("$.rows[0].productName").value("P"))
                .andExpect(jsonPath("$.rows[0].currentMaterialName").doesNotHaveJsonPath())
                .andExpect(jsonPath("$.rows[0].currentProductName").doesNotHaveJsonPath())
                .andExpect(jsonPath("$.rows[0].currentWarehouseName").doesNotHaveJsonPath())
                .andExpect(jsonPath("$.rows[0].ordinality").doesNotExist());
        }
        for (var suffix: List.of("","/export.csv")) {
            var filtered=mvc.perform(get(kit+suffix).session(session).header(HEADER,id)
                .param("columnFilters","{\"planNo\":{\"operator\":\"等于\",\"value\":\"KIT-2\"}}"))
                .andExpect(status().isOk()).andReturn().getResponse();
            assertThat(filtered.getContentAsString()).contains("KIT-2").doesNotContain("KIT-10");
        }
        raw.update("update prod_bom_line set qty_numerator=1,qty_denominator=2");
        mvc.perform(get(kit).session(session).header(HEADER,id)).andExpect(status().isConflict());
        raw.update("update prod_bom_line set qty_denominator=3 where bom_id=(select id from prod_bom where code='S1-B')");
        raw.update("""
            insert into production_task(bill_no,bom_id,product_id,warehouse_id,qty,status)
            select n,b.id,b.product_id,w.id,1,'AUDITED' from prod_bom b,md_warehouse w,
            unnest(array['S1-A','S1-B']) n where b.code='S1-B' and w.code='CK-001'
            """);
        raw.update("insert into md_production_department(code,name,audit_status) values ('S1','现车间','AUDITED')");
        raw.update("update production_task set department_code='S1',department_name_snapshot='原车间',product_name_snapshot='原物料',warehouse_name_snapshot='原仓',product_snapshot_origin='CAPTURED'");
        raw.update("""
            insert into production_task_material_snapshot(task_id,line_no,product_id,unit_qty,required_qty,issued_qty)
            select id,1,product_id,2,2,1 from production_task where bill_no='S1-A'
            """);
        for (String selector:List.of("production-task-source-selector","product-in-task-source-selector")) {
            var selected=mvc.perform(get("/api/lists/"+selector).session(session).header(HEADER,id))
                .andExpect(status().isOk()).andReturn().getResponse();
            var row=json.readTree(selected.getContentAsByteArray()).path("rows").path(0);
            assertThat(row.path("department").asText()).isEqualTo("原车间");
            assertThat(row.path("productName").asText()).isEqualTo("原物料");
            assertThat(row.path("warehouseName").asText()).isEqualTo("原仓");
            for (var field : List.of("currentDepartmentName", "currentProductName", "currentWarehouseName"))
                assertThat(row.has(field)).as(field).isFalse();
            assertThat(row.path("spec").asText()).isEmpty();
        }
        for (var field:List.of("sourceWarehouseName","targetWarehouseName",
                "ownerName","auditorName","productName","workshopName")) {
            mvc.perform(get("/api/lists/material-scrap-form-list").session(session).header(HEADER,id)
                .param("view","detail").param("sortField",field).param("sortOrder","asc")
                .param("columnFilters",json.writeValueAsString(Map.of(field,Map.of("operator","包含","value","现")))))
                .andExpect(status().isOk());
        }
        for (var field : List.of("currentProductName","currentWarehouseName","currentWorkshopName","currentTargetWarehouseName")) {
            mvc.perform(get("/api/lists/material-scrap-form-list").session(session).header(HEADER,id)
                .param("view","detail")
                .param("columnFilters",json.writeValueAsString(Map.of(field,Map.of("operator","包含","value","现")))))
                .andExpect(status().isBadRequest());
        }
        String path="/api/document-lifecycle/productionTask/actions/batch/freeze";
        String detail="/api/production/tasks/S1-A";
        mvc.perform(get(detail).session(session)).andExpect(status().isConflict());
        mvc.perform(get(detail).session(session).header(HEADER,other)).andExpect(status().isConflict());
        mvc.perform(get("/api/lists/bom-list").session(session)).andExpect(status().isConflict());
        mvc.perform(get("/api/list-presets/production-plan-list").session(session)).andExpect(status().isConflict());
        var command=json.createObjectNode().put("reason","复验");
        var targets=command.putArray("targets");
        targets.addObject().put("billNo","S1-A").put("expectedVersion",0);
        var second=targets.addObject().put("billNo","S1-B").put("expectedVersion",9);
        var response=mvc.perform(post(path).session(session).header(HEADER,id).contentType("application/json")
            .content(command.toString())).andExpect(status().isConflict()).andReturn().getResponse();
        assertThat(json.readTree(response.getContentAsByteArray()).path("code").asText()).isEqualTo("PRODUCTION_VERSION_CONFLICT");
        assertThat(raw.queryForObject("select count(*) from production_task where frozen_status='FROZEN' or version<>0",Integer.class)).isZero();
        second.put("expectedVersion",0);
        for (var invalid:List.of("123","true","[]","{}","\"　​\"","\""+"字".repeat(1001)+"\"")) {
            command.set("reason",json.readTree(invalid));
            mvc.perform(post(path).session(session).header(HEADER,id).contentType("application/json")
                .content(command.toString())).andExpect(status().isBadRequest());
        }
        command.put("reason","　复验　");
        platform.update("insert into sys_role(code,name) values ('S1LIMIT','生产只读和反审')");
        platform.update("""
            insert into sys_user(username,display_name,password_hash)
            select 's1limited','限权',password_hash from sys_user where username=?
            """,owner);
        platform.update("""
            insert into sys_permission(role_id,permission_code)
            select id,unnest(array['production.task.read','production.task.reverse']) from sys_role where code='S1LIMIT'
            """);
        platform.update("""
            insert into sys_user_role select u.id,r.id from sys_user u,sys_role r where u.username='s1limited' and r.code='S1LIMIT'
            """);
        platform.update("""
            insert into sys_user_account_set(user_id,account_set_id,role_id,is_default)
            select u.id,?::uuid,r.id,true from sys_user u,sys_role r where u.username='s1limited' and r.code='S1LIMIT'
            """,id);
        var reduced=((com.fasterxml.jackson.databind.node.ObjectNode)json.readTree(login)).put("username","s1limited");
        var limited=(MockHttpSession)mvc.perform(post("/api/system/login").contentType("application/json").content(reduced.toString()))
            .andExpect(status().isOk()).andReturn().getRequest().getSession(false);
        mvc.perform(post(path).session(limited).header(HEADER,id).contentType("application/json").content(command.toString()))
            .andExpect(status().isForbidden());
        String lock="/api/document-locks/productionTask/S1-B";
        mvc.perform(post(lock+"/acquire").session(session).header(HEADER,id)).andExpect(status().isOk());
        String correction=json.createObjectNode().put("expectedVersion",0).put("reason","复核").toString();
        mvc.perform(post("/api/production/tasks/S1-B/reverse").session(limited).header(HEADER,id)
            .contentType("application/json").content(correction)).andExpect(status().is(423));
        mvc.perform(delete(lock).session(session).header(HEADER,id)).andExpect(status().isOk());
        raw.update("""
            insert into production_plan(bill_no,bom_id,product_id,warehouse_id,planned_qty,status)
            select 'PLAN',bom_id,product_id,warehouse_id,1,'AUDITED' from production_task where bill_no='S1-B'
            """);
        String planLock="/api/document-locks/productionPlan/PLAN";
        mvc.perform(post(planLock+"/acquire").session(session).header(HEADER,id)).andExpect(status().isOk());
        mvc.perform(post("/api/production/plans/PLAN/reverse").session(limited).header(HEADER,id)
            .contentType("application/json").content(correction)).andExpect(status().is(423));
        mvc.perform(delete(planLock).session(session).header(HEADER,id)).andExpect(status().isOk());
        raw.update("insert into purchase_requisition(bill_no,source_type) values ('S1-PRIVATE','MANUAL')");
        raw.update("""
            insert into purchase_requisition_line(requisition_id,line_no,product_id,qty,source_task_id)
            select r.id,1,t.product_id,1,t.id from purchase_requisition r,production_task t
            where t.bill_no='S1-A' and r.bill_no='S1-PRIVATE'
            """);
        var blocked=mvc.perform(get(detail).session(limited).header(HEADER,id)).andExpect(status().isOk())
            .andReturn().getResponse().getContentAsString(java.nio.charset.StandardCharsets.UTF_8);
        assertThat(blocked).contains("无权查看").doesNotContain("S1-PRIVATE","采购申请单");
        var business=mvc.perform(post(detail+"/reverse").session(limited).header(HEADER,id).contentType("application/json").content(correction))
            .andExpect(status().isConflict()).andReturn().getResponse();
        assertThat(json.readTree(business.getContentAsByteArray()).path("code").asText("")).isEmpty();
        mvc.perform(post(path).session(session).header(HEADER,id).contentType("application/json")
            .content(command.toString())).andExpect(status().isOk());
        assertThat(raw.queryForObject("select count(*) from production_task where frozen_status='FROZEN'",Integer.class)).isEqualTo(2);
    }
}

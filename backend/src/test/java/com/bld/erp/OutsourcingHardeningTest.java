package com.bld.erp;

import com.bld.erp.system.api.ListStubController;
import com.bld.erp.reports.api.ReportQueryController;
import com.bld.erp.outsourcing.application.OutsourcingDocumentAppService.*;
import com.bld.erp.system.security.*;
import com.bld.erp.system.tenant.*;
import java.util.*;
import java.util.concurrent.*;
import com.bld.erp.production.application.ProductionTaskAppService;
import com.bld.erp.production.application.ProductionTaskAppService.*;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.request.*;
import static java.math.BigDecimal.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

// Release the disposable tenant pools before the next integration class starts.
@org.springframework.test.annotation.DirtiesContext(classMode=org.springframework.test.annotation.DirtiesContext.ClassMode.AFTER_CLASS)
class OutsourcingHardeningTest extends OutsourcingFixture {
    @Autowired ProductionTaskAppService production;

    private org.springframework.mock.web.MockHttpServletResponse sources(String account, String term, String product) throws Exception {
        return http.perform(get("/api/outsourcing/completion-sources")
            .sessionAttr(CurrentSessionService.SESSION_USERNAME,user).header("X-Account-Set-Id",account)
            .param("q",term).param("productCode",product)).andReturn().getResponse();
    }

    private com.fasterxml.jackson.databind.JsonNode sourceRows(String term, String product) throws Exception {
        var response = sources(firstTenant.get("id").toString(),term,product);
        assertThat(response.getStatus()).isEqualTo(200);
        return new com.fasterxml.jackson.databind.ObjectMapper().readTree(response.getContentAsByteArray());
    }

    @Test void completionSourcePermissionsFiltersAndLimit() throws Exception {
        bom();
        db.update("INSERT INTO sales_order(bill_no,customer_id,status,bill_date) SELECT 'SALE77',id,'AUDITED',current_date FROM md_customer WHERE code='C'");
        db.update("""
            INSERT INTO sales_order_line(order_id,line_no,product_id,product_code_snapshot,product_name_snapshot,
              product_unit_snapshot,qty,unit_price,amount,plan_delivery_date)
            SELECT o.id,1,p.id,p.code,p.name,p.unit,100,1,100,current_date+3 FROM sales_order o,md_product p WHERE p.code='P'
            """);
        db.update("""
            INSERT INTO production_plan(bill_no,bom_id,product_id,warehouse_id,planned_qty,status)
            SELECT 'PL',b.id,b.product_id,w.id,100,'AUDITED' FROM prod_bom b,md_warehouse w WHERE w.code='CK-001'
            """);
        db.update("""
            INSERT INTO production_plan_line(plan_id,line_no,bom_id,product_id,warehouse_id,planned_qty,
              product_code_snapshot,product_name_snapshot,product_unit_snapshot,bom_code_snapshot,bom_version_no,
              source_sales_order_id,source_sales_order_no,source_sales_order_line_id)
            SELECT p.id,1,p.bom_id,p.product_id,p.warehouse_id,100,'P','P','PCS','B',1,o.id,o.bill_no,l.id
            FROM production_plan p,sales_order o,sales_order_line l
            """);
        db.update("""
            INSERT INTO production_task(bill_no,bom_id,product_id,warehouse_id,qty,status,plan_id,plan_line_id,source_kind)
            SELECT 'TASK88',bom_id,product_id,warehouse_id,100,'AUDITED',plan_id,id,'PLAN_ROOT' FROM production_plan_line
            """);
        db.update("""
            INSERT INTO production_completion(bill_no,task_id,qty,status,close_status,frozen_status)
            SELECT 'RK-'||n,id,1,CASE WHEN n=55 THEN 'DRAFT' ELSE 'AUDITED' END,
              CASE WHEN n=53 THEN 'CLOSED' ELSE 'OPEN' END,CASE WHEN n=54 THEN 'FROZEN' ELSE 'NORMAL' END
            FROM production_task CROSS JOIN generate_series(1,55) n
            """);
        db.update("""
            INSERT INTO production_completion_line(completion_id,line_no,product_id,warehouse_id,qty,scrap_qty,
              product_code_snapshot,product_name_snapshot)
            SELECT c.id,1,t.product_id,t.warehouse_id,CASE WHEN c.bill_no='RK-52' THEN 0 ELSE 1 END,
              CASE WHEN c.bill_no='RK-52' THEN 1 ELSE 0 END,'P','支架'
            FROM production_completion c JOIN production_task t ON t.id=c.task_id
            """);
        var role="OUT_"+UUID.randomUUID();
        when(session.currentRoleCode()).thenReturn(role);
        when(session.currentAccountSet()).thenReturn(firstTenant);
        when(session.isAuthenticated()).thenReturn(true);
        var account=firstTenant.get("id").toString();
        var id=registry.queryForObject("INSERT INTO sys_role(code,name) VALUES (?,?) RETURNING id",UUID.class,role,role);
        try {
            TenantContext.clear();
            String grant="INSERT INTO sys_permission(role_id,permission_code) VALUES (?,?)";
            registry.update(grant,id,"production.document.read");
            assertThat(sources(account,"","").getStatus()).isEqualTo(403);
            registry.update(grant,id,"production.document.create");
            var conflict=sources(UUID.randomUUID().toString(),"","");
            assertThat(conflict.getStatus()).isEqualTo(409);
            assertThat(conflict.getHeader("X-Account-Conflict")).isEqualTo("true");
            for (var bad:List.of("x\0y","x".repeat(201))) {
                assertThat(sources(account,bad,"").getStatus()).isEqualTo(400);
                assertThat(sources(account,"",bad).getStatus()).isEqualTo(400);
            }
            assertThat(sourceRows("","").size()).isEqualTo(50);
            assertThat(sourceRows("支架","Q").size()).isZero();
            for (int n=52;n<=55;n++) assertThat(sourceRows("RK-"+n,"").size()).isZero();
            var rows=sourceRows(" \u00a0RK-\u200b51\ufeff ","\ufeff\u00a0 P\u200b ");
            assertThat(rows.size()).isOne();
            assertThat(rows.get(0).path("code").asText()).isEqualTo("RK-51");
            assertThat(rows.toString()).doesNotContain("TASK88","SALE77");
            assertThat(sourceRows("TASK88","").size()).isZero();
            assertThat(sourceRows("SALE77","").size()).isZero();
            registry.update(grant,id,"production.task.read");
            assertThat(sourceRows("task88","P").get(0).path("taskNo").asText()).isEqualTo("TASK88");
            assertThat(sourceRows("支架","").toString()).doesNotContain("SALE77");
            assertThat(sourceRows("SALE77","").size()).isZero();
            registry.update(grant,id,"sales.order.read");
            assertThat(sourceRows("SALE77","").get(0).path("saleNo").asText()).isEqualTo("SALE77");
            registry.update("DELETE FROM sys_permission WHERE role_id=? AND permission_code='production.task.read'",id);
            assertThat(sourceRows("SALE77","").size()).isZero();
            registry.update("DELETE FROM sys_permission WHERE role_id=? AND permission_code='production.document.read'",id);
            assertThat(sources(account,"","").getStatus()).isEqualTo(403);
        } finally {
            registry.update("DELETE FROM sys_permission WHERE role_id=?",id);
            registry.update("DELETE FROM sys_role WHERE id=?",id);
        }
    }

    @Test void workOrderAuditRacesBomSwitchAndSave() throws Exception {
        bom();
        db.update("UPDATE md_product SET is_produce=true WHERE code='P'");
        var no=no(service.saveWorkOrder(draft(null,null,null)));
        var stale=no(service.saveWorkOrder(draft(null,null,null)));
        var old=str("SELECT version_no FROM prod_bom WHERE code='B'");
        var line=new BomLineRequest("R",ONE,ONE,ONE,null,null,null,ZERO,ZERO,null);
        var next=production.saveBom(new BomRequest(null,null,null,"P",ONE,null,null,List.of(line)));
        var id=next.get("id").toString();
        var rev=production.bomDetail(id).get("revision").toString();
        var start=new CyclicBarrier(3);
        try (var pool=Executors.newFixedThreadPool(3)) {
            var jobs=new ArrayList<Future<Integer>>();
            for (int i:List.of(0,1,2)) jobs.add(pool.submit(()->{
                login();
                TenantContext.setTenant(firstTenant);
                try {
                    start.await(10,TimeUnit.SECONDS);
                    if (i==0) service.auditWorkOrder(no,0L);
                    else if (i==1) production.auditBom(id,new BomAuditRequest(rev,true,"B",old));
                    else service.saveWorkOrder(draft(no,0L,null));
                    return 200;
                } catch (org.springframework.web.server.ResponseStatusException error) {
                    return error.getStatusCode().value();
                } finally {
                    TenantContext.clear();
                    RequestContextHolder.resetRequestAttributes();
                }
            }));
            var audit=jobs.getFirst().get(20,TimeUnit.SECONDS);
            assertThat(jobs.get(1).get(20,TimeUnit.SECONDS)).isEqualTo(200);
            var save=jobs.getLast().get(20,TimeUnit.SECONDS);
            assertThat(audit).isIn(200,400,409);
            assertThat(save).isEqualTo(audit==200 ? 409 : 200);
            assertThat(service.workOrderDetail(no)).containsEntry("version",1L)
                .containsEntry("status",audit==200 ? "AUDITED" : "DRAFT");
        }
        assertThat(str("SELECT id FROM prod_bom WHERE is_current")).isEqualTo(id);
        fails(400,()->service.auditWorkOrder(stale,0L));
        assertThat(service.workOrderDetail(stale)).containsEntry("status","DRAFT").containsEntry("version",0L);
        assertThat(str("SELECT count(*) FROM inv_stock_txn")).isEqualTo("0");
    }

    @Autowired ListStubController lists;
    @Autowired ReportQueryController reports;

    @Autowired org.springframework.test.web.servlet.MockMvc http;

    @Autowired PermissionGuardInterceptor guard;

    @Test
    void subcontractParentRequiredOnSaveEditAndAudit() throws Exception {
        bom();
        var mvc = MockMvcBuilders.standaloneSetup(controller).build();
        for (var mode : List.of("VENDOR_POOL", "BACKFLUSH_WAREHOUSE", "VENDOR_SUPPLIED")) {
            var w = make("P", 1, mode); // Q is an ordinary stock component.
            db.update("update md_product set is_subcontract=false where code='P'");
            var response = mvc.perform(post("/api/outsourcing/work-orders/draft").contentType("application/json").content("""
                {"supplierCode":"S","productCode":"P","qty":1,"supplyMode":"%s"}
                """.formatted(mode))).andReturn().getResponse();
            assertThat(response.getStatus()).isEqualTo(400);
            assertThat(response.getErrorMessage()).contains("可委外");
            fails(400, () -> service.saveWorkOrder(new WorkOrderRequest(w,"S","P",ONE,null,null,null,null,0L,mode)));
            fails(400, () -> service.auditWorkOrder(w,0L));
            assertThat(service.workOrderDetail(w)).containsEntry("status","DRAFT").containsEntry("version",0L);
            db.update("update md_product set is_subcontract=true where code='P'");
            service.auditWorkOrder(w,0L);
        }
        assertThat(str("select count(*) from outsourcing_work_order")).isEqualTo("3");
    }

    @Test
    void inventoryFlagsRollBackForwardPostings() {
        var w = order();
        var issue = no(service.pushIssue(w));
        db.update("update md_product set is_inventory=false where code='Q'");
        fails(400, () -> service.auditIssue(issue,0L));
        assertThat(str("select count(*) from inv_stock_txn")).isEqualTo("0");
        stock("Q",10);
        db.update("update md_product set is_inventory=true where code='Q'");
        service.auditIssue(issue,0L);
        var receipt = no(service.pushReceipt(w,qty(4)));
        db.update("update md_product set is_inventory=false where code='P'");
        fails(400, () -> service.auditReceipt(receipt,0L));
        assertThat(str("select count(*) from inv_stock_txn")).isEqualTo("1");
        stock("P",10);
        db.update("update md_product set is_inventory=true where code='P'");
        service.auditReceipt(receipt,0L);
        var back = make("P",1,"BACKFLUSH_WAREHOUSE");
        service.auditWorkOrder(back,0L);
        var r = no(service.pushReceipt(back,null));
        service.saveBatch(r,new Batch(0L,null,null,"BACKFLUSH_WAREHOUSE",warehouse(),ONE,null,null),false);
        db.update("update md_product set is_inventory=false where code='Q'");
        fails(400, () -> service.auditReceipt(r,1L));
        assertThat(str("select count(*) from inv_stock_txn")).isEqualTo("2");
        stock("Q",2);
        stock("P",14);
    }

    @Test
    void postingAndRollbackChain() throws Exception {
        db.update("UPDATE md_supplier SET name='宁波精密汽车零部件制造有限公司' WHERE code='S'");
        var w = order();
        db.update("update md_product set is_subcontract=false where code='P'");
        var i = no(service.pushIssue(w));
        service.auditIssue(i,0L);
        stock("Q",2);
        assertThat(str("select count(*) from inv_stock_txn where source_bill_type='OUTSOURCING_MATERIAL_ISSUE'")).isEqualTo("1");
        var r = no(service.pushReceipt(w,qty(4)));
        service.auditReceipt(r,0L);
        stock("P",14);
        db.update("update md_product set is_inventory=false where code in ('P','Q')");
        var a = no(service.pushReturn(r,qty(1)));
        var b = no(service.pushScrap(r,qty(3)));
        for (var detail : List.of(service.workOrderDetail(w), service.issueDetail(i),
                service.receiptDetail(r), service.returnDetail(a), service.scrapDetail(b))) {
            assertThat(detail).containsEntry("supplierCode","S")
                .containsEntry("supplierName","宁波精密汽车零部件制造有限公司")
                .containsKeys("billNo","billDate","createdByName","printCount");
        }
        for (Long stale : java.util.Arrays.asList(null,99L)) {
            fails(409, () -> service.auditReturn(a,stale));
            fails(409, () -> service.auditScrap(b,stale));
            stock("P",14);
        }
        service.auditReturn(a, 0L);
        stock("P",13);
        service.auditScrap(b, 0L);
        stock("P",10);
        var response = MockMvcBuilders.standaloneSetup(reports).build().perform(get("/api/reports/inventory-movement-detail")
            .sessionAttr(CurrentSessionService.SESSION_USERNAME,user).param("dateFrom","2001-01-01").param("dateTo","2099-12-31"))
            .andReturn().getResponse();
        assertThat(response.getContentAsString(java.nio.charset.StandardCharsets.UTF_8)).contains("委外产品退货");
        fails(409, () -> service.reverseReceipt(r,1L));
        for (Long stale : java.util.Arrays.asList(null,99L)) {
            fails(409, () -> service.reverseReturn(a,stale));
            fails(409, () -> service.reverseScrap(b,stale));
            stock("P",10);
        }
        for (var key:List.of("outsourcing-return-list","outsourcing-scrap-list")) {
            MockMvcBuilders.standaloneSetup(lists).build().perform(get("/api/lists/"+key)
                .sessionAttr(CurrentSessionService.SESSION_USERNAME,user))
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath("$.rows[0].version").value(1));
        }
        service.reverseScrap(b, 1L);
        stock("P",13);
        service.reverseReturn(a, 1L);
        stock("P",14);
        fails(409, () -> service.reverseReceipt(r,1L));
        service.voidDraft("returns",a,2L);
        service.voidDraft("scraps",b,2L);
        service.reverseReceipt(r,1L);
        stock("P",10);
        fails(409, () -> service.reverseIssue(i,0L));
        service.voidDraft("receipts",r,2L);
        service.reverseIssue(i,1L);
        stock("Q",10);
        fails(409, () -> service.reverseWorkOrder(w,1L));
        service.voidDraft("issues",i,2L);
        service.reverseWorkOrder(w,1L);
        service.voidDraft("work-orders",w,2L);
        assertThat(str("select count(*) from inv_stock_txn")).isEqualTo("8");
    }

    @Test
    void insufficientStockRollsBack() {
        var w = order();
        var i = no(service.pushIssue(w));
        db.update("update inv_stock_balance set qty_on_hand=0,qty_available=0");
        fails(409, () -> service.auditIssue(i,0L));
        assertThat(service.issueDetail(i)).containsEntry("status","DRAFT");
        db.update("update inv_stock_balance set qty_on_hand=8,qty_available=8");
        service.auditIssue(i,0L);
        var r = no(service.pushReceipt(w,qty(4)));
        service.auditReceipt(r,0L);
        var a = no(service.pushReturn(r,qty(2)));
        var b = no(service.pushScrap(r,qty(2)));
        db.update("update inv_stock_balance set qty_on_hand=0,qty_available=0");
        fails(409, () -> service.auditReturn(a, 0L));
        fails(409, () -> service.auditScrap(b, 0L));
        assertThat(service.returnDetail(a)).containsEntry("status","DRAFT");
        assertThat(service.scrapDetail(b)).containsEntry("status","DRAFT");
        assertThat(str("select count(*) from outsourcing_receipt_line where returned_qty+scrapped_qty=0")).isEqualTo("1");
        assertThat(str("select count(*) from inv_stock_txn")).isEqualTo("2");
    }

    @Test
    void singlePushAndSharedCapacity() throws Exception {
        var w = order();
        var issues = race(() -> service.pushIssue(w),() -> service.pushIssue(w));
        var receipts = race(() -> service.pushReceipt(w,qty(4)),() -> service.pushReceipt(w,qty(4)));
        assertThat(issues).allMatch(no -> !no.startsWith("blocked:")).doesNotHaveDuplicates();
        assertThat(receipts).allMatch(no -> !no.startsWith("blocked:")).doesNotHaveDuplicates();
        assertThat(str("select count(*) from outsourcing_material_issue")).isEqualTo("2");
        assertThat(str("select count(*) from outsourcing_receipt")).isEqualTo("2");
        service.auditIssue(issues.getFirst(),0L);
        stock("Q",2);
        var r = receipts.getFirst();
        service.auditReceipt(r,0L);
        stock("P",14);
        var a = no(service.pushReturn(r,qty(3)));
        var b = no(service.pushScrap(r,qty(3)));
        assertThat(race(() -> service.auditReturn(a, 0L),() -> service.auditScrap(b, 0L))).containsExactlyInAnyOrder("blocked:409",
            "AUDITED".equals(service.returnDetail(a).get("status")) ? a : b);
        stock("P",11);
        assertThat(str("select count(*) from outsourcing_receipt_line where returned_qty+scrapped_qty=3")).isEqualTo("1");
    }

    @Test
    void pushAndReverseSerialize() throws Exception {
        var w = order();
        var outcome = race(() -> service.pushIssue(w),() -> service.reverseWorkOrder(w,1L));
        if (outcome.getFirst().startsWith("blocked:")) {
            assertThat(outcome).containsExactly("blocked:400", w);
        } else {
            assertThat(outcome).containsExactly(no(service.issueDetail(outcome.getFirst())), "blocked:409");
        }
        assertThat(str("select count(*) from outsourcing_material_issue i join outsourcing_work_order w on w.id=i.source_work_order_id where w.status <> 'AUDITED'")).isEqualTo("0");
    }

    @Test
    void staleDraftVoidAndQuantity() {
        bom();
        var w = no(service.saveWorkOrder(draft(null,null,null)));
        service.saveWorkOrder(draft(w,0L,null));
        fails(409, () -> service.saveWorkOrder(draft(w,0L,null)));
        fails(409, () -> service.saveWorkOrder(draft(w,null,null)));
        service.auditWorkOrder(w,1L);
        fails(409, () -> service.voidDraft("work-orders",w,2L));
        var i = no(service.pushIssue(w));
        fails(409, () -> service.voidDraft("issues",i,null));
        fails(409, () -> service.voidDraft("issues",i,1L));
        service.voidDraft("issues",i,0L);
        assertThat(service.issueDetail(i)).containsEntry("status","VOID");
        var second=no(service.pushIssue(w));
        assertThat(second).isNotEqualTo(i);
        service.auditIssue(second,0L);
        var r = no(service.pushReceipt(w,qty(4)));
        service.auditReceipt(r,0L);
        for (var invalid : Arrays.asList(null,new QtyRequest(null),qty(0),qty(-1),new QtyRequest(valueOf(12345,5)))) {
            if (invalid!=null && invalid.qty()!=null) fails(400, () -> service.pushReceipt(w,invalid));
            fails(400, () -> service.pushReturn(r,invalid));
            fails(400, () -> service.pushScrap(r,invalid));
        }
    }

    @Test
    void sourceProductAndRemainingQuantity() throws Exception {
        bom();
        db.update("insert into production_task(bill_no,bom_id,product_id,warehouse_id,qty) select 'T',b.id,b.product_id,w.id,4 from prod_bom b,md_warehouse w where w.code='CK-001'");
        db.update("insert into production_completion(bill_no,task_id,qty,status) select 'C',id,4,'AUDITED' from production_task");
        db.update("insert into production_completion_line(completion_id,line_no,product_id,warehouse_id,qty) select c.id,1,p.id,w.id,4 from production_completion c,md_product p,md_warehouse w where p.code='Q' and w.code='CK-001'");
        fails(400, () -> service.saveWorkOrder(draft(null,null,"C")));
        db.update("update production_completion_line set product_id=(select id from md_product where code='P'),qty=3");
        fails(400, () -> service.saveWorkOrder(draft(null,null,"C")));
        db.update("update production_completion_line set qty=4");
        var results = race(() -> service.saveWorkOrder(draft(null,null,"C")),
            () -> service.saveWorkOrder(draft(null,null,"C")));
        assertThat(results).containsOnlyOnce("blocked:400");
        assertThat(str("select count(*) from outsourcing_work_order")).isEqualTo("1");
        var w = str("select bill_no from outsourcing_work_order");
        assertThat(results).contains(w);
        assertThat(service.saveWorkOrder(draft(w,0L,"C"))).containsEntry("version",1L);
        fails(400, () -> service.saveWorkOrder(draft(null,null,"C")));
        service.voidDraft("work-orders",w,1L);
        assertThat(no(service.saveWorkOrder(draft(null,null,"C")))).isNotEqualTo(w);
    }

    @Test
    void auditRechecksLimitsAndDecimalDetail() {
        var w = order();
        var i = no(service.pushIssue(w));
        db.update("update outsourcing_work_order_component set issued_qty=1");
        assertThat(service.issueDetail(i)).containsEntry("overIssued",true);
        stock("Q",10);
        var r = no(service.pushReceipt(w,new QtyRequest(valueOf(325,2))));
        var lines = (List<?>) service.receiptDetail(r).get("lines");
        assertThat(((Map<?,?>) lines.getFirst()).get("qty")).isEqualTo("3.25");
        assertThat(service.pushReceipt(w,qty(1))).doesNotContainEntry("billNo",r);
        db.update("update outsourcing_work_order_line set received_qty=1");
        fails(409, () -> service.auditReceipt(r,0L));
        stock("P",10);
        assertThat(str("select count(*) from inv_stock_txn")).isEqualTo("0");
        db.update("update outsourcing_work_order set status='DRAFT'");
        fails(409, () -> service.auditReceipt(r,0L));
        fails(409, () -> service.auditIssue(i,0L));
    }

    @Test
    void tenantAndDeniedPermissions() throws Exception {
        var w = order();
        service.auditIssue(no(service.pushIssue(w)),0L);
        tenant();
        assertThat(str("select count(*) from outsourcing_work_order")).isEqualTo("0");
        assertThat(str("select count(*) from inv_stock_txn")).isEqualTo("0");
        stock("Q",10);
        var mvc = MockMvcBuilders.standaloneSetup(controller,lists).addInterceptors(guard).build();
        when(session.currentRoleCode()).thenReturn("NO_PERMISSION");
        for (var request : List.of(get("/api/outsourcing/work-orders/"+w),post("/api/outsourcing/issues/X/void"),
                post("/api/outsourcing/work-orders/"+w+"/audit"),post("/api/outsourcing/work-orders/"+w+"/reverse"),
                get("/api/lists/outsourcing-issue-list/export.csv"),get("/api/lists/outsourcing-work-order-issue-source-selector"))) {
            assertThat(mvc.perform(request.sessionAttr(CurrentSessionService.SESSION_USERNAME,user)).andReturn().getResponse().getStatus()).as(request.toString()).isEqualTo(403);
        }
    }

    @Test
    void staleWindowCannotAuditOrReverse() throws Exception {
        bom();
        var w = no(service.saveWorkOrder(draft(null,null,null)));
        var edited = new WorkOrderRequest(w,"S","P",valueOf(3),null,"乙修改",null,null,0L);
        assertThat(service.saveWorkOrder(edited)).containsEntry("version",1L);
        var mvc = MockMvcBuilders.standaloneSetup(controller).build();
        var path = "/api/outsourcing/work-orders/" + w;
        for (var action : List.of("/audit","/reverse")) {
            assertThat(mvc.perform(post(path+action)).andReturn().getResponse().getStatus()).isEqualTo(409);
            assertThat(mvc.perform(post(path+action).contentType("application/json").content("{\"expectedVersion\":0}"))
                .andReturn().getResponse().getStatus()).isEqualTo(409);
            var unchanged = service.workOrderDetail(w);
            assertThat(unchanged).containsEntry("remark","乙修改")
                .containsEntry("version",action.equals("/audit") ? 1L : 2L)
                .containsEntry("status",action.equals("/audit") ? "DRAFT" : "AUDITED");
            if (action.equals("/audit")) {
                assertThat(service.auditWorkOrder(w,1L)).containsEntry("version",2L);
            } else {
                fails(409, () -> service.reverseWorkOrder(w,1L));
                assertThat(service.reverseWorkOrder(w,2L)).containsEntry("version",3L);
            }
        }
    }

    @Test
    void retiredListAndExportRequireSessionBeforeGone() throws Exception {
        when(session.currentAccountSet()).thenReturn(firstTenant);
        when(session.isAuthenticated()).thenAnswer(invocation -> {
            var attributes = (ServletRequestAttributes) RequestContextHolder.currentRequestAttributes();
            var requestSession = attributes.getRequest().getSession(false);
            return requestSession != null && user.equals(requestSession.getAttribute(CurrentSessionService.SESSION_USERNAME));
        });
        TenantContext.clear();
        assertThat(http.perform(get("/api/outsourcing/vendor-pool/summary")).andReturn().getResponse().getStatus()).isEqualTo(401);
        for (var suffix : List.of("","/export.csv")) {
            var path = "/api/lists/outsourcing-surface-list" + suffix;
            assertThat(http.perform(get(path)).andReturn().getResponse().getStatus()).isEqualTo(401);
            var response = http.perform(get(path).sessionAttr(CurrentSessionService.SESSION_USERNAME,user))
                .andReturn().getResponse();
            assertThat(response.getStatus()).isEqualTo(410);
            assertThat(response.getContentAsString()).doesNotContain("supplier", "qty");
        }
    }

    @Test
    void voidRequiresReadAndDelete() throws Exception {
        bom();
        var w = no(service.saveWorkOrder(draft(null,null,null)));
        var role = "OUT_" + UUID.randomUUID();
        when(session.currentRoleCode()).thenReturn(role);
        when(session.currentAccountSet()).thenReturn(firstTenant);
        when(session.isAuthenticated()).thenReturn(true);
        var id = registry.queryForObject("insert into sys_role(code,name) values (?,?) returning id", UUID.class,role,role);
        try {
            TenantContext.clear();
            for (var permission : List.of("read","delete")) {
                registry.update("insert into sys_permission(role_id,permission_code) values (?,?)",id,"production.document."+permission);
                if (permission.equals("read")) {
                    for (var path:List.of("pool-scraps/draft","material-returns/draft","work-orders/X/audit-and-issue","work-orders/X/close"))
                        assertThat(http.perform(post("/api/outsourcing/"+path).header("X-Account-Set-Id",session.currentAccountSet().get("id")).sessionAttr(CurrentSessionService.SESSION_USERNAME,user))
                            .andReturn().getResponse().getStatus()).isEqualTo(403);
                    assertThat(http.perform(get("/api/outsourcing/vendor-pool/summary").header("X-Account-Set-Id",session.currentAccountSet().get("id")).sessionAttr(CurrentSessionService.SESSION_USERNAME,user))
                        .andReturn().getResponse().getStatus()).isEqualTo(200);
                }
                var request = post("/api/outsourcing/work-orders/"+w+"/void")
                    .header("X-Account-Set-Id",session.currentAccountSet().get("id")).sessionAttr(CurrentSessionService.SESSION_USERNAME,user)
                    .contentType("application/json").content("{\"expectedVersion\":0}");
                var result = http.perform(request).andReturn();
                assertThat(result.getResponse().getStatus()).as("%s %s",permission,result.getResolvedException())
                    .isEqualTo(permission.equals("read") ? 403 : 200);
            }
            TenantContext.setTenant(firstTenant);
            assertThat(service.workOrderDetail(w)).containsEntry("status","VOID");
        } finally {
            registry.update("delete from sys_permission where role_id=?",id);
            registry.update("delete from sys_role where id=?",id);
        }
    }

    @Test void workOrderDeleteRequiresUnusedVersionedDraft() {
        bom();
        var no=no(service.saveWorkOrder(draft(null,null,null)));
        fails(409,()->service.deleteWorkOrder(no,1L));
        assertThat(service.deleteWorkOrder(no,0L)).containsEntry("deleted",true);
        fails(404,()->service.deleteWorkOrder(no,0L));
        assertThat(db.queryForObject("""
            SELECT count(*) FROM sys_operation_log WHERE module_code='OUTSOURCING' AND action_code='DELETE'
              AND target_type='outsourcing_work_order' AND target_no=? AND success
            """,Integer.class,no)).isOne();
        var audited=no(service.saveWorkOrder(draft(null,null,null)));
        service.auditWorkOrder(audited,0L);
        fails(409,()->service.deleteWorkOrder(audited,1L));
    }
}

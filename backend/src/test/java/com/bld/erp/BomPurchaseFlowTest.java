package com.bld.erp;

import com.fasterxml.jackson.databind.node.LongNode;
import com.bld.erp.purchase.application.PurchaseInAppService.PurchaseInDraftRequest;
import com.bld.erp.purchase.application.PurchaseInAppService.PurchaseInLineRequest;
import com.bld.erp.purchase.application.PurchaseInAppService;
import com.bld.erp.purchase.application.PurchaseOrderAppService.PurchaseOrderDraftRequest;
import com.bld.erp.purchase.application.PurchaseOrderAppService.PurchaseOrderLineRequest;
import com.bld.erp.purchase.application.PurchaseOrderAppService;
import com.bld.erp.purchase.application.PurchaseReturnAppService.*;
import com.bld.erp.purchase.application.PurchaseReturnAppService;
import com.bld.erp.sales.application.SalesOrderAppService.*;
import com.bld.erp.sales.application.SalesOrderAppService;
import com.bld.erp.system.security.*;
import com.bld.erp.system.tenant.*;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.context.request.*;
import org.springframework.web.server.ResponseStatusException;
import static java.math.BigDecimal.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

class BomPurchaseFlowTest extends BomTestFixture {
    @Autowired @Qualifier("tenantTransactionManager") PlatformTransactionManager routed;
    @Autowired PurchaseOrderAppService orders;
    @Autowired PurchaseInAppService receipts;
    @Autowired com.bld.erp.shared.application.DocumentLockService locks;
    @Autowired com.bld.erp.purchase.application.PurchaseRequisitionAppService requisitions;
    @Autowired PurchaseReturnAppService returns;
    @Autowired SalesOrderAppService sales;

    void enableHttp(Map<String,Object> tenant) {
        when(session.currentAccountSet()).thenReturn(tenant);
        when(session.isAuthenticated()).thenReturn(true);
    }

    void purchasePost(String path, String json, int expected) {
        if (!path.endsWith("/draft")) {
            TenantContext.setTenant(session.currentAccountSet());
            var parts=path.split("/");
            var table=switch(parts[parts.length-3]) {
                case "purchaseOrder" -> "purchase_order";
                case "purchaseIn", "purchase-ins" -> "purchase_in";
                case "purchaseReturn" -> "purchase_return";
                default -> throw new AssertionError(path);
            };
            var row=db.queryForMap("SELECT id,version FROM "+table+" WHERE bill_no=?",parts[parts.length-2]);
            json="{\"documentId\":\""+row.get("id")+"\",\"expectedVersion\":"+row.get("version")+","+json.substring(1);
        }
        var previous = RequestContextHolder.getRequestAttributes();
        TenantContext.clear();
        try {
            var response = http.perform(post(path).header("X-Account-Set-Id",session.currentAccountSet().get("id")).sessionAttr(CurrentSessionService.SESSION_USERNAME,user)
                .contentType("application/json").content(json)).andReturn().getResponse();
            assertThat(response.getStatus()).as(path + " " + response.getContentAsString()).isEqualTo(expected);
            if (expected == 200) assertThat(response.getContentAsString()).contains("\"status\":\"VOID\"");
        } catch (Exception failure) {
            throw new AssertionError(path,failure);
        } finally {
            TenantContext.setTenant(session.currentAccountSet());
            RequestContextHolder.setRequestAttributes(previous);
        }
    }

    void genericVoid(String type, String number, int expected) {
        purchasePost("/api/document-lifecycle/"+type+"/"+number+"/void",
            "{\"reason\":\"测试作废\",\"password\":\"fixture\"}",expected);
    }

    String purchaseOrder(int qty) {
        var draft = orders.saveDraft(new PurchaseOrderDraftRequest(null,"S","2026-12-21",null,null,
            List.of(new PurchaseOrderLineRequest(null,"P","CK-001",valueOf(qty),ONE,ZERO,null,null,null,null,null))));
        return draft.get("billNo").toString();
    }

    String receiptDraft(String order) {
        var plain = new PurchaseInLineRequest(null,"P","CK-001",null,null,ONE,ONE,ZERO,null);
        return receipts.saveDraft(new PurchaseInDraftRequest(null,order,"S","2026-12-21",null,null,List.of(plain)))
            .get("billNo").toString();
    }

    @Autowired com.bld.erp.shared.application.BillLifecycleService lifecycleService;
    @Autowired com.bld.erp.purchase.application.PurchasePlanAppService purchasePlans;

    PurchaseOrderDraftRequest planOrder(String bill, String id, String lineId, String no, Integer lineNo) {
        var line = new PurchaseOrderLineRequest(null,"P","CK-001",ONE,ONE,ZERO,null,null,null,null,null,
            id,lineId,no,lineNo);
        return new PurchaseOrderDraftRequest(bill,"S","2026-12-21",null,null,List.of(line));
    }

    void orderLock(String no, String action, int expected) throws Exception {
        var path = "/api/document-locks/purchaseOrder/" + no;
        var request = "release".equals(action) ? delete(path) : post(path + "/" + action);
        var previous = RequestContextHolder.getRequestAttributes();
        TenantContext.clear();
        try {
            var response = http.perform(request.header("X-Account-Set-Id",session.currentAccountSet().get("id")).sessionAttr(CurrentSessionService.SESSION_USERNAME,user))
                .andReturn().getResponse();
            assertThat(response.getStatus()).as(action + " " + response.getContentAsString()).isEqualTo(expected);
            if (expected == 200) {
                var body = mapper.readTree(response.getContentAsByteArray());
                if ("release".equals(action)) assertThat(body.get("released").booleanValue()).isTrue();
                else assertThat(body.get("readOnly").booleanValue()).isFalse();
            }
        } finally {
            TenantContext.setTenant(firstTenant);
            RequestContextHolder.setRequestAttributes(previous);
        }
    }

    void validOrderLocks(String no) throws Exception {
        orderLock(no,"acquire",200);
        orderLock(no,"override",200);
        locks.assertWritable("purchaseOrder",no);
        orderLock(no,"release",200);
    }

    @Autowired com.bld.erp.purchase.application.LegacyPurchaseCleanupService legacy;
    @Autowired com.bld.erp.shared.application.PurchaseWriteCoordinator purchaseWrites;

    com.bld.erp.purchase.application.LegacyPurchaseCleanupService.Cleanup cleanupRequest(String kind) {
        var row=legacy.preview(1).stream().filter(r->kind.equals(r.get("kind"))).findFirst().orElseThrow();
        return new com.bld.erp.purchase.application.LegacyPurchaseCleanupService.Cleanup(kind,
            (UUID)row.get("id"),(Long)row.get("version"),row.get("digest").toString(),"历史核查",UUID.randomUUID().toString(),UUID.randomUUID());
    }

    String newAuditedRequest() {
        var payload=Map.of("currencyCode","CNY","exchangeRate","1","lines",List.of(
            Map.of("productCode","P","supplierCode","S","warehouseCode","CK-001","qty",1,"unitPrice",1,"taxRate",0)));
        String no=requisitions.saveDraft(mapper.convertValue(payload,
            com.bld.erp.purchase.application.PurchaseRequisitionAppService.PurchaseRequisitionDraftRequest.class))
            .get("billNo").toString();
        requisitions.audit(no);
        return no;
    }

    PurchaseOrderDraftRequest sourcedDraft(String order,String request) {
        var source=db.queryForMap("""
            SELECT l.id FROM purchase_requisition_line l JOIN purchase_requisition r
            ON r.id=l.requisition_id WHERE r.bill_no=?
            """,request);
        var line=Map.of("productCode","P","warehouseCode","CK-001","qty",1,"unitPrice",1,"taxRate",0,
            "sourceOrderNo",request,"sourceLineNo",1,"sourceRequisitionLineId",source.get("id"));
        return mapper.convertValue(Map.of("billNo",order,"supplierCode","S","billDate","2026-12-23",
            "currencyCode","CNY","exchangeRate",1,"lines",List.of(line)),PurchaseOrderDraftRequest.class);
    }

    @Autowired com.bld.erp.purchase.application.RequisitionOrders conversion;

    @Test void orderLocksRejectBadSourcesBeforeCleanupButAllowRelease() throws Exception {
        enableHttp(firstTenant);
        var no = purchaseOrder(1);
        validOrderLocks(no);
        db.update("update purchase_order_line set source_purchase_plan_line_no=1");
        orderLock(no,"acquire",409);
        orderLock(no,"override",409);
        assertThat(str("select count(*) from doc_edit_lock")).isEqualTo("0");
        when(session.currentRoleCode()).thenReturn("NO_PERMISSION");
        orderLock(no,"acquire",403);
        orderLock(no,"override",403);
        assertThat(str("select count(*) from doc_edit_lock")).isEqualTo("0");
        when(session.currentRoleCode()).thenReturn("ADMIN");
        db.update("update purchase_order_line set source_purchase_plan_line_no=null");
        orderLock(no,"acquire",200);
        db.update("update purchase_order_line set source_purchase_plan_line_no=1");
        orderLock(no,"release",200);
        assertThat(str("select count(*) from doc_edit_lock")).isEqualTo("0");
    }

    @Test void incompletePlanSourceCannotBeSavedRemovedOrVoided() throws Exception {
        enableHttp(firstTenant);
        var order = purchaseOrder(1);
        var target = new com.bld.erp.shared.application.BillLifecycleService.BillLifecycleTarget(
            "purchase_order","purchase_order_line","order_id","PURCHASE","purchase_order");
        String snapshot = """
            select jsonb_build_array(to_jsonb(h),to_jsonb(l))::text
            from purchase_order h join purchase_order_line l on h.id=l.order_id
            """;
        orderLock(order,"acquire",200);
        locks.acquire("salesOrder","EXPIRED");
        assertThat(db.update("update doc_edit_lock set expires_at=now()-interval '1 minute' where bill_no='EXPIRED'")).isOne();
        String lockSnapshot = "select jsonb_agg(to_jsonb(l) order by document_type,bill_no)::text from doc_edit_lock l";
        var initialLocks = str(lockSnapshot);
        for (int mask=1;mask<=15;mask++) {
            var id = (mask&1)==0 ? null : UUID.randomUUID().toString();
            var lineId = (mask&2)==0 ? null : UUID.randomUUID().toString();
            var no = (mask&4)==0 ? null : "MISSING";
            Integer lineNo = (mask&8)==0 ? null : 1;
            rejects(409, () -> orders.saveDraft(planOrder(null,id,lineId,no,lineNo)));
            rejects(409, () -> orders.saveDraft(planOrder(order,id,lineId,no,lineNo)));
            assertThat(db.update("""
                update purchase_order_line set source_purchase_plan_id=?::uuid,source_purchase_plan_line_id=?::uuid,
                    source_purchase_plan_no=?,source_purchase_plan_line_no=?
                """,id,lineId,no,lineNo)).isOne();
            var before = str(snapshot);
            orderLock(order,"acquire",409);
            orderLock(order,"override",409);
            rejects(409, () -> locks.assertWritable("purchaseOrder",order));
            genericVoid("purchaseOrder",order,409);
            assertThat(str(lockSnapshot)).isEqualTo(initialLocks);
            rejects(409, () -> orders.audit(order));
            rejects(409, () -> orders.saveDraft(planOrder(order,null,null,null,null)));
            rejects(409, () -> lifecycleService.deleteDraft(target,order,"草稿删除失败"));
            assertThat(str(snapshot)).isEqualTo(before);
            assertThat(str("select status from purchase_order")).isEqualTo("DRAFT");
            db.update("""
                update purchase_order_line set source_purchase_plan_id=null,source_purchase_plan_line_id=null,
                    source_purchase_plan_no=null,source_purchase_plan_line_no=null
                """);
        }
        rejects(409, () -> orders.saveDraft(planOrder(null,"bad-id",UUID.randomUUID().toString(),"PLAN",1)));
        genericVoid("purchaseOrder",order,200);
    }

    @Test void completePlanIdentityMustMatchItsRealLine() throws Exception {
        enableHttp(firstTenant);
        db.update("insert into purchase_requisition(source_type,bill_no,supplier_id) select 'MANUAL','REQ',id from md_supplier where code='S'");
        db.update("""
            insert into purchase_requisition_line(requisition_id,line_no,product_id,qty)
            select r.id,1,p.id,2 from purchase_requisition r,md_product p where p.code='P'
            """);
        db.update("""
            insert into purchase_plan(bill_no,source_requisition_id,source_requisition_no,supplier_id,
                supplier_code_snapshot,supplier_name_snapshot,status)
            select 'PLAN',id,bill_no,supplier_id,'S','S','AUDITED' from purchase_requisition
            """);
        db.update("""
            insert into purchase_plan_line(plan_id,line_no,source_requisition_line_id,source_requisition_no,
                source_requisition_line_no,product_id,product_code_snapshot,product_name_snapshot,qty)
            select p.id,1,r.id,'REQ',1,r.product_id,'P','P',2 from purchase_plan p,purchase_requisition_line r
            """);
        var id = str("select id from purchase_plan");
        var lineId = str("select id from purchase_plan_line");
        rejects(409, () -> orders.saveDraft(planOrder(null,id,lineId,"PLAN",2)));
        rejects(409, () -> orders.saveDraft(planOrder(null,id,lineId,"PLAN",1)));
        db.update("update purchase_plan set currency_code='CNY',exchange_rate=1,fx_status='KNOWN' where bill_no='PLAN'");
        db.update("update purchase_plan_line set currency_code='CNY',exchange_rate=1,fx_status='KNOWN' where id=?::uuid",lineId);
        rejects(409, () -> orders.saveDraft(planOrder(null,id,lineId,"PLAN",1)));
        assertThat(purchasePlans.detail("PLAN")).containsKey("lines");
        var no = orders.saveDraft(planOrder(null,null,null,null,null)).get("billNo").toString();
        validOrderLocks(no);
        db.update("""
            update purchase_order_line set source_purchase_plan_id=?::uuid,source_purchase_plan_line_id=?::uuid,
                source_purchase_plan_no='PLAN',source_purchase_plan_line_no=1
            """,id,lineId);
        rejects(409, () -> orders.saveDraft(planOrder(no,null,null,null,null)));
        rejects(409, () -> orders.audit(no));
        genericVoid("purchaseOrder",no,409);
        var previous = RequestContextHolder.getRequestAttributes();
        TenantContext.clear();
        try {
            for (var request : List.of(post("/api/purchase-plans"),post("/api/purchase-plans/draft"),
                    post("/api/purchase-plans/PLAN/audit"),post("/api/purchase-plans/PLAN/reverse"),
                    post("/api/purchase-plans/PLAN/push-down-order"),delete("/api/purchase-plans/PLAN"),
                    post("/api/purchase-requisitions/REQ/push-down"))) {
                var response = http.perform(request.header("X-Account-Set-Id",session.currentAccountSet().get("id"))
                    .sessionAttr(CurrentSessionService.SESSION_USERNAME,user)).andReturn().getResponse();
                assertThat(response.getStatus()).isEqualTo(410);
                assertThat(response.getContentAsString()).contains("PURCHASE_PLAN_RETIRED");
            }
        } finally {
            TenantContext.setTenant(firstTenant);
            RequestContextHolder.setRequestAttributes(previous);
        }
        assertThat(str("select count(*) from purchase_plan")).isEqualTo("1");
        db.update("update purchase_requisition set status='AUDITED' where bill_no='REQ'");
        rejects(409,()->requisitions.reverse("REQ"));
        rejects(409,()->requisitions.delete("REQ"));
        rejects(409,()->requisitions.voidBill("REQ","test"));
        db.update("update purchase_order_line set source_purchase_plan_no='LOST',source_purchase_plan_line_id=null");
        var stale = cleanupRequest("ORDER");
        db.update("update purchase_order set version=version+1");
        rejects(409,()->legacy.cleanup(stale));
        legacy.cleanup(cleanupRequest("ORDER"));
        assertThat(str("select status from purchase_order")).isEqualTo("VOID");
        rejects(409,()->requisitions.reverse("REQ"));
        legacy.cleanup(cleanupRequest("PLAN"));
        assertThat(str("select count(*) from purchase_plan where retired_at is not null and status='AUDITED'")).isEqualTo("1");
        assertThat(str("select count(*) from sys_operation_log where action_code in ('RETIRE_PLAN','VOID_LEGACY_ORDER')")).isEqualTo("2");
        var draft=purchaseOrder(1);
        db.update("""
            update purchase_order_line set source_requisition_no='REQ',source_requisition_line_no=1
            where order_id=(select id from purchase_order where bill_no=?)
            """,draft);
        rejects(409,()->requisitions.reverse("REQ"));
        assertThat(str("select status from purchase_requisition")).isEqualTo("AUDITED");
        assertThat(str("select count(*) from purchase_order where status='DRAFT'")).isEqualTo("1");
        when(session.currentRoleCode()).thenReturn("NO_PURCHASE_READ");
        try {
            assertThatThrownBy(()->requisitions.reverse("REQ")).isInstanceOf(ResponseStatusException.class)
                .hasMessageContaining("409").hasMessageContaining("下游订单").hasMessageNotContaining(draft);
        } finally { when(session.currentRoleCode()).thenReturn("ADMIN"); }
        db.update("update purchase_requisition set status='DRAFT'");
        rejects(409,()->requisitions.delete("REQ"));
        rejects(409,()->requisitions.voidBill("REQ","test"));
    }

    @Test void previewGroupsWholeExchangeRateWithoutExponent() throws Exception {
        var line=Map.of("productCode","P","supplierCode","S","warehouseCode","CK-001","qty",1,"unitPrice",1);
        var payload=Map.of("currency","USD","exchangeRate","10.000000","lines",List.of(line,line));
        var no=requisitions.saveDraft(mapper.convertValue(payload,
            com.bld.erp.purchase.application.PurchaseRequisitionAppService.PurchaseRequisitionDraftRequest.class))
            .get("billNo").toString();
        requisitions.audit(no);
        var selection=new com.bld.erp.purchase.application.RequisitionOrders.Selection(true,null,false);
        var json=mapper.writeValueAsString(conversion.convert(no,selection,true));
        var groups=mapper.readTree(json).required("groups");
        assertThat(groups.size()).isOne();
        assertThat(groups.at("/0/lines").size()).isEqualTo(2);
        assertThat(json).contains("\"exchangeRate\":10.000000").doesNotContain("1E+1");
    }

    @Test void ordinaryOrderPricesUnpricedSourceAndReversesHistoricalOrder() {
        for (boolean legacy:List.of(false,true)) for (int price:List.of(0,1)) {
            var payload=Map.of("currency","CNY","lines",List.of(
                Map.of("productCode","P","supplierCode","S","warehouseCode","CK-001","qty",1)));
            var no=requisitions.saveDraft(mapper.convertValue(payload,
                com.bld.erp.purchase.application.PurchaseRequisitionAppService.PurchaseRequisitionDraftRequest.class))
                .get("billNo").toString();
            requisitions.audit(no);
            if (legacy) {
                assertThat(db.update("""
                    UPDATE purchase_requisition_line SET price_source=NULL
                    WHERE requisition_id=(SELECT id FROM purchase_requisition WHERE bill_no=?) AND unit_price IS NULL
                    """,no)).isOne();
                var selection=new com.bld.erp.purchase.application.RequisitionOrders.Selection(true,null,false);
                assertThat(conversion.convert(no,selection,true).get("blockers").toString()).contains("待定价");
                rejects(409,()->conversion.convert(no,selection,false));
            }
            var request=mapper.valueToTree(sourcedDraft("",no));
            ((com.fasterxml.jackson.databind.node.ObjectNode)request.at("/lines/0")).put("unitPrice",price);
            var po=orders.saveDraft(mapper.convertValue(request,PurchaseOrderDraftRequest.class)).get("billNo").toString();
            assertThat(orders.selectableRequisitionLines("S",po).get("lines").toString()).contains("inFlightDraftQty=0");
            assertThat(orders.selectableRequisitionLines("S").get("lines").toString()).contains("inFlightDraftQty=1");
            orders.audit(po);
            orders.reverse(po);
            assertThat(str("select count(*) from purchase_requisition_line where unit_price is not null")).isEqualTo("0");
        }
    }

    @Test void requisitionLegacyAndTenantBoundaries() {
        var no=newAuditedRequest();
        var selection=new com.bld.erp.purchase.application.RequisitionOrders.Selection(true,null,false);
        var draft=sourcedDraft("",no);
        db.update("update md_product set enabled=false where code='P'");
        assertThat(conversion.convert(no,selection,true).get("blockers").toString()).contains("物料未审核");
        rejects(409,()->conversion.convert(no,selection,false));
        assertThat(orders.selectableRequisitionLines("S").get("lines").toString()).isEqualTo("[]");
        db.update("update md_product set enabled=true where code='P'");
        db.update("update purchase_requisition set source_type='LEGACY_UNKNOWN'");
        assertThat(requisitions.detail(no).get("document").toString()).contains("LEGACY_UNKNOWN");
        assertThat(conversion.convert(no,selection,true).get("blockers").toString()).contains("来源不可执行");
        rejects(409,()->conversion.convert(no,selection,false));
        rejects(409,()->orders.saveDraft(draft));
        rejects(409,()->requisitions.reverse(no));
        db.update("update purchase_requisition set status='DRAFT'");
        rejects(409,()->requisitions.delete(no));
        rejects(409,()->requisitions.voidBill(no,"历史"));
        rejects(409,()->requisitions.audit(no));
        var edit=mapper.convertValue(Map.of("billNo",no,"expectedVersion",1,"lines",List.of(Map.of("qty",1))),
            com.bld.erp.purchase.application.PurchaseRequisitionAppService.PurchaseRequisitionDraftRequest.class);
        rejects(409,()->requisitions.saveDraft(edit));
        tenant();
        rejects(404,()->requisitions.detail(no));
        assertThat(orders.selectableRequisitionLines("S").get("lines").toString()).isEqualTo("[]");
        assertThat(str("select count(*) from purchase_requisition")).isEqualTo("0");
        assertThat(str("select count(*) from purchase_order")).isEqualTo("0");
    }

    @Test void competingOrdersConsumeLastUnitOnce() throws Exception {
        enableHttp(firstTenant);
        var source=newAuditedRequest();
        var drafts=List.of(orders.saveDraft(sourcedDraft("",source)),orders.saveDraft(sourcedDraft("",source)));
        var gate=new CyclicBarrier(2);
        var pids=ConcurrentHashMap.<String>newKeySet();
        var results=new ConcurrentLinkedQueue<Integer>();
        parallel(i->{
            try {
                new TransactionTemplate(routed).executeWithoutResult(tx->{
                    pids.add(str("select pg_backend_pid()"));
                    try { gate.await(10,TimeUnit.SECONDS); }
                    catch(Exception ex) { throw new AssertionError(ex); }
                    var no=drafts.get(i).get("billNo").toString();
                    var body=mapper.createObjectNode().put("id",str("select id from purchase_order where bill_no='"+no+"'"))
                        .put("expectedVersion",0);
                    purchaseWrites.execute("purchaseOrder",no,"AUDIT",null,body,()->orders.audit(no));
                });
                results.add(200);
            } catch(ResponseStatusException ex) { results.add(ex.getStatusCode().value()); }
        });
        assertThat(pids).hasSize(2);
        assertThat(results).containsExactlyInAnyOrder(200,409);
        assertThat(str("select string_agg(status,',' order by status) from purchase_order")).isEqualTo("AUDITED,DRAFT");
        assertThat(str("select ordered_qty=1 from purchase_requisition_line")).isIn("t","true");
        assertThat(str("select deadlocks from pg_stat_database where datname=current_database()")).isEqualTo("0");
    }

    @Test void swapRequisitionAndAuditCompeteOnSameOrder() throws Exception {
        enableHttp(firstTenant);
        var first=newAuditedRequest();
        var next=newAuditedRequest();
        var no=orders.saveDraft(sourcedDraft("",first)).get("billNo").toString();
        var edit=sourcedDraft(no,next);
        var identity=mapper.createObjectNode().put("documentId",str("select id from purchase_order")).put("expectedVersion",0);
        var save=identity.deepCopy();
        save.putArray("lines").addObject().put("sourceOrderNo",next).put("sourceVersion",1)
            .put("sourceRequisitionLineId",edit.lines().getFirst().sourceRequisitionLineId().toString());
        var gate=new CyclicBarrier(2);
        var pids=ConcurrentHashMap.<String>newKeySet();
        var results=new ConcurrentLinkedQueue<Integer>();
        parallel(i->{
            try {
                new TransactionTemplate(routed).executeWithoutResult(tx->{
                    pids.add(str("select pg_backend_pid()"));
                    try { gate.await(10,TimeUnit.SECONDS); }
                    catch(Exception ex) { throw new AssertionError(ex); }
                    if (i==0) purchaseWrites.execute("purchaseOrder",no,"SAVE",null,save,()->orders.saveDraft(edit));
                    else purchaseWrites.execute("purchaseOrder",no,"AUDIT",null,identity,()->orders.audit(no));
                });
                results.add(200);
            } catch(ResponseStatusException ex) { results.add(ex.getStatusCode().value()); }
        });
        assertThat(pids).hasSize(2);
        assertThat(results).containsExactlyInAnyOrder(200,409);
        assertThat(str("select status||':'||source_requisition_no from purchase_order join purchase_order_line on order_id=purchase_order.id"))
            .isIn("AUDITED:"+first,"DRAFT:"+next);
        assertThat(str("select deadlocks from pg_stat_database where datname=current_database()")).isEqualTo("0");
    }

    @Test void previewRejectsLegacyFxAndPlansAndAuditRejectsChangedSupplier() {
        var no=newAuditedRequest();
        var order=orders.saveDraft(sourcedDraft("",no)).get("billNo").toString();
        db.update("insert into md_supplier(code,name,audit_status) values ('CHANGED','CHANGED','AUDITED')");
        // Simulate stale data from before the active draft guard was introduced.
        db.update("update purchase_requisition_line set supplier_id=(select id from md_supplier where code='CHANGED')");
        rejects(409,()->orders.audit(order));
        db.update("""
            insert into purchase_plan(bill_no,source_requisition_id,source_requisition_no,supplier_id,
                supplier_code_snapshot,supplier_name_snapshot,status)
            select 'PLAN',id,bill_no,supplier_id,'S','S','AUDITED' from purchase_requisition
            """);
        db.update("""
            update purchase_requisition set fx_status='LEGACY_UNKNOWN',exchange_rate=null,
                base_amount=null,base_net_amount=null,base_tax_amount=null
            """);
        var pick=new com.bld.erp.purchase.application.RequisitionOrders.Pick(
            UUID.fromString(str("select id from purchase_requisition_line")),valueOf(2));
        var selection=new com.bld.erp.purchase.application.RequisitionOrders.Selection(false,List.of(pick),false);
        assertThat(conversion.convert(no,selection,true).get("blockers").toString())
            .contains("汇率不明","超过余量","旧采购计划");
        rejects(409,()->conversion.convert(no,selection,false));
    }

    @Test void sameVersionAcrossTwoPurchaseConnections() throws Exception {
        enableHttp(firstTenant);
        var no=purchaseOrder(1);
        var body=mapper.createObjectNode().put("documentId",str("select id from purchase_order")).put("expectedVersion",0);
        var barrier=new CyclicBarrier(2);
        var pids=ConcurrentHashMap.<String>newKeySet();
        try (var pool=Executors.newFixedThreadPool(2)) {
            Callable<Integer> update=()->{
                TenantContext.setTenant(firstTenant);
                login();
                try {
                    return new TransactionTemplate(routed).execute(tx->{
                        pids.add(str("select pg_backend_pid()"));
                        try { barrier.await(10,TimeUnit.SECONDS); }
                        catch (Exception ex) { throw new IllegalStateException(ex); }
                        purchaseWrites.execute("purchaseOrder",no,"SAVE",null,body,
                            ()->orders.saveDraft(planOrder(no,null,null,null,null)));
                        return 200;
                    });
                } catch (ResponseStatusException ex) { return ex.getStatusCode().value(); }
                finally { TenantContext.clear(); RequestContextHolder.resetRequestAttributes(); }
            };
            var first=pool.submit(update);
            var second=pool.submit(update);
            assertThat(List.of(first.get(20,TimeUnit.SECONDS),second.get(20,TimeUnit.SECONDS))).containsExactlyInAnyOrder(200,409);
        }
        assertThat(pids).hasSize(2);
        assertThat(str("select version from purchase_order")).isEqualTo("1");
        assertThat(str("select deadlocks from pg_stat_database where datname=current_database()")).isEqualTo("0");
    }

    @Test void commandReplayAndLogInsertFailureAreAtomic() {
        enableHttp(firstTenant);
        var body=mapper.createObjectNode().put("requestId",UUID.randomUUID().toString());
        var first=purchaseWrites.execute("purchaseOrder",null,"SAVE",null,body,
            ()->orders.saveDraft(planOrder(null,null,null,null,null)));
        var again=purchaseWrites.execute("purchaseOrder",null,"SAVE",null,body,()->{ throw new AssertionError(); });
        assertThat(again).containsEntry("replayed",true).containsEntry("id",first.get("id"));
        rejects(409,()->purchaseWrites.execute("purchaseOrder",null,"SAVE",null,body.deepCopy().put("currency","USD"),Map::of));
        var id=UUID.randomUUID().toString();
        body.put("requestId",id);
        assertThatThrownBy(()->purchaseWrites.execute("purchaseOrder",null,"SAVE",null,body,()->{
            var result=orders.saveDraft(planOrder(null,null,null,null,null));
            db.update("""
                INSERT INTO sys_operation_log(module_code,action_code,target_type,success,account_set_id,
                    operated_by,actor_type,actor_username,after_state)
                SELECT module_code,action_code,target_type,success,account_set_id,operated_by,actor_type,
                    actor_username,jsonb_build_object('requestId',?::text) FROM sys_operation_log
                WHERE action_code='SAVE' AND module_code='PURCHASE' AND after_state->>'requestId' IS NOT NULL LIMIT 1
                """,id);
            return result;
        })).hasRootCauseInstanceOf(org.postgresql.util.PSQLException.class)
            .hasStackTraceContaining("purchase_command_request");
        assertThat(str("select count(*) from purchase_order")).isEqualTo("1");
        assertThat(str("select count(*) from sys_operation_log where after_state->>'requestId' is not null")).isEqualTo("1");
    }

    @Test void separatePurchaseTargetsAndDeleteReplay() {
        enableHttp(firstTenant);
        var body=mapper.createObjectNode().put("requestId",UUID.randomUUID().toString());
        var order=purchaseWrites.execute("purchaseOrder",null,"SAVE",null,body,
            ()->orders.saveDraft(planOrder(null,null,null,null,null)));
        var receipt=purchaseWrites.execute("purchaseIn",null,"SAVE",null,body,
            ()->Map.of("billNo",receiptDraft(null)));
        assertThat(purchaseWrites.execute("purchaseIn",null,"SAVE",null,body,Map::of))
            .containsEntry("id",receipt.get("id")).containsEntry("replayed",true);
        String no=order.get("billNo").toString();
        body.put("expectedVersion",0).put("documentId",order.get("id").toString()).put("reason","清理草稿");
        purchaseWrites.execute("purchaseOrder",no,"DELETE",null,body,()->orders.delete(no));
        assertThat(purchaseWrites.execute("purchaseOrder",no,"DELETE",null,body,Map::of))
            .containsEntry("status","DELETED").containsEntry("replayed",true);
    }

    @Test void receiptLineReplacementKeepsEveryPostedField() {
        enableHttp(firstTenant);
        var no=receiptDraft(null);
        receipts.audit(no);
        receipts.reverse(no);
        var sql="select jsonb_agg(to_jsonb(t) order by t.id)::text from inv_stock_txn t";
        var original=str(sql);
        var old=str("select id from purchase_in_line");
        assertThat(original).contains(old);
        var line=new PurchaseInLineRequest(null,"P","CK-001",null,null,ONE,ONE,ZERO,null);
        receipts.saveDraft(new PurchaseInDraftRequest(no,null,"S","2026-12-21",null,null,List.of(line)));
        assertThat(str("select id from purchase_in_line")).isNotEqualTo(old);
        assertThat(str(sql)).isEqualTo(original);
        rejects(409,()->receipts.delete(no));
    }

    @Test void returnVoidChecksSerializedUtf8BeforeAnyWrite() throws Exception {
        enableHttp(firstTenant);
        var receipt = receiptDraft(null);
        receipts.audit(receipt);
        var line = new PurchaseReturnLineRequest(null,"P","CK-001",receipt,1,ONE,ONE,ZERO,null);
        var ret = returns.saveDraft(new PurchaseReturnDraftRequest(null,"S","2026-12-21",null,null,null,List.of(line)))
            .get("billNo").toString();
        var path = "/api/document-lifecycle/purchaseReturn/"+ret+"/void";
        var state = db.queryForMap("""
            select 'VOID' as status, close_status as "closeStatus", frozen_status as "frozenStatus",
                   '' as "voidReason", ?::text as "voidVerifiedUsername" from purchase_return
            """,user);
        var prefix = "测试\"\\";
        state.put("voidReason",prefix);
        var exact = prefix + "x".repeat(8192-mapper.writeValueAsBytes(state).length);
        var snapshot = "select to_jsonb(r)::text from purchase_return r";
        var before = str(snapshot);
        var count = str("select count(*) from sys_operation_log");
        locks.acquire("purchaseReturn",ret);
        db.update("update doc_edit_lock set expires_at=now()-interval '1 minute' where bill_no=?",ret);
        for (var reason : List.of("超".repeat(1001),exact,exact+"x","\\".repeat(4100))) {
            purchasePost(path,mapper.writeValueAsString(Map.of("reason",reason,"password","fixture")),400);
            assertThat(str(snapshot)).isEqualTo(before);
            assertThat(str("select count(*) from sys_operation_log")).isEqualTo(count);
            assertThat(str("select count(*) from doc_edit_lock")).isEqualTo("1");
        }
        purchasePost(path,mapper.writeValueAsString(Map.of("reason",exact,"password","fixture","requestId",UUID.randomUUID())),400);
        assertThat(str(snapshot)).isEqualTo(before);
        assertThat(str("select count(*) from sys_operation_log")).isEqualTo(count);
        var limit = prefix + "测".repeat(1000-prefix.length());
        purchasePost(path,mapper.writeValueAsString(Map.of("reason",limit,"password","fixture")),200);
        assertThat(str("select status from purchase_return")).isEqualTo("VOID");
        assertThat(str("select after_state->>'voidReason' from sys_operation_log where action_code='VOID'")).isEqualTo(limit);
    }

    @Test void genericVoidLocksOriginalPurchaseSources() {
        enableHttp(firstTenant);
        genericVoid("purchaseOrder",purchaseOrder(1),200);
        var order = purchaseOrder(3);
        orders.audit(order);
        var first = receiptDraft(order);
        receipts.audit(first);
        var other = receiptDraft(order);
        var line = new PurchaseReturnLineRequest(null,"P","CK-001",first,1,ONE,ONE,ZERO,null);
        var ret = returns.saveDraft(new PurchaseReturnDraftRequest(null,"S","2026-12-21",null,null,null,List.of(line)))
            .get("billNo").toString();
        assertThat(db.update("""
            update purchase_in_line set source_order_no='MISSING'
            where bill_id=(select id from purchase_in where bill_no=?)
            """,other)).isOne();
        db.update("update purchase_return_line set source_in_no='MISSING'");
        genericVoid("purchaseIn",other,409);
        genericVoid("purchaseReturn",ret,409);
        db.update("update purchase_return_line set source_in_no=?,source_line_no=99",first);
        genericVoid("purchaseReturn",ret,409);
        assertThat(str("select status from purchase_in where status='DRAFT'")).isEqualTo("DRAFT");
        assertThat(str("select status from purchase_return")).isEqualTo("DRAFT");
        db.update("update purchase_in_line set source_order_no=? where source_order_no='MISSING'",order);
        db.update("update purchase_return_line set source_line_no=1");
        genericVoid("purchaseIn",other,200);
        genericVoid("purchaseReturn",ret,200);
        assertThat(str("select count(*) from purchase_in where status='VOID'")).isEqualTo("1");
        assertThat(str("select status from purchase_return where voided_at is not null")).isEqualTo("VOID");
        assertThat(db.queryForObject("""
            select count(*) from sys_operation_log where action_code='VOID' and target_type='purchase_return'
            and success and target_no=? and after_state->>'voidReason'='测试作废'
            and after_state->>'voidVerifiedUsername'=? and after_state->>'status'='VOID'
            """,Integer.class,ret,user)).isOne();
    }

    @Test void concurrentReceiptRedAndReturnFollowOrderBeforeNumbering() throws Exception {
        enableHttp(firstTenant);
        int rounds = 10;
        var order = purchaseOrder(100);
        orders.audit(order);
        var forReturn = receiptDraft(order);
        receipts.audit(forReturn);
        var body = """
            {"supplierCode":"S","billDate":"2026-12-21","lines":[{"productCode":"P","warehouseCode":"CK-001",
            "sourceOrderNo":"%s","sourceVersion":%s,"sourceLineNo":1,"qty":1,"unitPrice":1,"taxRate":0}]}
            """;
        purchasePost("/api/purchase-ins/draft",body.formatted("MISSING",0),409);
        purchasePost("/api/purchase-returns/draft",body.formatted("MISSING",0),409);
        var original = new ArrayList<String>();
        for (int i=0;i<rounds;i++) {
            var receipt = receiptDraft(order);
            receipts.audit(receipt);
            original.add(receipt);
        }
        var orderVersion=str("select version from purchase_order");
        var receiptVersion=str("select version from purchase_in where bill_no='"+forReturn+"'");
        purchasePost("/api/purchase-ins/draft",body.formatted(order,"null"),400);
        purchasePost("/api/purchase-ins/draft",body.formatted(order,9999),409);
        long start = System.nanoTime();
        try (var pool = Executors.newFixedThreadPool(3)) {
            for (var receipt : original) {
                var barrier = new CyclicBarrier(3);
                var jobs = new ArrayList<Future<?>>();
                for (int worker : List.of(0,1,2)) jobs.add(pool.submit(() -> {
                    try {
                        barrier.await(5,TimeUnit.SECONDS);
                        switch (worker) {
                            case 0 -> purchasePost("/api/purchase-ins/draft",body.formatted(order,orderVersion),201);
                            case 1 -> purchasePost("/api/purchase-ins/"+receipt+"/red-reverse","{\"reason\":\"核查\",\"billDate\":\"2026-12-21\"}",201);
                            case 2 -> purchasePost("/api/purchase-returns/draft",body.formatted(forReturn,receiptVersion),201);
                        }
                    } finally {
                        TenantContext.clear();
                        RequestContextHolder.resetRequestAttributes();
                    }
                    return null;
                }));
                for (var job : jobs) job.get(20,TimeUnit.SECONDS);
            }
        }
        assertThat(str("""
            select count(*) from sys_operation_log blue join sys_operation_log red
              on blue.after_state->>'correlationId'=red.after_state->>'correlationId'
            join purchase_in r on r.id=red.target_id and r.red_source_bill_id=blue.target_id
            where blue.action_code='RED_REVERSE' and red.action_code='CREATE_RED_DRAFT'
              and coalesce(red.before_state,'{}'::jsonb)='{}'::jsonb
            """)).isEqualTo("10");
        System.out.println("Purchase graph concurrency ms="+(System.nanoTime()-start)/1_000_000);
        assertThat(str("select deadlocks from pg_stat_database where datname=current_database()")).isEqualTo("0");
        assertThat(str("select count(*) from purchase_in where status='AUDITED'")).isEqualTo("11");
        assertThat(str("select count(distinct red_source_bill_id) from purchase_in where status='DRAFT'")).isEqualTo("10");
        assertThat(str("select count(*) from purchase_in where status='DRAFT' and red_source_bill_id is null")).isEqualTo("10");
        assertThat(str("select count(*) from purchase_return where status='DRAFT'")).isEqualTo("10");
        assertThat(str("select count(*) from purchase_order_line where received_qty=11")).isEqualTo("1");
        assertThat(str("select sum(qty)=11 and count(*)=31 from purchase_in_line")).isEqualTo("t");
        assertThat(str("select sum(qty)=10 from purchase_return_line")).isEqualTo("t");
        assertThat(str("select last_number from document_number_sequence where document_type='purchaseIn'")).isEqualTo("31");
        assertThat(str("select last_number from document_number_sequence where document_type='purchaseReturn'")).isEqualTo("10");
    }

    @Test void exclusiveFlowsAndSalesVersion() {
        var plain = new PurchaseInLineRequest(null,"P","CK-001",null,null,ONE,ONE,ZERO,null);
        var receipt = receipts.saveDraft(new PurchaseInDraftRequest(null,null,"S","2026-12-21",null,null,List.of(plain)));
        var no = receipt.get("billNo").toString();
        receipts.audit(no);
        receipts.reverse(no);
        var order = orders.saveDraft(new PurchaseOrderDraftRequest(null,"S","2026-12-21",null,null,
            List.of(new PurchaseOrderLineRequest(null,"P","CK-001",ONE,ONE,ZERO,null,null,null,null,null))));
        var po = order.get("billNo").toString();
        orders.audit(po);
        receipts.saveDraft(new PurchaseInDraftRequest(no,po,"S","2026-12-21",null,null,List.of(plain)));
        var before = str("select jsonb_agg(to_jsonb(i) || jsonb_build_object('line',to_jsonb(l)))::text "
            + "from purchase_in i join purchase_in_line l on l.bill_id=i.id");
        var wrong = new PurchaseInLineRequest(null,"Q","CK-001",po,1,ONE,ONE,ZERO,null);
        rejects(409, () -> receipts.saveDraft(new PurchaseInDraftRequest(no,null,"S","2026-12-21",null,null,List.of(wrong))));
        assertThat(str("select jsonb_agg(to_jsonb(i) || jsonb_build_object('line',to_jsonb(l)))::text "
            + "from purchase_in i join purchase_in_line l on l.bill_id=i.id")).isEqualTo(before);
        receipts.audit(no);
        var line = new PurchaseReturnLineRequest(null,"P","CK-001",no,1,ONE,ONE,ZERO,null);
        var result = returns.saveDraft(new PurchaseReturnDraftRequest(null,"S","2026-12-21",null,null,null,List.of(line)));
        var ret = result.get("billNo").toString();
        returns.saveDraft(new PurchaseReturnDraftRequest(ret,"S","2026-12-21",null,null,"edited",List.of(line)));
        returns.audit(ret);
        returns.reverse(ret);
        rejects(409, () -> returns.delete(ret));
        rejects(409, () -> receipts.reverse(no));

        var lines = List.of(new SalesOrderLineRequest(null,"P","CK-001",null,null,ONE,ONE,ZERO,null,null,null,null));
        var sale = sales.saveDraft(new SalesOrderDraftRequest(null,"C","2026-12-21",null,null,null,lines));
        var bill = sale.get("billNo").toString();
        var version = LongNode.valueOf(((Number)sale.get("version")).longValue());
        var change = new SalesOrderDraftRequest(bill,"C","2026-12-21",null,null,"changed","CNY",lines,version);
        sales.saveDraft(change);
        rejects(409, () -> sales.saveDraft(change));
        rejects(409, () -> sales.audit(bill,version));
        sales.audit(bill,LongNode.valueOf(version.longValue()+1));
        sales.reverse(bill,LongNode.valueOf(version.longValue()+2));
        assertThat(((Map<?,?>)sales.detail(bill).get("order")).get("status")).isEqualTo("DRAFT");
    }

    @Test void concurrentIssuanceAndPrefixCollision() throws Exception {
        configure("salesOrder","OLD",6,0);
        var issued = ConcurrentHashMap.<String>newKeySet();
        for (int i=0;i<10;i++) issued.add(numbers.nextBillNo("salesOrder"));
        configure("salesOrder","NEW",6,10);
        rejects(409, () -> configure("bom","OLD",6,9));
        configure("bom","OLD",6,10);
        when(session.currentAccountSet()).thenReturn(firstTenant);
        when(session.isAuthenticated()).thenReturn(true);
        var types = List.of("bom","salesOrder","purchaseIn","outsourcingMaterialReturn");
        var barrier = new CyclicBarrier(6);
        long start = System.nanoTime();
        try (var executor = Executors.newFixedThreadPool(6)) {
            var jobs = new ArrayList<Future<?>>();
            for (int i=0;i<6;i++) {
                int worker=i;
                jobs.add(executor.submit(() -> {
                    login();
                    TenantContext.setTenant(firstTenant);
                    try {
                        barrier.await(10,TimeUnit.SECONDS);
                        for (int n=0;n<25;n++) {
                            if (worker<4) assertThat(issued.add(numbers.nextBillNo(types.get(worker)))).isTrue();
                            else {
                                boolean collision = worker == 4;
                                var type = collision ? "salesOrder" : "purchaseReturn";
                                var prefix = collision ? "OLD0" : (n%2==0 ? "RET" : "RMA");
                                var body = """
                                    {"prefix":"%s","width":%d,"lastNumber":%d,"enabled":true,"version":%d}
                                    """.formatted(prefix,collision?5:6,collision?100:0,collision?2:n);
                                TenantContext.clear();
                                var result = http.perform(put("/api/numbering/rules/"+type)
                                    .header("X-Account-Set-Id",session.currentAccountSet().get("id")).sessionAttr(CurrentSessionService.SESSION_USERNAME,user)
                                    .contentType("application/json").content(body)).andReturn();
                                var response = result.getResponse();
                                if (collision) assertThat(result.getResolvedException()).hasMessageContaining("前缀");
                                assertThat(response.getStatus()).as(response.getContentAsString()).isEqualTo(collision?409:200);
                            }
                        }
                        return null;
                    } finally {
                        TenantContext.clear();
                        RequestContextHolder.resetRequestAttributes();
                    }
                }));
            }
            for (var job : jobs) job.get(60,TimeUnit.SECONDS);
        }
        assertThat(issued).hasSize(110).contains("OLD000011","OLD000035");
        System.out.println("Numbering concurrency ms=" + (System.nanoTime()-start)/1_000_000);
    }
}

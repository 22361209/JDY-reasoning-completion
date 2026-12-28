package com.bld.erp;

import com.bld.erp.reports.api.ReportQueryController;
import org.springframework.beans.factory.annotation.Autowired;
import com.bld.erp.outsourcing.application.OutsourcingDocumentAppService.*;
import com.bld.erp.system.security.*;
import java.util.*;
import java.util.concurrent.*;
import com.bld.erp.system.tenant.TenantContext;
import org.springframework.transaction.support.TransactionTemplate;
import org.junit.jupiter.api.*;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.server.ResponseStatusException;
import static java.math.BigDecimal.*;
import static org.assertj.core.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

class OutsourcingSettlementTest extends OutsourcingFixture {
    @Autowired ReportQueryController reports;

    @Autowired @org.springframework.beans.factory.annotation.Qualifier("tenantTransactionManager")
    org.springframework.transaction.PlatformTransactionManager transactions;

    // Observe both database backends at the fence before either locks a document or balance.
    private List<String> concurrent(boolean holdState,Callable<Map<String,Object>> first,Callable<Map<String,Object>> second) throws Exception {
        try(var workers=Executors.newFixedThreadPool(2)) {
            var jobs=new TransactionTemplate(transactions).execute(tx->{
                if(holdState) db.lockInventoryState();
                else db.queryForList("SELECT pg_advisory_xact_lock(71010,1)");
                var pending=List.of(first,second).stream().map(action->workers.submit(()->{
                    login();
                    TenantContext.setTenant(firstTenant);
                    try { return no(action.call()); }
                    catch(ResponseStatusException e) { return "blocked:"+e.getStatusCode().value(); }
                    finally {
                        TenantContext.clear();
                        org.springframework.web.context.request.RequestContextHolder.resetRequestAttributes();
                    }
                })).toList();
                long deadline=System.nanoTime()+TimeUnit.SECONDS.toNanos(3);
                do {
                    var pids=db.queryForList("""
                        SELECT DISTINCT pid FROM pg_locks f WHERE locktype='advisory' AND classid=71010 AND objid=1
                        AND database=(SELECT oid FROM pg_database WHERE datname=current_database()) AND pid<>pg_backend_pid()
                        AND (NOT granted OR (? AND pg_backend_pid()=ANY(pg_blocking_pids(f.pid)) AND EXISTS (
                            SELECT 1 FROM pg_locks l WHERE l.pid=f.pid AND l.relation='tenant_runtime_state'::regclass
                            AND l.granted AND l.mode='RowShareLock')))
                        AND NOT EXISTS (SELECT 1 FROM pg_locks l WHERE l.pid=f.pid AND l.granted
                            AND l.mode IN ('RowShareLock','RowExclusiveLock') AND l.relation IN
                            ('outsourcing_work_order'::regclass,'outsourcing_material_return'::regclass,
                             'outsourcing_receipt'::regclass,'inv_stock_balance'::regclass))
                        """,Integer.class,holdState);
                    if(pids.size()==2) return pending;
                    java.util.concurrent.locks.LockSupport.parkNanos(10_000_000);
                } while(System.nanoTime()<deadline);
                throw new AssertionError("expected two backends waiting before document locking");
            });
            var results=List.of(jobs.getFirst().get(15,TimeUnit.SECONDS),jobs.getLast().get(15,TimeUnit.SECONDS));
            assertThat(str("SELECT deadlocks FROM pg_stat_database WHERE datname=current_database()")).isEqualTo("0");
            return results;
        }
    }

    @Test void quickAndIssueShareParentLockOrder() throws Exception {
        var w=order();
        var issue=no(service.pushIssue(w));
        // A stale quick submission must lose to the already audited parent, without a second issue.
        assertThat(concurrent(false,()->service.quick(w,1L),()->service.auditIssue(issue,0L)))
            .containsExactly("blocked:409",issue);
        assertThat(str("SELECT count(*) FROM outsourcing_material_issue")).isEqualTo("1");
        stock("Q",2);
        balance(8);
    }

    @Test void backflushAndMaterialReturnShareWarehouse() throws Exception {
        var source=order();
        service.auditIssue(no(service.pushIssue(source)),0L);
        var supplier=UUID.fromString(str("SELECT id FROM md_supplier WHERE code='S'"));
        var back=no(service.saveSettlement(false,null,new Settlement(null,supplier,null,null,null,List.of(item(3)))));
        var w=make("P",1,"BACKFLUSH_WAREHOUSE");
        service.auditWorkOrder(w,0L);
        var receipt=no(service.pushReceipt(w,qty(1)));
        assertThat(concurrent(true,()->service.auditReceipt(receipt,0L),()->service.settle(false,back,0L,"audit")))
            .containsExactly(receipt,back);
        stock("Q",3);
        stock("P",11);
        balance(5);
    }

    void reportHas(String label) throws Exception {
        var response=MockMvcBuilders.standaloneSetup(reports).build().perform(get("/api/reports/inventory-movement-detail")
            .sessionAttr(CurrentSessionService.SESSION_USERNAME,user).param("dateFrom","2001-01-01").param("dateTo","2099-12-31"))
            .andReturn().getResponse();
        var json=response.getContentAsString(java.nio.charset.StandardCharsets.UTF_8);
        assertThat(json).contains(label);
        if (label.startsWith("outsourcing")) {
            var rows=new com.fasterxml.jackson.databind.ObjectMapper().readTree(json).findParents("sourceTarget");
            assertThat(rows.stream().filter(row->label.equals(row.path("sourceTarget").asText()))
                .filter(row->row.path("sourceLineNo").asInt()>0).map(row->row.path("postingAction").asText()))
                .contains("AUDIT","REVERSE");
        }
    }

    @Test void settlements() throws Exception {
        db.update("UPDATE md_supplier SET name='温州精密五金有限公司' WHERE code='S'");
        var w=order();
        db.update("update md_product set is_subcontract=false where code='P'");
        service.auditIssue(no(service.pushIssue(w)),0L);
        db.update("update md_product set is_inventory=false where code='Q'");
        var supplier=UUID.fromString(str("select id from md_supplier where code='S'"));
        for(boolean scrap:List.of(false,true)) {
            var big=no(service.saveSettlement(scrap,null,new Settlement(null,supplier,null,null,null,List.of(item(9)))));
            assertThat(service.settlementDetail(scrap,big)).containsEntry("supplierCode","S")
                .containsEntry("supplierName","温州精密五金有限公司")
                .containsKeys("billNo","billDate","createdByName","printCount");
            fails(409,()->service.settle(scrap,big,0L,"audit"));
            service.saveSettlement(scrap,big,new Settlement(0L,supplier,null,null,null,List.of(item(3))));
            service.settle(scrap,big,1L,"audit");
            stock("Q",scrap?2:5);
            balance(5);
            service.settle(scrap,big,2L,"reverse");
            service.settle(scrap,big,3L,"void");
            stock("Q",2);
            balance(8);
        }
        assertThat(str("select count(*) from inv_stock_txn")).isEqualTo("3");
        var mvc=MockMvcBuilders.standaloneSetup(controller).build();
        for(String path:List.of("vendor-pool/summary","material-returns")) {
            var result=mvc.perform(get("/api/outsourcing/"+path+"/export.csv")).andReturn().getResponse();
            assertThat(result.getStatus()).isEqualTo(200);
            assertThat(result.getContentAsString(java.nio.charset.StandardCharsets.UTF_8)).contains("外协厂","Q");
        }
        reportHas("outsourcingMaterialReturn");
        reportHas("委外毛坯退料");
        assertThat(controller.list("txns",Map.of())).containsEntry("total",5L);
        tenant();
        assertThat(str("select count(*) from outsourcing_vendor_pool_balance")).isEqualTo("0");
    }

    @Test void historicalReversal() {
        var w=order();
        var i=no(service.pushIssue(w));
        var r=no(service.pushReceipt(w,null));
        // Preserve the original inventory facts, project the pre-V132 absence of pool facts.
        service.auditIssue(i,0L);
        service.auditReceipt(r,0L);
        db.update("update outsourcing_material_issue set pool_posted=false");
        db.update("update outsourcing_receipt set consumption_posted=false");
        db.update("delete from outsourcing_receipt_consumption");
        assertThatThrownBy(()->db.update("delete from outsourcing_vendor_pool_txn")).hasMessageContaining("仅可追加");
        db.execute("truncate outsourcing_vendor_pool_txn");
        db.update("delete from outsourcing_vendor_pool_balance");
        fails(409,()->service.reverseIssue(i,1L));
        service.reverseReceipt(r,1L);
        service.voidDraft("receipts",r,2L);
        service.reverseIssue(i,1L);
        stock("P",10);
        stock("Q",10);
        assertThat(str("select count(*) from outsourcing_vendor_pool_txn")).isEqualTo("0");
    }

    @Test void httpBatchesAndSupplierBoundary() throws Exception {
        var w=order();
        var no=no(service.pushIssue(w));
        var mvc=MockMvcBuilders.standaloneSetup(controller).build();
        var url="/api/outsourcing/issues/"+no;
        var body="""
            {"expectedVersion":0,"remark":"半批","billDate":"2026-12-01",
             "lines":[{"lineNo":1,"productCode":"Q","qty":4,"warehouseId":"%s"}]}
            """.formatted(warehouse());
        for (var invalid:List.of(body.replace("Q","R"),body.replace("4,","0.12345,"),body.replace("4,","0,"))) {
            var bad=mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put(url).sessionAttr(CurrentSessionService.SESSION_USERNAME,user)
                .contentType("application/json").content(invalid)).andReturn().getResponse();
            assertThat(bad.getStatus()).isEqualTo(400);
        }
        for (var status:List.of(200,409)) {
            var saved=mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put(url).sessionAttr(CurrentSessionService.SESSION_USERNAME,user)
                .contentType("application/json").content(body)).andReturn().getResponse();
            assertThat(saved.getStatus()).isEqualTo(status);
        }
        assertThat(mvc.perform(post(url+"/audit")).andReturn().getResponse().getStatus()).isEqualTo(409);
        service.auditIssue(no,1L);
        db.update("insert into md_supplier(code,name,audit_status) values ('S2','异厂','AUDITED')");
        var other=no(service.saveWorkOrder(new WorkOrderRequest(null,"S2","P",ONE,null,null,null,null,null)));
        service.auditWorkOrder(other,0L);
        var r=no(service.pushReceipt(other,null));
        fails(409,()->service.auditReceipt(r,0L));
        balance(4);
        var b=no(service.pushReceipt(w,qty(2)));
        var saved=service.saveBatch(b,new Batch(0L,null,null,"VENDOR_POOL",warehouse(),ONE,null,List.of(item(3))),false);
        var consumption=(Map<?,?>)((List<?>)saved.get("consumptions")).getFirst();
        assertThat(consumption.get("theoreticalQty").toString()).isEqualTo("2.0000");
        service.auditReceipt(b,1L);
        balance(1);
        service.reverseReceipt(b,2L);
        balance(4);
        var supplier=UUID.fromString(str("select id from md_supplier where code='S'"));
        var orderId=UUID.fromString(service.workOrderDetail(other).get("id").toString());
        fails(400,()->service.saveSettlement(false,null,new Settlement(null,supplier,orderId,null,null,List.of(item(1)))));
        var linked=make("P",1,null);
        service.auditWorkOrder(linked,0L);
        var linkedId=UUID.fromString(service.workOrderDetail(linked).get("id").toString());
        var ret=no(service.saveSettlement(false,null,new Settlement(null,supplier,linkedId,null,null,List.of(item(1)))));
        fails(409,()->service.reverseWorkOrder(linked,1L));
        try (var worker=Executors.newSingleThreadExecutor()) {
            var update=new TransactionTemplate(transactions).execute(tx->{
                db.queryForList("SELECT id FROM outsourcing_work_order WHERE id=? FOR UPDATE",linkedId);
                var edit=worker.submit(()->{
                    login();
                    TenantContext.setTenant(firstTenant);
                    try { return no(service.saveSettlement(false,ret,new Settlement(0L,supplier,linkedId,null,null,List.of(item(2))))); }
                    finally {
                        TenantContext.clear();
                        org.springframework.web.context.request.RequestContextHolder.resetRequestAttributes();
                    }
                });
                long deadline=System.nanoTime()+TimeUnit.SECONDS.toNanos(5);
                while(!db.queryForObject("""
                        SELECT EXISTS(SELECT FROM pg_locks l WHERE NOT granted AND pg_backend_pid()=ANY(pg_blocking_pids(l.pid)))
                        """,Boolean.class)) {
                    if(edit.isDone() || System.nanoTime()>deadline) throw new AssertionError("parent lock was not requested");
                    java.util.concurrent.locks.LockSupport.parkNanos(10_000_000);
                }
                // While the save waits for the parent, the child must still be available to an approval.
                db.queryForList("SELECT id FROM outsourcing_material_return WHERE bill_no=? FOR UPDATE NOWAIT",ret);
                return edit;
            });
            assertThat(update.get(10,TimeUnit.SECONDS)).isEqualTo(ret);
        }
        fails(409,()->service.saveSettlement(false,ret,new Settlement(0L,supplier,null,null,null,List.of(item(1)))));
        service.settle(false,ret,1L,"void");
        service.reverseWorkOrder(linked,1L);
    }

    @Test void closedOrderFreezesBothReversals() {
        var w=order();
        var i=no(service.pushIssue(w));
        service.auditIssue(i,0L);
        var r=no(service.pushReceipt(w,qty(1)));
        service.auditReceipt(r,0L);
        service.close(w,1L,true,"结束");
        for (Runnable action:List.<Runnable>of(()->service.reverseReceipt(r,1L),()->service.reverseIssue(i,1L))) {
            assertThatThrownBy(action::run).isInstanceOf(ResponseStatusException.class)
                .hasMessageContaining("所属委外加工单已结案，请先反结案后再反审核");
            stock("P",11);
            stock("Q",2);
            balance(6);
            assertThat(str("select count(*) from inv_stock_txn")).isEqualTo("2");
            assertThat(str("select count(*) from outsourcing_vendor_pool_txn")).isEqualTo("2");
            assertThat(str("select issued_qty::int from outsourcing_work_order_component")).isEqualTo("8");
            assertThat(str("select received_qty::int from outsourcing_work_order_line")).isEqualTo("1");
            for (var h:List.of(service.issueDetail(i),service.receiptDetail(r)))
                assertThat(h).containsEntry("status","AUDITED").containsEntry("version",1L);
        }
        service.close(w,2L,false,null);
        service.reverseReceipt(r,1L);
        service.reverseIssue(i,1L);
        balance(0);
    }

    @Test void concurrentReceiptDetailsUseOneSnapshot() throws Exception {
        var w=order();
        var r=no(service.pushReceipt(w,qty(1)));
        var wh=warehouse();
        var results=race(()->{
            for(long v=0;v<32;v++)
                service.saveBatch(r,new Batch(v,null,"批"+(v+1),"VENDOR_POOL",wh,valueOf(1+(v+1)%4),null,null),false);
            return service.receiptDetail(r);
        },()->{
            for(int i=0;i<80;i++) {
                var detail=service.receiptDetail(r);
                long version=(Long)detail.get("version");
                var line=(Map<?,?>)((List<?>)detail.get("lines")).getFirst();
                var use=(Map<?,?>)((List<?>)detail.get("consumptions")).getFirst();
                assertThat(line.get("qty")).isEqualTo(""+(1+version%4));
                assertThat(new java.math.BigDecimal(use.get("actualQty").toString())).isEqualByComparingTo(valueOf(2*(1+version%4)));
            }
            return service.receiptDetail(r);
        });
        assertThat(results).containsExactly(r,r);
    }

    @Test void settlementQuantityRoundTrip() throws Exception {
        var mvc=MockMvcBuilders.standaloneSetup(controller).build();
        for(String kind:List.of("material-returns","pool-scraps")) {
            String amount="10000000000000.0001";
            var body="""
                {"supplierId":"%s","lines":[{"materialId":"%s","warehouseId":"%s","qty":"%s","reason":"盘点"}]}
                """.formatted(str("select id from md_supplier where code='S'"),item(1).materialId(),warehouse(),amount);
            var path="/api/outsourcing/"+kind+"/draft";
            for(String invalid:List.of("100000000000000","1.00001","1e1","0"))
                assertThat(mvc.perform(post(path).sessionAttr(CurrentSessionService.SESSION_USERNAME,user).contentType("application/json").content(body.replace(amount,invalid)))
                    .andReturn().getResponse().getStatus()).isEqualTo(400);
            var result=mvc.perform(post(path).sessionAttr(CurrentSessionService.SESSION_USERNAME,user).contentType("application/json").content(body)).andReturn().getResponse();
            assertThat(result.getStatus()).as("%s %s",kind,result.getErrorMessage()).isEqualTo(200);
            assertThat(result.getContentAsString()).contains("\"qty\":\""+amount+"\"");
            var table=kind.equals("material-returns")?"outsourcing_material_return_line":"outsourcing_pool_scrap_line";
            assertThat(str("select qty from "+table)).isEqualTo(amount);
        }
    }

    @Test void stockHistorySurvivesLineReplacement() throws Exception {
        bom();
        var w=make("P",2,"BACKFLUSH_WAREHOUSE");
        service.auditWorkOrder(w,0L);
        var receipt=no(service.pushReceipt(w,qty(1)));
        service.auditReceipt(receipt,0L);
        service.reverseReceipt(receipt,1L);
        service.saveBatch(receipt,new Batch(2L,null,null,"BACKFLUSH_WAREHOUSE",warehouse(),valueOf(2),null,null),false);
        service.auditReceipt(receipt,3L);
        var source=make("P",2,null);
        service.auditWorkOrder(source,0L);
        send(source,4,false);
        var supplier=UUID.fromString(str("select id from md_supplier where code='S'"));
        var ret=no(service.saveSettlement(false,null,new Settlement(null,supplier,null,null,null,List.of(item(1),item(2)))));
        service.settle(false,ret,0L,"audit");
        service.settle(false,ret,1L,"reverse");
        service.saveSettlement(false,ret,new Settlement(2L,supplier,null,null,null,List.of(item(3))));
        service.settle(false,ret,3L,"audit");
        var response=MockMvcBuilders.standaloneSetup(reports).build().perform(get("/api/reports/inventory-movement-detail")
            .sessionAttr(CurrentSessionService.SESSION_USERNAME,user).param("dateFrom","2001-01-01").param("dateTo","2099-12-31"))
            .andReturn().getResponse();
        var rows=new com.fasterxml.jackson.databind.ObjectMapper().readTree(response.getContentAsByteArray()).findParents("sourceBillType");
        for(boolean receiptFlow:List.of(true,false)) {
            var type=receiptFlow?"OUTSOURCING_BACKFLUSH":"OUTSOURCING_MATERIAL_RETURN";
            var entries=rows.stream().filter(r->type.equals(r.path("sourceBillType").asText())).map(r->{
                assertThat(r.path("sourceBillNo").asText()).isEqualTo(receiptFlow?receipt:ret);
                assertThat(r.path("sourceTarget").asText()).isEqualTo(receiptFlow?"outsourcingReceipt":"outsourcingMaterialReturn");
                return r.path("postingAction").asText()+r.path("sourceLineNo").asInt();
            }).toList();
            assertThat(entries).containsExactlyInAnyOrderElementsOf(receiptFlow?List.of("AUDIT1","REVERSE1","AUDIT1"):
                List.of("AUDIT1","REVERSE1","AUDIT2","REVERSE2","AUDIT1"));
        }
    }
}

package com.jdy.erp;

import com.jdy.erp.system.api.ListStubController;
import com.jdy.erp.reports.api.ReportQueryController;
import com.jdy.erp.outsourcing.application.OutsourcingDocumentAppService.*;
import com.jdy.erp.system.security.*;
import java.util.*;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import static java.math.BigDecimal.*;
import static org.assertj.core.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;

class VendorPoolTest extends OutsourcingFixture {
    @Autowired ListStubController lists;
    @Autowired ReportQueryController reports;
    @Autowired com.jdy.erp.masterdata.application.MasterDataImportService imports;
    @Autowired com.jdy.erp.production.api.ProductionController production;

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

    void receive(String w,int n) {
        var receipt=no(service.pushReceipt(w,null));
        service.saveBatch(receipt,new Batch(0L,null,null,"VENDOR_POOL",warehouse(),valueOf(n),null,null),false);
        service.auditReceipt(receipt,1L);
    }

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.CsvSource({"VENDOR_POOL,2","BACKFLUSH_WAREHOUSE,2",
        "BACKFLUSH_WAREHOUSE,2.1234","VENDOR_SUPPLIED,2"})
    void importedSupplyModes(String mode, java.math.BigDecimal usage) throws Exception {
        db.update("update md_product set is_produce=true where code='P'");
        var bytes = BomHardeningTest.workbook(sheet -> BomHardeningTest.importLine(sheet,2,"P","Q",usage.toPlainString(),"测试"));
        var missing = imports.preview("bom","missing.xlsx",bytes.length,new java.io.ByteArrayInputStream(bytes),1,10);
        assertThat(missing.errorRows()).isOne();
        assertThat(str("select count(*) from inv_stock_txn")).isEqualTo("0");
        assertThat(str("select count(*) from outsourcing_vendor_pool_balance")).isEqualTo("0");
        db.update("update md_product set default_warehouse_id=?,default_warehouse_code='CK-001'",warehouse());
        var job = imports.preview("bom","bom.xlsx",bytes.length,new java.io.ByteArrayInputStream(bytes),1,10);
        assertThat(imports.confirm(job.id(),1,10).status()).isEqualTo("COMMITTED");
        var id = str("select id from prod_bom");
        var revision = production.bomDetail(id).get("revision").toString();
        production.auditBom(id,new com.jdy.erp.production.application.ProductionTaskAppService.BomAuditRequest(revision,false,null,null));
        var order = make("P",1,mode);
        service.auditWorkOrder(order,0L);
        if ("VENDOR_POOL".equals(mode)) {
            send(order,2,false);
            balance(2);
            receive(order,1);
            balance(0);
        } else {
            var receipt = no(service.pushReceipt(order,null));
            if ("BACKFLUSH_WAREHOUSE".equals(mode)) {
                service.saveBatch(receipt,new Batch(0L,null,null,mode,warehouse(),ONE,null,null),false);
                service.auditReceipt(receipt,1L);
            } else service.auditReceipt(receipt,0L);
            assertThat(str("select count(*) from outsourcing_vendor_pool_balance")).isEqualTo("0");
        }
        var supplied = "VENDOR_SUPPLIED".equals(mode);
        stock("P",11);
        var consumed = supplied ? ZERO : usage;
        assertThat(db.queryForObject("""
            select qty_available from inv_stock_balance b join md_product p on b.product_id=p.id
            where p.code='Q' and qty_available=qty_on_hand
            """,java.math.BigDecimal.class)).isEqualByComparingTo(TEN.subtract(consumed));
        assertThat(str("select count(*) from outsourcing_work_order_component")).isEqualTo(supplied ? "0" : "1");
        assertThat(str("select count(*) from outsourcing_receipt_consumption")).isEqualTo(supplied ? "0" : "1");
        assertThat(db.queryForObject("select coalesce(sum(actual_qty),0) from outsourcing_receipt_consumption",
            java.math.BigDecimal.class)).isEqualByComparingTo(consumed);
        if (supplied) assertThat(str("""
            select count(*) from inv_stock_txn t join md_product p on p.id=t.product_id where p.code='Q'
            """)).isEqualTo("0");
    }

    @Test void sharedBlanks() {
        bom();
        db.update("update inv_stock_balance set qty_available=3000,qty_on_hand=3000");
        db.update("update prod_bom_line set qty=1,unit_qty=1");
        db.update("insert into prod_bom(code,product_id,audit_status,is_current) select 'B2',id,'AUDITED',true from md_product where code='R'");
        db.update("insert into prod_bom_line(bom_id,line_no,material_id,qty,unit_qty) select b.id,1,p.id,1,1 from prod_bom b,md_product p where p.code='Q' and b.code='B2'");
        var a=make("P",2000,null);
        var b=make("R",800,null);
        service.auditWorkOrder(a,0L);
        service.auditWorkOrder(b,0L);
        var i=send(a,1000,false);
        send(a,1000,false);
        balance(2000);
        receive(b,800);
        balance(1200);
        receive(a,600);
        receive(a,600);
        balance(0);
        fails(409,()->service.reverseIssue(i,2L));
        send(a,800,true);
        receive(a,800);
        balance(0);
        stock("Q",200);
        fails(400,()->service.pushReceipt(a,null));
    }

    @Test void firstWritersAndLastBalance() throws Exception {
        var a=order();
        var b=make("P",4,null);
        service.auditWorkOrder(b,0L);
        var i=no(service.pushIssue(a));
        var j2=no(service.pushIssue(b));
        db.update("update inv_stock_balance set qty_available=16,qty_on_hand=16");
        assertThat(race(()->service.auditIssue(i,0L),()->service.auditIssue(j2,0L))).containsExactly(i,j2);
        balance(16);
        service.reverseIssue(j2,1L);
        assertThat(str("select count(*) from pg_indexes where schemaname=current_schema() and tablename='outsourcing_vendor_pool_txn'")).isEqualTo("2");
        var x=no(service.pushReceipt(a,null));
        var y=no(service.pushReceipt(b,null));
        assertThat(race(()->service.auditReceipt(x,0L),()->service.auditReceipt(y,0L))).containsOnlyOnce("blocked:409");
        var loser="DRAFT".equals(service.receiptDetail(x).get("status"))?x:y;
        assertThatThrownBy(()->service.auditReceipt(loser,0L)).hasMessageContaining("请先补录委外发料单");
        balance(0);
        stock("P",20);
        assertThat(str("select sum(received_qty)::int from outsourcing_work_order_line")).isEqualTo("4");
    }

    @Test void quickCloseAndModes() throws Exception {
        bom();
        var w=make("P",4,null);
        fails(409,()->service.quick(w,null));
        assertThat(service.quick(w,0L)).containsKey("issueBillNo");
        var other=make("P",4,null);
        fails(409,()->service.quick(other,0L));
        assertThat(service.workOrderDetail(other)).containsEntry("status","DRAFT");
        assertThat(str("select count(*) from outsourcing_material_issue")).isEqualTo("1");
        var b=make("P",4,"BACKFLUSH_WAREHOUSE");
        service.auditWorkOrder(b,0L);
        fails(400,()->service.pushIssue(b));
        var r=no(service.pushReceipt(b,null));
        fails(409,()->service.auditReceipt(r,0L));
        service.saveBatch(r,new Batch(0L,null,null,"BACKFLUSH_WAREHOUSE",warehouse(),ONE,null,null),false);
        service.auditReceipt(r,1L);
        reportHas("委外入库倒冲领料");
        stock("Q",0);
        service.reverseReceipt(r,2L);
        reportHas("outsourcingReceipt");
        stock("Q",2);
        var v=make("R",3,"VENDOR_SUPPLIED");
        service.auditWorkOrder(v,0L);
        fails(409,()->service.close(v,null,true,null));
        service.close(v,1L,true,"完成");
        fails(400,()->service.pushReceipt(v,null));
        fails(409,()->service.reverseWorkOrder(v,2L));
        fails(409,()->service.close(v,1L,false,null));
        service.close(v,2L,false,null);
        fails(400,()->service.pushIssue(v));
        var vr=no(service.pushReceipt(v,null));
        fails(400,()->service.saveBatch(vr,new Batch(0L,null,null,"VENDOR_POOL",warehouse(),ONE,null,null),false));
        service.auditReceipt(vr,0L);
        stock("R",13);
        stock("Q",2);
        balance(8);
    }

    @Autowired com.jdy.erp.shared.application.NumberingService numbers;

    @Test void customNumberingCannotReusePoolPrefixes() {
        var zero=com.fasterxml.jackson.databind.node.IntNode.valueOf(0);
        fails(409,()->numbers.saveRule("salesOrder","wwtl",6,zero,true,zero));
        fails(409,()->numbers.saveRule("salesOrder","WWTL0",5,zero,true,zero));
        fails(409,()->numbers.saveRule("outsourcingPoolScrap","wwtl0",5,zero,true,zero));
        fails(409,()->numbers.saveRule("outsourcingPoolScrap","WWFL",6,zero,true,zero));
    }
    @Test void requestsAndOpening() throws Exception {
        var w=order();
        var ids=race(()->service.pushIssue(w,"i"),()->service.pushIssue(w,"i"));
        assertThat(ids).containsOnly(ids.getFirst());
        service.auditIssue(ids.getFirst(),0L);
        db.update("update outsourcing_material_issue set pool_posted=false");
        var rs=race(()->service.pushReceipt(w,qty(1),"r"),()->service.pushReceipt(w,qty(1),"r"));
        assertThat(rs).containsOnly(rs.getFirst());
        assertThat(no(service.pushReceipt(w,qty(1),"other"))).isNotEqualTo(rs.getFirst());
        fails(409,()->service.auditReceipt(rs.getFirst(),0L));
        balance(8);
        var opening=new Opening(w,List.of(item(2)),"期初核对");
        controller.opening(opening);
        fails(409,()->controller.opening(opening));
        balance(10);
        stock("Q",2);
        service.auditReceipt(rs.getFirst(),0L);
        balance(8);
        assertThat(str("select count(*) from outsourcing_vendor_pool_txn where txn_type='OPENING_INIT'")).isEqualTo("1");
        for (String update:List.of("qty_balance=9","total_scrap_qty=-1,qty_balance=9","total_opening_qty=-1,qty_balance=5"))
            assertThatThrownBy(()->db.update("update outsourcing_vendor_pool_balance set "+update))
                .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
    }

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.CsvSource({"3,2.0000","3,1.0000","2,0.3333","3,0.0001"})
    void cumulative(int plan,String required) {
        bom();
        var w=make("P",plan,null);
        service.auditWorkOrder(w,0L);
        db.update("update outsourcing_work_order_component set required_qty=?::numeric",required);
        service.auditIssue(no(service.pushIssue(w)),0L);
        var bills=new ArrayList<String>();
        for(int i=0;i<plan;i++) bills.add(no(service.pushReceipt(w,qty(1))));
        for(var bill:bills) service.auditReceipt(bill,0L);
        balance(0);
        assertThat(str("select sum(actual_qty) from outsourcing_receipt_consumption")).isEqualTo(required);
        service.reverseReceipt(bills.getFirst(),1L);
        service.auditReceipt(no(service.pushReceipt(w,qty(1))),0L);
        balance(0);
    }

    @Test void csvProbeAndList() throws Exception {
        var w=order();
        send(w,2,false);
        service.close(w,1L,true,"完成");
        var mvc=MockMvcBuilders.standaloneSetup(controller,lists).build();
        for (var suffix:List.of("","/export.csv")) {
            var list=mvc.perform(get("/api/lists/outsourcing-work-order-list"+suffix).param("status","已结案")
                .sessionAttr(CurrentSessionService.SESSION_USERNAME,user)).andReturn().getResponse();
            assertThat(list.getContentAsString(java.nio.charset.StandardCharsets.UTF_8)).contains("已结案","2/8");
        }
        var supplier=UUID.fromString(str("select id from md_supplier where code='S'"));
        service.saveSettlement(false,null,new Settlement(null,supplier,null,null,"@header",List.of(item(1))));
        db.update("update outsourcing_material_return_line set remark='=line'");
        var path="/api/outsourcing/material-returns/export.csv";
        var response=mvc.perform(get(path)).andReturn().getResponse();
        assertThat(response.getHeader("Content-Disposition")).contains("attachment","material-returns.csv");
        assertThat(response.getHeader("X-Content-Type-Options")).isEqualTo("nosniff");
        assertThat(response.getContentAsString(java.nio.charset.StandardCharsets.UTF_8)).contains("'=line","'@header");
        db.update("""
            insert into outsourcing_material_return_line(document_id,line_no,material_id,qty,warehouse_id)
            select document_id,n,material_id,qty,warehouse_id from outsourcing_material_return_line,generate_series(2,20001)n
            """);
        assertThat(mvc.perform(get(path)).andReturn().getResponse().getStatus()).isEqualTo(400);
    }

    @Test void concurrentStocks() throws Exception {
        bom();
        var w=make("P",1,"BACKFLUSH_WAREHOUSE");
        var x=make("P",1,"BACKFLUSH_WAREHOUSE");
        service.auditWorkOrder(w,0L);
        service.auditWorkOrder(x,0L);
        var first=no(service.pushReceipt(w,null));
        var second=no(service.pushReceipt(x,null));
        service.auditReceipt(first,0L);
        assertThat(race(()->service.reverseReceipt(first,1L),()->service.auditReceipt(second,0L))).containsExactly(first,second);
        stock("P",11);
        stock("Q",8);
        var y=make("P",2,null);
        service.auditWorkOrder(y,0L);
        send(y,4,false);
        var wh=db.queryForObject("insert into md_warehouse(code,name,audit_status) values ('SECOND','SECOND','AUDITED') returning id",UUID.class);
        var a=item(1);
        var b=new Item(2,wh,ONE,ONE,a.materialId(),"Q",null,null);
        var supplier=UUID.fromString(str("select id from md_supplier where code='S'"));
        var left=no(service.saveSettlement(false,null,new Settlement(null,supplier,null,null,null,List.of(a,b))));
        var right=no(service.saveSettlement(false,null,new Settlement(null,supplier,null,null,null,List.of(b,a))));
        assertThat(race(()->service.settle(false,left,0L,"audit"),()->service.settle(false,right,0L,"audit"))).containsExactly(left,right);
        balance(0);
        assertThat(str("select sum(qty_on_hand)::int from inv_stock_balance where product_id=(select id from md_product where code='Q')")).isEqualTo("8");
    }

    @Test void suppliedCanSwitchToDynamicBom() {
        bom();
        var w=make("P",2,"VENDOR_SUPPLIED");
        service.auditWorkOrder(w,0L);
        var r=no(service.pushReceipt(w,qty(1)));
        service.saveBatch(r,new Batch(0L,null,null,"BACKFLUSH_WAREHOUSE",warehouse(),ONE,null,null),false);
        service.auditReceipt(r,1L);
        stock("Q",8);
        service.reverseReceipt(r,2L);
        stock("Q",10);
    }
    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(strings={"BACKFLUSH_WAREHOUSE","VENDOR_POOL"})
    void suppliedBatchDoesNotConsumeOurMaterialLater(String mode) {
        bom();
        var w=make("P",2,null);
        service.auditWorkOrder(w,0L);
        send(w,4,false);
        var first=no(service.pushReceipt(w,qty(1)));
        service.saveBatch(first,new Batch(0L,null,null,"VENDOR_SUPPLIED",warehouse(),ONE,null,null),false);
        service.auditReceipt(first,1L);
        var second=no(service.pushReceipt(w,qty(1)));
        var detail=service.saveBatch(second,new Batch(0L,null,null,mode,warehouse(),ONE,null,null),false);
        assertThat(((Map<?,?>)((List<?>)detail.get("consumptions")).getFirst()).get("theoreticalQty")).isEqualTo("2.0000");
        service.auditReceipt(second,1L);
        assertThat(str("select actual_qty from outsourcing_receipt_consumption")).isEqualTo("2.0000");
        balance(mode.equals("VENDOR_POOL")?2:4);
        stock("Q",mode.equals("VENDOR_POOL")?6:4);
    }

    @Test void openingValidatesEveryHistoricalMaterialBeforePosting() {
        var w=order();
        send(w,3,false);
        send(w,5,false);
        var old=no(service.pushReceipt(w,qty(1)));
        service.auditReceipt(old,0L);
        db.update("update outsourcing_material_issue set pool_posted=false");
        db.update("update outsourcing_receipt set consumption_posted=false");
        db.update("delete from outsourcing_receipt_consumption");
        db.execute("truncate outsourcing_vendor_pool_txn");
        db.update("delete from outsourcing_vendor_pool_balance");
        var other=new Item(2,null,ONE,null,UUID.fromString(str("select id from md_product where code='R'")),null,null,null);
        for(var invalid:List.of(List.of(item(1),item(1)),List.of(item(9)),List.of(item(1),other))) {
            fails(400,()->service.opening(new Opening(w,invalid,"核对")));
            assertThat(str("select count(*) from outsourcing_vendor_pool_txn")).isEqualTo("0");
            assertThat(str("select count(*) from outsourcing_vendor_pool_balance")).isEqualTo("0");
            assertThat(str("select count(*) from outsourcing_work_order where legacy_wip_reconciled")).isEqualTo("0");
        }
        service.opening(new Opening(w,List.of(item(6)),"旧单余量"));
        balance(6);
        stock("Q",2);
        for(int left:List.of(4,2,0)) {
            var batch=no(service.pushReceipt(w,qty(1)));
            assertThat(str("select actual_qty from outsourcing_receipt_consumption c join outsourcing_receipt h on h.id=c.receipt_id where h.status='DRAFT'")).isEqualTo("2.0000");
            service.auditReceipt(batch,0L);
            balance(left);
        }
        assertThat(str("select total_consumed_qty from outsourcing_vendor_pool_balance")).isEqualTo("6.0000");
    }
}

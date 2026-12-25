package com.bld.erp;

import org.springframework.beans.factory.annotation.Autowired;
import com.bld.erp.outsourcing.application.OutsourcingDocumentAppService.*;
import com.bld.erp.system.security.*;
import java.util.*;
import org.junit.jupiter.api.*;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import static java.math.BigDecimal.*;
import static org.assertj.core.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;

class OutsourcingConsumptionTest extends OutsourcingFixture {
    @Autowired com.bld.erp.masterdata.application.MasterDataImportService imports;
    @Autowired com.bld.erp.production.api.ProductionController production;

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.CsvSource({"R,2,8,8","Q,3,5,10"})
    void dynamicBomVersionSeparatesBothSidesOfConsumption(String material,int usage,int q,int r) {
        bom();
        var w=make("P",2,"VENDOR_SUPPLIED");
        service.auditWorkOrder(w,0L);
        var batch=new Batch(0L,null,null,"BACKFLUSH_WAREHOUSE",warehouse(),ONE,null,null);
        var first=no(service.pushReceipt(w,qty(1)));
        service.saveBatch(first,batch,false);
        service.auditReceipt(first,1L);
        stock("Q",8);
        db.update("update prod_bom set is_current=false where code='B'");
        db.update("""
            insert into prod_bom(code,product_id,audit_status,is_current,version_no)
            select 'B2',id,'AUDITED',true,2 from md_product where code='P'
            """);
        db.update("""
            insert into prod_bom_line(bom_id,line_no,material_id,qty,unit_qty)
            select b.id,1,p.id,?,? from prod_bom b,md_product p where p.code=? and b.code='B2'
            """,usage,usage,material);
        var second=no(service.pushReceipt(w,qty(1)));
        var draft=service.saveBatch(second,batch,false);
        var line=(Map<?,?>)((List<?>)draft.get("consumptions")).getFirst();
        assertThat(line.get("productCode")).isEqualTo(material);
        assertThat(line.get("theoreticalQty")).isEqualTo(usage+".0000");
        assertThat(str("select count(distinct source_bom_id) from outsourcing_receipt")).isEqualTo("2");
        db.update("update prod_bom set is_current=false where code='B2'");
        db.update("update prod_bom set is_current=true where code='B'");
        service.auditReceipt(second,1L);
        stock("Q",q);
        stock("R",r);
        service.reverseReceipt(second,2L);
        stock("Q",8);
        stock("R",10);
    }

    @Test void dynamicBomSameVersionSettlesRoundingAcrossDrafts() {
        bom();
        db.update("update prod_bom_line set qty=0.3333,unit_qty=0.3333,fixed_loss_qty=0.0001");
        var w=make("P",3,"VENDOR_SUPPLIED");
        service.auditWorkOrder(w,0L);
        var bills=new ArrayList<String>();
        for(int i=0;i<3;i++) {
            var bill=no(service.pushReceipt(w,qty(1)));
            service.saveBatch(bill,new Batch(0L,null,null,"BACKFLUSH_WAREHOUSE",warehouse(),ONE,null,null),false);
            bills.add(bill);
        }
        for(var bill:bills) service.auditReceipt(bill,1L);
        assertThat(str("select sum(actual_qty) from outsourcing_receipt_consumption")).isEqualTo("1.0000");
        stock("Q",9);
    }

    @Test void maximumConsumptionSurvivesHttpReloadAndResave() throws Exception {
        var bill=no(service.pushReceipt(order(),qty(1)));
        var mvc=MockMvcBuilders.standaloneSetup(controller).build();
        var path="/api/outsourcing/receipts/"+bill;
        var mapper=new com.fasterxml.jackson.databind.ObjectMapper();
        var max="99999999999999.9999";
        for(int version=0;version<=2;version++) {
            var response=mvc.perform(get(path).header("X-Account-Set-Id",session.currentAccountSetId())
                .sessionAttr(CurrentSessionService.SESSION_USERNAME,user)).andReturn().getResponse();
            assertThat(response.getStatus()).isEqualTo(200);
            var usage=mapper.readTree(response.getContentAsByteArray()).path("consumptions").get(0);
            assertThat(usage.has("qty")).isFalse();
            assertThat(usage.path("actualQty").isTextual()).isTrue();
            assertThat(usage.path("theoreticalQty").isTextual()).isTrue();
            if (version>0) assertThat(usage.path("actualQty").asText()).isEqualTo(max);
            if (version==2) break;
            var payload=Map.of("expectedVersion",version,"warehouseId",warehouse(),"qty","1","supplyMode","VENDOR_POOL",
                "consumptions",List.of(Map.of("lineNo",usage.path("lineNo"),"materialId",usage.path("materialId"),
                    "warehouseId",usage.path("warehouseId"),"actualQty",version==0?max:usage.path("actualQty").asText())));
            var saved=mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put(path)
                .sessionAttr(CurrentSessionService.SESSION_USERNAME,user).contentType("application/json")
                .content(mapper.writeValueAsBytes(payload))).andReturn().getResponse();
            assertThat(saved.getStatus()).as(saved.getErrorMessage()).isEqualTo(200);
        }
        assertThat(str("select actual_qty from outsourcing_receipt_consumption")).isEqualTo(max);
    }

    private void importedChain() throws Exception {
        db.update("update md_product set is_produce=true,default_warehouse_id=?,default_warehouse_code='CK-001'",warehouse());
        var bytes=BomHardeningTest.workbook(sheet -> {
            sheet.getRow(1).createCell(1).setCellValue("母件基准数量");
            BomHardeningTest.importLine(sheet,2,"P","Q","4.2469","上级");
            sheet.getRow(2).createCell(1).setCellValue(2);
            BomHardeningTest.importLine(sheet,3,"Q","R","3","下级");
        });
        var job=imports.preview("bom","chain.xlsx",bytes.length,new java.io.ByteArrayInputStream(bytes),1,10);
        assertThat(imports.confirm(job.id(),1,10).status()).isEqualTo("COMMITTED");
        for(var code:List.of("Q","P")) {
            var id=str("select b.id from prod_bom b join md_product p on p.id=b.product_id where p.code='"+code+"'");
            var revision=production.bomDetail(id).get("revision").toString();
            production.auditBom(id,new com.bld.erp.production.application.ProductionTaskAppService.BomAuditRequest(revision,false,null,null));
        }
    }

    private void exact(String sql,String expected) {
        assertThat(db.queryForObject(sql,java.math.BigDecimal.class)).isEqualByComparingTo(expected);
    }

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(strings={"VENDOR_POOL","BACKFLUSH_WAREHOUSE","VENDOR_SUPPLIED"})
    void splitImportedChain(String mode) throws Exception {
        importedChain();
        var order=make("P",3,mode);
        service.auditWorkOrder(order,0L);
        boolean pool=mode.equals("VENDOR_POOL"), supplied=mode.equals("VENDOR_SUPPLIED");
        if (pool) {
            var issue=no(service.pushIssue(order));
            service.auditIssue(issue,0L);
            exact("select qty_balance from outsourcing_vendor_pool_balance","6.3705");
            exact("select delta_qty from outsourcing_vendor_pool_txn","6.3705");
        }
        for (int i=1;i<=2;i++) {
            var receipt=no(service.pushReceipt(order,null));
            service.saveBatch(receipt,new Batch(0L,null,null,mode,warehouse(),valueOf(15,1),null,null),false);
            service.auditReceipt(receipt,1L);
            String total=i==1?"3.1853":"6.3705";
            exact("select coalesce(sum(actual_qty),0) from outsourcing_receipt_consumption",supplied?"0":total);
            exact("select count(*) from outsourcing_receipt_consumption",supplied?"0":String.valueOf(i));
            exact("select count(*) from outsourcing_work_order_component",supplied?"0":"1");
            exact("select count(*) from outsourcing_vendor_pool_txn",pool?String.valueOf(i+1):"0");
            if(pool) {
                exact("select qty_balance from outsourcing_vendor_pool_balance",i==1?"3.1852":"0");
                exact("select sum(delta_qty) from outsourcing_vendor_pool_txn",i==1?"3.1852":"0");
            } else exact("select count(*) from outsourcing_vendor_pool_balance","0");
            exact("select qty_on_hand from inv_stock_balance b join md_product p on b.product_id=p.id where p.code='Q' and qty_available=qty_on_hand",
                supplied?"10":pool||i==2?"3.6295":"6.8147");
            exact("select count(*) from inv_stock_txn t join md_product p on p.id=t.product_id where p.code='Q'",supplied?"0":pool?"1":String.valueOf(i));
            exact("select coalesce(sum(qty_delta),0) from inv_stock_txn t join md_product p on p.id=t.product_id where p.code='Q'",supplied?"0":pool?"-6.3705":"-"+total);
            exact("select qty_on_hand from inv_stock_balance b join md_product p on b.product_id=p.id where p.code='P'",i==1?"11.5":"13");
            exact("select count(*) from inv_stock_txn t join md_product p on p.id=t.product_id where p.code='R'","0");
        }
    }

    @Test void chainWarehouseRollback() throws Exception {
        importedChain();
        db.update("update prod_bom_line set issue_warehouse_id=null,issue_warehouse_code=null");
        db.update("update md_product set default_warehouse_id=null,default_warehouse_code=null where code='Q'");
        fails(400,()->make("P",3,"VENDOR_POOL"));
        exact("select count(*) from outsourcing_work_order","0");
        db.update("update md_product set default_warehouse_id=?,default_warehouse_code='CK-001'",warehouse());
        var order=make("P",3,"VENDOR_POOL");
        service.auditWorkOrder(order,0L);
        var issue=no(service.pushIssue(order));
        var other=make("P",3,"BACKFLUSH_WAREHOUSE");
        service.auditWorkOrder(other,0L);
        var receipt=no(service.pushReceipt(other,null));
        var draft=make("P",3,"VENDOR_POOL");
        db.update("update outsourcing_material_issue_line set warehouse_id=null");
        fails(400,()->service.auditIssue(issue,0L));
        db.update("update outsourcing_material_issue_line set warehouse_id=?",warehouse());
        db.update("update outsourcing_receipt_line set warehouse_id=null");
        fails(400,()->service.auditReceipt(receipt,0L));
        db.update("update outsourcing_receipt_line set warehouse_id=?",warehouse());
        assertThat(db.update("update outsourcing_receipt_consumption set warehouse_id=null")).isOne();
        fails(400,()->service.auditReceipt(receipt,0L));
        db.update("update outsourcing_receipt_consumption set warehouse_id=?",warehouse());
        db.update("update md_warehouse set enabled=false where code='CK-001'");
        fails(400,()->service.auditWorkOrder(draft,0L));
        fails(400,()->make("P",3,"VENDOR_POOL"));
        fails(400,()->service.auditIssue(issue,0L));
        fails(400,()->service.auditReceipt(receipt,0L));
        exact("select count(*) from inv_stock_txn","0");
        exact("select count(*) from inv_stock_balance where qty_on_hand<>10 or qty_available<>10","0");
        exact("select count(*) from outsourcing_vendor_pool_balance","0");
        exact("select count(*) from outsourcing_vendor_pool_txn","0");
        exact("select count(*) from outsourcing_receipt where status='AUDITED'","0");
        exact("select count(*) from outsourcing_material_issue where status='AUDITED'","0");
    }
}

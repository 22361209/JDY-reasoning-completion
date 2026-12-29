package com.bld.erp;

import com.bld.erp.sales.application.*;
import com.bld.erp.sales.application.SalesOrderAppService.*;
import com.bld.erp.sales.application.DeliveryNoticeAppService.*;
import com.bld.erp.sales.application.SalesOutAppService.*;
import com.bld.erp.sales.application.SalesReturnAppService.*;
import com.bld.erp.sales.lean3doc.ShortShipAndReturnPolicy.Fork;
import com.bld.erp.shared.application.BillLifecycleService;
import com.bld.erp.shared.application.BillLifecycleService.BillLifecycleTarget;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataAccessException;
import org.springframework.web.server.ResponseStatusException;

import static java.math.BigDecimal.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.when;

class SalesLeanThreeDocTest extends RebuildFixture {
    @Autowired SalesOrderAppService orders;
    @Autowired DeliveryNoticeAppService notices;
    @Autowired PackingService packing;
    @Autowired SalesOutAppService outs;
    @Autowired SalesReturnAppService returns;
    @Autowired BillLifecycleService lifecycle;
    @Autowired SalesPriceMemoryService prices;
    @Autowired SalesReportQuerySpec reports;
    @Autowired com.bld.erp.collaboration.EventPump pump;

    static final BillLifecycleTarget ORDER = new BillLifecycleTarget("sales_order","sales_order_line","order_id","SALES","sales_order");
    static final BillLifecycleTarget NOTICE = new BillLifecycleTarget("delivery_notice","delivery_notice_line","bill_id","SALES","delivery_notice");

    String order(int qty) { return order(qty,1,"C","CNY",1); }

    String order(int qty,int price,String customer,String currency,int fx) {
        var line=new SalesOrderLineRequest(null,"P",W,null,null,valueOf(qty),valueOf(price),ZERO,null,"PO",null,null,"  PO-"+price+"  ");
        var bill=no(orders.saveDraft(new SalesOrderDraftRequest(null,customer,DATE,null,null,null,currency,
            List.of(line),null,valueOf(fx),null)));
        orders.audit(bill,com.fasterxml.jackson.databind.node.LongNode.valueOf(0));
        return bill;
    }

    DeliveryNoticeLineRequest source(String order,int qty,int price) {
        return new DeliveryNoticeLineRequest(null,"P",W,order,1,valueOf(qty),valueOf(price),ZERO,null,null,null,null);
    }

    String draft(DeliveryNoticeLineRequest... lines) {
        return no(notices.saveDraft(new DeliveryNoticeDraftRequest(null,null,"C",DATE,null,null,null,null,List.of(lines))));
    }

    String notice(DeliveryNoticeLineRequest... lines) {
        String n=draft(lines);
        notices.audit(n,0L);
        return n;
    }

    PackingService.Request all(long version) {
        return new PackingService.Request(UUID.randomUUID(),version,null,true,null,2,"A",null,null);
    }

    PackingService.Request part(int qty,PackingService.ShortPack mode) {
        return new PackingService.Request(UUID.randomUUID(),1L,db.queryForObject("SELECT id FROM delivery_notice_line",UUID.class),
            false,valueOf(qty),1,"A",mode,null);
    }

    SalesOutLineRequest line(String order,String notice,int n,int qty,int price,boolean urgent,Fork fork) {
        return new SalesOutLineRequest(null,"P",W,order,1,notice,n,valueOf(qty),valueOf(price),ZERO,null,null,null,null,urgent,fork);
    }

    String out(SalesOutLineRequest... lines) {
        return no(outs.saveDraft(new SalesOutDraftRequest(null,null,"C",DATE,null,null,null,"CNY",List.of(lines),null)));
    }

    String refund(String out,boolean reship) {
        var line=reship ? new SalesReturnLineRequest(out,1,ONE,null,null,null,null,null,null,null,null,null,null,null,null,null,null,true)
                         : new SalesReturnLineRequest(out,1,ONE,null);
        return ((Map<?,?>)returns.saveDraft(new SalesReturnDraftRequest(null,null,DATE,null,List.of(line))).get("document")).get("billNo").toString();
    }

    void stock(int onHand,int picking,int packed) {
        var sql=reports.salesOrderTrackingReportQuerySpec().sourceSql();
        var row=db.queryForMap(sql);
        assertThat(row.get("customerOrderNo")).isEqualTo(str("SELECT COALESCE(customer_po_no,customer_order_no) FROM sales_order_line"));
        assertThat(((Number)row.get("pickingQty")).intValue()).isEqualTo(picking);
        assertThat(((Number)row.get("packedQty")).intValue()).isEqualTo(packed);
        assertThat(((Number)row.get("availableQty")).intValue()).isEqualTo(onHand-picking-packed);
        assertThat(num("SELECT qty_reserved FROM inv_stock_balance b JOIN md_product p ON b.product_id=p.id WHERE p.code='P'"))
            .isEqualTo(picking+packed);
        assertThat(((Number)row.get("backlogQty")).intValue()).isEqualTo(num(
            "SELECT qty+reship_qty-shipped_qty-closed_short_qty FROM sales_order_line")-picking-packed);
    }

    @Autowired com.bld.erp.system.application.list.StubListSeedRowsProvider lists;
    @Autowired com.bld.erp.sales.catalog.InquiryService inquiries;

    @Test
    void exactWeightsAcrossSalesDocumentsAndLists() {
        var net="0.00125";
        var gross="9999999999999999.12345678";
        db.update("UPDATE md_product SET net_weight_kg=0.00125000,gross_weight_kg=9999999999999999.12345678 WHERE code='P'");
        var o=order(2);
        assertThat(db.queryForMap(reports.salesOrderTrackingReportQuerySpec().sourceSql())).containsEntry("customerOrderNo","PO-1");
        var n=notice(source(o,2,1));
        packing.report(n,all(1));
        var bill=out(line(o,n,1,2,1,false,null));
        outs.audit(bill,0L);
        var refund=refund(bill,false);
        db.update("UPDATE md_product SET net_weight_kg=1,gross_weight_kg=2 WHERE code='P'");
        for (var doc:List.of(orders.detail(o),notices.detail(n),outs.detail(bill),returns.detail(refund))) {
            var row=json.valueToTree(doc).at("/lines/0");
            assertThat(json.valueToTree(doc).at(doc.containsKey("order") ? "/order/customerPoNo" : "/document/customerPoNo").isMissingNode()).isTrue();
            assertThat(row.path("customerPoNo").asText()).isEqualTo("PO-1");
            assertThat(row.path("netWeight").asText()).isEqualTo(net);
            assertThat(row.path("grossWeight").asText()).isEqualTo(gross);
        }
        for (var key:List.of("sales-order","delivery-notice","sales-out","sales-return")) {
            var row=lists.seedRows(key+"-form-list","detail",10).getFirst();
            assertThat(row.get("customerPoNo")).as(key).isEqualTo("PO-1");
            assertThat(row.get("netWeight")).as(key).isEqualTo(net);
            assertThat(row.get("grossWeight")).as(key).isEqualTo(gross);
        }
    }

    @Test
    void previewCannotCrossActorOrTenant() throws Exception {
        var request=json.readValue("{}",com.bld.erp.sales.catalog.InquiryService.Request.class);
        var source=new com.bld.erp.sales.catalog.InquiryService.Source("digest",List.of(),"",1,
            List.of(new com.bld.erp.sales.catalog.InquiryService.Input(1,"NO-SUCH-PART",List.of())));
        var original=new com.bld.erp.sales.catalog.InquiryService.Rights(UUID.randomUUID(),false,false,null);
        var other=new com.bld.erp.sales.catalog.InquiryService.Rights(UUID.randomUUID(),false,false,null);
        var preview=inquiries.preview(request,source,original,false);
        var replay=json.convertValue(Map.of("previewToken",preview.previewToken(),"requestId",UUID.randomUUID()),
            com.bld.erp.sales.catalog.InquiryService.Request.class);
        conflict(()->inquiries.record(replay,source,other));
        tenant();
        conflict(()->inquiries.record(replay,source,original));
        assertThat(num("SELECT count(*) FROM sales_inquiry_record")).isZero();
    }

    @Test
    void shortageReplayCloseAndDefaultReturn() {
        db.update("UPDATE inv_stock_balance SET qty_available=100,qty_on_hand=100");
        var o=order(100);
        var n=draft(source(o,100,1));
        conflict(()->orders.reverse(o,com.fasterxml.jackson.databind.node.LongNode.valueOf(1)));
        notices.audit(n,0L);
        stock(100,100,0);
        conflict(()->lifecycle.setLineClosed(ORDER,o,1,true,"test"));
        conflict(()->lifecycle.closeBill(ORDER,o,"test"));
        var actor=UUID.fromString(session.currentUserId());
        when(session.accountRecipients(session.currentAccountSetId())).thenReturn(List.of(
            Map.of("id",actor,"display_name","销售","rights","sales.out.read")));
        assertThatThrownBy(()->json.readValue("{\"packedQty\":1e100000}",PackingService.Request.class))
            .isInstanceOf(com.fasterxml.jackson.core.JsonProcessingException.class);
        conflict(()->packing.report(n,new PackingService.Request(UUID.randomUUID(),1L,UUID.randomUUID(),false,
            new java.math.BigDecimal("0.00001"),1,null,null,null)));
        var req=part(60,PackingService.ShortPack.KEEP_PICKING);
        assertThat(packing.report(n,req)).containsEntry("packingStatus","打包中");
        assertThat(packing.report(n,req)).containsEntry("packingStatus","打包中");
        conflict(()->packing.report(n,all(1)));
        stock(100,40,60);
        var full=new PackingService.Request(UUID.randomUUID(),2L,null,true,null,2,"A",null,actor);
        assertThat(packing.report(n,full)).containsEntry("packingStatus","已包齐·可约物流");
        packing.report(n,full);
        stock(100,0,100);
        assertThat(num("SELECT count(*) FROM collab_event WHERE kind='SALES_SHORT_PACK'")).isOne();
        assertThat(num("SELECT count(*) FROM collab_event WHERE kind='SALES_BOOKING' AND affected_keys->>'cartons'='3'")).isOne();
        assertThat(str("SELECT shipping_mark FROM delivery_notice_line")).isEqualTo("A");
        pump.drain();
        assertThat(num("SELECT count(*) FROM collab_task WHERE summary_code='SALES_BOOKING'")).isOne();
        conflict(()->packing.report(n,new PackingService.Request(full.requestId(),2L,null,true,null,3,"B",null,actor)));
        assertThatThrownBy(()->db.update("DELETE FROM sales_packing_report")).isInstanceOf(DataAccessException.class);
        var bill=out(line(o,n,1,80,1,false,Fork.SHORT_RELEASE_TO_ORDER));
        outs.audit(bill,0L);
        stock(20,0,0);
        lifecycle.setLineClosed(ORDER,o,1,true,"不要尾数");
        assertThat(num("SELECT closed_short_qty FROM sales_order_line")).isEqualTo(20);
        assertThat(str("SELECT out_status FROM sales_order")).isEqualTo("ALL_OUT");
        var returnNo=refund(bill,false);
        var returned=(Map<?,?>)returns.detail(returnNo).get("document");
        var stale=new com.bld.erp.shared.application.DocumentRevision(
            UUID.fromString(returned.get("id").toString()), "9999");
        conflict(()->returns.audit(returnNo,stale));
        postReturn(returnNo, false);
        conflict(()->returns.reverse(returnNo,stale));
        stock(21,0,0);
        assertThatThrownBy(()->db.update("DELETE FROM inv_stock_txn WHERE source_bill_type='SALES_RETURN'"))
            .isInstanceOf(DataAccessException.class);
        var reship=refund(bill,true);
        conflict(()->postReturn(reship, false));
        assertThat(num("SELECT reship_qty FROM sales_order_line")).isZero();
        lifecycle.setLineClosed(ORDER,o,1,false,"确认重开");
        assertThat(str("SELECT out_status FROM sales_order")).isEqualTo("PART_OUT");
        db.update("UPDATE sales_order SET close_status='CLOSED',close_mode=NULL");
        conflict(()->postReturn(reship, false));
        stock(21,0,0);
    }

    @Test
    void nextContainerReshipAndConsumedCredit() {
        db.update("UPDATE inv_stock_balance SET qty_available=100,qty_on_hand=100");
        var o=order(100);
        var n=notice(source(o,100,1));
        packing.report(n,all(1));
        var first=out(line(o,n,1,80,1,false,Fork.EXPORT_HOLD_CONTAINER));
        outs.audit(first,0L);
        stock(20,0,20);
        assertThat(json.valueToTree(notices.detail(n)).at("/document/packingStatus").asText()).isEqualTo("部分出库·余货待发");
        var second=out(line(o,n,1,20,1,false,null));
        outs.audit(second,0L);
        stock(0,0,0);
        assertThat(json.valueToTree(notices.detail(n)).at("/document/packingStatus").asText()).isEqualTo("已完结");
        var ret=refund(second,true);
        postReturn(ret, false);
        stock(1,0,0);
        postReturn(ret, true);
        stock(0,0,0);
        assertThat(str("SELECT close_mode FROM sales_order")).isEqualTo("AUTO");
        postReturn(ret, false);
        notice(source(o,1,1));
        stock(1,1,0);
        conflict(()->postReturn(ret, true));
        stock(1,1,0);
    }

    @Test
    void urgentDirectShipAndImmutableLedger() {
        var o=order(10);
        var n=notice(source(o,10,1));
        var normal=out(line(o,n,1,10,1,false,null));
        conflict(()->outs.audit(normal,0L));
        var hold=out(line(o,n,1,8,1,true,Fork.EXPORT_HOLD_CONTAINER));
        conflict(()->outs.audit(hold,0L));
        var missing=out(line(o,n,1,8,1,true,null));
        conflict(()->outs.audit(missing,0L));
        packing.report(n,part(4,PackingService.ShortPack.KEEP_PICKING));
        var direct=out(line(o,n,1,8,1,true,Fork.SHORT_RELEASE_TO_ORDER));
        outs.audit(direct,0L);
        stock(2,0,0);
        assertThat(num("SELECT sum(urgent_direct_qty) FROM sales_out_line")).isEqualTo(4);
        assertThat(num("SELECT count(*) FROM sys_operation_log WHERE action_code='URGENT_DIRECT_SHIP'")).isOne();
        for (var sql:List.of("UPDATE inv_stock_txn SET qty_delta=0","UPDATE inv_stock_txn SET source_bill_type='TEST',txn_type='TEST'",
                "DELETE FROM inv_stock_txn","TRUNCATE inv_stock_txn")) {
            assertThatThrownBy(()->db.update(sql)).isInstanceOf(DataAccessException.class);
        }
        outs.reverse(direct,1L);
        stock(10,6,4);
        assertThat(num("SELECT count(*) FROM inv_stock_txn WHERE reversal_of_txn_id IS NOT NULL")).isOne();
        outs.audit(direct,2L);
        var red=no(outs.redReverse(direct,new RedReverseRequest(null,DATE,null)));
        outs.audit(red,0L);
        stock(10,6,4);
        var resend=out(line(o,n,1,10,1,true,null));
        outs.audit(resend,0L);
        conflict(()->outs.reverse(red,1L));
        stock(0,0,0);
    }

    @Test
    void closeReleasesBothStagesAndShortPackReleasesOnlyRemainder() {
        var o=order(10);
        var n=notice(source(o,10,1));
        packing.report(n,part(4,PackingService.ShortPack.KEEP_PICKING));
        lifecycle.closeBill(NOTICE,n,"取消");
        stock(10,0,0);
        var replacement=notice(source(o,10,1));
        conflict(()->lifecycle.reopenBill(NOTICE,n,"已被占用"));
        var id=db.queryForObject("SELECT id FROM delivery_notice_line WHERE released_qty=0",UUID.class);
        packing.report(replacement,new PackingService.Request(UUID.randomUUID(),1L,id,false,valueOf(7),1,"B",
            PackingService.ShortPack.SHORT_RELEASE_TO_ORDER,null));
        stock(10,0,7);
        var bill=out(line(o,replacement,1,5,1,false,Fork.EXPORT_HOLD_CONTAINER));
        outs.audit(bill,0L);
        lifecycle.setLineClosed(NOTICE,replacement,1,true,"退回");
        stock(5,0,0);
        assertThat(num("SELECT sum(manual_released_qty) FROM delivery_notice_line")).isEqualTo(12);
        conflict(()->outs.reverse(bill,1L));
        lifecycle.setLineClosed(NOTICE,replacement,1,false,"继续");
        stock(5,2,0);
        assertThat(num("SELECT released_qty FROM delivery_notice_line WHERE picking_qty>0")).isEqualTo(3);
        assertThat(str("SELECT short_close_mode FROM delivery_notice_line WHERE picking_qty>0")).isEqualTo("SHORT_RELEASE_TO_ORDER");
        outs.reverse(bill,1L);
        stock(10,2,5);
        packing.report(replacement,all(num("SELECT version FROM delivery_notice WHERE close_status='OPEN'")));
        outs.audit(bill,2L);
        lifecycle.closeBill(NOTICE,replacement,"暂缓");
        lifecycle.reopenBill(NOTICE,replacement,"发运");
        outs.audit(no(outs.redReverse(bill,new RedReverseRequest(null,DATE,null))),0L);
        stock(10,2,5);
    }

    @Test
    void consolidationKeepsPricesAndRejectsWrongBucket() {
        var a=order(2);
        var b=order(3,2,"C","CNY",1);
        var n=notice(source(a,2,1),source(b,2,2));
        var m=notice(source(b,1,2));
        var other=str("SELECT code FROM md_warehouse WHERE code<>'CK-001' AND enabled LIMIT 1");
        conflict(()->draft(new DeliveryNoticeLineRequest(null,"P",other,a,1,ONE,ONE,ZERO,null,null,null,null)));
        assertThatThrownBy(()->db.update("UPDATE delivery_notice_line SET source_order_id=gen_random_uuid()"))
            .isInstanceOf(DataAccessException.class);
        for (var bad:List.of(new SalesOutLineRequest(null,"P",other,a,1,n,1,ONE,ONE,ZERO,null,null,null,null,true,null),
                new SalesOutLineRequest(null,"Q",W,a,1,n,1,ONE,ONE,ZERO,null,null,null,null,true,null))) {
            assertThatThrownBy(()->out(bad)).isInstanceOf(ResponseStatusException.class);
        }
        conflict(()->out(line(b,n,1,1,1,true,null)));
        assertThat(notices.selectableLines("C").toString()).contains("noticeLineId","sourceNoticeId","pickingQty");
        var bill=out(line(a,n,1,2,1,true,null),line(b,n,2,2,2,true,null),line(b,m,1,1,2,true,null));
        assertThatThrownBy(()->db.update("UPDATE sales_out_line SET source_notice_id=gen_random_uuid()"))
            .isInstanceOf(DataAccessException.class);
        lifecycle.freezeBill(NOTICE,m,"复核");
        conflict(()->outs.audit(bill,0L));
        balance(10,5);
        lifecycle.unfreezeBill(NOTICE,m,"放行");
        outs.audit(bill,0L);
        var mixed=json.valueToTree(outs.detail(bill));
        assertThat(mixed.at("/document/customerPoNo").isMissingNode()).isTrue();
        assertThat(mixed.at("/lines/0/customerPoNo").asText()).isEqualTo("PO-1");
        assertThat(mixed.at("/lines/1/customerPoNo").asText()).isEqualTo("PO-2");
        assertThat(mixed.at("/lines/2/customerPoNo").asText()).isEqualTo("PO-2");
        assertThat(json.valueToTree(notices.detail(n)).at("/document/customerPoNo").isMissingNode()).isTrue();
        assertThat(num("SELECT sum(qty*original_unit_price) FROM sales_out_line")).isEqualTo(8);
        balance(5,0);
    }

    @Test
    void mixedPartyCurrencyRateAndDuplicateSourceRejected() {
        db.update("INSERT INTO md_customer(code,name,audit_status) VALUES ('B','B','AUDITED')");
        var a=source(order(1),1,1);
        var b=source(order(1,1,"B","CNY",1),1,1);
        var dollar=source(order(1,1,"C","USD",7),1,1);
        var rate=source(order(1,1,"C","USD",8),1,1);
        for (var pair:List.of(List.of(a,b),List.of(a,dollar),List.of(dollar,rate),List.of(a,a))) {
            assertThatThrownBy(()->draft(pair.getFirst(),pair.getLast())).isInstanceOf(ResponseStatusException.class);
        }
        var wrong=new DeliveryNoticeLineRequest(null,"Q",W,a.sourceOrderNo(),1,ONE,ONE,ZERO,null,null,null,null);
        conflict(()->draft(wrong));
        assertThat(num("SELECT count(*) FROM delivery_notice")).isZero();
    }

    @Test
    void twoNoticesCompeteForLastPiece() throws Exception {
        db.update("UPDATE inv_stock_balance SET qty_available=1,qty_on_hand=1");
        var n=draft(source(order(1),1,1));
        var m=draft(source(order(1),1,1));
        assertThat(race(()->notices.audit(n,0L),()->notices.audit(m,0L))).containsExactlyInAnyOrder(200,409);
        assertThat(num("SELECT sum(picking_qty) FROM delivery_notice_line")).isOne();
        assertThat(facts()).isOne();
        String winner=str("SELECT bill_no FROM delivery_notice WHERE status='AUDITED'");
        packing.report(winner,all(1L));
        pump.drain();
        assertThat(num("SELECT count(*) FROM collab_event WHERE error_code='NO_SALES_RECIPIENT'")).isOne();
        db.update("INSERT INTO collab_event(kind,source_type,event_key) VALUES ('WATCH','production_plan_line','ordinary')");
        pump.drain();
        assertThat(num("SELECT count(*) FROM collab_event WHERE event_key='ordinary' AND processed_at IS NOT NULL")).isOne();
    }

    String priceResult(boolean included) {
        var bucket=new SalesPriceMemoryService.Bucket(null,null,null,"PCS",included);
        return json.valueToTree(prices.unitPriceSources("C","P",bucket)).toString();
    }

    @Test
    void separateSalesCostAndTargetPermissions() {
        order(1);
        db.update("UPDATE inv_stock_balance SET unit_cost=5");
        db.update("INSERT INTO md_cost_grade(code,name,density,updated_by) VALUES ('Q235','钢',7.85,gen_random_uuid())");
        db.update("""
            INSERT INTO md_cost_card(product_id,grade_id,shape,locked_kg,locked_price_kg,basis,target_tax,updated_by)
              SELECT p.id,g.id,'MANUAL_FALLBACK',1,2,'NOMINAL',13,g.updated_by FROM md_product p CROSS JOIN md_cost_grade g WHERE p.code='P'
            """);
        var role="s"+UUID.randomUUID().toString().substring(0,8);
        var id=registry.queryForObject("INSERT INTO sys_role(code,name) VALUES (?,?) RETURNING id",UUID.class,role,role);
        when(session.currentRoleCode()).thenReturn(role);
        Runnable denied=()->assertThatThrownBy(()->priceResult(false)).isInstanceOfSatisfying(ResponseStatusException.class,
            e->assertThat(e.getStatusCode().value()).isEqualTo(403));
        denied.run();
        registry.update("INSERT INTO sys_permission(role_id,permission_code) VALUES (?,'master.supplierMaterialPrice.read')",id);
        denied.run();
        registry.update("INSERT INTO sys_permission(role_id,permission_code) VALUES (?,'sales.order.read')",id);
        assertThat(priceResult(false)).contains("targetPriceDifference").doesNotContain("costPrice","supplier");
        assertThat(priceResult(true)).doesNotContain("targetPriceDifference","costPrice");
        registry.update("INSERT INTO sys_permission(role_id,permission_code) VALUES (?,'inventory.stock.view')",id);
        assertThat(priceResult(false)).contains("targetPriceDifference","costPrice").doesNotContain("supplier");
        registry.update("DELETE FROM sys_permission WHERE role_id=? AND permission_code<>'sales.order.read'",id);
        assertThat(priceResult(false)).doesNotContain("targetPriceDifference","costPrice","supplier");
    }

    @Test
    void restoreChecksAllNoticesAgainstOneOrderLine() {
        var o=order(10);
        var a=notice(source(o,5,1));
        var b=notice(source(o,5,1));
        var bill=out(line(o,a,1,2,1,true,Fork.SHORT_RELEASE_TO_ORDER),
                     line(o,b,1,2,1,true,Fork.SHORT_RELEASE_TO_ORDER));
        outs.audit(bill,0L);
        var extra=notice(source(o,3,1));
        stock(6,3,0);
        int before=facts();
        conflict(()->outs.reverse(bill,1L));
        var red=no(outs.redReverse(bill,new RedReverseRequest(null,DATE,null)));
        conflict(()->outs.audit(red,0L));
        stock(6,3,0);
        assertThat(facts()).isEqualTo(before);
        assertThat(num("SELECT SUM(released_qty) FROM delivery_notice_line")).isEqualTo(6);
        lifecycle.closeBill(NOTICE,extra,"撤回另排");
        outs.audit(red,0L);
        stock(10,10,0);
    }

    @Test
    void fullyShippedNoticeRemainsReversible() {
        var o=order(10);
        var n=notice(source(o,10,1));
        var bill=out(line(o,n,1,10,1,true,null));
        outs.audit(bill,0L);
        conflict(()->lifecycle.closeBill(NOTICE,n,"已发完"));
        conflict(()->lifecycle.reopenBill(NOTICE,n,"未关"));
        assertThat(str("SELECT close_status FROM delivery_notice")).isEqualTo("OPEN");
        outs.reverse(bill,1L);
        stock(10,10,0);
        outs.audit(bill,2L);
        db.update("UPDATE delivery_notice SET close_status='CLOSED'");
        db.update("UPDATE delivery_notice_line SET line_close_status='CLOSED'");
        lifecycle.reopenBill(NOTICE,n,"旧版空关");
        var red=no(outs.redReverse(bill,new RedReverseRequest(null,DATE,null)));
        outs.audit(red,0L);
        stock(10,10,0);
        var first=new SalesOrderLineRequest(null,"P",W,null,null,ONE,ONE,ZERO,null,"PO",null,null);
        var mixed=no(orders.saveDraft(new SalesOrderDraftRequest(null,"C",DATE,null,null,null,"CNY",
            List.of(first,first),null,ONE,null)));
        orders.audit(mixed,com.fasterxml.jackson.databind.node.LongNode.valueOf(0));
        lifecycle.closeBill(NOTICE,n,"释放");
        var next=notice(source(mixed,1,1));
        outs.audit(out(line(mixed,next,1,1,1,true,null)),0L);
        lifecycle.setLineClosed(ORDER,mixed,2,true,"不要尾数");
        assertThat(db.queryForObject("SELECT close_status||'/'||out_status FROM sales_order WHERE bill_no=?",String.class,mixed))
            .isEqualTo("CLOSED/ALL_OUT");
        lifecycle.setLineClosed(ORDER,mixed,2,false,"恢复");
        assertThat(db.queryForObject("SELECT close_status||'/'||out_status FROM sales_order WHERE bill_no=?",String.class,mixed))
            .isEqualTo("OPEN/PART_OUT");
    }

    @Test
    void firstNoticeWaitsForOpeningBeforeTakingBalance() throws Exception {
        var n=draft(source(order(1),1,1));
        var locked=new java.util.concurrent.CompletableFuture<Void>();
        var auditor=new java.util.concurrent.CompletableFuture<Integer>();
        var tx=new org.springframework.transaction.support.TransactionTemplate(productionTx);
        var results=race(()->tx.executeWithoutResult(status->{
            int owner=num("SELECT pg_backend_pid() FROM tenant_runtime_state FOR UPDATE");
            locked.complete(null);
            int waiter=auditor.orTimeout(5,java.util.concurrent.TimeUnit.SECONDS).join();
            long deadline=System.nanoTime()+java.util.concurrent.TimeUnit.SECONDS.toNanos(4);
            while (!db.queryForObject("SELECT ?=ANY(pg_blocking_pids(?))",Boolean.class,owner,waiter)) {
                assertThat(System.nanoTime()).as("审核事务应等待期初锁").isLessThan(deadline);
                java.util.concurrent.locks.LockSupport.parkNanos(10_000_000);
            }
            db.queryForList("SELECT id FROM sales_order_line FOR UPDATE NOWAIT");
            db.queryForList("SELECT id FROM delivery_notice_line FOR UPDATE NOWAIT");
            db.queryForList("SELECT id FROM inv_stock_balance FOR UPDATE NOWAIT");
        }),()->tx.executeWithoutResult(status->{
            auditor.complete(num("SELECT pg_backend_pid()"));
            locked.orTimeout(5,java.util.concurrent.TimeUnit.SECONDS).join();
            notices.audit(n,0L);
        }));
        assertThat(results).containsExactly(200,200);
        assertThat(num("SELECT count(*) FROM tenant_runtime_state WHERE inventory_opening_locked")).isOne();
        stock(10,1,0);
    }

    @Test
    void trackingCountsOnlyOpenRootOutputNetOfScrap() {
        order(10);
        db.update("INSERT INTO prod_bom(code,product_id) SELECT 'B',id FROM md_product WHERE code='P'");
        db.update("""
            INSERT INTO production_plan(bill_no,bom_id,product_id,warehouse_id,planned_qty,status)
            SELECT 'PL',b.id,b.product_id,w.id,30,'AUDITED' FROM prod_bom b,md_warehouse w WHERE w.code='CK-001'
            """);
        db.update("""
            INSERT INTO production_plan_line(plan_id,line_no,bom_id,product_id,warehouse_id,planned_qty,
              product_code_snapshot,product_name_snapshot,product_unit_snapshot,bom_code_snapshot,bom_version_no,
              source_sales_order_id,source_sales_order_no,source_sales_order_line_id)
            SELECT p.id,1,p.bom_id,p.product_id,p.warehouse_id,30,'P','P','PCS','B',1,o.id,o.bill_no,l.id
            FROM production_plan p,sales_order o,sales_order_line l
            """);
        db.update("""
            INSERT INTO production_task(bill_no,bom_id,product_id,warehouse_id,qty,completed_qty,status,
              product_code_snapshot,product_name_snapshot,product_unit_snapshot,plan_id,plan_line_id,source_kind,close_status,frozen_status)
            SELECT 'T'||n,bom_id,product_id,warehouse_id,10,3,'AUDITED','P','P','PCS',plan_id,id,'PLAN_ROOT',
              CASE WHEN n=2 THEN 'CLOSED' ELSE 'OPEN' END,CASE WHEN n=3 THEN 'FROZEN' ELSE 'NORMAL' END
            FROM production_plan_line CROSS JOIN generate_series(1,3) n
            """);
        db.update("INSERT INTO production_completion(bill_no,task_id,qty,status) SELECT 'DONE',id,3,'AUDITED' FROM production_task WHERE bill_no='T1'");
        db.update("""
            INSERT INTO production_completion_line(completion_id,line_no,product_id,warehouse_id,qty,scrap_qty,is_final_scrap_output,scrap_reason)
            SELECT c.id,1,t.product_id,t.warehouse_id,3,2,true,'损耗' FROM production_completion c JOIN production_task t ON t.id=c.task_id
            """);
        var sql=reports.salesOrderTrackingReportQuerySpec().sourceSql();
        assertThat(((Number)db.queryForMap(sql).get("inProductionQty")).intValue()).isEqualTo(5);
        db.update("""
            INSERT INTO production_task(bill_no,bom_id,product_id,warehouse_id,qty,completed_qty,status,
              product_code_snapshot,product_name_snapshot,product_unit_snapshot,plan_id,plan_line_id,source_kind,source_scrap_completion_id,source_scrap_completion_line_id)
            SELECT 'T4',t.bom_id,t.product_id,t.warehouse_id,2,0,'AUDITED','P','P','PCS',t.plan_id,t.plan_line_id,
              'SCRAP_REPLENISH',c.id,l.id FROM production_task t JOIN production_completion c ON c.task_id=t.id
              JOIN production_completion_line l ON l.completion_id=c.id
            """);
        assertThat(((Number)db.queryForMap(sql).get("inProductionQty")).intValue()).isEqualTo(7);
        db.update("UPDATE production_plan SET status='DRAFT'");
        assertThat(((Number)db.queryForMap(sql).get("inProductionQty")).intValue()).isZero();
        db.update("UPDATE production_plan SET status='AUDITED'");
        db.update("UPDATE production_task SET product_unit_snapshot='BOX' WHERE bill_no='T4'");
        db.update("UPDATE production_task SET completed_qty=9 WHERE bill_no='T1'");
        assertThat(((Number)db.queryForMap(sql).get("inProductionQty")).intValue()).isZero();
    }

    @Test
    void v15DraftsAndHistoricalHeaderSurviveUpgrade() throws Exception {
        var o=order(10);
        var pending=draft(source(o,2,1));
        var active=notice(source(o,2,1));
        var blueDraft=out(line(o,active,1,2,1,false,null));
        var sold=notice(source(o,1,1));
        var blue=out(line(o,sold,1,1,1,true,null));
        outs.audit(blue,0L);
        var red=no(outs.redReverse(blue,new RedReverseRequest(null,DATE,null)));
        var corrected=notice(source(o,1,1));
        var correctedBlue=out(line(o,corrected,1,1,1,true,null));
        outs.audit(correctedBlue,0L);
        outs.audit(no(outs.redReverse(correctedBlue,new RedReverseRequest(null,DATE,null))),0L);
        var historical=notice(source(o,1,1));
        var raw=recreateV15();
        // The current service keeps the blue AUDITED. Recreate the historical V15 state explicitly.
        assertThat(raw.update("UPDATE sales_out SET status='RED_REVERSED' WHERE bill_no=?",correctedBlue)).isOne();
        assertThat(raw.update("""
            UPDATE inv_stock_txn SET source_bill_line_id=NULL,trace_quality='HEADER_ONLY',
              source_bill_type=txn_type||':'||source_bill_no WHERE source_bill_no=?
            """,historical)).isOne();
        var latest=upgradeTarget(raw);
        assertThat(raw.update("UPDATE sales_out_line SET source_delivery_line_no=99 WHERE bill_id=(SELECT id FROM sales_out WHERE bill_no=?)",red)).isOne();
        assertThatThrownBy(latest::migrate).hasStackTraceContaining("Reconcile sales source and stock reservations before V16");
        assertThat(raw.update("UPDATE sales_out_line SET source_delivery_line_no=1 WHERE source_delivery_line_no=99")).isOne();
        for (String field:List.of("warehouse","product")) {
            var other=raw.queryForObject("SELECT id FROM md_"+field+" WHERE code<>? LIMIT 1",UUID.class,field.equals("warehouse")?W:"P");
            var original=raw.queryForObject("SELECT "+field+"_id FROM sales_out_line WHERE qty<0 LIMIT 1",UUID.class);
            assertThat(raw.update("UPDATE sales_out_line SET "+field+"_id=? WHERE qty<0 AND bill_id=(SELECT id FROM sales_out WHERE status='DRAFT' AND red_source_bill_id IS NOT NULL)",other)).isOne();
            assertThatThrownBy(latest::migrate).hasStackTraceContaining("Reconcile sales source and stock reservations before V16");
            assertThat(raw.update("UPDATE sales_out_line SET "+field+"_id=? WHERE qty<0 AND bill_id=(SELECT id FROM sales_out WHERE status='DRAFT' AND red_source_bill_id IS NOT NULL)",original)).isOne();
        }
        upgrade(raw,latest);
        assertThat(num("SELECT count(*) FROM delivery_notice_line WHERE source_order_line_id IS NOT NULL")).isEqualTo(5);
        assertThat(num("SELECT count(*) FROM sales_out_line WHERE source_notice_line_id IS NOT NULL")).isEqualTo(5);
        assertThat(num("SELECT count(*) FROM sales_out_line l JOIN sales_out h ON l.bill_id=h.id WHERE h.status='RED_REVERSED' AND l.source_notice_id IS NOT NULL")).isOne();
        stock(9,4,0);
        notices.audit(pending,0L);
        packing.report(active,all(1));
        outs.audit(blueDraft,0L);
        outs.audit(red,0L);
        stock(8,4,1);
        // Even a valid exact line cannot claim a different notice's historical fact.
        assertThatThrownBy(()->db.update("""
            INSERT INTO inv_stock_txn(txn_type,product_id,warehouse_id,qty_delta,source_bill_type,source_bill_id,
              source_bill_line_id,source_bill_no,source_bill_date,posting_action,qty_on_hand_after,trace_quality,
              amount,reversal_of_txn_id)
            SELECT 'DELIVERY_NOTICE_RESERVE_REVERSE',d.product_id,d.warehouse_id,0,'DELIVERY_NOTICE',n.id,
              d.id,n.bill_no,n.bill_date,'RELEASE',8,'EXACT',0,t.id FROM delivery_notice_line d
            JOIN delivery_notice n ON n.id=d.bill_id CROSS JOIN inv_stock_txn t
            WHERE n.bill_no=? AND t.trace_quality='HEADER_ONLY'
            """,pending)).isInstanceOf(DataAccessException.class).hasStackTraceContaining("Invalid sales stock source or reversal");
        assertThatThrownBy(()->db.update("""
            INSERT INTO inv_stock_txn(txn_type,product_id,warehouse_id,qty_delta,source_bill_type,source_bill_id,
              posting_action,qty_on_hand_after,trace_quality,amount,reversal_of_txn_id)
            SELECT 'OTHER',product_id,warehouse_id,0,'OTHER',source_bill_id,'RELEASE',8,'EXACT',0,id
            FROM inv_stock_txn WHERE trace_quality='HEADER_ONLY'
            """)).isInstanceOf(DataAccessException.class).hasStackTraceContaining("Invalid sales reversal");
        notices.reverse(historical,1L);
        stock(8,3,1);
        assertThat(num("""
            SELECT count(*) FROM inv_stock_txn r JOIN inv_stock_txn t ON t.id=r.reversal_of_txn_id
            WHERE t.trace_quality='HEADER_ONLY' AND r.trace_quality='EXACT' AND r.posting_action='RELEASE'
            """)).isOne();
        for (var sql:List.of("UPDATE inv_stock_txn SET qty_delta=1","UPDATE inv_stock_txn SET source_bill_type='TEST',txn_type='TEST'",
                "DELETE FROM inv_stock_txn")) {
            assertThatThrownBy(()->db.update(sql+" WHERE trace_quality='HEADER_ONLY'")).isInstanceOf(DataAccessException.class);
        }
    }

    private org.springframework.jdbc.core.JdbcTemplate recreateV15() {
        // Only this test's disposable tenant. Recreate the documents in a real V15 schema,
        // retaining the original price snapshots but dropping every V16-only column.
        var name=firstTenant.get("databaseName").toString();
        var ds=new org.springframework.jdbc.datasource.DriverManagerDataSource(NativeFixture.tenantUrl(name),
            System.getenv("BLD_MAINTENANCE_DB_USERNAME"),System.getenv("BLD_MAINTENANCE_DB_PASSWORD"));
        var raw=new org.springframework.jdbc.core.JdbcTemplate(ds);
        var snapshots=new LinkedHashMap<String,String>();
        for (var table:List.of("tenant_runtime_state","md_customer","sales_order","sales_order_line",
                "delivery_notice","delivery_notice_line","sales_out","sales_out_line","inv_stock_balance","inv_stock_txn")) {
            String filter=switch (table) {
                case "md_customer" -> " WHERE code='C'";
                case "inv_stock_balance" -> " WHERE product_id IN (SELECT id FROM md_product WHERE code='P')";
                default -> "";
            };
            snapshots.put(table,raw.queryForObject("SELECT jsonb_agg(t)::text FROM "+table+" t"+filter,String.class));
        }
        // V15 and V34 share the category UUID, but use different category codes.
        var product=raw.queryForMap("SELECT id, product_category_id FROM md_product WHERE code='P'");
        var old=org.flywaydb.core.Flyway.configure().dataSource(ds).locations("classpath:db/tenant/migration")
            .cleanDisabled(false).target("15").load();
        // Drain READY snapshots before dropping the fixture schema. Keep the tenant
        // unavailable to subsequent sweeps until migrations and grants are complete.
        assertThat(raw.queryForObject("SELECT account_set_id::text FROM tenant_runtime_state",String.class))
            .isEqualTo(firstTenant.get("id").toString());
        SweepBarrier.drain(() -> setFixtureEnabled(name,false));
        old.clean();
        assertThat(old.migrate().migrationsExecuted).isEqualTo(15);
        assertThat(raw.update("""
            INSERT INTO md_product(id,code,name,unit,unit_id,product_category_id,is_purchase,is_sale,audit_status)
            SELECT ?,'P','P','PCS',u.id,c.id,true,true,'AUDITED' FROM md_unit u,md_product_category c
            WHERE u.code='PCS' AND c.id=?
            """,product.get("id"),product.get("product_category_id"))).as("restore V15 product P").isOne();
        snapshots.forEach((table,rows)->raw.update("""
            INSERT INTO %1$s SELECT (jsonb_populate_record(NULL::%1$s,
                CASE WHEN obj->>'warehouse_id' IS NULL THEN obj ELSE
                  jsonb_set(obj,'{warehouse_id}',to_jsonb((SELECT id FROM md_warehouse WHERE code='CK-001'))) END)).*
            FROM jsonb_array_elements(?::jsonb) obj
            """.formatted(table),rows));
        return raw;
    }

    private void setFixtureEnabled(String name,boolean enabled) {
        assertThat(registry.update("""
            UPDATE sys_account_set SET enabled=?,status=?
             WHERE id=?::uuid AND database_name=? AND code<>'FIRST' AND enabled=? AND status=?
            """,enabled,enabled?"READY":"DISABLED",firstTenant.get("id"),name,!enabled,enabled?"DISABLED":"READY"))
            .isOne();
    }

    private org.flywaydb.core.Flyway upgradeTarget(org.springframework.jdbc.core.JdbcTemplate raw) {
        return org.flywaydb.core.Flyway.configure().dataSource(raw.getDataSource())
            .locations("classpath:db/tenant/migration").load();
    }

    private void upgrade(org.springframework.jdbc.core.JdbcTemplate raw,org.flywaydb.core.Flyway latest) throws Exception {
        var name=firstTenant.get("databaseName").toString();
        int pending=latest.info().pending().length;
        var result=latest.migrate();
        assertThat(result.success).isTrue();
        assertThat(result.migrationsExecuted).isEqualTo(pending);
        assertThat(result.migrations).extracting(m -> m.version).contains("16");
        raw.execute(new org.springframework.core.io.ClassPathResource("db/tenant-grants.sql")
            .getContentAsString(java.nio.charset.StandardCharsets.UTF_8)
            .replace(":\"runtime\"",name+"_rt").replace(":\"db\"",name));
        setFixtureEnabled(name,true);
    }

    @Test
    void historicalDirectSalesNeverConsumeNoticeReservations() throws Exception {
        var order=order(10);
        var shipped=new ArrayList<String>();
        for (int qty:List.of(2,1,1)) {
            var n=notice(source(order,qty,1));
            var out=out(line(order,n,1,qty,1,true,null));
            outs.audit(out,0L);
            shipped.add(out);
        }
        var keep=notice(source(order,2,1));
        var raw=recreateV15();
        var latest=upgradeTarget(raw);
        raw.update("UPDATE sales_out SET source_delivery_notice_id=NULL");
        raw.update("DELETE FROM inv_stock_txn WHERE source_bill_type='DELIVERY_NOTICE' AND source_bill_no<>?",keep);
        raw.update("DELETE FROM delivery_notice WHERE bill_no<>?",keep);
        // An orphaned reference, then a dangling line number, must both fail closed.
        assertThatThrownBy(latest::migrate).hasStackTraceContaining("Reconcile sales source and stock reservations before V16");
        raw.update("UPDATE sales_out_line SET source_delivery_notice_no=NULL");
        assertThatThrownBy(latest::migrate).hasStackTraceContaining("Reconcile sales source and stock reservations before V16");
        raw.update("UPDATE sales_out_line SET source_delivery_line_no=NULL");
        upgrade(raw,latest);
        assertThat(num("SELECT count(*) FROM sales_out_line WHERE legacy_direct AND source_notice_line_id IS NULL")).isEqualTo(3);
        assertThatThrownBy(()->db.update("UPDATE sales_out_line SET legacy_direct=false")).isInstanceOf(DataAccessException.class);
        var detail=json.valueToTree(outs.detail(shipped.getFirst()));
        assertThat(detail.at("/lines/0/sourceOrderNo").asText()).isEqualTo(order);
        var row=db.queryForMap(reports.salesOrderTrackingReportQuerySpec().sourceSql());
        assertThat(row).containsEntry("counterReconciliation","MATCHED").containsEntry("consistencyStatus","CONSISTENT");
        assertThat(((Number)row.get("directOutQty")).intValue()).isEqualTo(4);
        assertThat(((Number)row.get("shippedQty")).intValue()).isEqualTo(4);
        stock(6,2,0);
        postReturn(refund(shipped.getFirst(),false), false);
        stock(7,2,0);
        assertThat(num("SELECT reship_qty FROM sales_order_line")).isZero();
        postReturn(refund(shipped.getFirst(),true), false);
        assertThat(num("SELECT reship_qty FROM sales_order_line")).isOne();
        stock(8,2,0);
        outs.reverse(shipped.get(1),1L);
        stock(9,2,0);
        conflict(()->outs.audit(shipped.get(1),2L));
        var red=no(outs.redReverse(shipped.get(2),new RedReverseRequest(null,DATE,null)));
        for (var no:List.of(shipped.get(2),red))
            assertThat(json.valueToTree(outs.detail(no)).at("/lines/0/customerPoNo").isNull()).isTrue();
        outs.audit(red,0L);
        stock(10,2,0);
        var replacement=notice(source(order,7,1));
        conflict(()->outs.reverse(red,1L));
        stock(10,9,0);
        lifecycle.closeBill(NOTICE,replacement,"释放另排");
        outs.reverse(red,1L);
        stock(9,2,0);
        assertThat(num("SELECT shipped_qty FROM sales_order_line")).isEqualTo(3);
        assertThatThrownBy(()->out(line(order,null,1,1,1,true,null))).isInstanceOf(ResponseStatusException.class);
        assertThat(num("SELECT count(*) FROM sales_out")).isEqualTo(4);
    }

    private void postReturn(String bill, boolean reverse) {
        var header = (java.util.Map<?, ?>) returns.detail(bill).get("document");
        var revision = new com.bld.erp.shared.application.DocumentRevision(
            java.util.UUID.fromString(header.get("id").toString()), header.get("version").toString());
        if (reverse) returns.reverse(bill, revision);
        else returns.audit(bill, revision);
    }
}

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
        var line=new SalesOrderLineRequest(null,"P",W,null,null,valueOf(qty),valueOf(price),ZERO,null,"PO",null,null);
        var bill=no(orders.saveDraft(new SalesOrderDraftRequest(null,customer,DATE,null,null,null,currency,
            List.of(line),null,valueOf(fx),null)));
        orders.audit(bill);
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
        assertThat(row.get("customerOrderNo")).isEqualTo("PO");
        assertThat(((Number)row.get("pickingQty")).intValue()).isEqualTo(picking);
        assertThat(((Number)row.get("packedQty")).intValue()).isEqualTo(packed);
        assertThat(((Number)row.get("availableQty")).intValue()).isEqualTo(onHand-picking-packed);
        assertThat(num("SELECT qty_reserved FROM inv_stock_balance b JOIN md_product p ON b.product_id=p.id WHERE p.code='P'"))
            .isEqualTo(picking+packed);
        assertThat(((Number)row.get("backlogQty")).intValue()).isEqualTo(num(
            "SELECT qty+reship_qty-shipped_qty-closed_short_qty FROM sales_order_line")-picking-packed);
    }

    @Test
    void shortageReplayCloseAndDefaultReturn() {
        db.update("UPDATE inv_stock_balance SET qty_available=100,qty_on_hand=100");
        var o=order(100);
        var n=draft(source(o,100,1));
        conflict(()->orders.reverse(o));
        notices.audit(n,0L);
        stock(100,100,0);
        conflict(()->lifecycle.setLineClosed(ORDER,o,1,true,"test"));
        conflict(()->lifecycle.closeBill(ORDER,o,"test"));
        var actor=UUID.fromString(session.currentUserId());
        when(session.accountRecipients(session.currentAccountSetId())).thenReturn(List.of(
            Map.of("id",actor,"display_name","销售","rights","sales.out.read")));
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
        returns.audit(refund(bill,false));
        stock(21,0,0);
        assertThatThrownBy(()->db.update("DELETE FROM inv_stock_txn WHERE source_bill_type='SALES_RETURN'"))
            .isInstanceOf(DataAccessException.class);
        var reship=refund(bill,true);
        conflict(()->returns.audit(reship));
        assertThat(num("SELECT reship_qty FROM sales_order_line")).isZero();
        lifecycle.setLineClosed(ORDER,o,1,false,"确认重开");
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
        returns.audit(ret);
        stock(1,0,0);
        returns.reverse(ret);
        stock(0,0,0);
        assertThat(str("SELECT close_mode FROM sales_order")).isEqualTo("AUTO");
        returns.audit(ret);
        notice(source(o,1,1));
        stock(1,1,0);
        conflict(()->returns.reverse(ret));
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
        lifecycle.setLineClosed(NOTICE,replacement,1,true,"退回");
        stock(10,0,0);
    }

    @Test
    void consolidationKeepsPricesAndRejectsWrongBucket() {
        var a=order(2);
        var b=order(3,2,"C","CNY",1);
        var n=notice(source(a,2,1),source(b,2,2));
        var m=notice(source(b,1,2));
        var other=str("SELECT code FROM md_warehouse WHERE code<>'CK-001' AND enabled LIMIT 1");
        for (var bad:List.of(new SalesOutLineRequest(null,"P",other,a,1,n,1,ONE,ONE,ZERO,null,null,null,null,true,null),
                new SalesOutLineRequest(null,"Q",W,a,1,n,1,ONE,ONE,ZERO,null,null,null,null,true,null))) {
            assertThatThrownBy(()->out(bad)).isInstanceOf(ResponseStatusException.class);
        }
        conflict(()->out(line(b,n,1,1,1,true,null)));
        assertThat(notices.selectableLines("C").toString()).contains("noticeLineId","sourceNoticeId","pickingQty");
        var bill=out(line(a,n,1,2,1,true,null),line(b,n,2,2,2,true,null),line(b,m,1,1,2,true,null));
        lifecycle.freezeBill(NOTICE,m,"复核");
        conflict(()->outs.audit(bill,0L));
        balance(10,5);
        lifecycle.unfreezeBill(NOTICE,m,"放行");
        outs.audit(bill,0L);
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
}

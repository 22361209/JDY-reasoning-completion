package com.jdy.erp;

import static java.math.BigDecimal.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.when;
import com.jdy.erp.finance.application.CashTransferAppService;
import com.jdy.erp.inventory.application.*;
import com.jdy.erp.masterdata.api.MasterDataController;
import com.jdy.erp.production.application.MaterialScrapAppService;
import com.jdy.erp.production.application.MaterialIssueAppService;
import com.jdy.erp.production.application.MaterialReturnAppService;
import com.jdy.erp.production.application.ProductionTaskAppService;
import com.jdy.erp.purchase.application.*;
import com.jdy.erp.reports.api.ReportQueryController;
import com.jdy.erp.sales.application.*;
import com.jdy.erp.shared.application.BillLifecycleService;
import com.jdy.erp.shared.application.PostingContext;
import com.jdy.erp.shared.application.PostingPipeline;
import com.jdy.erp.system.application.list.ListQueryRequest;
import com.jdy.erp.system.application.list.ListQueryService;
import com.jdy.erp.system.application.list.StubListSeedRowsProvider;
import com.jdy.erp.system.security.*;
import com.jdy.erp.system.tenant.*;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.*;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders;
import org.springframework.test.web.servlet.result.MockMvcResultMatchers;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.context.request.*;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.servlet.mvc.method.annotation.RequestMappingHandlerMapping;

class ErpTestRebuildTest extends RebuildFixture {
    @Test
    void versionRace() throws Exception {
        int v = num("select min(version) from inv_stock_balance");
        race(() -> stock.post(cmd(v, -1)));
        unchanged(() -> pipeline.post(PostingContext.inventory(cmd(v, -1))));
        unchanged(() -> stock.post(cmd(v+1, -11)));
        assertThat(facts()).isOne();
        assertThat(num("select version from inv_stock_balance where qty_on_hand=9")).isEqualTo(v+1);
        balance(9, 0);
    }

    @Test
    void staleDraftAndConcurrentAudit() throws Exception {
        var bill = saleDraft();
        var order = str("select bill_no from sales_order");
        var notice = str("select bill_no from delivery_notice");
        int initial = facts();
        long v = num("select version from sales_out");
        outs.saveDraft(draft(bill, v, "first", order, notice, null));
        var before = outs.detail(bill);
        unchanged(() -> outs.saveDraft(draft(bill, v, "second", order, notice, null)));
        assertThat(outs.detail(bill)).isEqualTo(before);
        assertThat(str("select remark from sales_out")).isEqualTo("first");
        assertThat(num("select version from sales_out")).isEqualTo((int)v+1);
        unchanged(() -> outs.saveDraft(draft(bill, null, "missing", order, notice, null)));
        assertThat(facts()).isEqualTo(initial);
        race(() -> outs.audit(bill));
        // Rejected transitions deliberately retain a separate failure audit record.
        conflict(() -> outs.audit(bill));
        assertThat(num("select count(*) from sys_operation_log where target_type='sales_out' and action_code='AUDIT' and not success")).isEqualTo(2);
        salesExecution(1, 9);
        assertThat(str("select status from sales_out")).isEqualTo("AUDITED");
        assertThat(num("select count(*) from sys_operation_log where target_type='sales_out' and action_code='AUDIT' and success")).isOne();
        assertThat(facts()).isEqualTo(initial+1);
        balance(9, 9);
    }

    @Test
    void repeatedSkuAndHistoricalPayable() {
        var line = new PurchaseInAppService.PurchaseInLineRequest(null, "P", W, null, null, ONE, ONE, ZERO, null);
        var bill = no(receipts.saveDraft(new PurchaseInAppService.PurchaseInDraftRequest(
            null, null, "S", DATE, null, null, "CNY", null, List.of(line, line))));
        assertThat(facts()).isZero();
        receipts.audit(bill);
        assertThat(facts()).isEqualTo(2);
        balance(12, 0);
        receipts.reverse(bill);
        balance(10, 0);
        receipts.audit(bill);
        noFinance();
        receipts.reverse(bill);
        balance(10, 0);
        conflict(() -> masters.reverseAudit("supplier", "S"));
    }

    @Test
    void purchase() {
        var line = new PurchaseOrderAppService.PurchaseOrderLineRequest(null, "P", W, TEN, ONE, ZERO, null, null, null, null, null, null, null, null, null);
        var order = no(purchases.saveDraft(new PurchaseOrderAppService.PurchaseOrderDraftRequest(null, "S", DATE, null, null, "CNY", null, List.of(line))));
        purchases.audit(order);
        var in = new PurchaseInAppService.PurchaseInLineRequest(null, "P", W, order, 1, TEN, ONE, ZERO, null);
        var bill = no(receipts.saveDraft(new PurchaseInAppService.PurchaseInDraftRequest(null, order, "S", DATE, null, null, "CNY", null, List.of(in))));
        assertThat(facts()).isZero();
        receipts.audit(bill);
        balance(20, 0);
        assertThat(num("select received_qty from purchase_order_line")).isEqualTo(10);
        receipts.reverse(bill);
        assertThat(num("select received_qty from purchase_order_line")).isZero();
        balance(10, 0);
        receipts.audit(bill);
        var red = no(receipts.redReverse(bill, new PurchaseInAppService.RedReverseRequest(null, DATE, null)));
        assertThat(facts()).isEqualTo(3);
        receipts.audit(red);
        assertThat(num("select received_qty from purchase_order_line")).isZero();
        balance(10, 0);
        receipts.reverse(red);
        balance(20, 0);
        assertThat(num("select received_qty from purchase_order_line")).isEqualTo(10);
    }

    @Test
    void salesOrderRejectsStaleWritesAcrossAuditAndReverse() {
        var bill = no(saveOrder(null, null, 1));
        assertThat(saveOrder(bill, LongNode.valueOf(0), 2)).containsEntry("version", 1L);
        var original = db.queryForMap("select * from sales_order_line");
        assertThat(orders.audit(bill)).containsEntry("version", 2L);
        for (var version : Arrays.asList(null, LongNode.valueOf(1), LongNode.valueOf(2), LongNode.valueOf(99))) {
            conflict(() -> saveOrder(bill, version, 3));
        }
        assertThat(str("select status || version || remark from sales_order")).isEqualTo("AUDITED2qty2");
        assertThat(db.queryForMap("select * from sales_order_line")).isEqualTo(original);
        assertThat(orders.reverse(bill)).containsEntry("version", 3L);
        for (JsonNode version : Arrays.<JsonNode>asList(null, NullNode.instance, LongNode.valueOf(1), LongNode.valueOf(2),
                LongNode.valueOf(-1), DoubleNode.valueOf(3.0), BooleanNode.TRUE, TextNode.valueOf("03"),
                TextNode.valueOf("9223372036854775808"), JsonNodeFactory.instance.arrayNode())) {
            conflict(() -> saveOrder(bill, version, 3));
        }
        assertThat(str("select status || version || remark from sales_order")).isEqualTo("DRAFT3qty2");
        assertThat(db.queryForMap("select * from sales_order_line")).isEqualTo(original);
        assertThat(saveOrder(bill, TextNode.valueOf("3"), 4)).containsEntry("status", "DRAFT").containsEntry("version", 4L);
        assertThat(num("select qty from sales_order_line")).isEqualTo(4);
    }

    @Test
    void salesOrderLifecycleChecksWindowVersionAndAllowsLegacyListCalls() {
        var bill = no(saveOrder(null, null, 3));
        assertThat(saveOrder(bill, LongNode.valueOf(0), 10)).containsEntry("version", 1L);
        var saved = db.queryForMap("select * from sales_order_line");
        conflict(() -> orders.audit(bill, LongNode.valueOf(0)));
        conflict(() -> orders.audit(bill, NullNode.instance));
        conflict(() -> orders.audit(bill, DoubleNode.valueOf(1.0)));
        assertThat(str("select status || version from sales_order")).isEqualTo("DRAFT1");
        assertThat(num("select qty from sales_order_line")).isEqualTo(10);
        assertThat(orders.audit(bill, TextNode.valueOf("1"))).containsEntry("status", "AUDITED").containsEntry("version", 2L);
        conflict(() -> orders.reverse(bill, LongNode.valueOf(1)));
        conflict(() -> orders.reverse(bill, TextNode.valueOf("02")));
        assertThat(str("select status || version from sales_order")).isEqualTo("AUDITED2");
        assertThat(orders.reverse(bill, LongNode.valueOf(2))).containsEntry("status", "DRAFT").containsEntry("version", 3L);
        assertThat(orders.audit(bill)).containsEntry("version", 4L);
        assertThat(orders.reverse(bill)).containsEntry("version", 5L);
        assertThat(db.queryForMap("select * from sales_order_line")).isEqualTo(saved);
    }

    @Test
    void versionedSalesAuditAndDraftSaveHaveOnlyOneWinner() throws Exception {
        var bill = no(saveOrder(null, null, 3));
        var results = race(() -> saveOrder(bill, LongNode.valueOf(0), 10),
            () -> orders.audit(bill, LongNode.valueOf(0)));
        assertThat(results).containsExactlyInAnyOrder(200, 409);
        boolean saved = results.getFirst() == 200;
        assertThat(str("select status || version from sales_order")).isEqualTo(saved ? "DRAFT1" : "AUDITED1");
        assertThat(num("select qty from sales_order_line")).isEqualTo(saved ? 10 : 3);
    }

    @Test
    void salesOrderSaveAndAuditSerializeHeaderAndLines() throws Exception {
        var bill = no(saveOrder(null, null, 1));
        var results = race(() -> saveOrder(bill, LongNode.valueOf(0), 2), () -> orders.audit(bill));
        assertThat(results.getLast()).isEqualTo(200);
        assertThat(results.getFirst()).isIn(200, 409);
        int finalQty = results.getFirst() == 200 ? 2 : 1;
        assertThat(str("select status || version || remark from sales_order")).isEqualTo("AUDITED" + finalQty + "qty" + finalQty);
        assertThat(num("select qty from sales_order_line")).isEqualTo(finalQty);
    }

    @Test
    void sales() {
        var bill = sale();
        salesExecution(1, 9);
        outs.reverse(bill);
        salesExecution(0, 9);
        balance(10, 10);
        outs.audit(bill);
        var red = no(outs.redReverse(bill, new SalesOutAppService.RedReverseRequest(null, DATE, null)));
        outs.audit(red);
        salesExecution(0, 10);
        balance(10, 10);
        outs.reverse(red);
        salesExecution(1, 10);
        balance(9, 9);
    }

    @Test
    void purchaseQuotaAndShortage() {
        var line = new PurchaseInAppService.PurchaseInLineRequest(null, "P", W, null, null, TEN, ONE, ZERO, null);
        var bill = no(receipts.saveDraft(new PurchaseInAppService.PurchaseInDraftRequest(null, null, "S", DATE, null, null, "CNY", null, List.of(line))));
        receipts.audit(bill);
        var one = refund(bill);
        var two = refund(bill);
        refunds.audit(one);
        unchanged(() -> refunds.audit(two));
        refunds.reverse(one);
        stock.post(cmd(num("select version from inv_stock_balance where qty_on_hand=20"), -12));
        unchanged(() -> refunds.audit(two));
        balance(8, 0);
    }

    @Test
    void zeroReceivablesReturn() {
        var bill = sale();
        int initial = facts();
        var ret = salesReturn(bill);
        assertThat(facts()).isEqualTo(initial);
        returns.audit(ret);
        balance(10, 9);
        unchanged(() -> salesReturn(bill));
        returns.reverse(ret);
        balance(9, 9);
        noFinance();
    }

    @Test
    void historicalChainAndForeignId() {
        var bill = sale();
        var ret = salesReturn(bill);
        var product = str("select id from md_product where code='P'");
        var order = str("select bill_no from sales_order");
        var notice = str("select bill_no from delivery_notice");
        noFinance();
        tenant();
        var clean = saleDraft();
        assertThat(clean).isEqualTo(bill);
        var before = snapshot();
        long v = num("select version from sales_out");
        assertThatThrownBy(() -> outs.saveDraft(draft(clean, v, "foreign", order, notice, product)))
            .isInstanceOf(ResponseStatusException.class);
        assertThat(snapshot()).isEqualTo(before);
        outs.audit(clean);
        balance(9, 9);
        outs.reverse(clean);
        balance(10, 10);
    }
}

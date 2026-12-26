package com.bld.erp.sales.lean3doc;

import java.math.BigDecimal;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;

import com.bld.erp.sales.lean3doc.ConsolidationPolicy.Source;
import com.bld.erp.sales.lean3doc.ShortShipAndReturnPolicy.OrderBalance;

import static com.bld.erp.sales.lean3doc.AllocationStageCalculator.*;
import static com.bld.erp.sales.lean3doc.AllocationStageCalculator.DispatchMode.*;
import static java.math.BigDecimal.ZERO;
import static org.junit.jupiter.api.Assertions.*;

class AllocationStageCalculatorTest {
    private final Bucket bucket = new Bucket(UUID.randomUUID(), UUID.randomUUID());
    private final Source source = new Source(UUID.randomUUID(), UUID.randomUUID());
    private final Line line = new Line(UUID.randomUUID(), source, bucket);
    private final Stock initial = new Stock(bucket, new BigDecimal("2.3001"), Map.of());
    private final OrderBalance order = new OrderBalance(source, BigDecimal.TEN, ZERO, ZERO, ZERO, ZERO, ZERO);
    private final Approval notice = approveNotice(initial, line, order, new BigDecimal("2.3"));

    static void check(Stock stock, String onHand, String picking, String packed, String available) {
        assertEquals(0, new BigDecimal(onHand).compareTo(stock.onHand()));
        assertEquals(0, new BigDecimal(picking).compareTo(stock.picking()));
        assertEquals(0, new BigDecimal(packed).compareTo(stock.packed()));
        assertEquals(0, new BigDecimal(available).compareTo(stock.available()));
        assertEquals(0, stock.onHand().compareTo(stock.picking().add(stock.packed()).add(stock.available())));
    }

    @Test void repeatedPackingOnlyMovesPickingAndOptionallyRequestsTransport() {
        check(notice.stock(), "2.3001", "2.3", "0", "0.0001");
        var first = pack(notice.stock(), line, new PackingReport(new BigDecimal("2.2999"), 3, null, null));
        assertTrue(first.reminder().isEmpty());
        check(first.stock(), "2.3001", "0.0001", "2.2999", "0.0001");
        var recipient = UUID.randomUUID();
        var rest = new BigDecimal("0.0001");
        var last = pack(first.stock(), line, new PackingReport(rest, 1, "  B-02 ", recipient));
        assertEquals(new BookingReminder(line, recipient, rest, 1, "B-02"), last.reminder().orElseThrow());
        check(last.stock(), "2.3001", "0", "2.3", "0.0001");
        assertThrows(IllegalArgumentException.class, () -> pack(last.stock(), line, last.report()));
        var shipment = approveShipment(last.stock(), line, notice.order(), new BigDecimal("2.3000"), PACKED_ONLY, null);
        check(shipment.stock(), "0.0001", "0", "0", "0.0001");
        assertTrue(shipment.noticeLineClosed());
        assertEquals(PACKED_ONLY, shipment.mode());
    }

    @Test void urgentBypassConsumesPackedFirstAndRecordsOnlyActualDirectQuantity() {
        var partly = pack(notice.stock(), line, new PackingReport(BigDecimal.ONE, 1, "", null));
        var qty = new BigDecimal("2.3");
        assertThrows(IllegalArgumentException.class, () ->
                approveShipment(partly.stock(), line, notice.order(), qty, PACKED_ONLY, null));
        var out = approveShipment(partly.stock(), line, notice.order(), qty, URGENT_DIRECT_SHIP, null);
        assertEquals(URGENT_DIRECT_SHIP, out.mode());
        assertEquals(BigDecimal.ONE, out.fromPacked());
        assertEquals(new BigDecimal("1.3"), out.fromPicking());
        check(out.stock(), "0.0001", "0", "0", "0.0001");
        var allDirect = approveShipment(notice.stock(), line, notice.order(), qty, URGENT_DIRECT_SHIP, null);
        assertEquals(qty, allDirect.fromPicking());
        assertEquals(qty, allDirect.order().shipped());
    }

    @Test void refusesForeignKeysAndBorrowingAnotherLinesStock() {
        var other = new Line(UUID.randomUUID(), source, bucket);
        var two = approveNotice(notice.stock(), other, notice.order(), new BigDecimal("0.0001"));
        for (var bad : java.util.List.of(
                new Line(line.noticeLineId(), source, new Bucket(bucket.productId(), UUID.randomUUID())),
                new Line(line.noticeLineId(), source, new Bucket(UUID.randomUUID(), bucket.warehouseId())),
                new Line(line.noticeLineId(), new Source(UUID.randomUUID(), source.sourceOrderLineId()), bucket),
                new Line(UUID.randomUUID(), source, bucket), other)) {
            assertThrows(IllegalArgumentException.class, () -> pack(two.stock(), bad, new PackingReport(BigDecimal.ONE, 1, "", null)));
            assertThrows(IllegalArgumentException.class, () ->
                    approveShipment(two.stock(), bad, two.order(), BigDecimal.ONE, URGENT_DIRECT_SHIP, null));
        }
        check(two.stock(), "2.3001", "2.3001", "0", "0");
    }

    @Test void refusesNegativeStagesOverflowDuplicateApprovalAndBadReports() {
        assertThrows(IllegalArgumentException.class, () -> new Allocation(source, BigDecimal.ONE, BigDecimal.ONE.negate()));
        assertThrows(IllegalArgumentException.class, () -> new Allocation(source, BigDecimal.ONE.negate(), BigDecimal.ONE));
        assertThrows(IllegalArgumentException.class, () -> approveNotice(initial, line, order, BigDecimal.TEN));
        assertThrows(IllegalArgumentException.class, () -> approveNotice(notice.stock(), line, notice.order(), new BigDecimal("0.0001")));
        assertThrows(IllegalArgumentException.class, () -> new PackingReport(ZERO, 1, "", null));
        assertThrows(IllegalArgumentException.class, () -> new PackingReport(BigDecimal.ONE, 0, "", null));
        assertThrows(IllegalArgumentException.class, () ->
                approveShipment(notice.stock(), line, notice.order(), ZERO, URGENT_DIRECT_SHIP, null));
    }
}

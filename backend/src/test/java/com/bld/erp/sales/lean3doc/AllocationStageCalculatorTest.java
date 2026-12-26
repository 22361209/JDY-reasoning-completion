package com.bld.erp.sales.lean3doc;

import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;

import com.bld.erp.sales.lean3doc.ShortShipAndReturnPolicy.OrderBalance;

import static com.bld.erp.sales.lean3doc.AllocationStageCalculator.*;
import static com.bld.erp.sales.lean3doc.AllocationStageCalculator.DispatchMode.*;
import static com.bld.erp.sales.lean3doc.ConsolidationPolicy.*;
import static java.math.BigDecimal.ZERO;
import static org.junit.jupiter.api.Assertions.*;

class AllocationStageCalculatorTest {
    private final Bucket bucket = new Bucket(UUID.randomUUID(), UUID.randomUUID());
    private final Source source = new Source(UUID.randomUUID(), UUID.randomUUID(), bucket.productId());
    private final OrderLine locked = new OrderLine(source, UUID.randomUUID(), "CNY", BigDecimal.TEN,
            new LockedPrice(BigDecimal.ONE, ZERO, false));
    private final Stock initial = new Stock(bucket, new BigDecimal("2.3001"), Map.of());
    private final OrderBalance order = new OrderBalance(locked.source(), BigDecimal.TEN, ZERO, ZERO, ZERO, ZERO, ZERO, false);
    private final NoticeLine selected = select(new BigDecimal("2.3"));
    private final Approval notice = approveNotice(initial, UUID.randomUUID(), selected, bucket, order);
    private final Line line = notice.line();

    private NoticeLine select(BigDecimal quantity) {
        return consolidate(List.of(locked), List.of(new Selection(source, quantity))).lines().getFirst();
    }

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
        var two = approveNotice(notice.stock(), UUID.randomUUID(), select(new BigDecimal("0.0001")), bucket, notice.order());
        for (var bad : List.of(
                new Line(line.noticeLineId(), source, new Bucket(bucket.productId(), UUID.randomUUID())),
                new Line(line.noticeLineId(), new Source(UUID.randomUUID(), source.sourceOrderLineId(), source.productId()), bucket),
                new Line(UUID.randomUUID(), source, bucket), two.line())) {
            assertThrows(IllegalArgumentException.class, () -> pack(two.stock(), bad, new PackingReport(BigDecimal.ONE, 1, "", null)));
            assertThrows(IllegalArgumentException.class, () ->
                    approveShipment(two.stock(), bad, two.order(), BigDecimal.ONE, URGENT_DIRECT_SHIP, null));
        }
        check(two.stock(), "2.3001", "2.3001", "0", "0");
    }

    @Test void productBNoticeAndStockCannotReserveOrConsumeForProductAOrder() {
        var bucketB = new Bucket(UUID.randomUUID(), bucket.warehouseId());
        var stockB = new Stock(bucketB, initial.onHand(), Map.of());
        var sourceB = new Source(source.sourceOrderId(), source.sourceOrderLineId(), bucketB.productId());
        var noticeB = new NoticeLine(sourceB, sourceB.productId(), selected.quantity(), locked.price());
        var id = line.noticeLineId();

        assertThrows(IllegalArgumentException.class, () -> approveNotice(stockB, id, noticeB, bucketB, order));
        assertThrows(IllegalArgumentException.class, () -> approveNotice(stockB, id, selected, bucketB, order));
        assertThrows(IllegalArgumentException.class, () -> approveNotice(stockB, id, selected, bucket, order));
        assertThrows(IllegalArgumentException.class, () -> new Stock(bucketB, initial.onHand(), notice.stock().allocations()));

        var lineB = new Line(id, sourceB, bucketB);
        var report = new PackingReport(selected.quantity(), 1, "", null);
        assertThrows(IllegalArgumentException.class, () -> pack(notice.stock(), lineB, report));
        var reservedB = new Stock(bucketB, initial.onHand(), Map.of(id, new Allocation(sourceB, selected.quantity(), ZERO)));
        assertThrows(IllegalArgumentException.class, () -> approveShipment(reservedB, lineB, notice.order(),
                selected.quantity(), URGENT_DIRECT_SHIP, null));
        var packedB = pack(reservedB, lineB, report).stock();
        assertThrows(IllegalArgumentException.class, () -> approveShipment(packedB, lineB, notice.order(),
                selected.quantity(), PACKED_ONLY, null));
        check(notice.stock(), "2.3001", "2.3", "0", "0.0001");
        check(packedB, "2.3001", "0", "2.3", "0.0001");
    }

    @Test void refusesNegativeStagesOverflowDuplicateApprovalAndBadReports() {
        assertThrows(IllegalArgumentException.class, () -> new Allocation(source, BigDecimal.ONE, BigDecimal.ONE.negate()));
        assertThrows(IllegalArgumentException.class, () -> new Allocation(source, BigDecimal.ONE.negate(), BigDecimal.ONE));
        assertThrows(IllegalArgumentException.class, () -> approveNotice(initial, line.noticeLineId(), select(BigDecimal.TEN), bucket, order));
        assertThrows(IllegalArgumentException.class, () ->
                approveNotice(notice.stock(), line.noticeLineId(), select(new BigDecimal("0.0001")), bucket, notice.order()));
        assertThrows(IllegalArgumentException.class, () -> new PackingReport(ZERO, 1, "", null));
        assertThrows(IllegalArgumentException.class, () -> new PackingReport(BigDecimal.ONE, 0, "", null));
        assertThrows(IllegalArgumentException.class, () ->
                approveShipment(notice.stock(), line, notice.order(), ZERO, URGENT_DIRECT_SHIP, null));
    }
}

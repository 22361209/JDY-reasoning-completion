package com.bld.erp.sales.lean3doc;

import java.math.BigDecimal;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;

import com.bld.erp.sales.lean3doc.ConsolidationPolicy.LockedPrice;
import com.bld.erp.sales.lean3doc.ConsolidationPolicy.NoticeLine;
import com.bld.erp.sales.lean3doc.ConsolidationPolicy.Source;
import com.bld.erp.sales.lean3doc.ShortShipAndReturnPolicy.OrderBalance;

import static com.bld.erp.sales.lean3doc.AllocationStageCalculator.*;
import static com.bld.erp.sales.lean3doc.AllocationStageCalculator.DispatchMode.PACKED_ONLY;
import static com.bld.erp.sales.lean3doc.AllocationStageCalculatorTest.check;
import static com.bld.erp.sales.lean3doc.ShortShipAndReturnPolicy.Fork.*;
import static java.math.BigDecimal.*;
import static org.junit.jupiter.api.Assertions.*;

class ShortShipAndReturnPolicyTest {
    private final Source source = new Source(UUID.randomUUID(), UUID.randomUUID(), UUID.randomUUID());
    private final Bucket bucket = new Bucket(source.productId(), UUID.randomUUID());
    private final BigDecimal hundred = valueOf(100);
    private final Approval notice = approveNotice(new Stock(bucket, hundred, Map.of()), UUID.randomUUID(),
            new NoticeLine(source, source.productId(), hundred, new LockedPrice(ONE, ZERO, false)), bucket,
            new OrderBalance(source, hundred, ZERO, ZERO, ZERO, ZERO, ZERO, false));
    private final Line line = notice.line();

    private Stock packed(long qty) {
        return pack(notice.stock(), line, new PackingReport(valueOf(qty), 5, "", null)).stock();
    }

    @Test void partialShipmentRequiresExplicitForkAndFullShipmentRefusesStaleDecision() {
        assertThrows(IllegalArgumentException.class, () ->
                approveShipment(packed(100), line, notice.order(), valueOf(80), PACKED_ONLY, null));
        assertThrows(IllegalArgumentException.class, () ->
                approveShipment(packed(100), line, notice.order(), hundred, PACKED_ONLY, SHORT_RELEASE_TO_ORDER));
        assertThrows(IllegalArgumentException.class, () ->
                approveShipment(packed(90), line, notice.order(), valueOf(80), PACKED_ONLY, EXPORT_HOLD_CONTAINER));
    }

    @Test void shortageClosesOnlyThisNoticeAndReleasesBothStagesBackToOrder() {
        var out = approveShipment(packed(90), line, notice.order(), valueOf(80), PACKED_ONLY, SHORT_RELEASE_TO_ORDER);
        check(out.stock(), "20", "0", "0", "20");
        assertTrue(out.noticeLineClosed());
        assertEquals(valueOf(20), out.released());
        assertEquals(valueOf(20), out.order().backlog());
        assertEquals(ZERO, out.order().reserved());
        assertThrows(IllegalArgumentException.class, () ->
                approveShipment(out.stock(), line, out.order(), ONE, PACKED_ONLY, null));
        assertThrows(IllegalArgumentException.class, () -> out.order().reserve(valueOf(21)));
        var closed = out.order().closeRemainder();
        assertEquals(valueOf(20), closed.closed());
        assertEquals(ZERO, closed.backlog());
        assertEquals(valueOf(80), closed.shipped());
        assertThrows(IllegalArgumentException.class, () -> closed.reserve(ONE));
        assertThrows(IllegalArgumentException.class, closed::closeRemainder);
    }

    @Test void closedOrderAcceptsPureReturnsButCannotReopenByReplacementOrReservation() {
        var out = approveShipment(packed(80), line, notice.order(), valueOf(80), PACKED_ONLY, SHORT_RELEASE_TO_ORDER);
        assertFalse(out.order().lineClosed());
        var closed = out.order().closeRemainder();
        assertTrue(closed.lineClosed());
        assertThrows(IllegalArgumentException.class, () -> closed.acceptReturn(TEN, true));
        var returned = closed.acceptReturn(TEN, false).acceptReturn(ONE);
        assertTrue(returned.lineClosed());
        assertEquals(valueOf(11), returned.returned());
        assertEquals(valueOf(20), returned.closed());
        assertEquals(valueOf(80), returned.shipped());
        assertEquals(ZERO, returned.replenished());
        assertEquals(ZERO, returned.backlog());
        assertThrows(IllegalArgumentException.class, () -> returned.reserve(ONE));
        assertThrows(IllegalArgumentException.class, () -> returned.acceptReturn(ONE, true));
        assertThrows(IllegalArgumentException.class, () -> returned.acceptReturn(valueOf(70), false));
    }

    @Test void rejectsRestoredBalancesThatLoseClosureOrCarryOpenDemandAfterClosure() {
        assertThrows(IllegalArgumentException.class, () ->
                new OrderBalance(source, hundred, valueOf(80), ZERO, valueOf(20), ZERO, ZERO, false));
        assertThrows(IllegalArgumentException.class, () ->
                new OrderBalance(source, hundred, valueOf(80), ZERO, TEN, ZERO, ZERO, true));
        assertThrows(IllegalArgumentException.class, () ->
                new OrderBalance(source, hundred, valueOf(80), TEN, TEN, ZERO, ZERO, true));
    }

    @Test void nextContainerUsesSameReservationAndBlocksOrderClosure() {
        var out = approveShipment(packed(100), line, notice.order(), valueOf(80), PACKED_ONLY, EXPORT_HOLD_CONTAINER);
        assertFalse(out.noticeLineClosed());
        assertEquals(ZERO, out.released());
        check(out.stock(), "20", "0", "20", "0");
        assertEquals(valueOf(20), out.order().reserved());
        assertEquals(ZERO, out.order().backlog());
        assertThrows(IllegalArgumentException.class, out.order()::closeRemainder);
        var last = approveShipment(out.stock(), line, out.order(), valueOf(20), PACKED_ONLY, null);
        assertTrue(last.noticeLineClosed());
        check(last.stock(), "0", "0", "0", "0");
        assertEquals(hundred, last.order().shipped());
    }

    @Test void returnsAreCappedAndOnlyExplicitReplacementsIncreaseBacklog() {
        var shipped = approveShipment(packed(100), line, notice.order(), hundred, PACKED_ONLY, null).order();
        assertFalse(shipped.lineClosed());
        var normal = shipped.acceptReturn(TEN);
        assertEquals(ZERO, normal.backlog());
        assertEquals(TEN, normal.returned());
        var replacement = normal.acceptReturn(valueOf(5), true);
        assertEquals(valueOf(5), replacement.backlog());
        assertEquals(valueOf(15), replacement.returned());
        assertEquals(hundred, replacement.shipped());
        assertThrows(IllegalArgumentException.class, () -> replacement.acceptReturn(valueOf(86), true));
        assertThrows(IllegalArgumentException.class, () -> replacement.acceptReturn(ZERO));
        assertThrows(IllegalArgumentException.class, () -> replacement.reserve(ONE).closeRemainder());
        assertEquals(ZERO, replacement.reserve(valueOf(5)).backlog());
    }
}

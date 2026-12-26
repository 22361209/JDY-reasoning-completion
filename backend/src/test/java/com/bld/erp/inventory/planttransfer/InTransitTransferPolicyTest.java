package com.bld.erp.inventory.planttransfer;

import java.math.BigDecimal;
import org.junit.jupiter.api.Test;

import static com.bld.erp.inventory.planttransfer.InTransitTransferPolicy.*;
import static com.bld.erp.inventory.planttransfer.InTransitTransferPolicy.State.*;
import static java.math.BigDecimal.ZERO;
import static org.junit.jupiter.api.Assertions.*;

class InTransitTransferPolicyTest {
    private static final BigDecimal QTY = new BigDecimal("500");
    private final Line line = new Line("L1", "副板", "冲压", "焊接", QTY);
    private final InTransitTransferPolicy pending = draft(line);
    private final InTransitTransferPolicy sent = pending.dispatch(QTY);

    @Test void reservationsCannotBeBorrowedEvenWhenOnHandSuffices() {
        var available = new BigDecimal("600").subtract(new BigDecimal("100.0001"));
        assertThrows(IllegalArgumentException.class, () -> pending.dispatch(available));
        assertThrows(IllegalArgumentException.class, () -> new Line("L1", "副板", "冲压", "冲压", QTY));
        assertThrows(IllegalStateException.class, () -> pending.receive(QTY));
        assertThrows(IllegalStateException.class, () -> sent.dispatch(QTY));
    }

    @Test void fullReceiptMovesStockExactlyOnce() {
        assertEquals(DISPATCHED_IN_TRANSIT, sent.state());
        assertEquals(QTY.negate(), sent.sourceDelta());
        assertEquals(QTY, sent.inTransitQty());
        assertEquals(ZERO, sent.receivedQty());
        conserved(sent);
        var done = sent.receive(new BigDecimal("500.0000"));
        assertEquals(RECEIVED, done.state());
        assertEquals(0, QTY.compareTo(done.receivedQty()));
        assertTrue(done.shortageEvent().isEmpty());
        terminal(done);
    }

    @Test void differenceIsAddressedToSenderAndNeverCreditedToDestination() {
        var done = sent.receive(new BigDecimal("485"));
        assertEquals(RECEIVED_WITH_VARIANCE, done.state());
        assertEquals(new BigDecimal("485"), done.receivedQty());
        assertEquals(new ShortageEvent(line, "冲压", done.receivedQty(),
                new BigDecimal("15"), new BigDecimal("-15")), done.shortageEvent().orElseThrow());
        terminal(done);
    }

    @Test void exactAtStockColumnLimit() {
        var max = new BigDecimal("99999999999999.9999");
        var done = draft(new Line("L2", "衬套", "冲压", "焊接", max))
                .dispatch(max).receive(new BigDecimal("99999999999999.9998"));
        assertEquals(new BigDecimal("0.0001"), done.shortage());
        terminal(done);
    }

    @Test void cancelOnlyRestoresStockIfAlreadyDispatched() {
        for (var from : new InTransitTransferPolicy[]{pending, sent}) {
            var cancelled = from.cancel();
            assertEquals(CANCELLED, cancelled.state());
            assertEquals(from.inTransitQty(), cancelled.sourceDelta().subtract(from.sourceDelta()));
            terminal(cancelled);
        }
    }

    @Test void rejectInvalidQuantitiesWithoutRounding() {
        for (var text : new String[]{"-1", "0", "0.00001", "100000000000000"}) {
            var qty = new BigDecimal(text);
            assertThrows(IllegalArgumentException.class, () -> new Line("L", "件", "甲", "乙", qty));
            assertThrows(IllegalArgumentException.class, () -> sent.receive(qty));
        }
        assertThrows(IllegalArgumentException.class, () -> sent.receive(new BigDecimal("500.0001")));
    }

    @Test void directDispatchMustMatchThisCompletionAndTheFreeBalance() {
        var completion = new CompletionLine("副板", "冲压", QTY);
        assertEquals(QTY, pending.dispatchDirect(completion, QTY).inTransitQty());
        assertEquals(QTY, pending.dispatchDirect(new CompletionLine("副板", "冲压", QTY.add(QTY)), QTY).inTransitQty());
        assertThrows(IllegalArgumentException.class, () -> pending.dispatchDirect(completion, BigDecimal.ONE));
        for (var wrong : new CompletionLine[]{new CompletionLine("主板", "冲压", QTY),
                new CompletionLine("副板", "装配", QTY), new CompletionLine("副板", "冲压", new BigDecimal("499.9999"))}) {
            assertThrows(IllegalArgumentException.class, () -> pending.dispatchDirect(wrong, QTY));
        }
    }

    private void terminal(InTransitTransferPolicy done) {
        conserved(done);
        assertEquals(ZERO, done.inTransitQty());
        assertThrows(IllegalStateException.class, () -> done.receive(QTY));
        assertThrows(IllegalStateException.class, done::cancel);
        assertThrows(IllegalStateException.class, () -> done.dispatch(QTY));
    }

    private void conserved(InTransitTransferPolicy row) {
        assertEquals(0, ZERO.compareTo(row.sourceDelta().add(row.inTransitQty()).add(row.receivedQty()).add(row.shortage())));
    }
}

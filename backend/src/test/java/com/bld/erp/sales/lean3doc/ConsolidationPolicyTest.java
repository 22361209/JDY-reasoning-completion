package com.bld.erp.sales.lean3doc;

import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;

import static com.bld.erp.sales.lean3doc.ConsolidationPolicy.*;
import static org.junit.jupiter.api.Assertions.*;

class ConsolidationPolicyTest {
    private final UUID customer = UUID.randomUUID();
    private final UUID product = UUID.randomUUID();
    private final Source a = new Source(UUID.randomUUID(), UUID.randomUUID(), product);
    private final Source b = new Source(UUID.randomUUID(), UUID.randomUUID(), product);
    private final OrderLine first = new OrderLine(a, customer, "USD", new BigDecimal("1.25"),
            new LockedPrice(new BigDecimal("9.007001"), new BigDecimal("13"), true));
    private final OrderLine second = new OrderLine(b, customer, "USD", BigDecimal.ONE,
            new LockedPrice(new BigDecimal("8.20"), BigDecimal.ZERO, false));
    private final List<Selection> picks = List.of(new Selection(a, new BigDecimal("1.2500")), new Selection(b, BigDecimal.ONE));

    @Test void sameProductAcrossOrdersKeepsBothLockedPricesAtExactLimit() {
        var notice = consolidate(List.of(second, first), picks);
        assertEquals(customer, notice.customerId());
        assertEquals("USD", notice.currency());
        assertEquals(List.of(new NoticeLine(a, product, picks.getFirst().quantity(), first.price()),
                new NoticeLine(b, product, BigDecimal.ONE, second.price())), notice.lines());
        assertThrows(UnsupportedOperationException.class, () -> notice.lines().clear());
    }

    @Test void rejectsDifferentCustomerOrCurrencyEvenForSameProduct() {
        for (var other : List.of(new OrderLine(b, UUID.randomUUID(), "USD", BigDecimal.ONE, second.price()),
                new OrderLine(b, customer, "CNY", BigDecimal.ONE, second.price()))) {
            assertThrows(IllegalArgumentException.class, () -> consolidate(List.of(first, other), picks));
        }
    }

    @Test void requiresUniqueLockedSnapshotAndMatchingParentAndLine() {
        assertThrows(IllegalArgumentException.class, () -> consolidate(List.of(first), List.of()));
        assertThrows(IllegalArgumentException.class, () -> consolidate(List.of(first), picks));
        assertThrows(IllegalArgumentException.class, () -> consolidate(List.of(first, second, second), picks));
        var forged = new Selection(new Source(a.sourceOrderId(), b.sourceOrderLineId(), product), BigDecimal.ONE);
        assertThrows(IllegalArgumentException.class, () -> consolidate(List.of(first, second), List.of(forged)));
    }

    @Test void lockedOrderProductCannotBeReplacedBySelectionOrNotice() {
        var otherProduct = UUID.randomUUID();
        var forged = new Source(a.sourceOrderId(), a.sourceOrderLineId(), otherProduct);
        assertThrows(IllegalArgumentException.class, () ->
                consolidate(List.of(first), List.of(new Selection(forged, BigDecimal.ONE))));
        assertThrows(IllegalArgumentException.class, () -> new NoticeLine(a, otherProduct, BigDecimal.ONE, first.price()));

        var requested = new Source(a.sourceOrderId(), a.sourceOrderLineId(), product);
        var result = consolidate(List.of(first), List.of(new Selection(requested, BigDecimal.ONE))).lines().getFirst();
        assertSame(first.source(), result.source());
        assertEquals(first.productId(), result.productId());
    }

    @Test void rejectsOverageAcrossSplitSelectionsAndInvalidQuantities() {
        for (var text : List.of("0", "-1", "0.00001", "100000000000000")) {
            assertThrows(IllegalArgumentException.class, () -> new Selection(a, new BigDecimal(text)));
        }
        var split = List.of(picks.getFirst(), new Selection(a, new BigDecimal("0.0001")));
        assertThrows(IllegalArgumentException.class, () -> consolidate(List.of(first), split));
        assertThrows(IllegalArgumentException.class, () -> consolidate(List.of(first),
                List.of(new Selection(a, new BigDecimal("1.2501")))));
    }
}

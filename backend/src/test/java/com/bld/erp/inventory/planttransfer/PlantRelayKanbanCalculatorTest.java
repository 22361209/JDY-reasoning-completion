package com.bld.erp.inventory.planttransfer;

import java.math.BigDecimal;
import java.math.BigInteger;
import java.util.List;
import org.junit.jupiter.api.Test;

import static com.bld.erp.inventory.planttransfer.PlantRelayKanbanCalculator.*;
import static com.bld.erp.inventory.planttransfer.PlantRelayKanbanCalculator.Light.*;
import static java.math.BigInteger.*;
import static org.junit.jupiter.api.Assertions.*;

class PlantRelayKanbanCalculatorTest {
    private static final BigInteger TARGET = valueOf(500);

    private Component part(String id, String usage, String stock, String transit, String arrived) {
        return new Component(id, new BigDecimal(usage), new BigDecimal(stock), new BigDecimal(transit), new BigDecimal(arrived));
    }

    private Board welding(String transit, String arrived) {
        return calculate("T01", "K8999LA", TARGET, List.of(
                part("主板", "1", "0", "0", "500"), part("副板", "1", "0", transit, arrived),
                part("衬套", "2", "100", "0", "1200")));
    }

    @Test void lastMissingPlateTurnsRedToGreenAndNotifiesOnlyOnReceiptEdge() {
        var before = welding("0", "0");
        assertEquals(ZERO, before.readySets());
        assertEquals(List.of("副板"), before.bottlenecks());
        assertEquals(List.of(READY, SHORT, READY), before.rows().stream().map(Row::light).toList());
        assertEquals(new BigDecimal("500"), before.rows().get(1).gapQty());
        assertEquals(new BigDecimal("1000"), before.rows().get(2).requiredQty());

        var quantity = new BigDecimal("500");
        var sent = InTransitTransferPolicy.draft(new InTransitTransferPolicy.Line("L", "副板", "冲压", "焊接", quantity))
                .dispatch(quantity);
        var shipping = welding(sent.inTransitQty().toPlainString(), "0");
        assertEquals(IN_TRANSIT, shipping.rows().get(1).light());
        assertEquals(TARGET, shipping.projectedSets());
        assertEquals(ZERO, shipping.readySets());
        assertTrue(shipping.afterReceipt(before.readySets()).isEmpty());

        var received = sent.receive(quantity);
        var after = welding(received.inTransitQty().toPlainString(), received.receivedQty().toPlainString());
        assertEquals(READY, after.rows().get(1).light());
        assertEquals(TARGET, after.readySets());
        assertTrue(after.bottlenecks().isEmpty());
        var notice = after.afterReceipt(before.readySets()).orElseThrow();
        assertEquals("T01", notice.taskId());
        assertEquals("K8999LA 已齐套，可立即开焊 500 套", notice.message());
        assertTrue(after.afterReceipt(after.readySets()).isEmpty());
    }

    @Test void shortageCannotAnnounceFullBatchButFirstSetIsConfigurable() {
        var partial = welding("0", "485");
        assertEquals(valueOf(485), partial.readySets());
        assertEquals(new BigDecimal("15"), partial.rows().get(1).projectedGapQty());
        assertTrue(partial.afterReceipt(ZERO).isEmpty());
        assertTrue(partial.afterReceipt(ZERO, ONE).isPresent());
        assertTrue(partial.afterReceipt(ONE, ONE).isEmpty());
        assertThrows(IllegalArgumentException.class, () -> partial.afterReceipt(ZERO, ZERO));
        assertThrows(IllegalArgumentException.class, () -> partial.afterReceipt(ZERO, TARGET.add(ONE)));
    }

    @Test void fractionalUsageFloorsEachStageAndFindsTiesWithoutCountingSource() {
        var processed = new BigDecimal("0.5");
        assertEquals(TEN, supportedSets(TEN, BigDecimal.TEN, processed, true));
        assertEquals(valueOf(9), supportedSets(TEN, new BigDecimal("9.9999"), processed, false));
        var board = calculate("T", "P", TEN, List.of(
                part("甲", "0.25", "80", "0.5", "0.7499"),
                part("乙", "0.1", "50", "0.1", "0.20")));
        assertEquals(TWO, board.readySets());
        assertEquals(valueOf(3), board.projectedSets());
        assertEquals(List.of("甲", "乙"), board.bottlenecks());
        assertEquals(new BigDecimal("1.2501"), board.rows().getFirst().projectedGapQty());
        assertEquals(SHORT, board.rows().getFirst().light());
    }

    @Test void noEmptyOrDoubleCountedBomAndNoInvalidStock() {
        var a = part("甲", "1", "0", "0", "1");
        assertThrows(IllegalArgumentException.class, () -> calculate("T", "P", TEN, List.of()));
        assertThrows(IllegalArgumentException.class, () -> calculate("T", "P", TEN, List.of(a, a)));
        assertThrows(IllegalArgumentException.class, () -> calculate("T", "P", ZERO, List.of(a)));
        assertThrows(IllegalArgumentException.class, () -> part("乙", "0", "1", "0", "0"));
        assertThrows(IllegalArgumentException.class, () -> part("乙", "1", "1", "-1", "0"));
    }
}

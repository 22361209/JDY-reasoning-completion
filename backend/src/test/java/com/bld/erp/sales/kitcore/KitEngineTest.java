package com.bld.erp.sales.kitcore;

import com.bld.erp.sales.kitcore.KitDefinition.Part;
import com.bld.erp.sales.kitcore.KitDefinition.Source;
import java.math.BigDecimal;
import java.util.*;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import static com.bld.erp.sales.kitcore.KitEngine.*;
import static com.bld.erp.sales.kitcore.KitDefinition.Source.*;
import static org.junit.jupiter.api.Assertions.*;

class KitEngineTest {
    private static BigDecimal d(String s) { return new BigDecimal(s); }
    private static Part part(String id, Source source, String qty) {
        return new Part(id, id, "物料" + id, source, d(qty), "图" + id, "左前上", true, false);
    }
    private static Quote quote(String supplier, String price, boolean preferred) {
        return new Quote(supplier, d(price), preferred, 7, 1);
    }

    private final Part arm = part("arm", MADE, "2");
    private final Part boot = part("boot", PURCHASED, "1");
    private final Part tape = part("tape", PACKAGING, "0.10000001");
    private final Part box = part("box", CARTON, "1");
    private final KitDefinition kit = new KitDefinition("kit", List.of(arm, boot, tape, box));
    private final Map<String, BigDecimal> one = Map.of("arm", d("2"), "boot", d("1"), "tape", d("0.10000001"), "box", d("1"));
    private final Map<String, BigDecimal> two = Map.of("arm", d("4"), "boot", d("2"), "tape", d("0.20000002"), "box", d("2"));
    private final List<Quote> quotes = List.of(quote("A", "3", true), quote("B", "1", false), quote("C", "2", false));
    private final Map<String, List<Quote>> offers = Map.of("boot", quotes, "tape", quotes, "box", quotes);

    @Test void cloneIsIndependentAndKeepsCarton() {
        var parts = new ArrayList<Part>();
        for (int i = 0; i < 14; i++) parts.add(part("p" + i, MADE, "1"));
        parts.add(box);
        var template = new KitDefinition("14", parts);
        parts.clear();
        for (int count : List.of(10, 4)) {
            var removed = new HashSet<String>();
            for (int i = count; i < 14; i++) removed.add("p" + i);
            var copy = template.copyWithout("k" + count, removed);
            assertEquals(count + 1, copy.parts().size());
            assertEquals(BigDecimal.valueOf(count), copy.piecesPerKit());
            assertEquals(box, copy.parts().getLast());
            assertEquals(15, template.parts().size());
        }
        assertThrows(UnsupportedOperationException.class, () -> template.parts().clear());
        assertThrows(IllegalArgumentException.class, () -> kit.copyWithout("other", Set.of("box")));
        assertThrows(IllegalArgumentException.class, () -> kit.copyWithout("other", Set.of("unknown")));
        assertThrows(IllegalArgumentException.class, () -> kit.copyWithout("kit", Set.of()));
    }

    @Test void mixedOrderCountsProductsOnly() {
        var large = new KitDefinition("14", List.of(part("a", MADE, "10"), part("b", PURCHASED, "4"), tape, box));
        var small = large.copyWithout("10", Set.of("b"));
        var lines = List.of(new OrderLine(large, 30), new OrderLine(small, 20));
        assertEquals(new Totals(50, d("620"), d("0")), summarize(lines, d("0")));
        assertEquals(new Totals(50, d("623"), d("3")), summarize(lines, d("3")));
        assertThrows(IllegalArgumentException.class, () -> summarize(lines, d("-1")));
        assertThrows(IllegalArgumentException.class, () -> new OrderLine(large, 0));
    }

    @Test void rejectsCyclesInactiveDuplicatesAndInvalidContents() {
        assertThrows(IllegalArgumentException.class, () -> new KitDefinition("arm", kit.parts()));
        assertThrows(IllegalArgumentException.class, () -> new Part("x","x","x", MADE, d("1"), null,"右",true,true));
        assertThrows(IllegalArgumentException.class, () -> new Part("x","x","x", MADE, d("1"), null,"右",false,false));
        assertThrows(IllegalArgumentException.class, () -> new KitDefinition("k", List.of(arm, arm, box)));
        assertThrows(IllegalArgumentException.class, () -> new KitDefinition("k", List.of(tape, box)));
        assertThrows(IllegalArgumentException.class, () -> new KitDefinition("k", List.of(arm, box, part("b", CARTON, "1"))));
        assertThrows(IllegalArgumentException.class, () -> part("b", CARTON, "2"));
        var rows = new ArrayList<>(IntStream.range(0, 63).mapToObj(i -> part("p"+i, MADE,"1")).toList());
        rows.add(box);
        assertEquals(64, new KitDefinition("k", rows).parts().size());
        rows.add(arm);
        assertThrows(IllegalArgumentException.class, () -> new KitDefinition("k", rows));
    }

    @ParameterizedTest @ValueSource(strings = {"-1", "0", "0.000000001", "1E+12", "1E+2147483647"})
    void invalidRatio(String qty) {
        assertThrows(IllegalArgumentException.class, () -> part("x", MADE, qty));
    }

    @Test void exactCostUsesLatestPreferredNotCheapestAndExplicitPackagingCost() {
        var revisions = List.of(new Quote("A", d("1.25"), true, 5, 2), quote("A","9",true), quote("B","1",false));
        var result = cost(kit, Map.of("arm",d("1.000001"),"tape",d("0.000001"),"box",d("2")),
                Map.of("boot", revisions, "box", quotes));
        assertEquals(d("5.25000210000001"), result.total().orElseThrow());
        assertTrue(result.missing().isEmpty());
        assertEquals(5, latest(revisions).getFirst().leadDays());
    }

    @Test void missingIsNotZero() {
        var result = cost(kit, Map.of("arm", d("0")), Map.of("boot", List.of(quote("B","1",false)), "box",quotes));
        assertEquals(List.of(boot, tape), result.missing());
        assertEquals(d("3"), result.pricedSubtotal());
        assertTrue(result.total().isEmpty());
    }

    @Test void newSupplierNeedsAQuoteBeforeProcurement() {
        var fresh = new Quote("new", null, true, null, 0);
        var current = Map.of("boot", List.of(fresh, quote("B", "1", false)));
        assertTrue(cost(kit, Map.of(), current).missing().contains(boot));
        var result = split(kit, 1, Map.of(), current, Map.of());
        assertEquals(fresh, result.pending().getFirst().selected().orElseThrow());
        assertTrue(result.bySupplier().isEmpty());
        assertTrue(split(kit, 1, Map.of(), current, Map.of("boot", "B")).bySupplier().containsKey("B"));
    }

    @Test void rejectsAmbiguousOrExcessOffers() {
        assertThrows(IllegalArgumentException.class, () -> latest(List.of(quotes.getFirst(), quote("B","1",true))));
        assertThrows(IllegalArgumentException.class, () -> latest(List.of(quotes.getFirst(), quote("A","1",true))));
        var four = new ArrayList<>(quotes);
        four.add(quote("D","1",false));
        assertThrows(IllegalArgumentException.class, () -> latest(four));
        assertThrows(IllegalArgumentException.class, () -> quote("D","-1",false));
        assertThrows(IllegalArgumentException.class, () -> new Quote("A", d("1"), true, -1, 1));
    }

    @Test void splitUsesAllTiedMinimaAndNetGaps() {
        var stock = Map.of("arm",d("3"),"boot",d("1"),"tape",d("0.30000002"),"box", d("8"));
        var result = split(kit, 3, stock, offers, Map.of());
        assertEquals(1, result.ready());
        assertEquals(List.of(arm,boot), result.bottlenecks());
        assertEquals(List.of(new Gap(arm,d("3"),d("3"))), result.production());
        var lines = result.bySupplier().get("A");
        assertEquals(2, lines.size());
        assertEquals(d("2"), lines.getFirst().gap().shortage());
        assertEquals(d("0.00000001"), lines.getLast().gap().shortage());
        assertEquals(quotes, lines.getFirst().candidates());
        var switched = split(kit, 3, stock, offers, Map.of("boot","C"));
        assertEquals(tape, switched.bySupplier().get("A").getFirst().gap().part());
        assertEquals(boot, switched.bySupplier().get("C").getFirst().gap().part());
        assertEquals("A", lines.getFirst().selected().orElseThrow().supplier());
        assertThrows(IllegalArgumentException.class, () -> split(kit, 3, stock, offers, Map.of("boot","unknown")));
        assertThrows(IllegalArgumentException.class, () -> split(kit, 3, stock, offers, Map.of("box","A")));
    }

    @Test void missingStockAndNoDefaultStayVisible() {
        var result = split(kit, 1, Map.of(), Map.of("boot", List.of(quote("B","1",false))), Map.of());
        assertEquals(0, result.ready());
        assertEquals(kit.parts(), result.bottlenecks());
        assertEquals(3, result.pending().size());
        assertTrue(result.pending().getFirst().selected().isEmpty());
        assertTrue(result.bySupplier().isEmpty());
        var full = split(kit, 1, two, offers, Map.of());
        assertEquals(1, full.ready());
        assertTrue(full.bottlenecks().isEmpty() && full.production().isEmpty() && full.bySupplier().isEmpty());
        assertThrows(IllegalArgumentException.class, () -> split(kit, 1, Map.of("arm", d("-1")), offers, Map.of()));
    }

    @ParameterizedTest @ValueSource(ints = {-1, 0, 1000001})
    void invalidBoxCount(int count) {
        assertThrows(IllegalArgumentException.class, () -> picks(kit, count));
    }

    @Test void checksEveryCartonBeforeReturningAnyDeductions() {
        var rows = picks(kit, 2);
        assertEquals("图arm", rows.getFirst().part().photoRef());
        assertEquals("左前上", rows.getFirst().part().position());
        assertEquals(two, deductions(kit,2,List.of(one,one),two));
        assertThrows(IllegalArgumentException.class, () -> deductions(kit,2,List.of(one),two));
        assertThrows(IllegalArgumentException.class, () -> deductions(kit,1,List.of(one,one),two));
        for (String key : one.keySet()) {
            var partial = new HashMap<>(one);
            partial.remove(key);
            assertThrows(IllegalArgumentException.class, () -> deductions(kit,2,List.of(one,partial),two));
            assertThrows(IllegalArgumentException.class, () -> deductions(kit,1,List.of(one),partial));
            partial.put(key, d("0"));
            assertThrows(IllegalArgumentException.class, () -> deductions(kit,2,List.of(partial,two),two));
        }
    }
}

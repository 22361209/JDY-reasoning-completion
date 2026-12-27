package com.bld.erp.sales.kitcore;

import com.bld.erp.sales.kitcore.KitDefinition.Part;
import com.bld.erp.sales.kitcore.KitDefinition.Source;
import java.math.BigDecimal;
import java.util.*;

import static com.bld.erp.sales.kitcore.KitDefinition.*;

/** Pure projections for a single kit and warehouse. No reservation, document or posting side effects. */
public final class KitEngine {
    private KitEngine() {}

    public record OrderLine(KitDefinition kit, int boxes) {
        public OrderLine {
            Objects.requireNonNull(kit);
            checkBoxes(boxes);
        }
    }
    public record Totals(long totalKits, BigDecimal totalProductPieces, BigDecimal standalonePieces) {}

    public static Totals summarize(List<OrderLine> lines, BigDecimal standalonePieces) {
        requireDecimal(standalonePieces);
        long kits = 0;
        var pieces = standalonePieces;
        for (var line : lines) {
            kits += line.boxes;
            pieces = pieces.add(line.kit.piecesPerKit().multiply(BigDecimal.valueOf(line.boxes)));
        }
        return new Totals(kits, pieces, standalonePieces);
    }

    /** A newly created supplier may have neither a price nor a delivery commitment yet. */
    public record Quote(String supplier, BigDecimal unitPrice, boolean preferred, Integer leadDays, long version) {
        public Quote {
            requireText(supplier);
            if (unitPrice != null) requireDecimal(unitPrice);
            if ((leadDays != null && leadDays < 0) || version < 0)
                throw new IllegalArgumentException("交期或报价版本无效");
        }
    }

    /** One mapping per supplier and material, same currency and tax basis. Version is local to that mapping. */
    public static List<Quote> latest(Iterable<Quote> revisions) {
        var current = new LinkedHashMap<String, Quote>();
        for (var quote : revisions) {
            current.merge(quote.supplier, quote, (a, b) -> {
                if (a.version == b.version && !a.equals(b))
                    throw new IllegalArgumentException("同版本报价冲突");
                return a.version > b.version ? a : b;
            });
            if (current.size() > 3) throw new IllegalArgumentException("每件至多三家供应商");
        }
        if (current.values().stream().filter(Quote::preferred).count() > 1)
            throw new IllegalArgumentException("每件最多一个首选");
        return List.copyOf(current.values());
    }

    public record Cost(BigDecimal pricedSubtotal, List<Part> missing) {
        public Optional<BigDecimal> total() {
            return missing.isEmpty() ? Optional.of(pricedSubtotal) : Optional.empty();
        }
    }

    /** MADE uses target cost. Packaging uses its own cost when provided, otherwise its preferred quote. */
    public static Cost cost(KitDefinition kit, Map<String, BigDecimal> costs, Map<String, List<Quote>> offers) {
        var sum = BigDecimal.ZERO;
        var missing = new ArrayList<Part>();
        for (var part : kit.parts()) {
            var candidates = latest(offers.getOrDefault(part.id(), List.of()));
            var price = switch (part.source()) {
                case MADE -> costs.get(part.id());
                case PURCHASED -> preferredPrice(candidates);
                case CARTON, PACKAGING -> costs.getOrDefault(part.id(), preferredPrice(candidates));
            };
            if (price == null) missing.add(part);
            else {
                requireDecimal(price);
                sum = sum.add(part.perKit().multiply(price));
            }
        }
        return new Cost(sum, List.copyOf(missing));
    }

    private static BigDecimal preferredPrice(List<Quote> quotes) {
        return quotes.stream().filter(Quote::preferred).findFirst().map(Quote::unitPrice).orElse(null);
    }

    public record Pick(Part part, BigDecimal total) {}
    public record Gap(Part part, BigDecimal available, BigDecimal shortage) {}
    public record Purchase(Gap gap, Optional<Quote> selected, List<Quote> candidates) {}
    public record Plan(int ready, List<Part> bottlenecks, List<Gap> production,
                       Map<String, List<Purchase>> bySupplier, List<Purchase> pending) {}

    private static void checkBoxes(int boxes) {
        if (boxes < 1 || boxes > 1_000_000) throw new IllegalArgumentException("套数超出范围");
    }

    public static List<Pick> picks(KitDefinition kit, int boxes) {
        checkBoxes(boxes);
        return kit.parts().stream().map(p -> new Pick(p, p.perKit().multiply(BigDecimal.valueOf(boxes)))).toList();
    }

    /** An override belongs to this preview only. Never update the master preference on a switch. */
    public static Plan split(KitDefinition kit, int boxes, Map<String, BigDecimal> available,
                             Map<String, List<Quote>> offers, Map<String, String> overrides) {
        int ready = boxes;
        var limiting = new ArrayList<Part>();
        var make = new ArrayList<Gap>();
        var groups = new LinkedHashMap<String, List<Purchase>>();
        var pending = new ArrayList<Purchase>();
        var unused = new HashMap<>(overrides);
        for (var pick : picks(kit, boxes)) {
            var part = pick.part;
            var stock = stockOf(available, part);
            var quotes = latest(offers.getOrDefault(part.id(), List.of()));
            if (stock.compareTo(pick.total) >= 0) continue;
            int capacity = stock.divideToIntegralValue(part.perKit()).intValueExact();
            if (capacity < ready) {
                ready = capacity;
                limiting.clear();
            }
            if (capacity == ready) limiting.add(part);
            var gap = new Gap(part, stock, pick.total.subtract(stock));
            if (part.source() == Source.MADE) {
                make.add(gap);
                continue;
            }
            Optional<Quote> selected;
            if (unused.containsKey(part.id())) {
                var supplier = unused.remove(part.id());
                selected = Optional.of(quotes.stream().filter(q -> q.supplier.equals(supplier)).findFirst()
                    .orElseThrow(() -> new IllegalArgumentException("所选供应商不在报价清单内")));
            } else selected = quotes.stream().filter(Quote::preferred).findFirst();
            var line = new Purchase(gap, selected, quotes);
            if (selected.map(Quote::unitPrice).isEmpty()) pending.add(line);
            else groups.computeIfAbsent(selected.get().supplier, k -> new ArrayList<>()).add(line);
        }
        if (!unused.isEmpty()) throw new IllegalArgumentException("非采购缺口不可指定供应商");
        groups.replaceAll((supplier, lines) -> List.copyOf(lines));
        return new Plan(ready, List.copyOf(limiting), List.copyOf(make),
            Collections.unmodifiableMap(groups), List.copyOf(pending));
    }

    private static BigDecimal stockOf(Map<String, BigDecimal> available, Part part) {
        var stock = available.getOrDefault(part.id(), BigDecimal.ZERO);
        if (stock == null || stock.signum() < 0 || stock.scale() > 8 || (long) stock.precision() - stock.scale() > 18)
            throw new IllegalArgumentException("库存数量无效");
        return stock;
    }

    public static final class InsufficientStock extends IllegalArgumentException {}

    /** Each element is one carton's counted quantities. Supply only stock eligible for this shipment. */
    public static Map<String, BigDecimal> deductions(KitDefinition kit, int boxes,
            Iterable<Map<String, BigDecimal>> checkedBoxes, Map<String, BigDecimal> eligible) {
        var required = picks(kit, boxes);
        int count = 0;
        for (var checked : checkedBoxes) {
            if (++count > boxes || checked.size() != required.size())
                throw new IllegalArgumentException("装箱明细不符");
            for (var part : kit.parts()) {
                var actual = checked.get(part.id());
                requireDecimal(actual);
                if (actual.compareTo(part.perKit()) != 0)
                    throw new IllegalArgumentException("装箱数量不符：" + part.code());
            }
        }
        if (count != boxes) throw new IllegalArgumentException("箱数未核齐");
        var deductions = new LinkedHashMap<String, BigDecimal>();
        for (var pick : required) {
            if (stockOf(eligible, pick.part).compareTo(pick.total) < 0)
                throw new InsufficientStock();
            deductions.put(pick.part.id(), pick.total);
        }
        return Collections.unmodifiableMap(deductions);
    }
}

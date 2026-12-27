package com.bld.erp.sales.exportdoccore;

import java.math.BigDecimal;
import java.math.BigInteger;
import java.math.RoundingMode;
import java.util.*;

import static com.bld.erp.sales.exportdoccore.ExportPaymentGuard.*;
import static java.math.BigDecimal.*;

/** Whole pieces only. Unit gross includes allocated packaging, measured gross includes the pallet. */
public final class PalletPlanningEngine {
    private PalletPlanningEngine() {}
    static final int MAX_LINES = 500, MAX_PALLETS = 200, MAX_CARTONS = 2000, MAX_ITEMS = 3000;

    private static void positive(BigDecimal value) {
        require(value != null && value.signum() > 0 && value.precision() <= 15
                && value.scale() >= -8 && value.scale() <= 8 && value.compareTo(valueOf(100000000)) <= 0,
                "尺寸、重量或价格无效");
    }

    public record Size(BigDecimal length, BigDecimal width, BigDecimal height) {
        public Size { positive(length); positive(width); positive(height); }
        public BigDecimal cbm() { return length.multiply(width).multiply(height).movePointLeft(6); }
    }

    public record Spec(int packQty, Size box, BigDecimal unitNet, BigDecimal unitGross) {
        public Spec {
            require(packQty > 0 && box != null, "请补齐箱规及每箱数量");
            positive(unitNet);
            positive(unitGross);
            require(unitGross.compareTo(unitNet) >= 0, "单件毛重低于净重");
        }
    }

    public record Line(String id, Order order, String code, String name, String customerCode, String customerName,
                       String mark, int quantity, BigDecimal price, Spec spec) {
        public Line {
            checkText(id, code, name, customerCode, customerName);
            require(mark != null && mark.length() <= 512, "唛头过长或为空值");
            require(quantity > 0 && order != null && spec != null, "缺少来源、箱规或发货数量");
            positive(price);
        }
    }

    public record Deck(BigDecimal length, BigDecimal width, BigDecimal baseHeight, BigDecimal tare,
                       BigDecimal grossLimit, int maxBoxes) {
        public Deck {
            positive(length); positive(width); positive(baseHeight); positive(tare); positive(grossLimit);
            require(maxBoxes > 0 && maxBoxes <= MAX_CARTONS, "每托箱数无效");
        }
    }

    public record Item(String lineId, int quantity) {
        public Item { checkText(lineId); require(quantity > 0, "装箱数量必须为正"); }
    }

    public record Carton(List<Item> items) {
        public Carton {
            require(items != null && !items.isEmpty() && items.size() <= MAX_LINES, "箱内明细数量无效");
            items = List.copyOf(items);
        }
    }

    public record Measurement(Size size, BigDecimal gross) {
        public Measurement { require(size != null, "缺少实测尺寸"); positive(gross); }
    }

    /** Reuse a measurement across multiple loads for batch entry. */
    public record Load(List<Carton> cartons, Measurement measured) {
        public Load {
            require(cartons != null && !cartons.isEmpty() && cartons.size() <= MAX_CARTONS, "实装箱数无效");
            cartons = List.copyOf(cartons);
            require(measured != null, "缺少实测值");
        }
    }

    public record Pallet(int number, int firstBox, List<Carton> cartons, Size size, BigDecimal net, BigDecimal gross) {
        public int lastBox() { return firstBox + cartons.size() - 1; }
    }

    public static final class Plan {
        private final List<Line> lines;
        private final List<Pallet> pallets;

        private Plan(List<Line> lines, List<Pallet> pallets) {
            this.lines = List.copyOf(lines);
            this.pallets = List.copyOf(pallets);
        }

        public List<Line> lines() { return lines; }
        public List<Pallet> pallets() { return pallets; }
        public BigDecimal net() { return pallets.stream().map(Pallet::net).reduce(ZERO, BigDecimal::add); }
        public BigDecimal gross() { return pallets.stream().map(Pallet::gross).reduce(ZERO, BigDecimal::add); }
        public BigDecimal cbm() { return pallets.stream().map(p -> p.size.cbm()).reduce(ZERO, BigDecimal::add); }
    }

    private static Map<String, Line> index(List<Line> lines) {
        require(lines != null && !lines.isEmpty() && lines.size() <= MAX_LINES, "发货行数应为 1 至 500");
        Map<String, Line> map = new LinkedHashMap<>();
        for (Line line : lines) require(map.put(line.id, line) == null, "发货明细重复");
        return map;
    }

    // Exact shares let three one-third tails occupy one carton without rounding drift.
    private record Share(BigInteger units, BigInteger capacity) {
        static final Share EMPTY = new Share(BigInteger.ZERO, BigInteger.ONE);

        Share plus(Item item, Line line) {
            BigInteger pack = BigInteger.valueOf(line.spec.packQty);
            BigInteger numerator = units.multiply(pack).add(capacity.multiply(BigInteger.valueOf(item.quantity)));
            BigInteger denominator = capacity.multiply(pack);
            BigInteger gcd = numerator.gcd(denominator);
            return new Share(numerator.divide(gcd), denominator.divide(gcd));
        }

        boolean over() { return units.compareTo(capacity) > 0; }
    }

    private static boolean sameBox(Size a, Size b) {
        return a.length.compareTo(b.length) == 0 && a.width.compareTo(b.width) == 0 && a.height.compareTo(b.height) == 0;
    }

    public static Plan dynamic(List<Line> lines, Deck deck, boolean mix) {
        require(deck != null, "请补齐托盘规格");
        var source = index(lines);
        List<Carton> cartons = cartons(lines, mix);
        return stack(deck, source, cartons);
    }

    public static List<Carton> cartons(List<Line> lines, boolean mix) {
        var source = index(lines);
        List<Carton> cartons = new ArrayList<>();
        List<Item> tails = new ArrayList<>();
        Share used = Share.EMPTY;
        Size previous = null;
        for (Line line : source.values()) {
            int count = line.quantity / line.spec.packQty;
            require(count <= MAX_CARTONS - cartons.size(), "超过箱数上限");
            if (count > 0) cartons.addAll(Collections.nCopies(count, new Carton(List.of(new Item(line.id, line.spec.packQty)))));
            int rest = line.quantity % line.spec.packQty;
            if (rest == 0) continue;
            Item item = new Item(line.id, rest);
            if (!tails.isEmpty() && (!mix || !sameBox(previous, line.spec.box) || used.plus(item, line).over())) {
                cartons.add(new Carton(tails));
                tails.clear();
                used = Share.EMPTY;
            }
            tails.add(item);
            previous = line.spec.box;
            used = used.plus(item, line);
        }
        if (!tails.isEmpty()) cartons.add(new Carton(tails));
        require(cartons.size() <= MAX_CARTONS, "超过箱数上限");

        return List.copyOf(cartons);
    }

    private static Plan stack(Deck deck, Map<String,Line> source, List<Carton> cartons) {
        List<Load> loads = new ArrayList<>();
        for (int start = 0; start < cartons.size();) {
            Size box = boxOf(cartons.get(start), source);
            int end = start + 1;
            while (end < cartons.size() && end - start < deck.maxBoxes && sameBox(box, boxOf(cartons.get(end), source))) end++;
            BigDecimal slots = deck.length.divideToIntegralValue(box.length).multiply(deck.width.divideToIntegralValue(box.width));
            require(slots.signum() > 0, "外箱超出托盘");
            BigDecimal layers = valueOf(end - start).divide(slots, 0, RoundingMode.CEILING);
            Size size = new Size(deck.length, deck.width, deck.baseHeight.add(layers.multiply(box.height)));
            List<Carton> group = cartons.subList(start, end);
            BigDecimal gross = deck.tare;
            for (Carton carton : group)
                for (Item item : carton.items)
                    gross = gross.add(source.get(item.lineId).spec.unitGross.multiply(valueOf(item.quantity)));
            require(loads.size() < MAX_PALLETS, "超过托盘上限");
            loads.add(new Load(group, new Measurement(size, gross)));
            start = end;
        }
        return measured(List.copyOf(source.values()), loads, deck.grossLimit);
    }

    private static Size boxOf(Carton carton, Map<String, Line> source) {
        Line line = source.get(carton.items.getFirst().lineId);
        require(line != null, "未知发货明细");
        return line.spec.box;
    }

    public static Plan measured(List<Line> lines, List<Load> loads, BigDecimal grossLimit) {
        var source = index(lines);
        positive(grossLimit);
        require(loads != null && !loads.isEmpty() && loads.size() <= MAX_PALLETS, "托盘数量无效");
        Map<String, Long> packed = new HashMap<>();
        List<Pallet> pallets = new ArrayList<>();
        int boxes = 0, items = 0;
        for (Load load : loads) {
            require(boxes + load.cartons.size() <= MAX_CARTONS, "超过箱数上限");
            BigDecimal net = ZERO, boxVolume = ZERO;
            for (Carton carton : load.cartons) {
                Size box = boxOf(carton, source);
                Size outer = load.measured.size;
                require(box.height.compareTo(outer.height) <= 0
                        && box.length.max(box.width).compareTo(outer.length.max(outer.width)) <= 0
                        && box.length.min(box.width).compareTo(outer.length.min(outer.width)) <= 0,
                        "外箱超出实测托盘");
                boxVolume = boxVolume.add(box.cbm());
                Share used = Share.EMPTY;
                Set<String> seen = new HashSet<>();
                for (Item item : carton.items) {
                    require(++items <= MAX_ITEMS, "超过装箱明细上限");
                    Line line = source.get(item.lineId);
                    require(line != null && seen.add(item.lineId) && sameBox(box, line.spec.box), "混箱明细重复、未知或箱型不同");
                    used = used.plus(item, line);
                    require(!used.over(), "混装箱容量超限");
                    packed.merge(line.id, (long) item.quantity, Long::sum);
                    net = net.add(line.spec.unitNet.multiply(valueOf(item.quantity)));
                }
            }
            Measurement m = load.measured;
            require(m.size.cbm().compareTo(boxVolume) >= 0, "实测体积小于合计箱体积");
            require(m.gross.compareTo(net) >= 0 && m.gross.compareTo(grossLimit) <= 0, "实磅毛重低于净重或超过托盘限重");
            pallets.add(new Pallet(pallets.size() + 1, boxes + 1, load.cartons, m.size, net, m.gross));
            boxes += load.cartons.size();
        }
        for (Line line : source.values())
            require(packed.getOrDefault(line.id, 0L) == line.quantity, "CI 与 PL 发货明细数量不一致");
        return new Plan(List.copyOf(source.values()), pallets);
    }
}

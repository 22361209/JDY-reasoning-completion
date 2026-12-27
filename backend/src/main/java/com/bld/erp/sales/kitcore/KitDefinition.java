package com.bld.erp.sales.kitcore;

import java.math.BigDecimal;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/** One immutable carton recipe. IDs refer to products in a single verified tenant snapshot. */
public record KitDefinition(String id, List<Part> parts) {
    public static final int MAX_PARTS = 64;

    public enum Source {
        MADE, PURCHASED, PACKAGING, CARTON;

        public boolean product() { return this == MADE || this == PURCHASED; }
    }

    public BigDecimal piecesPerKit() {
        return parts.stream().filter(p -> p.source.product()).map(Part::perKit)
            .reduce(BigDecimal.ZERO, BigDecimal::add);
    }

    public record Part(String id, String code, String name, Source source, BigDecimal perKit,
                       String photoRef, String position, boolean enabled, boolean kit) {
        public Part {
            requireText(id);
            requireText(code);
            requireText(name);
            requireText(position);
            requireDecimal(perKit);
            if (!enabled || kit || source == null || perKit.signum() == 0)
                throw new IllegalArgumentException("子件必须启用、非套装且用量为正");
            if (source == Source.CARTON && perKit.compareTo(BigDecimal.ONE) != 0)
                throw new IllegalArgumentException("每套须用一个纸箱");
        }
    }

    public KitDefinition {
        requireText(id);
        if (parts.size() < 2 || parts.size() > MAX_PARTS)
            throw new IllegalArgumentException("每套含纸箱共 2 至 64 行");
        parts = List.copyOf(parts);
        var ids = new HashSet<String>();
        int cartons = 0;
        boolean contents = false;
        for (var part : parts) {
            if (id.equals(part.id) || !ids.add(part.id))
                throw new IllegalArgumentException("不能引用自身或重复子件");
            if (part.source == Source.CARTON) cartons++;
            if (part.source.product()) contents = true;
        }
        if (cartons != 1 || !contents) throw new IllegalArgumentException("须含实物子件和唯一纸箱");
    }

    public KitDefinition copyWithout(String newId, Set<String> removed) {
        if (id.equals(newId)) throw new IllegalArgumentException("复制须使用新物料");
        var kept = parts.stream().filter(p -> !removed.contains(p.id)).toList();
        if (kept.size() + removed.size() != parts.size())
            throw new IllegalArgumentException("删减行不在模板中");
        return new KitDefinition(newId, kept);
    }

    static void requireText(String value) {
        if (value == null || value.isBlank() || !value.equals(value.strip()))
            throw new IllegalArgumentException("标识或说明为空或含首尾空格");
    }

    static void requireDecimal(BigDecimal value) {
        if (value == null || value.signum() < 0 || value.scale() > 8
                || (long) value.precision() - value.scale() > 12)
            throw new IllegalArgumentException("需要非负数，最多十二位整数和八位小数");
    }
}

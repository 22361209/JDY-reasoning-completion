package com.bld.erp.production.multiparent;

import com.bld.erp.production.application.BomQuantityPolicy;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Objects;
import java.util.UUID;

/** One in-memory task. Only new, direct ISSUE rows enter this calculator. */
public final class MultiParentTaskEngine {
    public static final int MAX_PARENTS = 100;
    public static final int MAX_COMPONENTS = 500;
    public static final int MAX_TOTAL = 5000;

    public static boolean validSize(int parents,int components,int total) {
        return parents>0 && parents<=MAX_PARENTS && components>0 && components<=MAX_COMPONENTS && total<=MAX_TOTAL;
    }

    public enum Progress { IN_PROGRESS, PARTIAL, COMPLETED }

    public record Product(UUID parentLineId, String code, String bomVersion, BigDecimal quantity,
                          LocalDate start, LocalDate due, String warehouse, UUID sourceLineId,
                          List<Component> components) {
        public Product {
            Objects.requireNonNull(parentLineId);
            if (code.isBlank() || bomVersion.isBlank() || warehouse.isBlank()
                    || start != null && due != null && start.isAfter(due))
                throw new IllegalArgumentException("请核对母件、版本、仓库和计划日期");
            quantity = positive(quantity);
            if (components.isEmpty() || components.size() > MAX_COMPONENTS)
                throw new IllegalArgumentException("每行应有 1 至 500 个子件");
            components = List.copyOf(components);
        }

        Product resize(BigDecimal qty) {
            return new Product(parentLineId, code, bomVersion, qty, start, due, warehouse, sourceLineId, components);
        }
    }

    public record Component(UUID materialLineId, String code, BigDecimal materialQty, BigDecimal productQty,
                            BigDecimal lossRate, BigDecimal fixedLossQty) {
        public Component {
            Objects.requireNonNull(materialLineId);
            if (code.isBlank()) throw new IllegalArgumentException("缺少子件编码");
            materialQty = positive(materialQty);
            productQty = positive(productQty);
            lossRate = quantity(lossRate);
            if (lossRate.precision() > 9) throw new IllegalArgumentException("损耗率超限");
            fixedLossQty = quantity(fixedLossQty);
        }

        ParentLineBalance.Material expand(BigDecimal qty) {
            var usage = BomQuantityPolicy.usage(materialQty, productQty, null, null, null);
            var unit = usage.required(BomQuantityPolicy.of(BigDecimal.ONE), lossRate, fixedLossQty);
            var total = usage.required(BomQuantityPolicy.of(qty), lossRate, fixedLossQty);
            // ProductionNetting.executable rounds up once per batch, never per unit.
            var required = total.executable();
            return new ParentLineBalance.Material(this, unit.display(), positive(required),
                    BigDecimal.ZERO, BigDecimal.ZERO, BigDecimal.ZERO);
        }
    }

    static BigDecimal quantity(BigDecimal value) {
        if (value == null || value.signum() < 0 || value.scale() < -38 || value.scale() > 38
                || value.precision() - value.scale() > 14 || value.stripTrailingZeros().scale() > 4)
            throw new IllegalArgumentException("数量超限或小数超过四位");
        return BomQuantityPolicy.of(value).executable();
    }

    static BigDecimal positive(BigDecimal value) {
        var normalized = quantity(value);
        if (normalized.signum() == 0) throw new IllegalArgumentException("数量须为正");
        return normalized;
    }

    private final LinkedHashMap<UUID, ParentLineBalance> lines = new LinkedHashMap<>();

    public MultiParentTaskEngine(List<Product> products) {
        if (products.isEmpty() || products.size() > MAX_PARENTS)
            throw new IllegalArgumentException("任务应有 1 至 100 个母件行");
        if (!validSize(products.size(),products.getFirst().components().size(),
                products.stream().mapToInt(p -> p.components().size()).sum()))
            throw new IllegalArgumentException("任务子件合计超过 5000 行");
        for (var product : products) {
            if (lines.putIfAbsent(product.parentLineId(), new ParentLineBalance(product)) != null)
                throw new IllegalArgumentException("母件行重复");
        }
    }

    public List<ParentLineBalance> lines() { return List.copyOf(lines.values()); }

    public ParentLineBalance line(UUID parentLineId) {
        var row = lines.get(parentLineId);
        if (row == null) throw new IllegalArgumentException("母件行不属于本单");
        return row;
    }

    public void resize(UUID parentLineId, BigDecimal qty) {
        var row = line(parentLineId);
        row.requireUnused();
        lines.put(parentLineId, new ParentLineBalance(row.product().resize(qty)));
    }

    public void issue(UUID parentLineId, UUID materialLineId, BigDecimal qty) {
        line(parentLineId).adjust(materialLineId, ParentLineBalance.Movement.ISSUE, positive(qty));
    }

    /** Authorized replacement of confirmed material loss, never a change to the frozen BOM. */
    public void supplement(UUID parentLineId, UUID materialLineId, BigDecimal qty) {
        line(parentLineId).adjust(materialLineId, ParentLineBalance.Movement.SUPPLEMENT, positive(qty));
    }

    public void returnMaterial(UUID parentLineId, UUID materialLineId, BigDecimal qty) {
        line(parentLineId).adjust(materialLineId, ParentLineBalance.Movement.RETURN, positive(qty));
    }

    public void scrapMaterial(UUID parentLineId, UUID materialLineId, BigDecimal qty) {
        line(parentLineId).adjust(materialLineId, ParentLineBalance.Movement.CONFIRM_LOSS, positive(qty));
    }

    public void complete(UUID parentLineId, BigDecimal good, BigDecimal finalScrap) {
        line(parentLineId).complete(quantity(good), quantity(finalScrap));
    }

    public void close(UUID parentLineId) { line(parentLineId).close(); }

    public void delete(UUID parentLineId) {
        line(parentLineId).requireUnused();
        if (lines.size() == 1) throw new IllegalStateException("至少保留一个母件行");
        lines.remove(parentLineId);
    }

    public Progress progress() {
        return progress(lines.values(),ParentLineBalance::finished,row -> row.processed().signum()>0);
    }

    /** Both the draft calculator and persisted execution projections use the same fold. */
    public static <T> Progress progress(java.util.Collection<T> rows,java.util.function.Predicate<T> finished,
                                         java.util.function.Predicate<T> processed) {
        if (!rows.isEmpty() && rows.stream().allMatch(finished)) return Progress.COMPLETED;
        return rows.stream().anyMatch(processed) ? Progress.PARTIAL : Progress.IN_PROGRESS;
    }
}

package com.bld.erp.inventory.planttransfer;

import java.math.BigDecimal;
import java.math.BigInteger;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Optional;

import static java.math.BigDecimal.ZERO;

/** One task and receiving station per snapshot. Source stock is visible but cannot start work here. */
public final class PlantRelayKanbanCalculator {
    private PlantRelayKanbanCalculator() {}

    public enum Light { READY, IN_TRANSIT, SHORT }

    public record Component(String productId, BigDecimal bomUsage, BigDecimal sourceWarehouseQty,
                            BigDecimal inTransitQty, BigDecimal targetWarehouseQty) {
        public Component {
            if (productId == null || productId.isBlank() || !productId.equals(productId.strip())
                    || bomUsage == null || bomUsage.signum() <= 0) {
                throw new IllegalArgumentException("子件及正数单耗必填");
            }
            for (var qty : new BigDecimal[]{sourceWarehouseQty, inTransitQty, targetWarehouseQty}) {
                if (qty == null || qty.signum() < 0) throw new IllegalArgumentException("三段库存不能缺失或为负");
            }
        }
    }

    public record Row(Component component, BigDecimal requiredQty, BigDecimal gapQty,
                      BigDecimal projectedGapQty, Light light) {}

    public record ReadyNotice(String taskId, String parentCode, BigInteger targetSets, BigInteger readySets,
                              BigInteger threshold, String message) {}

    public record Board(String taskId, String parentCode, BigInteger targetSets, BigInteger readySets,
                        BigInteger projectedSets, List<Row> rows, List<String> bottlenecks) {
        public Board {
            rows = List.copyOf(rows);
            bottlenecks = List.copyOf(bottlenecks);
        }

        /** Compare locked before/after snapshots of the same task, station and BOM revision. */
        public Optional<ReadyNotice> afterReceipt(BigInteger previousReadySets) {
            return afterReceipt(previousReadySets, targetSets);
        }

        public Optional<ReadyNotice> afterReceipt(BigInteger previousReadySets, BigInteger threshold) {
            if (previousReadySets == null || previousReadySets.signum() < 0 || threshold == null
                    || threshold.signum() <= 0 || threshold.compareTo(targetSets) > 0) {
                throw new IllegalArgumentException("无效的签收前套数或开工阈值");
            }
            if (previousReadySets.compareTo(threshold) >= 0 || readySets.compareTo(threshold) < 0) {
                return Optional.empty();
            }
            return Optional.of(new ReadyNotice(taskId, parentCode, targetSets, readySets, threshold,
                    parentCode + " 已齐套，可立即开焊 " + readySets + " 套"));
        }
    }

    /** Count only whole sets until the full demand, including its final fraction, is covered. */
    public static BigInteger supportedSets(BigInteger target,BigDecimal supported,BigDecimal processed,boolean full) {
        return full ? target : supported.subtract(processed).max(ZERO).toBigInteger().min(target);
    }

    public static Board calculate(String taskId, String parentCode, BigInteger targetSets, List<Component> components) {
        if (taskId == null || taskId.isBlank() || parentCode == null || parentCode.isBlank()
                || targetSets == null || targetSets.signum() <= 0 || components == null || components.isEmpty()) {
            throw new IllegalArgumentException("需要任务、母件、正整数目标套数及 BOM 子件");
        }
        var seen = new HashSet<String>();
        var rows = new ArrayList<Row>();
        var bottlenecks = new ArrayList<String>();
        BigInteger ready = null;
        BigInteger projected = null;
        for (var part : components) {
            if (part == null || !seen.add(part.productId())) {
                throw new IllegalArgumentException("子件不能为空，相同子件应先合并单耗，库存只计一次");
            }
            var required = part.bomUsage().multiply(new BigDecimal(targetSets));
            var arrived = part.targetWarehouseQty();
            var expected = arrived.add(part.inTransitQty());
            var gap = required.subtract(arrived).max(ZERO);
            var projectedGap = required.subtract(expected).max(ZERO);
            var light = gap.signum() == 0 ? Light.READY : projectedGap.signum() == 0 ? Light.IN_TRANSIT : Light.SHORT;
            rows.add(new Row(part, required, gap, projectedGap, light));

            var now = supportedSets(targetSets,arrived.divideToIntegralValue(part.bomUsage()),ZERO,gap.signum()==0);
            var soon = supportedSets(targetSets,expected.divideToIntegralValue(part.bomUsage()),ZERO,projectedGap.signum()==0);
            if (ready == null || now.compareTo(ready) < 0) {
                ready = now;
                bottlenecks.clear();
            }
            if (now.equals(ready) && gap.signum() > 0) bottlenecks.add(part.productId());
            projected = projected == null ? soon : projected.min(soon);
        }
        return new Board(taskId, parentCode, targetSets, ready, projected, rows, bottlenecks);
    }
}

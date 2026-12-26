package com.bld.erp.sales.lean3doc;

import java.math.BigDecimal;
import java.util.HashMap;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;

import com.bld.erp.sales.lean3doc.ConsolidationPolicy.NoticeLine;
import com.bld.erp.sales.lean3doc.ConsolidationPolicy.Source;
import com.bld.erp.sales.lean3doc.ShortShipAndReturnPolicy.Fork;
import com.bld.erp.sales.lean3doc.ShortShipAndReturnPolicy.OrderBalance;

import static java.math.BigDecimal.ZERO;

/** Immutable single-product, single-warehouse projection. Apply all returned balances atomically. */
public final class AllocationStageCalculator {
    private AllocationStageCalculator() {}

    public record Bucket(UUID productId, UUID warehouseId) {
        public Bucket {
            Objects.requireNonNull(productId);
            Objects.requireNonNull(warehouseId);
        }
    }

    public record Line(UUID noticeLineId, Source source, Bucket bucket) {
        public Line {
            Objects.requireNonNull(noticeLineId);
            source.requireProduct(bucket.productId());
        }
    }

    public record Allocation(Source source, BigDecimal picking, BigDecimal packed) {
        public Allocation {
            Objects.requireNonNull(source);
            Quantity.check(picking);
            Quantity.check(packed);
            Quantity.positive(picking.add(packed));
        }

        public BigDecimal outstanding() {
            return picking.add(packed);
        }
    }

    public record Stock(Bucket bucket, BigDecimal onHand, Map<UUID, Allocation> allocations) {
        public Stock {
            Objects.requireNonNull(bucket);
            Quantity.check(onHand);
            allocations = Map.copyOf(allocations);
            for (var allocation : allocations.values()) allocation.source.requireProduct(bucket.productId());
            var available = onHand.subtract(totalPicking(allocations)).subtract(totalPacked(allocations));
            if (available.signum() < 0) throw new IllegalArgumentException("库存不足，预占超过现存量");
        }

        private static BigDecimal totalPicking(Map<UUID, Allocation> rows) {
            return rows.values().stream().map(Allocation::picking).reduce(ZERO, BigDecimal::add);
        }

        private static BigDecimal totalPacked(Map<UUID, Allocation> rows) {
            return rows.values().stream().map(Allocation::packed).reduce(ZERO, BigDecimal::add);
        }

        public BigDecimal picking() { return totalPicking(allocations); }
        public BigDecimal packed() { return totalPacked(allocations); }
        public BigDecimal available() { return onHand.subtract(picking()).subtract(packed()); }

        private Allocation require(Line line) {
            var current = allocations.get(line.noticeLineId);
            if (!bucket.equals(line.bucket) || current == null || !current.source.equals(line.source)) {
                throw new IllegalArgumentException("通知行、来源订单行、物料或仓库不匹配");
            }
            return current;
        }

        private Stock replace(Line line, BigDecimal dispatched, BigDecimal picking, BigDecimal packed) {
            var next = new HashMap<>(allocations);
            if (picking.signum() == 0 && packed.signum() == 0) next.remove(line.noticeLineId);
            else next.put(line.noticeLineId, new Allocation(line.source, picking, packed));
            return new Stock(bucket, onHand.subtract(dispatched), next);
        }
    }

    public record Approval(Stock stock, OrderBalance order, Line line) {}

    public static Approval approveNotice(Stock stock, UUID noticeLineId, NoticeLine notice, Bucket noticeBucket,
                                         OrderBalance order) {
        var line = new Line(noticeLineId, notice.source(), noticeBucket);
        if (!stock.bucket.equals(line.bucket) || !order.source().equals(line.source)
                || stock.allocations.containsKey(line.noticeLineId)) {
            throw new IllegalArgumentException("通知行重复预占或来源、物料、仓库不符");
        }
        var reserved = order.reserve(notice.quantity());
        return new Approval(stock.replace(line, ZERO, notice.quantity(), ZERO), reserved, line);
    }

    public record PackingReport(BigDecimal quantity, int boxes, String mark, UUID remindUserId) {
        public PackingReport {
            Quantity.positive(quantity);
            if (boxes <= 0) throw new IllegalArgumentException("箱数须为正整数");
            mark = mark == null ? "" : mark.strip();
        }
    }

    public record BookingReminder(Line line, UUID recipientId, BigDecimal quantity, int boxes, String mark) {}
    public record PackingResult(Stock stock, PackingReport report, Optional<BookingReminder> reminder) {}

    public static PackingResult pack(Stock stock, Line line, PackingReport report) {
        var current = stock.require(line);
        if (report.quantity.compareTo(current.picking) > 0) throw new IllegalArgumentException("超过本行待拣量");
        var next = stock.replace(line, ZERO, current.picking.subtract(report.quantity), current.packed.add(report.quantity));
        var reminder = Optional.ofNullable(report.remindUserId)
                .map(id -> new BookingReminder(line, id, report.quantity, report.boxes, report.mark));
        return new PackingResult(next, report, reminder);
    }

    public enum DispatchMode { PACKED_ONLY, URGENT_DIRECT_SHIP }
    public record Shipment(Stock stock, OrderBalance order, Line line, BigDecimal fromPacked,
                           BigDecimal fromPicking, DispatchMode mode, Fork fork, BigDecimal released) {
        public boolean noticeLineClosed() {
            return !stock.allocations.containsKey(line.noticeLineId);
        }
    }

    public static Shipment approveShipment(Stock stock, Line line, OrderBalance order, BigDecimal quantity,
                                           DispatchMode mode, Fork fork) {
        Quantity.positive(quantity);
        Objects.requireNonNull(mode);
        var current = stock.require(line);
        if (!order.source().equals(line.source) || order.reserved().compareTo(current.outstanding()) < 0) {
            throw new IllegalArgumentException("原订单行与预占不符");
        }
        if (quantity.compareTo(current.outstanding()) > 0) throw new IllegalArgumentException("超过通知行未发量");
        var packed = quantity.min(current.packed);
        var direct = quantity.subtract(packed);
        if (direct.signum() > 0 && mode != DispatchMode.URGENT_DIRECT_SHIP) {
            throw new IllegalArgumentException("已打包量不足，请先回报或明确选择急件直发");
        }
        var pickingLeft = current.picking.subtract(direct);
        var packedLeft = current.packed.subtract(packed);
        var released = ShortShipAndReturnPolicy.release(fork, pickingLeft, packedLeft);
        var next = released.signum() > 0 ? stock.replace(line, quantity, ZERO, ZERO)
                : stock.replace(line, quantity, pickingLeft, packedLeft);
        return new Shipment(next, order.settle(quantity, released), line, packed, direct,
                direct.signum() > 0 ? DispatchMode.URGENT_DIRECT_SHIP : DispatchMode.PACKED_ONLY, fork, released);
    }
}

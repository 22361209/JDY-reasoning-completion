package com.bld.erp.sales.lean3doc;

import java.math.BigDecimal;
import java.util.Objects;

import com.bld.erp.sales.lean3doc.ConsolidationPolicy.Source;

import static java.math.BigDecimal.ZERO;

public final class ShortShipAndReturnPolicy {
    private ShortShipAndReturnPolicy() {}

    public enum Fork { SHORT_RELEASE_TO_ORDER, EXPORT_HOLD_CONTAINER }

    /** A partial dispatch must account for every unshipped unit, including unfinished picking. */
    static BigDecimal release(Fork fork, BigDecimal pickingLeft, BigDecimal packedLeft) {
        var remaining = pickingLeft.add(packedLeft);
        if (remaining.signum() == 0) {
            if (fork != null) throw new IllegalArgumentException("足额发货无需短发选择");
            return ZERO;
        }
        if (fork == null) throw new IllegalArgumentException("请选择缺货短发或外贸留柜");
        if (fork == Fork.SHORT_RELEASE_TO_ORDER) return remaining;
        if (pickingLeft.signum() != 0) throw new IllegalArgumentException("留柜余量须已打包");
        return ZERO;
    }

    /** Gross shipments and cumulative physical returns are kept separately from replacement credit. */
    public record OrderBalance(Source source, BigDecimal ordered, BigDecimal shipped, BigDecimal reserved,
                               BigDecimal closed, BigDecimal returned, BigDecimal replenished, boolean lineClosed) {
        public OrderBalance {
            Objects.requireNonNull(source);
            Quantity.positive(ordered);
            Quantity.check(shipped);
            Quantity.check(reserved);
            Quantity.check(closed);
            Quantity.check(returned);
            Quantity.check(replenished);
            var remaining = ordered.add(replenished).subtract(shipped).subtract(reserved).subtract(closed);
            if (returned.compareTo(shipped) > 0 || replenished.compareTo(returned) > 0 || remaining.signum() < 0) {
                throw new IllegalArgumentException("订单行发货、退补或关闭数量越界");
            }
            if (lineClosed != (closed.signum() > 0) || lineClosed && (reserved.signum() != 0 || remaining.signum() != 0)) {
                throw new IllegalArgumentException("关余状态与关闭量、预占或欠发量不符");
            }
        }

        public BigDecimal backlog() {
            return ordered.add(replenished).subtract(shipped).subtract(reserved).subtract(closed);
        }

        public OrderBalance reserve(BigDecimal quantity) {
            if (lineClosed) throw new IllegalArgumentException("订单行已关余，不能预占");
            Quantity.positive(quantity);
            return new OrderBalance(source, ordered, shipped, reserved.add(quantity), closed, returned, replenished, lineClosed);
        }

        OrderBalance settle(BigDecimal dispatched, BigDecimal released) {
            return new OrderBalance(source, ordered, shipped.add(dispatched),
                    reserved.subtract(dispatched).subtract(released), closed, returned, replenished, lineClosed);
        }

        public OrderBalance closeRemainder() {
            if (reserved.signum() != 0) throw new IllegalArgumentException("请先核销或释放通知行预占");
            Quantity.positive(backlog());
            return new OrderBalance(source, ordered, shipped, reserved, closed.add(backlog()), returned, replenished, true);
        }

        public OrderBalance acceptReturn(BigDecimal quantity) {
            return acceptReturn(quantity, false);
        }

        public OrderBalance acceptReturn(BigDecimal quantity, boolean replenishOrderBacklog) {
            if (lineClosed && replenishOrderBacklog) throw new IllegalArgumentException("订单行已关余，不能补发");
            Quantity.positive(quantity);
            return new OrderBalance(source, ordered, shipped, reserved, closed, returned.add(quantity),
                    replenishOrderBacklog ? replenished.add(quantity) : replenished, lineClosed);
        }
    }
}

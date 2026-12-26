package com.bld.erp.inventory.planttransfer;

import java.math.BigDecimal;
import java.util.Optional;

import static java.math.BigDecimal.ZERO;

/** One immutable transfer line. Persist the transition with a version check under the balance locks. */
public final class InTransitTransferPolicy {
    public enum State { DRAFT, DISPATCHED_IN_TRANSIT, RECEIVED, RECEIVED_WITH_VARIANCE, CANCELLED }

    public record Line(String lineId, String productId, String sourceWarehouseId, String targetWarehouseId,
                       BigDecimal dispatchQty) {
        public Line {
            requireId(lineId);
            requireId(productId);
            requireId(sourceWarehouseId);
            requireId(targetWarehouseId);
            if (sourceWarehouseId.equals(targetWarehouseId)) {
                throw new IllegalArgumentException("源仓与目标仓不能相同");
            }
            requirePositiveStock(dispatchQty);
        }
    }

    public record CompletionLine(String productId, String warehouseId, BigDecimal completedQty) {
        public CompletionLine {
            requireId(productId);
            requireId(warehouseId);
            requirePositiveStock(completedQty);
        }
    }

    public record ShortageEvent(Line line, String notifyWarehouseId, BigDecimal receivedQty,
                                BigDecimal shortage, BigDecimal difference) {}

    private final Line line;
    private final State state;
    private final BigDecimal receivedQty;

    private InTransitTransferPolicy(Line line, State state, BigDecimal receivedQty) {
        this.line = line;
        this.state = state;
        this.receivedQty = receivedQty;
    }

    public static InTransitTransferPolicy draft(Line line) {
        if (line == null) throw new IllegalArgumentException("缺少调拨行");
        return new InTransitTransferPolicy(line, State.DRAFT, ZERO);
    }

    /** Availability is the locked qty_available, already net of sales reservations. */
    public InTransitTransferPolicy dispatch(BigDecimal sourceWarehouseAvailable) {
        if (state != State.DRAFT) throw new IllegalStateException("仅草稿可发运");
        requirePositiveStock(sourceWarehouseAvailable);
        if (line.dispatchQty().compareTo(sourceWarehouseAvailable) > 0) {
            throw new IllegalArgumentException("源仓可用库存不足，不能占用销售预留");
        }
        return new InTransitTransferPolicy(line, State.DISPATCHED_IN_TRANSIT, ZERO);
    }

    /** Supply the remaining quantity of this completion line and availability after posting completion. */
    public InTransitTransferPolicy dispatchDirect(CompletionLine completion, BigDecimal availableAfterCompletion) {
        if (completion == null || !line.productId().equals(completion.productId())
                || !line.sourceWarehouseId().equals(completion.warehouseId())
                || line.dispatchQty().compareTo(completion.completedQty()) > 0) {
            throw new IllegalArgumentException("直送须匹配本次完工物料和仓库，且不超过入库数量");
        }
        return dispatch(availableAfterCompletion);
    }

    public InTransitTransferPolicy receive(BigDecimal actual) {
        if (state != State.DISPATCHED_IN_TRANSIT) throw new IllegalStateException("仅在途行可签收");
        requirePositiveStock(actual);
        int compared = actual.compareTo(line.dispatchQty());
        if (compared > 0) throw new IllegalArgumentException("实收不能超过实发");
        return new InTransitTransferPolicy(line, compared == 0 ? State.RECEIVED : State.RECEIVED_WITH_VARIANCE, actual);
    }

    public InTransitTransferPolicy cancel() {
        if (state != State.DRAFT && state != State.DISPATCHED_IN_TRANSIT) {
            throw new IllegalStateException("终态不能撤销");
        }
        return new InTransitTransferPolicy(line, State.CANCELLED, ZERO);
    }

    public Line line() { return line; }
    public State state() { return state; }
    public BigDecimal receivedQty() { return receivedQty; }

    // Net positions relative to the draft. Post only the change between successive positions.
    public BigDecimal sourceDelta() {
        return state == State.DRAFT || state == State.CANCELLED ? ZERO : line.dispatchQty().negate();
    }

    public BigDecimal inTransitQty() {
        return state == State.DISPATCHED_IN_TRANSIT ? line.dispatchQty() : ZERO;
    }

    public BigDecimal shortage() {
        return state == State.RECEIVED_WITH_VARIANCE ? line.dispatchQty().subtract(receivedQty) : ZERO;
    }

    public Optional<ShortageEvent> shortageEvent() {
        if (state != State.RECEIVED_WITH_VARIANCE) return Optional.empty();
        return Optional.of(new ShortageEvent(line, line.sourceWarehouseId(), receivedQty, shortage(), shortage().negate()));
    }

    private static void requireId(String id) {
        if (id == null || id.isBlank() || !id.equals(id.strip())) throw new IllegalArgumentException("无效的业务标识");
    }

    private static void requirePositiveStock(BigDecimal value) {
        if (value == null || value.signum() <= 0 || value.precision() - (long) value.scale() > 14
                || value.stripTrailingZeros().scale() > 4) {
            throw new IllegalArgumentException("库存数量须为正数，整数最多 14 位，小数最多 4 位");
        }
    }
}

package com.bld.erp.sales.lean3doc;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;

/** Compare the requested identity against a locked row, then carry only the locked identity forward. */
public final class ConsolidationPolicy {
    private ConsolidationPolicy() {}

    public record Source(UUID sourceOrderId, UUID sourceOrderLineId, UUID productId) {
        public Source {
            Objects.requireNonNull(sourceOrderId);
            Objects.requireNonNull(sourceOrderLineId);
            Objects.requireNonNull(productId);
        }

        void requireProduct(UUID actual) {
            if (!productId.equals(actual)) throw new IllegalArgumentException("物料与来源订单行不匹配");
        }
    }

    public record LockedPrice(BigDecimal unitPrice, BigDecimal taxRate, boolean taxIncluded) {
        public LockedPrice {
            if (unitPrice.signum() < 0 || taxRate.signum() < 0 || taxRate.compareTo(BigDecimal.valueOf(100)) > 0) {
                throw new IllegalArgumentException("原订单行价格或税率无效");
            }
        }
    }

    public record OrderLine(Source source, UUID customerId, String currency, BigDecimal backlog, LockedPrice price) {
        public OrderLine {
            Objects.requireNonNull(source);
            Objects.requireNonNull(customerId);
            Objects.requireNonNull(price);
            if (currency == null || !List.of("CNY", "USD", "EUR", "HKD", "JPY", "GBP").contains(currency)) {
                throw new IllegalArgumentException("订单币种无效");
            }
            Quantity.check(backlog);
        }

        public UUID productId() { return source.productId(); }
    }

    public record Selection(Source source, BigDecimal quantity) {
        public Selection {
            Objects.requireNonNull(source);
            Quantity.positive(quantity);
        }
    }

    public record NoticeLine(Source source, UUID productId, BigDecimal quantity, LockedPrice price) {
        public NoticeLine {
            source.requireProduct(productId);
            Quantity.positive(quantity);
            Objects.requireNonNull(price);
        }
    }
    public record Notice(UUID customerId, String currency, List<NoticeLine> lines) {}

    public static Notice consolidate(List<OrderLine> snapshots, List<Selection> selections) {
        if (selections.isEmpty()) throw new IllegalArgumentException("请选择来源订单行");
        Map<UUID, OrderLine> byLine = new HashMap<>();
        for (var row : snapshots) {
            if (byLine.putIfAbsent(row.source.sourceOrderLineId, row) != null) {
                throw new IllegalArgumentException("订单行快照重复");
            }
        }
        Map<Source, BigDecimal> totals = new HashMap<>();
        List<NoticeLine> result = new ArrayList<>();
        OrderLine first = null;
        for (var pick : selections) {
            var row = byLine.get(pick.source.sourceOrderLineId);
            if (row == null || !row.source.equals(pick.source)) throw new IllegalArgumentException("来源订单行或物料不匹配");
            if (first == null) first = row;
            if (!first.customerId.equals(row.customerId)) throw new IllegalArgumentException("不同客户不可拼发");
            if (!first.currency.equals(row.currency)) throw new IllegalArgumentException("不同币种不可拼发");
            if (totals.merge(row.source, pick.quantity, BigDecimal::add).compareTo(row.backlog) > 0) {
                throw new IllegalArgumentException("超过原订单行可发余量");
            }
            result.add(new NoticeLine(row.source, row.productId(), pick.quantity, row.price));
        }
        return new Notice(first.customerId, first.currency, List.copyOf(result));
    }
}

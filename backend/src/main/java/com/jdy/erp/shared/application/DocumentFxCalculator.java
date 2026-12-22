package com.jdy.erp.shared.application;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.ArrayList;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

public final class DocumentFxCalculator {
    private DocumentFxCalculator() {}

    public enum Currency { CNY, USD, EUR, HKD, JPY, GBP }

    public static Currency currency(String code) {
        try {
            return Currency.valueOf(code == null ? "CNY" : code);
        } catch (IllegalArgumentException e) {
            throw invalid("币种无效");
        }
    }

    public static BigDecimal rate(Currency currency, BigDecimal input) {
        if (input == null && currency == Currency.CNY) input = BigDecimal.ONE;
        if (currency == null || input == null || input.signum() <= 0 || input.scale() > 6
                || input.compareTo(BigDecimal.TEN.pow(12)) >= 0
                || currency == Currency.CNY && input.compareTo(BigDecimal.ONE) != 0)
            throw invalid("人民币汇率必须为1，外币请填写有效汇率");
        return input.setScale(6);
    }

    private static ResponseStatusException invalid(String message) {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, message);
    }

    public record Amount(BigDecimal net, BigDecimal gross) {
        public Amount {
            net = net.setScale(2, RoundingMode.HALF_UP);
            gross = gross.setScale(2, RoundingMode.HALF_UP);
            if (net.precision() > 18 || gross.precision() > 18) throw invalid("金额溢出");
        }
        public BigDecimal tax() { return gross.subtract(net); }
        public Amount add(Amount other) { return new Amount(net.add(other.net), gross.add(other.gross)); }
        public Amount subtract(Amount other) { return new Amount(net.subtract(other.net), gross.subtract(other.gross)); }
        public Amount convert(BigDecimal fx) { return new Amount(net.multiply(fx), gross.multiply(fx)); }
        public Amount negate() { return new Amount(net.negate(), gross.negate()); }
        private boolean valid() { return net.signum() >= 0 && tax().signum() >= 0; }

        public Amount refund(BigDecimal quantity, BigDecimal previousQty, BigDecimal qty, Amount previous) {
            var cumulative = previousQty.add(qty);
            if (previousQty.signum() < 0 || qty.signum() <= 0 || cumulative.compareTo(quantity) > 0)
                throw invalid("退货数量超出可退范围");
            var target = cumulative.compareTo(quantity) == 0 ? this : new Amount(
                net.multiply(cumulative).divide(quantity, 2, RoundingMode.HALF_UP),
                gross.multiply(cumulative).divide(quantity, 2, RoundingMode.HALF_UP));
            var result = target.subtract(previous);
            if (!result.valid() || !subtract(target).valid()) throw invalid("分次退货金额超出可退范围");
            return result;
        }
    }

    public record Allocation(Amount header, List<Amount> lines) {}

    /** Input is in line_no order. Allocate only to a priced, nonzero line. */
    public static Allocation allocate(List<Amount> lines, BigDecimal fx) {
        if (fx.signum() <= 0) throw invalid("汇率必须为正");
        var total = new Amount(BigDecimal.ZERO, BigDecimal.ZERO);
        var sum = total;
        var converted = new ArrayList<Amount>();
        for (var line : lines) {
            if (!line.valid()) throw invalid("金额符号不一致");
            total = total.add(line);
            var base = line.convert(fx);
            converted.add(base);
            sum = sum.add(base);
        }
        var header = total.convert(fx);
        var delta = header.subtract(sum);
        for (int i = lines.size() - 1; !header.equals(sum) && i >= 0; i--) {
            var adjusted = converted.get(i).add(delta);
            if (lines.get(i).gross.signum() > 0 && adjusted.valid()) {
                sum = sum.subtract(converted.set(i, adjusted)).add(adjusted);
            }
        }
        if (!header.equals(sum)) throw invalid("本位币尾差无法分配");
        return new Allocation(header, List.copyOf(converted));
    }
}

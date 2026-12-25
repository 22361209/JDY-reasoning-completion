package com.bld.erp.shared.application;

import java.math.BigDecimal;
import java.math.RoundingMode;

import org.springframework.stereotype.Component;

@Component
public class TaxAmountCalculator {
    private static final BigDecimal DEFAULT_TAX_RATE = new BigDecimal("13");

    public TaxAmounts calculate(BigDecimal qty, BigDecimal unitPrice, BigDecimal taxRate) {
        return calculate(qty, unitPrice, taxRate, false);
    }

    public TaxAmounts calculate(BigDecimal qty, BigDecimal price, BigDecimal taxRate, boolean included) {
        var rate = taxRate == null ? DEFAULT_TAX_RATE : taxRate;
        if (qty == null || qty.signum() < 0 || price == null || price.signum() < 0
                || price.scale() > 6 || price.compareTo(BigDecimal.TEN.pow(12)) >= 0
                || rate.scale() > 4 || rate.signum() < 0 || rate.compareTo(BigDecimal.valueOf(100)) > 0)
            throw new org.springframework.web.server.ResponseStatusException(
                org.springframework.http.HttpStatus.BAD_REQUEST, "数量、单价或税率无效");
        var factor = BigDecimal.ONE.add(rate.movePointLeft(2));
        var entered = scaleMoney(qty.multiply(price));
        var net = included ? entered.divide(factor, 2, RoundingMode.HALF_UP) : entered;
        var gross = included ? entered : scaleMoney(net.multiply(factor));
        var amounts = new DocumentFxCalculator.Amount(net, gross);
        return new TaxAmounts(rate, net, amounts.tax(), gross,
            included ? price.divide(factor, 6, RoundingMode.HALF_UP) : price.setScale(6),
            included ? price.setScale(6) : price.multiply(factor).setScale(6, RoundingMode.HALF_UP),
            price.setScale(6));
    }

    private BigDecimal scaleMoney(BigDecimal value) {
        return value.setScale(2, RoundingMode.HALF_UP);
    }

    public record TaxAmounts(
        BigDecimal taxRate,
        BigDecimal amount,
        BigDecimal taxAmount,
        BigDecimal priceTaxTotal,
        BigDecimal unitPrice,
        BigDecimal taxInclusiveUnitPrice,
        BigDecimal originalUnitPrice
    ) {
    }
}

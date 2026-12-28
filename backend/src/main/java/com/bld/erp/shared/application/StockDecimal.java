package com.bld.erp.shared.application;

import java.math.BigDecimal;
import java.math.RoundingMode;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

/** The numeric(18,s) contract must hold before any multiplication or subtraction. */
public final class StockDecimal {
    private StockDecimal() {}

    public static BigDecimal quantity(BigDecimal value, String label) {
        return checked(value, 4, label);
    }

    public static BigDecimal price(BigDecimal value) {
        return checked(value, 6, "单价或单位成本");
    }

    public static BigDecimal amount(BigDecimal qty, BigDecimal price) {
        var result = qty.multiply(price).setScale(2, RoundingMode.HALF_UP);
        if (result.precision() > 18)
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "金额最多支持 16 位整数");
        return result;
    }

    private static BigDecimal checked(BigDecimal value, int scale, String label) {
        if (value == null || value.signum() < 0)
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, label + "不能为空或小于 0");
        var normalized = value.stripTrailingZeros();
        if (normalized.scale() > scale || (long) normalized.precision() - normalized.scale() > 18 - scale)
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                label + "最多支持 " + scale + " 位小数及 " + (18 - scale) + " 位整数");
        return normalized.setScale(scale);
    }
}

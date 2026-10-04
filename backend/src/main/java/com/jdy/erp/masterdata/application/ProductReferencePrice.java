package com.jdy.erp.masterdata.application;

import java.math.BigDecimal;

import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

/** Exact NUMERIC(18,6) input for the three product reference prices only. */
public final class ProductReferencePrice {
    private static final BigDecimal MAXIMUM = new BigDecimal("999999999999.999999");

    private ProductReferencePrice() {}

    static BigDecimal parse(String text, String label) {
        if (text == null || !text.matches("[0-9]+(?:\\.[0-9]{1,6})?")) {
            throw invalid(label);
        }
        return validate(new BigDecimal(text), label);
    }

    public static BigDecimal validate(BigDecimal value, String label) {
        if (value.signum() < 0 || value.scale() > 6 || value.compareTo(MAXIMUM) > 0) {
            throw invalid(label);
        }
        return value;
    }

    private static ResponseStatusException invalid(String label) {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST,
            label + "必须为不大于 999999999999.999999 的非负十进制数，最多保留六位小数");
    }
}

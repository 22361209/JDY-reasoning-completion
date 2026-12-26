package com.bld.erp.sales.lean3doc;

import java.math.BigDecimal;

/** Sales quantities are numeric(18,4). Reject loss of precision instead of rounding to capacity. */
final class Quantity {
    private Quantity() {}

    static void check(BigDecimal value) {
        if (value == null || value.signum() < 0 || value.stripTrailingZeros().scale() > 4
                || value.compareTo(BigDecimal.TEN.pow(14)) >= 0) {
            throw new IllegalArgumentException("数量必须非负，最多十四位整数、四位小数");
        }
    }

    static void positive(BigDecimal value) {
        check(value);
        if (value.signum() == 0) throw new IllegalArgumentException("本次数量必须大于零");
    }
}

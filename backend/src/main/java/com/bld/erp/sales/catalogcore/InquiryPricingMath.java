package com.bld.erp.sales.catalogcore;

import java.math.BigDecimal;
import static java.math.RoundingMode.HALF_UP;

public final class InquiryPricingMath {
    private InquiryPricingMath() {}
    private static final BigDecimal TAX_FACTOR = new BigDecimal("1.1");
    public enum Mode { UNPRICED, TAX_INCLUDED, TAX_EXCLUDED, USD }
    // Only fields allowed on an external receipt. No cost or internal remarks in this type.
    public record Quote(Mode mode, BigDecimal amount, String taxIncludedNote) {}

    public static Quote quote(Mode mode, BigDecimal included, BigDecimal exchangeRate, String publicTaxNote) {
        if (mode == Mode.UNPRICED) return new Quote(mode, null, null);
        if (included == null || included.signum() < 0) throw new IllegalArgumentException("含税单价无效");
        return switch (mode) {
            case TAX_INCLUDED -> new Quote(mode, included, publicTaxNote);
            case TAX_EXCLUDED -> new Quote(mode, included.divide(TAX_FACTOR, 0, HALF_UP), null);
            case USD -> {
                if (exchangeRate == null || exchangeRate.signum() <= 0)
                    throw new IllegalArgumentException("汇率必须为正数");
                yield new Quote(mode, included.divide(TAX_FACTOR.multiply(exchangeRate), 2, HALF_UP), null);
            }
            case UNPRICED -> throw new IllegalStateException();
        };
    }
}

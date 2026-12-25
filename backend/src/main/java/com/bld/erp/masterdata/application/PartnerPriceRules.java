package com.bld.erp.masterdata.application;

import com.bld.erp.shared.application.DocumentFxCalculator.Currency;
import com.bld.erp.shared.application.OperationReason;
import java.math.BigDecimal;
import java.util.Objects;
import java.util.regex.Pattern;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

final class PartnerPriceRules {
    private PartnerPriceRules() {}

    enum AuditSource { MANUAL, IMPORT, BATCH }

    static Currency currency(String code) {
        if (code == null) throw new IllegalArgumentException("币种必填");
        return Currency.valueOf(code);
    }

    static final int SCALE = 6;
    private static final int TAX_SCALE = 4;
    private static final BigDecimal LIMIT = BigDecimal.TEN.pow(12);
    private static final Pattern PRICE = Pattern.compile("[0-9]{1,12}([.][0-9]{1," + SCALE + "})?");
    private static final Pattern RATE = Pattern.compile("[0-9]{1,3}([.][0-9]{1," + TAX_SCALE + "})?");

    static boolean priceLiteral(String value) {
        return value != null && PRICE.matcher(value).matches();
    }

    static boolean rateLiteral(String value) {
        return value != null && RATE.matcher(value).matches();
    }

    static boolean validPrice(BigDecimal value) {
        return value != null && value.scale() <= SCALE && value.signum() >= 0 && value.compareTo(LIMIT) < 0;
    }

    static boolean validRate(BigDecimal value) {
        return value != null && value.scale() <= TAX_SCALE && value.signum() >= 0
            && value.compareTo(BigDecimal.valueOf(100)) <= 0;
    }

    // Include legacy Unicode whitespace (notably NEL) even behind zero-width boundary characters.
    // Strip mixed runs before clean checks the UTF-16 length. Never remove interior characters.
    private static boolean boundary(char c) {
        return c == 0x85 || Character.isWhitespace(c) || Character.isSpaceChar(c)
            || c == 0xfeff || c >= 0x200b && c <= 0x200d;
    }

    static String requiredReason(String input) {
        String value = Objects.toString(input, "");
        String previous;
        do {
            previous = value;
            int start = 0, end = value.length();
            while (start < end && boundary(value.charAt(start))) start++;
            while (end > start && boundary(value.charAt(end - 1))) end--;
            value = OperationReason.clean(value.substring(start, end));
        } while (!value.equals(previous));
        if (value.isEmpty()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "调价原因不能为空");
        return value;
    }
}

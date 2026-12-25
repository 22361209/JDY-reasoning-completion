package com.bld.erp.masterdata.application;

import com.bld.erp.system.tenant.TenantJdbc;
import java.util.List;
import java.util.regex.Pattern;

/** Preserve exact master identities. Vehicle and OE search keys belong to FitmentNormalizer. */
final class MasterCodePolicy {
    private MasterCodePolicy() {}

    static String internal(String code) {
        return code == null ? "" : code.trim();
    }

    // Workbook cells already passed text-only checks. Keep their case, punctuation and leading zeros.
    static String importInternal(String value) {
        return stripUnicodeWhitespace(value);
    }

    private static boolean whitespace(char c) {
        return Character.isWhitespace(c) || Character.isSpaceChar(c) || c == 0x85;
    }

    static String stripUnicodeWhitespace(String value) {
        if (value == null) return "";
        int start = 0, end = value.length();
        while (start < end && whitespace(value.charAt(start))) start++;
        while (end > start && whitespace(value.charAt(end - 1))) end--;
        return value.substring(start, end);
    }

    private static final Pattern EXPONENT = Pattern.compile("(?i)[+-]?(?:[0-9]+(?:[.][0-9]*)?|[.][0-9]+)e[+-]?[0-9]+");

    static boolean invalidImportCode(String value) {
        return value == null || value.isBlank() || EXPONENT.matcher(value).matches();
    }

    static String externalKey(TenantJdbc db, String code) {
        return db.queryForObject("SELECT partner_code_norm(?)", String.class, code);
    }

    static List<String> externalKeys(TenantJdbc db, List<String> codes) {
        return db.queryForList("""
            SELECT partner_code_norm(v) FROM unnest(?::text[]) WITH ORDINALITY t(v,n) ORDER BY n
            """, String.class, (Object) codes.toArray(String[]::new));
    }
}

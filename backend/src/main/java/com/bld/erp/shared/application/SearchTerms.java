package com.bld.erp.shared.application;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

/** Repeated parameters are literal phrases. Only legacy list/report keywords split on whitespace. */
public final class SearchTerms {
    private SearchTerms() {}

    public static List<String> parse(List<String> values) {
        if (values == null) return List.of();
        if (values.size() > 32)
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "搜索参数最多 32 项");
        var terms = new LinkedHashMap<String, String>();
        for (String raw : values) {
            if (raw == null) continue;
            if (raw.length() > 400)
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "搜索参数原文最多 400 个字符");
            String term = raw.replace("\u200B", "").replace("\uFEFF", "")
                .replaceAll("^[\\p{javaWhitespace}\\p{Z}\u0085]+|[\\p{javaWhitespace}\\p{Z}\u0085]+$", "");
            if (term.isEmpty()) continue;
            if (term.length() > 100 || term.indexOf('\0') >= 0)
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "每项搜索条件限 100 个字符，不能含空字符");
            terms.putIfAbsent(term.toLowerCase(Locale.ROOT), term);
            if (terms.size() > 8)
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "最多叠加 8 个搜索条件");
        }
        return List.copyOf(terms.values());
    }

    /** PostgreSQL text[] for endpoints where the old q was one literal substring. */
    public static String[] whole(List<String> values, String legacy) {
        rejectNul(legacy);
        var terms = parse(values);
        if (!terms.isEmpty()) return terms.toArray(String[]::new);
        if (legacy != null && legacy.length() > 200)
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "关键词限 200 个字符");
        return legacy == null || legacy.isBlank() ? new String[0] : new String[]{legacy.strip()};
    }

    public static void rejectNul(String value) {
        if (value != null && value.indexOf('\0') >= 0)
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "关键词不能含空字符");
    }

    public static boolean literalOnly(String term) {
        return term.indexOf('_') >= 0 || term.indexOf('%') >= 0 || term.indexOf('\\') >= 0;
    }

    /** Keep positions aligned with unnest. A null key disables normalized OE and vehicle matching. */
    public static String[] fitmentKeys(String[] terms, boolean explicit) {
        var keys = terms.clone();
        if (explicit) for (int i = 0; i < keys.length; i++)
            if (literalOnly(keys[i])) keys[i] = null;
        return keys;
    }

    /** Bound parameter for LIKE / ILIKE with explicit backslash escape. */
    public static String containsPattern(String term) {
        return "%" + term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%";
    }
}

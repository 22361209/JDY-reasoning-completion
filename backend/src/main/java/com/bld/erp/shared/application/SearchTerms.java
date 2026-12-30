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
        var terms = new LinkedHashMap<String, String>();
        for (String raw : values) {
            if (raw == null || raw.isBlank()) continue;
            String term = raw.strip();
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
        var terms = parse(values);
        if (!terms.isEmpty()) return terms.toArray(String[]::new);
        return legacy == null || legacy.isBlank() ? new String[0] : new String[]{legacy.strip()};
    }

    /** PostgreSQL's default LIKE escape is backslash. */
    public static String containsPattern(String term) {
        return "%" + term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%";
    }
}

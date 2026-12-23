package com.jdy.erp.production.application;

import java.util.regex.Pattern;

/** Expands column references in static read templates only. No user input or write projections. */
public final class ProductionSnapshotSql {
    private ProductionSnapshotSql() {}

    private static final Pattern COLUMN = Pattern.compile(
        "\\{(display|current):([a-z][a-z0-9_]*\\.[a-z][a-z0-9_]*)(?::([A-Za-z]+))?}");

    public static String read(String template) {
        return project(template,true);
    }

    static String project(String template, boolean display) {
        return COLUMN.matcher(template).replaceAll(match -> {
            String field = match.group(2);
            if ("display".equals(match.group(1))) {
                if (!display) return field;
                return "COALESCE(NULLIF(btrim(" + field + "::text), ''), '历史未留存')";
            }
            String alias = match.group(3);
            if (alias == null || !alias.startsWith("current")) throw new IllegalArgumentException("缺少现名参考列");
            return field + " AS \"" + alias + "\"";
        });
    }
}

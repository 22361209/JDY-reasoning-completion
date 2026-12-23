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
                String prefix=field.substring(0,field.indexOf('.')+1);
                String value="NULLIF(btrim(" + field + "::text), '')";
                String missing="COALESCE("+value+", '历史未留存')";
                if (field.endsWith(".auditor_name_snapshot"))
                    return "CASE WHEN "+prefix+"status='DRAFT' OR "+prefix+
                        "auditor_snapshot_origin='NOT_APPLICABLE' THEN '' ELSE "+missing+" END";
                if (field.endsWith(".product_spec_snapshot"))
                    return "CASE WHEN "+prefix+"product_snapshot_origin IN ('CAPTURED','INHERITED','NOT_APPLICABLE') "+
                        "THEN COALESCE("+value+", '') ELSE "+missing+" END";
                return missing;
            }
            String alias = match.group(3);
            if (alias == null || !alias.startsWith("current")) throw new IllegalArgumentException("缺少现名参考列");
            return field + " AS \"" + alias + "\"";
        });
    }
}

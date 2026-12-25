package com.bld.erp.system.application.list;

import java.util.List;
import java.util.Map;

public record ListQueryResult(
    int page,
    int pageSize,
    String view,
    String sortField,
    String sortOrder,
    long total,
    String snapshotToken,
    List<Map<String, ?>> rows,
    List<Map<String, ?>> totals
) {
    public ListQueryResult(int page, int pageSize, String view, String sortField, String sortOrder,
                           long total, String snapshotToken, List<Map<String, ?>> rows) {
        this(page, pageSize, view, sortField, sortOrder, total, snapshotToken, rows, List.of());
    }

    public ListQueryResult(
        int page,
        int pageSize,
        String view,
        String sortField,
        String sortOrder,
        long total,
        List<Map<String, ?>> rows
    ) {
        this(page, pageSize, view, sortField, sortOrder, total, "", rows);
    }
}

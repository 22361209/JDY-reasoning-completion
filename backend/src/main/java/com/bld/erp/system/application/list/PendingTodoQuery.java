package com.bld.erp.system.application.list;

import java.util.Map;
import java.util.Set;

import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

/** Fixed live-list predicates for the three actionable homepage todos. */
public final class PendingTodoQuery {
    static final String FILTER = "pendingTodo";
    private static final Set<String> LIST_KEYS = Set.of(
        "purchase-order-form-list", "sales-order-form-list",
        "production-task-list", "production-task-form-list"
    );

    // The purchase quantity query already applies audited/open/unfrozen header
    // and line states, and the established replenishment/historical-review basis.
    public static final String PURCHASE_LINE = "q.source_executable AND q.remaining_qty > 0 AND NOT q.invalid_basis";
    static final String PURCHASE_HEADER = "COALESCE(extra.pending_receipt, FALSE)";
    static final String SALES_LINE = "l.line_close_status = 'OPEN' AND NOT l.line_closed AND l.line_frozen_status = 'NORMAL'"
        + " AND l.qty + COALESCE(l.reship_qty, 0) - COALESCE(l.closed_short_qty, 0) > COALESCE(l.shipped_qty, 0)";
    public static final String SALES_HEADER = executable("so")
        + " AND EXISTS (SELECT 1 FROM sales_order_line l WHERE l.order_id = so.id AND " + SALES_LINE + ")";
    public static final String SALES_DETAIL = executable("so") + " AND " + SALES_LINE;
    // Each execution identity has its own balance. A parent document is pending if any line is pending.
    public static final String PRODUCTION_PENDING_LINES = """
        SELECT b.task_id,b.id,b.due_date
        FROM production_task_parent_balance b JOIN production_task task ON task.id=b.id
        WHERE NOT b.closed AND NOT b.frozen AND b.completed_qty + b.scrap_qty < b.planned_qty
          AND %s
        """.formatted(executable("task"));

    static String productionTask(boolean byLine) {
        return "EXISTS (SELECT FROM (" + PRODUCTION_PENDING_LINES + ") pending WHERE pending."
            + (byLine ? "id" : "task_id") + "=t.id)";
    }

    private PendingTodoQuery() { }

    static String asText(String predicate) {
        return "CASE WHEN " + predicate + " THEN 'true' ELSE 'false' END";
    }

    static void validate(String listKey, Map<String, Map<String, String>> filters) {
        if (!filters.containsKey(FILTER)) return;
        var filter = filters.get(FILTER);
        if (!LIST_KEYS.contains(listKey) || filter == null
            || !"等于".equals(filter.get("operator")) || !"true".equals(filter.get("value"))) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                "pendingTodo requires a supported order/task list and the exact filter 等于 true");
        }
    }

    private static String executable(String alias) {
        return alias + ".status = 'AUDITED' AND " + alias + ".close_status = 'OPEN' AND " + alias + ".frozen_status = 'NORMAL'";
    }
}

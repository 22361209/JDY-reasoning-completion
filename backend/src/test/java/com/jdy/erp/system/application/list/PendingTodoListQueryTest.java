package com.jdy.erp.system.application.list;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.jdy.erp.system.security.CurrentPermissionService;
import org.junit.jupiter.params.provider.CsvSource;

import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.mockito.ArgumentMatchers.anyString;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.server.ResponseStatusException;

class PendingTodoListQueryTest {
    private static final String FILTER = "{\"pendingTodo\":{\"operator\":\"等于\",\"value\":\"true\"}}";
    private final ListQuerySupport support = new ListQuerySupport(new ObjectMapper());
    private final ListQueryContractRegistry registry = new ListQueryContractRegistry();

    @ParameterizedTest
    @ValueSource(strings = {"purchase-order-form-list", "sales-order-form-list", "production-task-list", "production-task-form-list"})
    void acceptsOnlyTheSharedTodoContractOnAllSupportedLists(String key) {
        assertThat(support.columnFilters(request(key, "header", FILTER, 1, 1, false)))
            .containsEntry("pendingTodo", Map.of("operator", "等于", "value", "true"));
    }

    @ParameterizedTest
    @ValueSource(strings = {"product-master-list", "purchase-in-list", "task-track-report", "sales-order-source-selector"})
    void rejectsTodoFilterOnOtherLists(String key) {
        assertThatThrownBy(() -> support.columnFilters(request(key, "header", FILTER, 1, 1, false)))
            .isInstanceOf(ResponseStatusException.class).hasMessageContaining("400 BAD_REQUEST");
    }

    @ParameterizedTest
    @ValueSource(strings = {
        "{\"pendingTodo\":null}",
        "{\"pendingTodo\":{\"value\":\"true\"}}",
        "{\"pendingTodo\":{\"operator\":\"包含\",\"value\":\"true\"}}",
        "{\"pendingTodo\":{\"operator\":\"不等于\",\"value\":\"false\"}}",
        "{\"pendingTodo\":{\"operator\":\"等于\",\"value\":\"false\"}}",
        "{\"pendingTodo\":{\"operator\":\"等于\",\"value\":\"true OR 1=1\"}}"
    })
    void rejectsAmbiguousOrBroadenedTodoFilters(String filters) {
        assertThatThrownBy(() -> support.columnFilters(request("sales-order-form-list", "header", filters, 1, 1, false)))
            .isInstanceOf(ResponseStatusException.class).hasMessageContaining("400 BAD_REQUEST");
    }

    @Test
    void ordinaryFiltersAndLegacyStatusStayUnchanged() {
        var filters = "{\"billNo\":{\"operator\":\"包含\",\"value\":\"A221\"}}";
        assertThat(support.columnFilters(request("product-master-list", "header", filters, 1, 1, false)))
            .containsOnlyKeys("billNo");
    }

    @Test
    void salesCountAndPageUseTheIdenticalAuditedOpenLinePredicateBeforePagination() {
        var jdbc = new CapturingJdbc();
        var adapter = new SalesOrderListQueryAdapter(jdbc);
        var request = request("sales-order-form-list", "header", FILTER, 2, 200, false);
        adapter.query(request, registry.contractFor(request.listKey(), "header"), support, (key, view, size) -> List.of());
        assertThat(jdbc.sql).hasSize(2);
        var count = jdbc.sql.getFirst();
        var page = jdbc.sql.getLast();
        assertThat(count.substring(count.indexOf(" WHERE 1 = 1")))
            .isEqualTo(page.substring(page.indexOf(" WHERE 1 = 1"), page.lastIndexOf(" ORDER BY ")));
        assertThat(count).contains(PendingTodoQuery.SALES_HEADER).doesNotContain("noticed_qty", "delivery_notice", "LIMIT");
        assertThat(page).contains("AS \"pendingTodo\"", "LIMIT ? OFFSET ?");
        assertThat(jdbc.args.getFirst()).containsExactly("true");
        assertThat(jdbc.args.getLast()).containsExactly("true", 200, 200);
    }

    @Test
    void salesDetailUsesTheSameLineEligibilityWithoutSubtractingNotices() {
        var jdbc = new CapturingJdbc();
        var request = request("sales-order-form-list", "detail", FILTER, 1, 1, false);
        new SalesOrderListQueryAdapter(jdbc).query(request, registry.contractFor(request.listKey(), "detail"), support, (key, view, size) -> List.of());
        assertThat(jdbc.sql).allSatisfy(sql -> assertThat(sql)
            .contains(PendingTodoQuery.SALES_DETAIL).doesNotContain("noticed_qty", "delivery_notice"));
    }

    @ParameterizedTest
    @ValueSource(strings = {"purchase-order-form-list", "production-task-list", "production-task-form-list"})
    void defaultListCountsAndRowsShareOneFilteredSqlRelationWithBoundedPages(String key) {
        var jdbc = new CapturingJdbc();
        var request = request(key, "header", FILTER, 1, 1, false);
        new StubListSeedRowsProvider(jdbc, null).queryPage(request, registry.contractFor(key, "header"), support);
        assertThat(jdbc.sql).hasSize(1);
        assertThat(jdbc.sql.getFirst()).contains("AS \"pendingTodo\"", "filtered AS MATERIALIZED", "FROM filtered", "LIMIT ? OFFSET ?");
        assertThat(jdbc.args.getFirst()).containsExactly("pendingTodo", "true", 1, 0L);
        if (key.startsWith("purchase")) {
            assertThat(jdbc.sql.getFirst()).contains("BOOL_OR(" + PendingTodoQuery.PURCHASE_LINE + ")", "credited_return_qty", "pending_review_qty");
        } else {
            assertThat(jdbc.sql.getFirst()).contains(PendingTodoQuery.PRODUCTION_TASK);
        }
    }

    @Test
    void exportReusesTheSamePredicateWithoutPageLimit() {
        var jdbc = new CapturingJdbc();
        var request = request("purchase-order-form-list", "header", FILTER, 1, 1, true);
        new StubListSeedRowsProvider(jdbc, null).queryPage(request, registry.contractFor(request.listKey(), "header"), support);
        assertThat(jdbc.sql.getFirst()).contains(PendingTodoQuery.PURCHASE_LINE).doesNotContain("LIMIT ? OFFSET ?");
        assertThat(jdbc.args.getFirst()).containsExactly("pendingTodo", "true");
    }

    @ParameterizedTest
    @CsvSource({"purchase-order-form-list,purchase.order.read", "sales-order-form-list,sales.order.read",
        "production-task-list,production.task.read", "production-task-form-list,production.task.read"})
    void todoListAndExportKeepExistingExactReadPermission(String key, String permission) {
        var granted = new HashSet<String>();
        var permissions = mock(CurrentPermissionService.class);
        when(permissions.hasPermission(anyString())).thenAnswer(call -> granted.contains(call.getArgument(0)));
        var guard = new ListStubStateGuard(registry, permissions);
        assertThatThrownBy(() -> guard.assertReadable(key)).isInstanceOf(ResponseStatusException.class).hasMessageContaining("403 FORBIDDEN");
        granted.add(permission.replace(".read", ".audit"));
        assertThatThrownBy(() -> guard.assertReadable(key)).isInstanceOf(ResponseStatusException.class).hasMessageContaining("403 FORBIDDEN");
        granted.add(permission);
        guard.assertReadable(key);
        guard.assertExportable(key, "current");
        granted.clear();
        assertThatThrownBy(() -> guard.assertExportable(key, "current")).isInstanceOf(ResponseStatusException.class).hasMessageContaining("403 FORBIDDEN");
    }

    private ListQueryRequest request(String key, String view, String filters, int page, int size, boolean export) {
        return new ListQueryRequest(key, "", "", page, size, view, "", "asc", filters,
            "", "", "", "", "", "current", "", "", export);
    }

    private static class CapturingJdbc extends JdbcTemplate {
        final List<String> sql = new ArrayList<>();
        final List<List<Object>> args = new ArrayList<>();

        @Override
        public <T> T queryForObject(String statement, Class<T> type, Object... values) {
            sql.add(statement); args.add(List.of(values));
            return type.cast(0L);
        }

        @Override
        public List<Map<String, Object>> queryForList(String statement, Object... values) {
            sql.add(statement); args.add(List.of(values));
            return statement.contains("__jdy_total") ? List.of(Map.of("__jdy_total", 0L)) : List.of();
        }
    }
}

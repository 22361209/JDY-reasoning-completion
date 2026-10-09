package com.jdy.erp.system.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doCallRealMethod;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

import com.jdy.erp.system.application.list.ListExportColumnProvider;
import com.jdy.erp.system.application.list.ListQueryContractRegistry;
import com.jdy.erp.system.application.list.ListQueryRequest;
import com.jdy.erp.system.application.list.ListQueryResult;
import com.jdy.erp.system.application.list.ListQueryService;
import com.jdy.erp.system.application.list.ListSeedRowsProvider;
import com.jdy.erp.system.application.list.ListStubStateGuard;
import com.jdy.erp.system.application.list.OperationLogListQueryAdapter;
import com.jdy.erp.system.security.CurrentPermissionService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.ArgumentCaptor;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

/** Standalone HTTP boundary checks: no application context or database is started. */
class BomListPermissionTest {
    private final Set<String> granted = new HashSet<>();
    private final CurrentPermissionService permissions = mock(CurrentPermissionService.class);
    private final ListQueryService queries = mock(ListQueryService.class);
    private final ListSeedRowsProvider rows = mock(ListSeedRowsProvider.class);
    private final OperationLogListQueryAdapter operationLogs = mock(OperationLogListQueryAdapter.class);
    private MockMvc mvc;

    @BeforeEach
    void setUp() {
        when(permissions.hasPermission(anyString()))
            .thenAnswer(call -> granted.contains(call.getArgument(0, String.class)));
        doCallRealMethod().when(permissions).requirePermission(anyString());
        when(queries.query(any(), eq(rows))).thenAnswer(call -> {
            var request = call.getArgument(0, ListQueryRequest.class);
            return new ListQueryResult(request.page(), request.pageSize(), request.view(),
                request.sortField(), request.sortOrder(), 1,
                List.<Map<String, ?>>of(Map.of("code", "A222-BOM", "name", "A222 BOM")));
        });
        mvc = MockMvcBuilders.standaloneSetup(new ListStubController(
            queries, rows, new ListExportColumnProvider(),
            new ListStubStateGuard(new ListQueryContractRegistry(), permissions), operationLogs
        )).build();
    }

    @ParameterizedTest
    @CsvSource({
        "/api/lists/bom-list,header", "/api/lists/bom-list,detail",
        "/api/lists/bom-list/export.csv,header", "/api/lists/bom-list/export.csv,detail"
    })
    void bomListAndCsvDenyBeforeReadingData(String path, String view) throws Exception {
        mvc.perform(get(path).param("view", view)).andExpect(status().isForbidden());

        verify(permissions).requirePermission("master.data.manage");
        verifyNoInteractions(queries, rows, operationLogs);
    }

    @ParameterizedTest
    @ValueSource(strings = {
        "production.task.read", "production.document.read", "inventory.stock.view",
        "system.role_permission.manage", "purchase.order.read"
    })
    void unrelatedGrantsCannotReadOrExportBoms(String unrelatedPermission) throws Exception {
        granted.add(unrelatedPermission);
        assertListAndCsvStatus("bom-list", 403);

        verify(permissions, times(2)).requirePermission("master.data.manage");
        verifyNoInteractions(queries, rows, operationLogs);
    }

    @ParameterizedTest
    @ValueSource(strings = {"header", "detail"})
    void existingMasterDataGrantPreservesListAndCsvQueries(String view) throws Exception {
        granted.add("master.data.manage");
        mvc.perform(get("/api/lists/bom-list").param("view", view)
                .param("keyword", "A222").param("page", "2").param("pageSize", "20")
                .param("sortField", "code").param("sortOrder", "desc"))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.rows[0].code").value("A222-BOM"))
            .andExpect(jsonPath("$.total").value(1))
            .andExpect(jsonPath("$.page").value(2))
            .andExpect(jsonPath("$.view").value(view));
        mvc.perform(get("/api/lists/bom-list/export.csv").param("view", view)
                .param("keyword", "A222").param("pageSize", "20")
                .param("sortField", "code").param("sortOrder", "desc"))
            .andExpect(status().isOk())
            .andExpect(content().contentTypeCompatibleWith("text/csv"))
            .andExpect(header().string("Content-Disposition", "attachment; filename=\"bom-list-export.csv\""))
            .andExpect(content().string(org.hamcrest.Matchers.containsString("A222-BOM")));

        var request = ArgumentCaptor.forClass(ListQueryRequest.class);
        verify(queries, times(2)).query(request.capture(), eq(rows));
        assertThat(request.getAllValues()).allSatisfy(value -> {
            assertThat(value.listKey()).isEqualTo("bom-list");
            assertThat(value.view()).isEqualTo(view);
            assertThat(value.keyword()).isEqualTo("A222");
            assertThat(value.pageSize()).isEqualTo(20);
            assertThat(value.sortField()).isEqualTo("code");
            assertThat(value.sortOrder()).isEqualTo("desc");
        });
        assertThat(request.getAllValues().get(0).exportMode()).isFalse();
        assertThat(request.getAllValues().get(1).exportMode()).isTrue();
        verify(permissions, times(2)).requirePermission("master.data.manage");
        verifyNoInteractions(rows, operationLogs);
    }

    @Test
    void removingExistingGrantImmediatelyDeniesBothRoutes() throws Exception {
        granted.add("master.data.manage");
        assertListAndCsvStatus("bom-list", 200);
        granted.clear();
        assertListAndCsvStatus("bom-list", 403);

        verify(queries, times(2)).query(any(), eq(rows));
        verify(permissions, times(4)).requirePermission("master.data.manage");
    }

    @ParameterizedTest
    @CsvSource({
        "kit-analysis-list,production.task.read", "task-track-report,production.task.read",
        "production-plan-list,production.task.read", "production-task-form-list,production.task.read",
        "material-return-form-list,production.document.read"
    })
    void relatedProductionReadsKeepTheirExistingPermission(String key, String permission) throws Exception {
        granted.add("master.data.manage");
        assertListAndCsvStatus(key, 403);
        granted.clear();
        granted.add(permission);
        assertListAndCsvStatus(key, 200);

        verify(queries, times(2)).query(any(), eq(rows));
        verify(permissions, never()).hasPermission("master.data.manage");
    }

    @Test
    void supplierListKeepsItsExistingMasterDataGuard() throws Exception {
        assertListAndCsvStatus("supplier-master-list", 403);
        granted.add("master.data.manage");
        assertListAndCsvStatus("supplier-master-list", 200);

        verify(permissions, times(4)).requirePermission("master.data.manage");
        verify(queries, times(2)).query(any(), eq(rows));
    }

    @Test
    void productMasterReadsDoNotAcquireTheBomManagementRequirement() throws Exception {
        assertListAndCsvStatus("product-master-list", 200);

        verifyNoInteractions(permissions);
        verify(queries, times(2)).query(any(), eq(rows));
    }

    @Test
    void bomLookalikeKeyStillFailsClosedBeforePermissionOrDataAccess() throws Exception {
        granted.add("master.data.manage");
        assertListAndCsvStatus("bom-list-copy", 404);

        verifyNoInteractions(permissions, queries, rows, operationLogs);
    }

    private void assertListAndCsvStatus(String key, int expected) throws Exception {
        mvc.perform(get("/api/lists/{listKey}", key)).andExpect(status().is(expected));
        mvc.perform(get("/api/lists/{listKey}/export.csv", key)).andExpect(status().is(expected));
    }
}

package com.jdy.erp.production.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.lang.reflect.Method;
import java.lang.reflect.RecordComponent;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;

import jakarta.servlet.http.HttpServletRequest;

import com.jdy.erp.production.application.MaterialScrapAppService;
import com.jdy.erp.production.application.MaterialScrapAppService.ScrapDraftRequest;
import com.jdy.erp.production.application.MaterialScrapAppService.ScrapLineRequest;
import com.jdy.erp.shared.api.ResponseStatusExceptionHandler;
import com.jdy.erp.shared.application.DocumentAction;
import com.jdy.erp.shared.application.DocumentLockService;
import com.jdy.erp.shared.application.OperationLogFailureService;
import com.jdy.erp.system.security.CurrentSessionService;
import com.jdy.erp.system.security.RequireDocumentPermission;
import com.jdy.erp.system.security.RequirePermission;
import org.junit.jupiter.api.Test;
import org.springframework.core.annotation.AnnotationUtils;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

class MaterialScrapControllerIntegrationTest {
    @Test
    void requestRecordsExposeOnlyTheFrozenNarrowWriteContract() {
        assertThat(componentNames(ScrapDraftRequest.class))
            .containsExactly("billNo", "sourceIssueNo", "billDate", "businessType", "lines");
        assertThat(componentNames(ScrapLineRequest.class))
            .containsExactly(
                "sourceIssueLineId",
                "scrapQty",
                "scrapReason",
                "reissueQty",
                "isStockIn",
                "targetWarehouseCode"
            );
        assertThat(ScrapDraftRequest.class.getRecordComponents()[2].getType())
            .isEqualTo(java.time.LocalDate.class);
        assertThat(ScrapLineRequest.class.getRecordComponents()[4].getType())
            .isEqualTo(Boolean.class);
    }

    @Test
    void controllerPublishesExactlyTheFrozenApiUnderTheApiPrefix() {
        assertThat(MaterialScrapController.class.getAnnotation(RequestMapping.class).value())
            .containsExactly("/api");
        assertRoute("detail", GetMapping.class, "/production/material-scraps/{billNo}");
        assertRoute("previewFromIssue", GetMapping.class, "/production/material-issues/{billNo}/material-scrap-preview");
        assertRoute("pushFromIssue", PostMapping.class, "/production/material-issues/{billNo}/push-material-scrap");
        assertRoute("saveDraft", PostMapping.class, "/production/material-scraps/draft");
        assertRoute("deleteDraft", DeleteMapping.class, "/production/material-scraps/{billNo}");
        assertRoute("audit", PostMapping.class, "/production/material-scraps/{billNo}/audit");
        assertRoute("reverse", PostMapping.class, "/production/material-scraps/{billNo}/reverse");
        assertRoute("stockIn", PostMapping.class, "/production/material-scraps/{billNo}/stock-in");
        assertRoute("reverseStockIn", PostMapping.class, "/production/material-scraps/{billNo}/reverse-stock-in");
        assertThat(mappedRoutes()).containsExactlyInAnyOrder(
            "GET /production/material-scraps/{billNo}",
            "GET /production/material-issues/{billNo}/material-scrap-preview",
            "POST /production/material-issues/{billNo}/push-material-scrap",
            "POST /production/material-scraps/draft",
            "DELETE /production/material-scraps/{billNo}",
            "POST /production/material-scraps/{billNo}/audit",
            "POST /production/material-scraps/{billNo}/reverse",
            "POST /production/material-scraps/{billNo}/stock-in",
            "POST /production/material-scraps/{billNo}/reverse-stock-in"
        );

        var expectedActions = Map.of(
            "detail", DocumentAction.READ,
            "previewFromIssue", DocumentAction.CREATE,
            "pushFromIssue", DocumentAction.CREATE,
            "saveDraft", DocumentAction.CREATE,
            "deleteDraft", DocumentAction.DELETE,
            "audit", DocumentAction.AUDIT,
            "reverse", DocumentAction.REVERSE,
            "stockIn", DocumentAction.AUDIT,
            "reverseStockIn", DocumentAction.REVERSE
        );
        assertThat(AnnotationUtils.findAnnotation(MaterialScrapController.class, RequirePermission.class)).isNull();
        expectedActions.forEach((methodName, action) -> {
            var method = method(methodName);
            var permission = AnnotationUtils.findAnnotation(method, RequireDocumentPermission.class);
            assertThat(permission).as(methodName).isNotNull();
            assertThat(permission.type()).as(methodName).isEqualTo("materialScrap");
            assertThat(permission.action()).as(methodName).isEqualTo(action);
            assertThat(AnnotationUtils.findAnnotation(method, RequirePermission.class)).as(methodName).isNull();
        });
    }

    @Test
    void draftSaveChecksTheLockBeforeWritingAndReleasesTheReturnedBillNumber() {
        var appService = mock(MaterialScrapAppService.class);
        var lockService = mock(DocumentLockService.class);
        var request = new ScrapDraftRequest(
            "CLBF000001", "SCLL000001", null, "PRODUCTION_SCRAP", List.of()
        );
        when(appService.saveDraft(request)).thenReturn(Map.of(
            "id", "00000000-0000-0000-0000-000000000001",
            "billNo", "CLBF000099",
            "status", "DRAFT"
        ));
        var controller = new MaterialScrapController(appService, lockService);

        assertThat(controller.saveDraft(request))
            .containsEntry("billNo", "CLBF000099")
            .containsEntry("status", "DRAFT");

        var ordered = inOrder(lockService, appService);
        ordered.verify(lockService).assertWritable("materialScrap", "CLBF000001");
        ordered.verify(appService).saveDraft(request);
        ordered.verify(lockService).releaseIfOwned("materialScrap", "CLBF000099");
    }

    @Test
    void aLockedDraftNeverReachesTheWriteOrReleasesTheLock() {
        var appService = mock(MaterialScrapAppService.class);
        var lockService = mock(DocumentLockService.class);
        var request = new ScrapDraftRequest(
            "CLBF000002", "SCLL000002", null, "PRODUCTION_SCRAP", List.of()
        );
        doThrow(new ResponseStatusException(HttpStatus.LOCKED, "单据已被其他用户锁定"))
            .when(lockService)
            .assertWritable("materialScrap", "CLBF000002");
        var controller = new MaterialScrapController(appService, lockService);

        assertThatThrownBy(() -> controller.saveDraft(request))
            .isInstanceOfSatisfying(ResponseStatusException.class, error ->
                assertThat(error.getStatusCode()).isEqualTo(HttpStatus.LOCKED));

        verify(appService, never()).saveDraft(any());
        verify(lockService, never()).releaseIfOwned(any(), any());
    }

    @Test
    void aWriteConflictUsesTheUnifiedHttpFailureAuditExactlyOnce() throws Exception {
        var appService = mock(MaterialScrapAppService.class);
        when(appService.audit("CLBF000001"))
            .thenThrow(new ResponseStatusException(HttpStatus.CONFLICT, "可报废数量不足"));
        var failures = mock(OperationLogFailureService.class);
        var session = mock(CurrentSessionService.class);
        when(session.isAuthenticated()).thenReturn(true);
        when(failures.hasLoggedFailure(any(HttpServletRequest.class))).thenReturn(false);
        var mockMvc = MockMvcBuilders
            .standaloneSetup(new MaterialScrapController(appService, mock(DocumentLockService.class)))
            .setControllerAdvice(new ResponseStatusExceptionHandler(failures, session))
            .build();

        mockMvc.perform(post("/api/production/material-scraps/CLBF000001/audit"))
            .andExpect(status().isConflict())
            .andExpect(jsonPath("$.message").value("可报废数量不足"));

        verify(failures, times(1)).logDeclaredWriteFailureOnce(any(HttpServletRequest.class), eq("可报废数量不足"));
    }

    private List<String> componentNames(Class<?> recordType) {
        return Arrays.stream(recordType.getRecordComponents()).map(RecordComponent::getName).toList();
    }

    private Method method(String name) {
        return Arrays.stream(MaterialScrapController.class.getDeclaredMethods())
            .filter(candidate -> candidate.getName().equals(name))
            .findFirst()
            .orElseThrow();
    }

    private List<String> mappedRoutes() {
        var routes = new ArrayList<String>();
        for (var candidate : MaterialScrapController.class.getDeclaredMethods()) {
            var get = candidate.getAnnotation(GetMapping.class);
            if (get != null) {
                addRoutes(routes, "GET", get.value(), get.path());
            }
            var post = candidate.getAnnotation(PostMapping.class);
            if (post != null) {
                addRoutes(routes, "POST", post.value(), post.path());
            }
            var delete = candidate.getAnnotation(DeleteMapping.class);
            if (delete != null) {
                addRoutes(routes, "DELETE", delete.value(), delete.path());
            }
        }
        return routes;
    }

    private void addRoutes(List<String> routes, String verb, String[] values, String[] paths) {
        var declaredPaths = new LinkedHashSet<String>();
        declaredPaths.addAll(Arrays.asList(values));
        declaredPaths.addAll(Arrays.asList(paths));
        if (declaredPaths.isEmpty()) {
            declaredPaths.add("");
        }
        declaredPaths.stream().map(path -> verb + " " + path).forEach(routes::add);
    }

    private <A extends java.lang.annotation.Annotation> void assertRoute(
        String methodName,
        Class<A> annotationType,
        String expected
    ) {
        var method = method(methodName);
        var annotation = method.getAnnotation(annotationType);
        assertThat(annotation).as(methodName).isNotNull();
        String[] values;
        if (annotation instanceof GetMapping mapping) {
            values = mapping.value();
        } else if (annotation instanceof PostMapping mapping) {
            values = mapping.value();
        } else if (annotation instanceof DeleteMapping mapping) {
            values = mapping.value();
        } else {
            throw new AssertionError("Unsupported mapping annotation: " + annotationType.getName());
        }
        assertThat(values).as(methodName).containsExactly(expected);
    }
}

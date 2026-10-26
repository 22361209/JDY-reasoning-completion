package com.jdy.erp.purchase.api;

import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.Map;
import com.jdy.erp.purchase.application.PurchaseReturnAppService;
import com.jdy.erp.purchase.application.PurchaseReturnAppService.ReplenishmentReviewRequest;
import com.jdy.erp.shared.application.DocumentLockService;
import com.jdy.erp.shared.application.DocumentPermissionPolicy;
import com.jdy.erp.system.security.CurrentPermissionService;
import com.jdy.erp.system.security.PermissionGuardInterceptor;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.server.ResponseStatusException;

/** Real HTTP binding and permission interceptor; no business writes in this contract. */
class PurchaseReturnReplenishmentPermissionTest {
    private static final String BILL = "A219-RETURN";
    private static final String BASE = "/api/purchase-returns/" + BILL;
    private static final String BODY = "{\"expectedVersion\":7,\"snapshotToken\":\"snapshot\",\"reason\":\"已核对原订单\"}";
    private final PurchaseReturnAppService service = mock(PurchaseReturnAppService.class);
    private final DocumentLockService locks = mock(DocumentLockService.class);
    private final CurrentPermissionService permissions = mock(CurrentPermissionService.class);
    private MockMvc mvc;

    @BeforeEach void setUp() {
        mvc = MockMvcBuilders.standaloneSetup(new PurchaseReturnController(service, locks))
            .addInterceptors(new PermissionGuardInterceptor(permissions, new DocumentPermissionPolicy(permissions))).build();
    }

    @Test void detailPreviewAndReviewRequirePurchaseReturnPermissionBeforeServiceOrLock() throws Exception {
        when(permissions.hasPermission("purchase.in.audit")).thenReturn(true);
        mvc.perform(get(BASE)).andExpect(status().isForbidden());
        mvc.perform(get(BASE + "/replenishment-preview")).andExpect(status().isForbidden());
        mvc.perform(post(BASE + "/replenishment-review").contentType(MediaType.APPLICATION_JSON).content(BODY))
            .andExpect(status().isForbidden());
        verifyNoInteractions(service, locks);
    }

    @Test void authorizedPreviewIsReadOnlyAndReviewBindsOriginalVersionTokenAndReasonAfterLock() throws Exception {
        when(permissions.hasPermission("purchase.return.read")).thenReturn(true);
        when(permissions.hasPermission("purchase.return.audit")).thenReturn(true);
        when(service.replenishmentPreview(BILL)).thenReturn(Map.of("billNo", BILL, "status", "LEGACY_PENDING"));
        mvc.perform(get(BASE + "/replenishment-preview")).andExpect(status().isOk())
            .andExpect(jsonPath("$.status").value("LEGACY_PENDING"));
        verify(service).replenishmentPreview(BILL);
        verifyNoInteractions(locks);
        var request = new ReplenishmentReviewRequest(7, "snapshot", "已核对原订单");
        when(service.reviewReplenishment(BILL, request)).thenReturn(Map.of("billNo", BILL, "status", "LEGACY_REVIEWED"));
        mvc.perform(post(BASE + "/replenishment-review").contentType(MediaType.APPLICATION_JSON).content(BODY))
            .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("LEGACY_REVIEWED"));
        var order = inOrder(locks, service);
        order.verify(locks).assertWritable("purchaseReturn", BILL);
        order.verify(service).reviewReplenishment(BILL, request);
    }

    @Test void conflictingDocumentLockPreventsReviewMutation() throws Exception {
        when(permissions.hasPermission("purchase.return.read")).thenReturn(true);
        when(permissions.hasPermission("purchase.return.audit")).thenReturn(true);
        doThrow(new ResponseStatusException(HttpStatus.CONFLICT, "单据由其他人员编辑"))
            .when(locks).assertWritable("purchaseReturn", BILL);
        mvc.perform(post(BASE + "/replenishment-review").contentType(MediaType.APPLICATION_JSON).content(BODY))
            .andExpect(status().isConflict());
        verifyNoInteractions(service);
    }

    @Test void readPermissionAllowsPreviewButCannotAuthorizeReview() throws Exception {
        when(permissions.hasPermission("purchase.return.read")).thenReturn(true);
        when(service.replenishmentPreview(BILL)).thenReturn(Map.of("billNo", BILL, "status", "LEGACY_PENDING"));
        mvc.perform(get(BASE + "/replenishment-preview")).andExpect(status().isOk())
            .andExpect(jsonPath("$.status").value("LEGACY_PENDING"));
        mvc.perform(post(BASE + "/replenishment-review").contentType(MediaType.APPLICATION_JSON).content(BODY))
            .andExpect(status().isForbidden());
        verify(service).replenishmentPreview(BILL);
        verifyNoMoreInteractions(service);
        verifyNoInteractions(locks);
    }
}

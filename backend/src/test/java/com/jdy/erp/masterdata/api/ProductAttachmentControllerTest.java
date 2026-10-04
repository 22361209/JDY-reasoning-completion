package com.jdy.erp.masterdata.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.*;

import java.util.List;

import com.jdy.erp.masterdata.application.ProductAttachmentService;
import com.jdy.erp.system.security.CurrentPermissionService;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;

class ProductAttachmentControllerTest {
    @Test
    void eitherSinglePermissionAllowsReadingAndNeitherCannotReachContent() {
        for (var manage : List.of(true, false)) {
            var service = mock(ProductAttachmentService.class);
            var permissions = mock(CurrentPermissionService.class);
            when(permissions.hasPermission("master.data.manage")).thenReturn(manage);
            when(permissions.hasPermission("inventory.stock.view")).thenReturn(!manage);
            var expected = new ProductAttachmentService.AttachmentResult("A212", 4, List.of(), List.of(), List.of());
            when(service.read("A212", 4)).thenReturn(expected);
            var response = new ProductAttachmentController(service, permissions).read("A212", 4);
            assertThat(response.getBody()).isSameAs(expected);
            assertThat(response.getHeaders().getCacheControl()).isEqualTo("no-store");
            verify(service).read("A212", 4);
        }
        var service = mock(ProductAttachmentService.class);
        var permissions = mock(CurrentPermissionService.class);
        var controller = new ProductAttachmentController(service, permissions);
        assertThatThrownBy(() -> controller.read("A212", 4)).isInstanceOf(ResponseStatusException.class)
            .satisfies(error -> assertThat(((ResponseStatusException) error).getStatusCode().value()).isEqualTo(403));
        verifyNoInteractions(service);
    }
}

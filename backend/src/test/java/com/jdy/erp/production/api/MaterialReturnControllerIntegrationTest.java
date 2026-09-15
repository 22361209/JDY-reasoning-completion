package com.jdy.erp.production.api;

import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.*;
import java.util.List;
import java.util.Map;
import com.jdy.erp.production.application.MaterialReturnAppService;
import com.jdy.erp.production.application.MaterialReturnAppService.ReturnDraftRequest;
import com.jdy.erp.shared.application.DocumentLockService;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

class MaterialReturnControllerIntegrationTest {
    @Test void lockedDraftCannotReachBusinessWriteOrReleaseAnotherOwnersLock() {
        var service=mock(MaterialReturnAppService.class);var locks=mock(DocumentLockService.class);
        var controller=new MaterialReturnController(service,locks);
        var payload=new ReturnDraftRequest("SCTL01","SOUT01",null,"",List.of());
        doThrow(new ResponseStatusException(HttpStatus.LOCKED,"已锁定")).when(locks).assertWritable("materialReturn","SCTL01");
        assertThatThrownBy(()->controller.save(payload)).isInstanceOf(ResponseStatusException.class);
        verifyNoInteractions(service);verify(locks,never()).releaseIfOwned(any(),any());
    }
    @Test void onlySuccessfulSaveReleasesTheReturnedFormalNumber() {
        var service=mock(MaterialReturnAppService.class);var locks=mock(DocumentLockService.class);
        var controller=new MaterialReturnController(service,locks);
        var payload=new ReturnDraftRequest(null,"SOUT01",null,"",List.of());
        when(service.saveDraft(payload)).thenReturn(Map.of("billNo","SCTL02"));
        controller.save(payload);
        var order=inOrder(service,locks);order.verify(locks).assertWritable("materialReturn",null);
        order.verify(service).saveDraft(payload);order.verify(locks).releaseIfOwned("materialReturn","SCTL02");
        reset(locks);when(service.saveDraft(payload)).thenThrow(new ResponseStatusException(HttpStatus.CONFLICT,"来源改变"));
        assertThatThrownBy(()->controller.save(payload)).isInstanceOf(ResponseStatusException.class);
        verify(locks,never()).releaseIfOwned(any(),any());
    }
}

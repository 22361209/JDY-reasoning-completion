package com.jdy.erp.system.application;

import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;
import static org.assertj.core.api.Assertions.*;

class AccountTargetTest {
    @Test void exactTargetIsRequired() {
        Map<String, Object> target = Map.of("id", "current");
        for (String value : new String[]{null, "", " ", "other"}) {
            assertThatThrownBy(() -> AccountSetInventoryActivationService.requireTarget(target, value))
                .isInstanceOfSatisfying(ResponseStatusException.class, ex ->
                    assertThat(ex.getStatusCode().value()).isEqualTo("other".equals(value) ? 409 : 400));
        }
        AccountSetInventoryActivationService.requireTarget(target, "current");
    }
}

package com.jdy.erp;

import com.jdy.erp.system.security.PasswordHashService;
import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.*;

class FixturePasswordHashTest {
    @Test void realEncodesRemainSalted() {
        var service = new PasswordHashService();
        var value = java.util.UUID.randomUUID().toString();
        var first = service.encode(value);
        var second = service.encode(value);
        assertThat(first).isNotEqualTo(second);
        assertThat(service.matches(value, first)).isTrue();
        assertThat(service.matches(value, second)).isTrue();
        assertThat(service.matches(value + value, second)).isFalse();
    }

    @Test void cachedOnceAndRestricted() {
        assertThat(FixturePasswordHash.verifiedEncodes()).isOne();
        assertThat(FixturePasswordHash.verifiedEncodes()).isOne();
        assertThatThrownBy(FixturePasswordHash::forMockSession)
            .isInstanceOf(IllegalStateException.class).hasMessage("Not a mock-session fixture");
    }
}

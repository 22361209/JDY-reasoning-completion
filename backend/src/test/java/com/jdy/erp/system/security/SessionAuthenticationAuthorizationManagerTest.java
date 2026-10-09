package com.jdy.erp.system.security;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.security.web.access.intercept.RequestAuthorizationContext;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

class SessionAuthenticationAuthorizationManagerTest {
    private final CurrentSessionService sessions = mock(CurrentSessionService.class);
    private final SessionAuthenticationAuthorizationManager manager = new SessionAuthenticationAuthorizationManager(sessions);

    @AfterEach
    void clear() { RequestContextHolder.resetRequestAttributes(); }

    @Test
    void bindsTheActualRequestBeforeMvcAndDoesNotReadAnUnrelatedSpringIdentity() {
        var request = new MockHttpServletRequest();
        when(sessions.isAuthenticated()).thenAnswer(call -> {
            assertThat(((ServletRequestAttributes) RequestContextHolder.currentRequestAttributes()).getRequest())
                .isSameAs(request);
            return true;
        });
        assertThat(manager.check(() -> { throw new AssertionError("must not use a second identity source"); },
            new RequestAuthorizationContext(request)).isGranted()).isTrue();
        assertThat(RequestContextHolder.getRequestAttributes()).isNull();
    }

    @Test
    void restoresTheOuterRequestAfterDenial() {
        var outer = new ServletRequestAttributes(new MockHttpServletRequest());
        RequestContextHolder.setRequestAttributes(outer);
        assertThat(manager.check(() -> null, new RequestAuthorizationContext(new MockHttpServletRequest()))
            .isGranted()).isFalse();
        assertThat(RequestContextHolder.getRequestAttributes()).isSameAs(outer);
    }

    @Test
    void databaseFailureFailsClosedAndRestoresTheOuterRequest() {
        var outer = new ServletRequestAttributes(new MockHttpServletRequest());
        RequestContextHolder.setRequestAttributes(outer);
        when(sessions.isAuthenticated()).thenThrow(new IllegalStateException("database unavailable"));
        assertThatThrownBy(() -> manager.check(() -> null,
            new RequestAuthorizationContext(new MockHttpServletRequest())))
            .isInstanceOf(IllegalStateException.class).hasMessage("database unavailable");
        assertThat(RequestContextHolder.getRequestAttributes()).isSameAs(outer);
    }
}

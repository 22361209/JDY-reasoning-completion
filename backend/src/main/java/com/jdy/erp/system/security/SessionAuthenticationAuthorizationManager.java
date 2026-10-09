package com.jdy.erp.system.security;

import java.util.function.Supplier;

import org.springframework.security.authorization.AuthorizationDecision;
import org.springframework.security.authorization.AuthorizationManager;
import org.springframework.security.core.Authentication;
import org.springframework.security.web.access.intercept.RequestAuthorizationContext;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

/**
 * Bridges Spring Security to the application's existing, database-validated session.
 * No second identity or cached SecurityContext is created: MVC still enforces the
 * request fence, tenant, permissions, document locks and operation actor rules.
 */
public final class SessionAuthenticationAuthorizationManager
    implements AuthorizationManager<RequestAuthorizationContext> {
    private final CurrentSessionService currentSessionService;

    public SessionAuthenticationAuthorizationManager(CurrentSessionService currentSessionService) {
        this.currentSessionService = currentSessionService;
    }

    @Override
    public AuthorizationDecision check(
        Supplier<Authentication> authentication,
        RequestAuthorizationContext context
    ) {
        // Security runs before DispatcherServlet. Do not rely on RequestContextFilter
        // being installed, or accidentally validate an outer/unwrapped request.
        var previous = RequestContextHolder.getRequestAttributes();
        var attributes = new ServletRequestAttributes(context.getRequest());
        RequestContextHolder.setRequestAttributes(attributes);
        try {
            return new AuthorizationDecision(currentSessionService.isAuthenticated());
        } finally {
            RequestContextHolder.setRequestAttributes(previous);
        }
    }
}

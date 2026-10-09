package com.jdy.erp.system.security;

import java.util.Arrays;
import java.util.Set;

import jakarta.servlet.http.HttpServletRequest;

/** The exact public session routes shared by the security chain and MVC guard. */
public final class PublicSessionEndpointPolicy {
    private static final Set<String> PUBLIC_READ_PATHS = Set.of(
        "/api/system/health",
        "/api/system/session",
        "/api/system/account-sets"
    );

    private PublicSessionEndpointPolicy() {
    }

    public static boolean isPublicRead(HttpServletRequest request) {
        return "GET".equals(request.getMethod()) && PUBLIC_READ_PATHS.contains(requestPath(request));
    }

    public static boolean isPublicEndpoint(HttpServletRequest request) {
        if (isPublicRead(request)) {
            return true;
        }
        var path = requestPath(request);
        // MVC still checks the handler annotation; WriteAccessPolicyContract verifies
        // that every named exception maps to exactly one matching handler at startup.
        return Arrays.stream(WriteAccess.Policy.values())
            .filter(policy -> policy.mode() == WriteAccess.Mode.PUBLIC)
            .anyMatch(policy -> policy.matches(request.getMethod(), path));
    }

    private static String requestPath(HttpServletRequest request) {
        var uri = request.getRequestURI();
        var contextPath = request.getContextPath();
        return contextPath.isEmpty() ? uri : uri.substring(contextPath.length());
    }
}

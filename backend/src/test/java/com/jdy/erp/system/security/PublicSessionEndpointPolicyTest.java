package com.jdy.erp.system.security;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.mock.web.MockHttpServletRequest;

class PublicSessionEndpointPolicyTest {
    @ParameterizedTest
    @CsvSource({
        "GET,/api/system/health", "GET,/api/system/session", "GET,/api/system/account-sets",
        "POST,/api/system/login", "POST,/api/system/logout",
        "POST,/api/system/password-reset-requests", "POST,/api/system/regression-request-fence"
    })
    void onlyExistingExactPublicPoliciesReachMvc(String method, String path) {
        var request = new MockHttpServletRequest(method, path);
        assertThat(PublicSessionEndpointPolicy.isPublicEndpoint(request)).isTrue();
        assertThat(PublicSessionEndpointPolicy.isPublicRead(request)).isEqualTo("GET".equals(method));
        request.setContextPath("/erp");
        request.setRequestURI("/erp" + path);
        assertThat(PublicSessionEndpointPolicy.isPublicEndpoint(request)).isTrue();
    }

    @ParameterizedTest
    @CsvSource({
        "GET,/api/system/login", "PUT,/api/system/login", "HEAD,/api/system/session",
        "POST,/api/system/session", "POST,/api/system/account-sets", "POST,/api/system/health",
        "GET,/api/system/session/", "GET,/api/system/session-extra", "GET,/api/system/session/child",
        "POST,/api/system/login/", "POST,/api/system/login-extra", "POST,/api/system/login/child",
        "POST,/api/system/account-sets/current", "PUT,/api/system/password",
        "GET,/api/system/password-reset-requests", "POST,/api/system/password-reset-requests/x",
        "GET,/api/system/regression-request-fence", "POST,/api/system/regression-request-fence/x",
        "DELETE,/api/document-locks/salesOrder/A223", "POST,/api/list-presets/a223"
    })
    void wrongMethodAliasesAndProtectedWritePoliciesStayPrivate(String method, String path) {
        var request = new MockHttpServletRequest(method, path);
        assertThat(PublicSessionEndpointPolicy.isPublicEndpoint(request)).isFalse();
        assertThat(PublicSessionEndpointPolicy.isPublicRead(request)).isFalse();
    }
}

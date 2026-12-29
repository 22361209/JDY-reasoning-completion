package com.bld.erp.config;

import com.bld.erp.system.security.CurrentSessionService;
import com.bld.erp.system.security.OpenAccess;
import com.bld.erp.system.security.OpenTokenFilter;
import com.bld.erp.system.security.PublicSessionEndpointPolicy;
import com.bld.erp.system.security.SessionAuthenticationAuthorizationManager;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.env.Environment;
import org.springframework.core.env.Profiles;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.HttpStatusEntryPoint;

@Configuration
@EnableConfigurationProperties(SecurityConfig.SecurityProperties.class)
public class SecurityConfig {

    @Bean
    SecurityFilterChain securityFilterChain(
        HttpSecurity http,
        SecurityProperties properties,
        Environment environment,
        com.bld.erp.system.application.ApiTokens tokens,
        CurrentSessionService currentSessionService
    ) throws Exception {
        if (properties.devOpenApi() && environment.acceptsProfiles(Profiles.of("prod", "production"))) {
            throw new IllegalStateException("bld.security.dev-open-api must be false in a production profile");
        }
        // Existing browser clients do not yet send CSRF tokens. This unchanged
        // behavior requires a separately verified deployment origin/CSRF policy.
        http.csrf(csrf -> csrf.disable());
        http.requestCache(cache -> cache.disable());
        http.formLogin(form -> form.disable());
        http.httpBasic(basic -> basic.disable());
        http.logout(logout -> logout.disable());
        var entryPoint=new HttpStatusEntryPoint(HttpStatus.UNAUTHORIZED);
        http.exceptionHandling(exceptions -> exceptions.authenticationEntryPoint((request,response,error) -> {
            if (request.getRequestURI().equals(request.getContextPath()+OpenAccess.ROOT+"/openapi.json"))
                OpenTokenFilter.reject(response,401);
            else entryPoint.commence(request,response,error);
        }));
        http.addFilterBefore(new OpenTokenFilter(tokens),
            org.springframework.security.web.access.intercept.AuthorizationFilter.class);
        http.authorizeHttpRequests(auth -> {
            auth.requestMatchers(HttpMethod.GET, "/actuator/health", "/actuator/health/**").permitAll();
            auth.requestMatchers("/error").permitAll();
            auth.requestMatchers(PublicSessionEndpointPolicy::isPublicEndpoint).permitAll();
            if (properties.devOpenApi()) {
                auth.requestMatchers("/api/**").permitAll();
            } else {
                auth.requestMatchers("/api/**")
                    .access(new SessionAuthenticationAuthorizationManager(currentSessionService));
            }
            auth.anyRequest().authenticated();
        });
        return http.build();
    }

    @ConfigurationProperties(prefix = "bld.security")
    public record SecurityProperties(boolean devOpenApi) {
    }
}

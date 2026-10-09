package com.jdy.erp.config;

import com.jdy.erp.system.security.CurrentSessionService;
import com.jdy.erp.system.security.PublicSessionEndpointPolicy;
import com.jdy.erp.system.security.SessionAuthenticationAuthorizationManager;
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
        CurrentSessionService currentSessionService
    ) throws Exception {
        if (properties.devOpenApi() && environment.acceptsProfiles(Profiles.of("prod", "production"))) {
            throw new IllegalStateException("jdy.security.dev-open-api must be false in a production profile");
        }
        // Existing browser clients do not yet send CSRF tokens. This unchanged
        // behavior requires a separately verified deployment origin/CSRF policy.
        http.csrf(csrf -> csrf.disable());
        http.requestCache(cache -> cache.disable());
        http.formLogin(form -> form.disable());
        http.httpBasic(basic -> basic.disable());
        http.logout(logout -> logout.disable());
        http.exceptionHandling(exceptions -> exceptions
            .authenticationEntryPoint(new HttpStatusEntryPoint(HttpStatus.UNAUTHORIZED)));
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

    @ConfigurationProperties(prefix = "jdy.security")
    public record SecurityProperties(boolean devOpenApi) {
    }
}

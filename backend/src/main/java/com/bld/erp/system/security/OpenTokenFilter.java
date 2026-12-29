package com.bld.erp.system.security;

import com.bld.erp.system.application.ApiTokens;
import jakarta.servlet.*;
import jakarta.servlet.http.*;
import java.io.IOException;
import java.time.Instant;
import java.util.Collections;
import org.springframework.web.filter.OncePerRequestFilter;
import org.springframework.web.server.ResponseStatusException;

public final class OpenTokenFilter extends OncePerRequestFilter {
    private final ApiTokens tokens;
    public OpenTokenFilter(ApiTokens tokens) { this.tokens=tokens; }

    public static void reject(HttpServletResponse response,int status) throws IOException {
        response.setStatus(status);
        response.setHeader("Cache-Control","no-store");
        if (status==429) response.setHeader("Retry-After",Long.toString(60-Instant.now().getEpochSecond()%60));
        response.setContentType("application/json;charset=UTF-8");
        response.getWriter().write("{\"status\":"+status+",\"message\":\""+message(status)+"\"}");
    }

    public static String message(int status) {
        return switch(status) {
            case 401 -> "请提供有效的访问凭据";
            case 403 -> "无权访问此接口或账套";
            case 429 -> "请求过于频繁，请稍后再试";
            default -> "请求未完成";
        };
    }

    @Override protected void doFilterInternal(HttpServletRequest request,HttpServletResponse response,FilterChain chain)
            throws ServletException, IOException {
        String path=request.getRequestURI().substring(request.getContextPath().length());
        var headers=Collections.list(request.getHeaders("Authorization"));
        if (headers.stream().noneMatch(h->h.stripLeading().regionMatches(true,0,"Bearer",0,6))) {
            if (path.startsWith(OpenAccess.ROOT+"/") && !path.equals(OpenAccess.ROOT+"/openapi.json")) {
                reject(response,401);
                return;
            }
            chain.doFilter(request,response);
            return;
        }
        response.setHeader("Cache-Control","no-store");
        if (!OpenAccess.allowed(request.getMethod(),path)) {
            reject(response,403);
            return;
        }
        if (headers.size()!=1 || !headers.getFirst().regionMatches(true,0,"Bearer ",0,7)) {
            reject(response,401);
            return;
        }
        try {
            var access=tokens.authenticate(headers.getFirst().substring(7),
                Collections.list(request.getHeaders("X-Account-Set-Id")),request.getRemoteAddr());
            String permission=OpenAccess.ROUTES.get(path.substring(OpenAccess.ROOT.length()+1));
            if (permission!=null) access.check(permission);
            request.setAttribute(OpenAccess.ATTRIBUTE,access);
        } catch (ResponseStatusException ex) {
            reject(response,ex.getStatusCode().value());
            return;
        }
        try { chain.doFilter(request,response); }
        finally { request.removeAttribute(OpenAccess.ATTRIBUTE); }
    }
}

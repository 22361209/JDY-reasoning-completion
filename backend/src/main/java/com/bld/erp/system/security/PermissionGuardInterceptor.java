package com.bld.erp.system.security;

import java.util.Map;
import java.util.Set;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import com.bld.erp.shared.application.DocumentPermissionPolicy;
import com.bld.erp.shared.application.OperationLogFailureService;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.annotation.AnnotationUtils;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.method.HandlerMethod;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.servlet.HandlerInterceptor;
import org.springframework.web.servlet.HandlerMapping;

@Component
public class PermissionGuardInterceptor implements HandlerInterceptor {
    private static final Set<String> WRITE_METHODS = Set.of("POST", "PUT", "PATCH", "DELETE");

    private final CurrentPermissionService permissionService;
    private final DocumentPermissionPolicy documentPermissionPolicy;
    private final OperationLogFailureService operationLogFailureService;

    @Autowired
    public PermissionGuardInterceptor(
        CurrentPermissionService permissionService,
        DocumentPermissionPolicy documentPermissionPolicy,
        OperationLogFailureService operationLogFailureService
    ) {
        this.permissionService = permissionService;
        this.documentPermissionPolicy = documentPermissionPolicy;
        this.operationLogFailureService = operationLogFailureService;
    }

    public PermissionGuardInterceptor(
        CurrentPermissionService permissionService,
        DocumentPermissionPolicy documentPermissionPolicy
    ) {
        this(permissionService, documentPermissionPolicy, null);
    }

    @Override
    public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) {
        if (request.getDispatcherType()==jakarta.servlet.DispatcherType.ASYNC
                && "/api/collaboration/stream".equals(request.getRequestURI())) return true;
        if (!(handler instanceof HandlerMethod handlerMethod)) {
            return true;
        }
        var required = AnnotationUtils.findAnnotation(handlerMethod.getMethod(), RequirePermission.class);
        if (required == null) {
            required = AnnotationUtils.findAnnotation(handlerMethod.getBeanType(), RequirePermission.class);
        }
        var documentPermission = AnnotationUtils.findAnnotation(handlerMethod.getMethod(), RequireDocumentPermission.class);
        if (documentPermission == null) {
            documentPermission = AnnotationUtils.findAnnotation(handlerMethod.getBeanType(), RequireDocumentPermission.class);
        }
        var writeAccess = WriteAccessPolicyContract.find(handlerMethod);
        var declarationCount = (required == null ? 0 : 1)
            + (documentPermission == null ? 0 : 1)
            + (writeAccess == null ? 0 : 1);
        if (declarationCount > 1) {
            throw new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR, "接口存在冲突的访问语义声明");
        }
        if (required != null) {
            if (required.read() != RequirePermission.Read.NONE) {
                var path = request.getAttribute(HandlerMapping.BEST_MATCHING_PATTERN_ATTRIBUTE);
                if (required.value().length != 0 || required.anyOf()
                        || !java.util.Set.of("GET", "HEAD").contains(request.getMethod())
                        || !(path instanceof String pattern) || !required.read().paths.contains(pattern))
                    throw denied(request, "读取策略与接口不符");
                // SessionAuthInterceptor already verified the login. Keep the resource checks.
                return true;
            }
            if (required.value().length == 0) {
                throw new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR, "接口权限声明不能为空");
            }
            if (required.anyOf()) {
                if (!required.product().isEmpty())
                    throw new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR, "物料权限不可与任一权限声明混用");
                if (java.util.Arrays.stream(required.value()).noneMatch(permissionService::hasPermission)) {
                    throw denied(request, "无查看权限");
                }
                return true;
            }
            for (var permission : required.value()) {
                if (!required.product().isEmpty()
                    && request.getAttribute(HandlerMapping.URI_TEMPLATE_VARIABLES_ATTRIBUTE) instanceof Map<?,?> route
                    && "product".equals(route.get("type"))) permission = required.product();
                if (permission.isBlank()) {
                    throw new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR, "接口权限码不能为空");
                }
                boolean localMaintenance = permission.equals("system.account_set.manage") &&
                    (request.getRequestURI().startsWith("/api/system/account-sets/current/backups")
                    || request.getRequestURI().startsWith("/api/system/account-sets/jobs/") && "GET".equals(request.getMethod()));
                if (!(localMaintenance ? permissionService.accountManager() || permissionService.platformAdmin()
                        : permissionService.hasPermission(permission))) {
                    throw denied(request, "当前角色无权执行该操作：" + permission);
                }
                if (permission.equals("system.businessParams.manage") ||
                    permission.equals("master.product.write") && request.getAttribute(HandlerMapping.URI_TEMPLATE_VARIABLES_ATTRIBUTE) instanceof Map<?,?> variables
                        && "product".equals(variables.get("type"))
                        && Set.of("POST","PATCH").contains(request.getMethod())) {
                    permissionService.prepareTenantAdmin(request, permission);
                }
            }
            return true;
        }
        if (documentPermission != null) {
            try {
                documentPermissionPolicy.requirePermission(documentType(request, documentPermission.type()), documentPermission.action());
            } catch (ResponseStatusException exception) {
                if (exception.getStatusCode().value() == HttpStatus.FORBIDDEN.value()) {
                    auditDenied(request, reason(exception));
                }
                throw exception;
            }
            return true;
        }
        if (writeAccess != null) {
            requireMatchingWritePolicy(request, writeAccess.value());
            return true;
        }
        if (WRITE_METHODS.contains(request.getMethod())) {
            throw denied(request, "写接口未声明访问语义");
        }
        if (java.util.Set.of("GET", "HEAD").contains(request.getMethod())
                && handlerMethod.getBeanType().isAnnotationPresent(org.springframework.web.bind.annotation.RestController.class)
                && !PublicSessionEndpointPolicy.isPublicRead(request)) {
            throw denied(request, "读取接口未声明访问语义");
        }
        return true;
    }

    @SuppressWarnings("unchecked")
    private String documentType(HttpServletRequest request, String declaredType) {
        var variables = (Map<String, String>) request.getAttribute(HandlerMapping.URI_TEMPLATE_VARIABLES_ATTRIBUTE);
        var type = variables == null ? null : variables.get("type");
        if (!declaredType.isBlank()) {
            if (type != null && !declaredType.equals(type)) {
                throw new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR, "单据权限声明与路由 type 不一致");
            }
            return declaredType;
        }
        if (type == null || type.isBlank()) {
            throw new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR, "单据权限路由缺少 type 参数");
        }
        return type;
    }

    private void requireMatchingWritePolicy(HttpServletRequest request, WriteAccess.Policy policy) {
        var matchingPattern = request.getAttribute(HandlerMapping.BEST_MATCHING_PATTERN_ATTRIBUTE);
        var methodMatches = policy.method().name().equals(request.getMethod());
        var pathMatches = matchingPattern != null && policy.path().equals(matchingPattern.toString());
        if (!methodMatches || !pathMatches) {
            throw new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR, "接口访问 policy 与实际映射不一致");
        }
    }

    private ResponseStatusException denied(HttpServletRequest request, String reason) {
        auditDenied(request, reason);
        return new ResponseStatusException(HttpStatus.FORBIDDEN, reason);
    }

    private void auditDenied(HttpServletRequest request, String reason) {
        if (operationLogFailureService != null && WRITE_METHODS.contains(request.getMethod())) {
            operationLogFailureService.logPermissionDeniedOnce(request, reason);
        }
    }

    private String reason(ResponseStatusException exception) {
        return exception.getReason() == null || exception.getReason().isBlank()
            ? exception.getStatusCode().toString()
            : exception.getReason();
    }
}

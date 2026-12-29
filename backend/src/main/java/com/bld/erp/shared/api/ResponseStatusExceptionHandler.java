package com.bld.erp.shared.api;

import java.util.LinkedHashMap;
import java.util.Map;

import jakarta.servlet.http.HttpServletRequest;

import com.bld.erp.shared.application.BillLifecycleService.VoidStateTooLargeException;
import com.bld.erp.shared.application.OperationLogFailureService;
import com.bld.erp.system.security.CurrentSessionService;
import com.bld.erp.system.security.OpenAccess;
import com.bld.erp.system.security.OpenTokenFilter;
import com.bld.erp.system.security.RequireDocumentPermission;
import com.bld.erp.system.security.RequirePermission;
import com.bld.erp.system.security.WriteAccess;
import org.springframework.core.annotation.AnnotationUtils;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.method.HandlerMethod;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.servlet.HandlerMapping;

@RestControllerAdvice
public class ResponseStatusExceptionHandler {
    private final OperationLogFailureService operationLogFailureService;
    private final CurrentSessionService currentSessionService;

    public ResponseStatusExceptionHandler(
        OperationLogFailureService operationLogFailureService,
        CurrentSessionService currentSessionService
    ) {
        this.operationLogFailureService = operationLogFailureService;
        this.currentSessionService = currentSessionService;
    }

    @ExceptionHandler({org.springframework.http.converter.HttpMessageNotReadableException.class,
        org.springframework.web.method.annotation.MethodArgumentTypeMismatchException.class})
    public ResponseEntity<?> invalidInput() {
        return ResponseEntity.badRequest().body(Map.of("status",400,"message","请求参数格式无效"));
    }

    @ExceptionHandler({org.springframework.web.servlet.resource.NoResourceFoundException.class,
        org.springframework.web.servlet.NoHandlerFoundException.class})
    public ResponseEntity<?> missing() {
        return ResponseEntity.status(404).body(Map.of("status",404,"message","资源不存在"));
    }

    @ExceptionHandler(org.springframework.dao.PessimisticLockingFailureException.class)
    public ResponseEntity<?> locked() {
        return ResponseEntity.status(409).body(Map.of("status",409,"message","资料正在被其他操作占用，请稍后重试"));
    }

    @ExceptionHandler(org.springframework.dao.ConcurrencyFailureException.class)
    public ResponseEntity<?> concurrentWrite() {
        return ResponseEntity.status(409).body(Map.of("status",409,"message","并发更新冲突，请刷新后重试"));
    }

    @ExceptionHandler(org.springframework.web.context.request.async.AsyncRequestTimeoutException.class)
    public ResponseEntity<Void> asyncTimeout(HttpServletRequest request) {
        return "/api/collaboration/stream".equals(request.getRequestURI())
            ? ResponseEntity.ok().build() : ResponseEntity.status(503).build();
    }

    @ExceptionHandler(org.springframework.dao.DataIntegrityViolationException.class)
    public ResponseEntity<?> constraint(org.springframework.dao.DataIntegrityViolationException failure, HttpServletRequest request,
                                        jakarta.servlet.http.HttpServletResponse response) {
        if (com.bld.erp.shared.application.DuplicateKeyMessages.isUniqueViolation(failure)) {
            return ResponseEntity.status(409).body(Map.of("status", 409, "message",
                com.bld.erp.shared.application.DuplicateKeyMessages.resolve(failure)));
        }
        if ("DELETE".equals(request.getMethod()) && failure.getMostSpecificCause() instanceof java.sql.SQLException sql
            && "23503".equals(sql.getSQLState()))
            return ResponseEntity.status(409).body(Map.of("status",409,"message","已有下游引用，无法删除，请先处理关联单据"));
        return unexpected(failure, response);
    }

    @ExceptionHandler(Exception.class)
    public ResponseEntity<?> unexpected(Exception failure, jakarta.servlet.http.HttpServletResponse response) {
        if ((failure instanceof org.springframework.http.converter.HttpMessageNotWritableException
                || failure instanceof org.springframework.web.context.request.async.AsyncRequestNotUsableException)
                && response.isCommitted() && response.getContentType() != null
                && response.getContentType().startsWith("text/event-stream")) {
            // The emitter owns this already-committed stream, including during container shutdown.
            return null;
        }
        if (failure instanceof org.springframework.web.ErrorResponse error && error.getStatusCode().is4xxClientError())
            return ResponseEntity.status(error.getStatusCode()).body(Map.of("status",error.getStatusCode().value(),"message","请求无效"));
        org.slf4j.LoggerFactory.getLogger(getClass()).error("请求处理失败", failure);
        return ResponseEntity.status(500).body(Map.of("status",500,"message","服务暂时不可用"));
    }

    @ExceptionHandler(ResponseStatusException.class)
    public ResponseEntity<Map<String, Object>> handle(ResponseStatusException exception, HttpServletRequest request) {
        String reason = exception.getReason() == null || exception.getReason().isBlank()
            ? exception.getStatusCode().toString()
            : exception.getReason();
        if (exception.getStatusCode().is5xxServerError()
            && !(exception instanceof com.bld.erp.quality.QualityService.RenderFailure)
            && !(exception instanceof com.bld.erp.quality.PrivatePhotoStore.Unavailable)) reason = "服务暂时不可用";
        if (shouldAudit(exception, request)) {
            operationLogFailureService.logDeclaredWriteFailureOnce(request, reason);
        }
        int status=exception.getStatusCode().value();
        if ((status==401 || status==403 || status==429)
                && request.getRequestURI().startsWith(request.getContextPath()+OpenAccess.ROOT+"/")) {
            var denied=ResponseEntity.status(status).cacheControl(org.springframework.http.CacheControl.noStore())
                .contentType(org.springframework.http.MediaType.parseMediaType("application/json;charset=UTF-8"));
            if (status==429) denied.header("Retry-After",Long.toString(60-java.time.Instant.now().getEpochSecond()%60));
            return denied.body(Map.of("status",status,"message",OpenTokenFilter.message(status)));
        }
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("status", exception.getStatusCode().value());
        body.put("error", exception.getStatusCode().toString());
        body.put("message", reason);
        body.put("reason", reason);
        if (exception instanceof com.bld.erp.inventory.planttransfer.TransitService.KeeperRequired)
            body.put("code","TRANSFER_KEEPER_REQUIRED");
        if (exception instanceof com.bld.erp.production.application.ProductionWriteCoordinator.VersionConflict)
            body.put("code","PRODUCTION_VERSION_CONFLICT");
        if (exception instanceof com.bld.erp.shared.application.PurchaseWriteCoordinator.VersionConflict)
            body.put("code","PURCHASE_VERSION_CONFLICT");
        if (exception instanceof com.bld.erp.shared.application.PurchasePlanRetired) {
            body.put("code", "PURCHASE_PLAN_RETIRED");
        }
        return ResponseEntity.status(exception.getStatusCode()).contentType(org.springframework.http.MediaType.APPLICATION_JSON).body(body);
    }

    private boolean shouldAudit(ResponseStatusException exception, HttpServletRequest request) {
        // Payload size rejection is read-only, including the independent failure-log transaction.
        if (exception instanceof VoidStateTooLargeException
                || exception instanceof com.bld.erp.shared.application.OperationReason.TooLong
                || com.bld.erp.system.tenant.TenantContext.current().isEmpty()) return false;
        var status = exception.getStatusCode().value();
        if (!java.util.Set.of("POST", "PUT", "PATCH", "DELETE").contains(request.getMethod())) {
            return false;
        }
        if (status == 404 || status >= 500) {
            return false;
        }
        if (operationLogFailureService.hasLoggedFailure(request)
                || com.bld.erp.system.security.OpenAccess.get(request)==null && !currentSessionService.isAuthenticated()) {
            return false;
        }
        var handler = request.getAttribute(HandlerMapping.BEST_MATCHING_HANDLER_ATTRIBUTE);
        if (!(handler instanceof HandlerMethod handlerMethod)) {
            return false;
        }
        var permission = AnnotationUtils.findAnnotation(handlerMethod.getMethod(), RequirePermission.class);
        if (permission == null) {
            permission = AnnotationUtils.findAnnotation(handlerMethod.getBeanType(), RequirePermission.class);
        }
        var documentPermission = AnnotationUtils.findAnnotation(handlerMethod.getMethod(), RequireDocumentPermission.class);
        if (documentPermission == null) {
            documentPermission = AnnotationUtils.findAnnotation(handlerMethod.getBeanType(), RequireDocumentPermission.class);
        }
        var writeAccess = AnnotationUtils.findAnnotation(handlerMethod.getMethod(), WriteAccess.class);
        return permission != null
            || documentPermission != null
            || (writeAccess != null && writeAccess.value().mode() != WriteAccess.Mode.PUBLIC);
    }
}

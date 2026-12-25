package com.bld.erp.shared.api;

import java.io.*;
import java.lang.reflect.Type;
import org.springframework.core.MethodParameter;
import org.springframework.http.*;
import org.springframework.http.converter.HttpMessageConverter;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.servlet.mvc.method.annotation.RequestBodyAdviceAdapter;
import org.springframework.web.server.ResponseStatusException;

/** Validate before Jackson can collapse duplicate keys, including nested command fields. */
@RestControllerAdvice
public class PurchaseJsonAdvice extends RequestBodyAdviceAdapter {
    private static final com.fasterxml.jackson.core.JsonFactory STRICT =
        new com.fasterxml.jackson.core.JsonFactory().enable(com.fasterxml.jackson.core.JsonParser.Feature.STRICT_DUPLICATE_DETECTION);

    @Override
    public boolean supports(MethodParameter parameter, Type type, Class<? extends HttpMessageConverter<?>> converter) {
        var owner=parameter.getContainingClass();
        return (owner.getPackageName().equals("com.bld.erp.purchase.api") && type!=String.class)
            || owner==BillLifecycleController.class;
    }

    @Override
    public HttpInputMessage beforeBodyRead(HttpInputMessage input, MethodParameter parameter, Type type,
            Class<? extends HttpMessageConverter<?>> converter) throws IOException {
        if (parameter.getContainingClass()==BillLifecycleController.class) {
            var attrs=(org.springframework.web.context.request.ServletRequestAttributes)
                org.springframework.web.context.request.RequestContextHolder.currentRequestAttributes();
            var variables=attrs.getRequest().getAttribute(org.springframework.web.servlet.HandlerMapping.URI_TEMPLATE_VARIABLES_ATTRIBUTE);
            if (!(variables instanceof java.util.Map<?,?> path) || !String.valueOf(path.get("type")).startsWith("purchase"))
                return input;
        }
        byte[] bytes=input.getBody().readAllBytes();
        try (var parser=STRICT.createParser(bytes)) {
            if (parser.nextToken()==null || parser.skipChildren().nextToken()!=null)
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"请求体格式无效");
        } catch (com.fasterxml.jackson.core.JsonProcessingException ex) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"请求包含重复字段或格式错误");
        }
        return new HttpInputMessage() {
            public HttpHeaders getHeaders() { return input.getHeaders(); }
            public InputStream getBody() { return new ByteArrayInputStream(bytes); }
        };
    }
}

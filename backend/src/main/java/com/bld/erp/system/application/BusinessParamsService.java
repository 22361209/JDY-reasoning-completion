package com.bld.erp.system.application;

import java.math.BigDecimal;
import java.util.Map;
import com.bld.erp.shared.application.OperationLogFailureService;

import com.bld.erp.masterdata.application.PartnerPriceWriter.DecimalLiteral;
import com.bld.erp.shared.application.OperationLogCommand;
import com.bld.erp.shared.application.OperationLogService;
import com.bld.erp.shared.application.OperationLogCommand.StateField;
import com.bld.erp.system.security.CurrentPermissionService;
import com.bld.erp.system.tenant.TenantContext;
import com.bld.erp.system.tenant.TenantJdbc;
import com.bld.erp.system.tenant.TenantTransactional;
import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.databind.*;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

@Service
public class BusinessParamsService {
    private final TenantJdbc db;
    private final OperationLogService logs;
    private static final ObjectMapper INPUT = com.fasterxml.jackson.databind.json.JsonMapper.builder()
        .enable(JsonParser.Feature.STRICT_DUPLICATE_DETECTION)
        .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
        .enable(DeserializationFeature.USE_BIG_DECIMAL_FOR_FLOATS)
        .disable(com.fasterxml.jackson.databind.cfg.JsonNodeFeature.STRIP_TRAILING_BIGDECIMAL_ZEROES).build();

    private final OperationLogFailureService failures;

    public BusinessParamsService(TenantJdbc db, OperationLogService logs, OperationLogFailureService failures) {
        this.failures = failures;
        this.db = db;
        this.logs = logs;
    }

    public record Tolerance(boolean enabled, String percent, String pieces) {}
    public record Params(long version, Tolerance purchase, Tolerance production, boolean directPurchaseIn, String defaultTimeZone) {
        Map<StateField,Object> state() {
            return Map.of(StateField.VERSION, version, StateField.PURCHASE_ENABLED, purchase.enabled(),
                StateField.PURCHASE_PERCENT, purchase.percent(), StateField.PURCHASE_FIXED, purchase.pieces(),
                StateField.PRODUCTION_ENABLED, production.enabled(), StateField.PRODUCTION_PERCENT, production.percent(),
                StateField.PRODUCTION_FIXED, production.pieces(), StateField.DIRECT_PURCHASE, directPurchaseIn,
                StateField.DEFAULT_TIME_ZONE, defaultTimeZone);
        }
    }

    public Params read() {
        TenantContext.requireTenant();
        return db.queryForObject("""
            SELECT version,purchase_over_receipt_enabled,trim_scale(purchase_over_receipt_pct),purchase_over_receipt_fixed,
                production_over_completion_enabled,trim_scale(production_over_completion_pct),production_over_completion_fixed,
                allow_direct_purchase_in, default_time_zone FROM sys_business_params WHERE id=1
            """, (rs,i) -> new Params(rs.getLong(1),new Tolerance(rs.getBoolean(2),rs.getString(3),rs.getString(4)),
                new Tolerance(rs.getBoolean(5),rs.getString(6),rs.getString(7)),rs.getBoolean(8), rs.getString(9)));
    }

    @TenantTransactional
    public Params update(String body) {
        var actor=CurrentPermissionService.requirePreparedAdmin("system.businessParams.manage");
        var input = parse(body);
        var before = read();
        if (before.version()!=input.version())
            throw new ResponseStatusException(HttpStatus.CONFLICT,"业务参数已变更，请刷新后重试");
        var purchase = input.purchase();
        var production = input.production();
        int changed = db.update("""
            UPDATE sys_business_params SET purchase_over_receipt_enabled=?, purchase_over_receipt_pct=?::numeric,
                purchase_over_receipt_fixed=?::bigint, production_over_completion_enabled=?,
                production_over_completion_pct=?::numeric, production_over_completion_fixed=?::bigint,
                allow_direct_purchase_in=?, default_time_zone=COALESCE(?,default_time_zone), updated_by=?, updated_at=now(), version=version+1
            WHERE id=1 AND version=?
            """, purchase.enabled(),purchase.percent(),purchase.pieces(),production.enabled(),production.percent(),
            production.pieces(),input.directPurchaseIn(),input.defaultTimeZone(),actor,input.version());
        if (changed != 1) throw new ResponseStatusException(HttpStatus.CONFLICT,"业务参数已变更，请刷新后重试");
        var after = read();
        logs.logCurrent(OperationLogCommand.success("SYSTEM","UPDATE_BUSINESS_PARAMS","sys_business_params",
            null,"1",before.state(),after.state()));
        return after;
    }

    private Params parse(String body) {
        if (body.length()>4096) throw invalid();
        try (var parser=INPUT.createParser(body)) {
            while (parser.nextToken()!=null) {
                if (parser.currentToken().isNumeric() && !DecimalLiteral.ordinary(parser.getText())) throw invalid();
            }
            var root=INPUT.readTree(body);
            if (!root.isObject() || root.size()!=(root.has("defaultTimeZone") ? 5 : 4) || !root.path("directPurchaseIn").isBoolean()) throw invalid();
            return new Params(integer(root.path("expectedVersion"),19), rule(root.path("purchase")),
                rule(root.path("production")),root.get("directPurchaseIn").booleanValue(), zone(root));
        } catch (java.io.IOException | NumberFormatException ex) {
            throw invalid();
        }
    }

    private String zone(JsonNode root) {
        if (!root.has("defaultTimeZone")) return null;
        String value = root.path("defaultTimeZone").asText("");
        try {
            if (value.length() > 64 || !java.time.ZoneId.getAvailableZoneIds().contains(value))
                throw new java.time.DateTimeException("Invalid region");
            return java.time.ZoneId.of(value).getId();
        } catch (java.time.DateTimeException invalid) {
            failures.logCurrentOnce(OperationLogCommand.failure("SYSTEM", "UPDATE_BUSINESS_PARAMS",
                "sys_business_params", null, "1", OperationLogCommand.ActorMode.CURRENT_USER, null,
                Map.of(), Map.of(), "账套默认时区无效"));
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "请选择有效的账套默认时区");
        }
    }

    private static long integer(JsonNode value,int digits) {
        var text=value.asText();
        if (text.length()>digits || !text.matches("[0-9]+")) throw invalid();
        return Long.parseLong(text);
    }

    private static Tolerance rule(JsonNode node) {
        if (!node.isObject() || node.size()!=3 || !node.path("enabled").isBoolean()) throw invalid();
        return new Tolerance(node.get("enabled").booleanValue(),percent(node.path("percent").asText()).toPlainString(),
            Long.toString(integer(node.path("pieces"),14)));
    }

    public static BigDecimal percent(String text) {
        if (!DecimalLiteral.ordinary(text)) throw invalid();
        var value=new BigDecimal(text);
        if (value.scale()>4 || value.compareTo(BigDecimal.valueOf(100))>0) throw invalid();
        return value;
    }

    private static ResponseStatusException invalid() {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST,"业务参数无效，比例限 0 至 100 且最多四位小数，件数须为非负整数");
    }
}

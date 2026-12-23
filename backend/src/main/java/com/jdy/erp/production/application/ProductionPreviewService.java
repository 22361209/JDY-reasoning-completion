package com.jdy.erp.production.application;

import com.fasterxml.jackson.databind.*;
import com.jdy.erp.system.security.CurrentSessionService;
import com.jdy.erp.system.tenant.*;
import java.math.BigDecimal;
import java.security.*;
import java.time.*;
import java.util.*;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;

@Service
@TenantTransactional(readOnly=true,isolation=Isolation.REPEATABLE_READ)
public class ProductionPreviewService {
    private final ProductionDemandQuery demands;
    private final ProductionSupplyQuery supplies;
    private final CurrentSessionService session;
    private final ObjectMapper json;
    private final byte[] key;
    private static final byte[] LOCAL=new byte[32];
    static { new SecureRandom().nextBytes(LOCAL); }

    public ProductionPreviewService(ProductionDemandQuery demands,ProductionSupplyQuery supplies,CurrentSessionService session,
            ObjectMapper mapper,@org.springframework.beans.factory.annotation.Value("${JDY_PRODUCTION_PREVIEW_KEY:}") String configured) {
        this.demands=demands;
        this.supplies=supplies;
        this.session=session;
        json=mapper.copy().enable(SerializationFeature.ORDER_MAP_ENTRIES_BY_KEYS)
            .enable(com.fasterxml.jackson.core.JsonGenerator.Feature.WRITE_BIGDECIMAL_AS_PLAIN);
        boolean test=org.springframework.util.ClassUtils.isPresent("org.junit.jupiter.api.Test",getClass().getClassLoader());
        key=configured.isBlank()?(test?LOCAL:null):configured.getBytes(java.nio.charset.StandardCharsets.UTF_8);
        if (key!=null && key.length<32) throw new IllegalArgumentException("试算签名配置长度不足");
    }

    public Map<String,Object> preview(JsonNode body) {
        return calculate(body,null);
    }
    public Map<String,Object> verifyPreviewToken(JsonNode body,String token) {
        if (token==null) throw conflict();
        try { return calculate(body,token); }
        catch (ResponseStatusException ex) {
            if (ex.getStatusCode().value()==400) throw conflict();
            throw ex;
        }
    }
    private Map<String,Object> calculate(JsonNode body,String supplied) {
        if (key==null) throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,"试算签名未配置");
        var tenant=TenantContext.requireTenant().accountSetId();
        var now=Instant.now();
        var today=LocalDate.ofInstant(now,ZoneId.of("Asia/Shanghai"));
        var target=body.path("targetPlanId").asText();
        if (!target.matches("[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}") || body.has("requestId")
                || body.has("options") && !body.get("options").isObject()
                || body.has("releaseOverrides") && !body.get("releaseOverrides").isObject()) throw invalid();
        var overrides=new TreeMap<String,BigDecimal>();
        body.path("releaseOverrides").fields().forEachRemaining(e->{
            String qty=e.getValue().asText();
            if (!qty.matches("[0-9]{1,14}([.][0-9]{1,4})?") || new BigDecimal(qty).signum()<=0) throw invalid();
            overrides.put(e.getKey(),new BigDecimal(qty).stripTrailingZeros());
        });
        var demand=demands.load();
        var supply=supplies.load();
        var engine=new ProductionNetting(tenant,target,overrides);
        Map<String,Object> result;
        try { result=new LinkedHashMap<>(engine.run(demand,supply,today)); }
        catch (BomQuantityPolicy.InvalidQuantity | IllegalStateException ex) { throw conflict(); }
        catch (IllegalArgumentException ex) { throw invalid(); }
        long expires=now.getEpochSecond()/60*60+300;
        if (supplied!=null) {
            if (!supplied.matches("[0-9]{10}[.][0-9a-f]{64}")) throw conflict();
            expires=Long.parseLong(supplied.substring(0,10));
            if (expires<=now.getEpochSecond()) throw conflict();
        }
        var binding=List.of(tenant,session.currentUserId(),target,body.path("options"),overrides,
            engine.pathQuantities(),demand,supply,today.toString(),2,expires);
        try {
            var mac=Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(key,"HmacSHA256"));
            byte[] digest=mac.doFinal(json.writeValueAsBytes(canonical(json.valueToTree(binding))));
            if (supplied!=null && !MessageDigest.isEqual(digest,HexFormat.of().parseHex(supplied.substring(11)))) throw conflict();
            result.put("previewToken",expires+"."+HexFormat.of().formatHex(digest));
            result.put("expiresAt",expires);
            result.put("businessDate",today.toString());
            return result;
        } catch (GeneralSecurityException | java.io.IOException ex) { throw new IllegalStateException(ex); }
    }

    private Object canonical(JsonNode value) {
        if (value.isObject()) {
            var sorted=new TreeMap<String,Object>();
            value.fields().forEachRemaining(e->sorted.put(e.getKey(),canonical(e.getValue())));
            return sorted;
        }
        if (value.isArray()) {
            var items=new ArrayList<Object>();
            value.forEach(n->items.add(canonical(n)));
            return items;
        }
        return value.isNumber()?value.decimalValue().stripTrailingZeros():value;
    }
    private static ResponseStatusException conflict() {
        return new ResponseStatusException(HttpStatus.CONFLICT,"试算依据已变化或计划不可用，请重新试算");
    }
    private static ResponseStatusException invalid() {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST,"请核对计划和释放数量");
    }
}

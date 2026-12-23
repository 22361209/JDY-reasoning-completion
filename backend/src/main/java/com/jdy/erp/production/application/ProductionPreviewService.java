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

    @org.springframework.beans.factory.annotation.Autowired
    public ProductionPreviewService(ProductionDemandQuery demands,ProductionSupplyQuery supplies,CurrentSessionService session,
            ObjectMapper mapper,@org.springframework.beans.factory.annotation.Value("${jdy.production-preview-key:}") String configured) {
        this(demands,supplies,session,mapper,configured,
            org.springframework.util.ClassUtils.isPresent("org.junit.jupiter.api.Test",ProductionPreviewService.class.getClassLoader()));
    }

    ProductionPreviewService(ProductionDemandQuery demands,ProductionSupplyQuery supplies,CurrentSessionService session,
            ObjectMapper mapper,String configured,boolean test) {
        this.demands=demands;
        this.supplies=supplies;
        this.session=session;
        json=mapper.copy().enable(SerializationFeature.ORDER_MAP_ENTRIES_BY_KEYS)
            .enable(com.fasterxml.jackson.core.JsonGenerator.Feature.WRITE_BIGDECIMAL_AS_PLAIN);
        if (configured.isBlank() && !test)
            org.slf4j.LoggerFactory.getLogger(ProductionPreviewService.class).error("未配置 JDY_PRODUCTION_PREVIEW_KEY，生产试算不可用");
        key=configured.isBlank()?(test?LOCAL:null):Base64.getDecoder().decode(configured);
        if (key!=null && key.length<32) throw new IllegalArgumentException("试算签名配置长度不足");
    }

    @org.springframework.beans.factory.annotation.Autowired
    private com.jdy.erp.shared.application.NumberingService numbering;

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
        return calculate(body,supplied,null);
    }

    @TenantTransactional
    List<ProductionNetting.Step> confirmed(JsonNode input,String token) {
        if (token==null) throw conflict();
        var steps=new ArrayList<ProductionNetting.Step>();
        try {
            var result=calculate(input,token,steps);
            if (((Collection<?>)result.get("anomalies")).stream().anyMatch(x->!x.toString().startsWith("请购供应商"))) throw conflict();
            return List.copyOf(steps);
        } catch (ResponseStatusException e) {
            if (e.getStatusCode().value()==400) throw conflict();
            throw e;
        }
    }

    private Map<String,Object> calculate(JsonNode body,String supplied,List<ProductionNetting.Step> steps) {
        if (key==null) throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,"试算签名未配置");
        var tenant=TenantContext.requireTenant().accountSetId();
        var now=Instant.now();
        var today=LocalDate.ofInstant(now,ZoneId.of("Asia/Shanghai"));
        boolean urgent=body.has("urgentDraft");
        if (urgent && steps!=null) throw conflict();
        var target=urgent?ProductionDemandQuery.URGENT:body.path("targetPlanId").asText().toLowerCase(Locale.ROOT);
        if (!target.matches("[a-fA-F0-9]{8}(-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}") || body.has("requestId")
                || body.has("options") && !body.get("options").isObject()
                || body.has("releaseOverrides") && !body.get("releaseOverrides").isObject()) throw invalid();
        var overrides=new TreeMap<String,BigDecimal>();
        body.path("releaseOverrides").fields().forEachRemaining(e->{
            String qty=e.getValue().asText();
            if (!qty.matches("[0-9]{1,14}([.][0-9]{1,4})?") || new BigDecimal(qty).signum()<=0) throw invalid();
            overrides.put(e.getKey().toLowerCase(Locale.ROOT),new BigDecimal(qty).stripTrailingZeros());
        });
        ProductionDemandQuery.Demand demand;
        ProductionSupplyQuery.Supply supply;
        var engine=new ProductionNetting(tenant,target,overrides);
        Map<String,Object> result;
        var batches=body.path("options").path("rootQuantities");
        if (!batches.isMissingNode() && !batches.isObject()) throw invalid();
        batches.fields().forEachRemaining(e->{
            String q=e.getValue().asText();
            if (!q.matches("[0-9]{1,14}([.][0-9]{1,4})?") || new BigDecimal(q).signum()<=0) throw invalid();
            engine.batches.put(e.getKey(),new BigDecimal(q));
        });
        try {
            demand=demands.load();
            supply=supplies.load();
            if (urgent) {
                var before=new ProductionNetting(tenant,target,Map.of());
                var draft=body.path("urgentDraft");
                var no=draft.path("billNo").asText("");
                if (no.isBlank()) {
                    var rule=numbering.listRules().stream().filter(r->"productionPlan".equals(r.get("documentType"))).findFirst().orElseThrow();
                    no=rule.get("prefix")+String.format(Locale.ROOT,"%0"+rule.get("width")+"d",((Number)rule.get("lastNumber")).longValue()+1);
                }
                before.runBackground(demand,supply,today);
                demand=demands.simulate(demand,draft,no);
                engine.run(demand,supply,today);
                long affected=before.remaining.entrySet().stream().filter(e->!e.getValue().equals(engine.remaining.get(e.getKey()))).count();
                result=new LinkedHashMap<>();
                result.put("affectedCount",affected);
                result.put("candidateNo",no);
            } else result=new LinkedHashMap<>(engine.run(demand,supply,today));
        }
        catch (BomQuantityPolicy.InvalidQuantity | IllegalStateException ex) { throw conflict(); }
        catch (IllegalArgumentException ex) { throw invalid(); }
        long expires=now.getEpochSecond()/60*60+300;
        if (supplied!=null) {
            if (!supplied.matches("[0-9]{10}[.][0-9a-f]{64}")) throw conflict();
            expires=Long.parseLong(supplied.substring(0,10));
            if (expires<=now.getEpochSecond()) throw conflict();
        }
        var binding=List.of(tenant,session.currentUserId(),target,body.path("options"),overrides,
            engine.pathQuantities(),demand,supply,today.toString(),2,expires,body.path("urgentDraft"));
        try {
            var mac=Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(key,"HmacSHA256"));
            byte[] digest=mac.doFinal(json.writeValueAsBytes(canonical(json.valueToTree(binding))));
            if (supplied!=null && !MessageDigest.isEqual(digest,HexFormat.of().parseHex(supplied.substring(11)))) throw conflict();
            if (steps!=null) steps.addAll(engine.steps);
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

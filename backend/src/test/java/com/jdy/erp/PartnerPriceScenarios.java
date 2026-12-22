package com.jdy.erp;

import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.util.*;
import java.util.concurrent.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.web.servlet.*;
import static org.assertj.core.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

record PartnerPriceScenarios(MockMvc mvc,MockHttpSession user,String account,JdbcTemplate db,
        String api,UUID first,UUID second,UUID partner,UUID product) {
    static final String HEADER="X-Account-Set-Id";
    static final ObjectMapper JSON=new ObjectMapper();

    private JsonNode read(String path) throws Exception {
        return JSON.readTree(mvc.perform(get(api+path).session(user).header(HEADER,account))
            .andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray());
    }
    private ResultActions send(String method,JsonNode data) throws Exception {
        return mvc.perform(post(api+"/adjustments/"+method).session(user).header(HEADER,account)
            .contentType("application/json").content(data.toString()));
    }
    private JsonNode preview(JsonNode data) throws Exception {
        return JSON.readTree(send("preview",data).andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray());
    }
    private ObjectNode input(String delta,UUID... ids) {
        return JSON.valueToTree(Map.of("mappingIds",ids,"currencyCode","JPY","expectedTaxIncluded",true,
            "mode","FIXED","reason","调价","delta",delta));
    }
    private ObjectNode confirm(ObjectNode data,JsonNode plan) {
        var body=data.deepCopy().put("requestId",UUID.randomUUID().toString()).put("previewDigest",plan.get("previewDigest").asText());
        var targets=body.putArray("targets");
        for(var row:plan.get("details")) targets.addObject().put("mappingId",row.get("mappingId").asText())
            .put("expectedVersion",row.get("expectedVersion").asLong());
        return body;
    }
    void permissions(int readStatus,int writeStatus) throws Exception {
        for(String path:List.of("/resolve?partnerId="+partner+"&productId="+product+"&currencyCode=CNY",
                "/reverse?partnerId="+partner+"&partnerCode=abc&currencyCode=CNY",
                "/compare?productId="+product+"&currencyCode=CNY","/adjustments/preview","/adjustments/confirm")) {
            boolean write=path.startsWith("/adjustments");
            for(String header:List.of("anonymous","missing","wrong","correct")) {
                var request=write?post(api+path).contentType("application/json").content("{}"):get(api+path);
                if(!header.equals("anonymous")) request.session(user);
                if(!header.equals("missing")) request.header(HEADER,header.equals("wrong")?UUID.randomUUID().toString():account);
                var result=mvc.perform(request);
                if(header.equals("anonymous")) result.andExpect(status().isUnauthorized());
                else if(header.equals("correct")) result.andExpect(status().is(write?writeStatus:readStatus));
                else result.andExpect(status().isConflict()).andExpect(header().string("X-Account-Conflict","true"));
            }
        }
    }
    private void concurrent(ObjectNode a,ObjectNode b,int other) throws Exception {
        var barrier=new CyclicBarrier(2);
        try(var pool=Executors.newFixedThreadPool(2)) {
            var results=List.of(a,b).stream().map(data->pool.submit(()->{
                barrier.await(10,TimeUnit.SECONDS);
                return send("confirm",data).andReturn().getResponse().getStatus();
            })).toList();
            assertThat(List.of(results.getFirst().get(),results.getLast().get())).containsExactlyInAnyOrder(200,other);
        }
    }
    void exercise(String opposite) throws Exception {
        var mix=input("10",first,second).put("mode","PERCENT");
        var missing=preview(mix);
        assertThat(missing.path("blockedCount").asInt()).isEqualTo(2);
        assertThat(missing.path("details").get(0).path("blockReason").asText()).contains("基价");
        send("confirm",confirm(mix,missing)).andExpect(status().isBadRequest());
        for(var bad:List.of("0.0000001","1.1234567","1000000000000","-101"))
            send("preview",mix.deepCopy().put("delta",bad)).andExpect(status().isBadRequest());
        send("preview",input("1",first,first)).andExpect(status().isBadRequest());
        send("preview",mix.deepCopy().put("reason"," 　")).andExpect(status().isBadRequest());
        mvc.perform(post(opposite+"/adjustments/preview").session(user).header(HEADER,account)
            .contentType("application/json").content(mix.toString())).andExpect(status().isBadRequest());
        for(UUID id:List.of(first,second)) {
            var price=Map.of("unitPrice",id.equals(first)?"10":"0","confirmZeroPrice",id.equals(second),
                "taxRate","13","taxIncluded",true,"requestId",UUID.randomUUID(),"reason","起价");
            mvc.perform(put(api+"/mappings/"+id+"/prices/JPY").session(user).header(HEADER,account)
                .contentType("application/json").content(JSON.writeValueAsBytes(price))).andExpect(status().isOk());
        }
        for(var invalid:List.of(input("-20",first),input("999999999999",first),input("1",first).put("expectedTaxIncluded",false))) {
            var plan=preview(invalid);
            assertThat(plan.path("blockedCount").asInt()).isEqualTo(1);
            assertThat(plan.path("details").get(0).path("blockReason").asText()).isNotBlank();
            send("confirm",confirm(invalid,plan)).andExpect(status().isBadRequest());
        }
        var same=input("10",second).put("mode","PERCENT");
        assertThat(preview(same).path("canConfirm").asBoolean()).isFalse();
        send("confirm",confirm(same,preview(same))).andExpect(status().isBadRequest());
        var plan=preview(mix);
        assertThat(plan.get("hasZeroPriceTarget").asBoolean()).isFalse();
        assertThat(plan.get("unchangedCount").asInt()).isOne();
        var body=confirm(mix,plan);
        var removed=body.deepCopy();
        removed.remove("mappingIds");
        send("confirm",removed).andExpect(status().isBadRequest());
        var duplicate=body.deepCopy();
        duplicate.putArray("mappingIds").add(first.toString()).add(first.toString());
        send("confirm",duplicate).andExpect(status().isBadRequest());
        var invalid=body.deepCopy();
        ((ObjectNode)invalid.path("targets").get(0)).remove("expectedVersion");
        send("confirm",invalid).andExpect(status().isBadRequest());
        var shortList=body.deepCopy(); shortList.withArray("targets").remove(0);
        send("confirm",shortList).andExpect(status().isBadRequest());
        var manual=db.queryForObject("SELECT request_id FROM md_partner_price_audit WHERE mapping_id=? AND currency_code='JPY'",UUID.class,first);
        send("confirm",body.deepCopy().put("requestId",manual.toString())).andExpect(status().isConflict());
        concurrent(body,body,200);
        assertThat(db.queryForObject("SELECT count(*) FROM md_partner_price_audit WHERE request_id=?::uuid AND NOT confirm_zero_price AND new_unit_price=11 AND new_version=1",
            Integer.class,body.path("requestId").asText())).isOne();
        send("confirm",body.deepCopy().put("confirmZeroPrice",true)).andExpect(status().isConflict());
        mvc.perform(post(opposite+"/adjustments/confirm").session(user).header(HEADER,account)
            .contentType("application/json").content(body.toString())).andExpect(status().isConflict());
        var a=input("1",first,second);
        var b=input("1",second,first);
        concurrent(confirm(a,preview(a)),confirm(b,preview(b)),409);
        assertThat(db.queryForList("SELECT version FROM md_product_partner_price WHERE currency_code='JPY' AND mapping_id IN (?,?) ORDER BY version",
            Long.class,first,second)).containsExactly(1L,2L);
        assertThat(db.queryForObject("SELECT count(*) FROM md_partner_price_audit WHERE currency_code='JPY' AND source='BATCH' AND mapping_id IN (?,?)",
            Integer.class,first,second)).isEqualTo(3);
        var zero=input("-1",first,second);
        var zeroPlan=preview(zero);
        assertThat(zeroPlan.get("hasZeroPriceTarget").asBoolean()).isTrue();
        var approved=confirm(zero,zeroPlan);
        send("confirm",approved).andExpect(status().isBadRequest());
        send("confirm",approved.put("confirmZeroPrice",true)).andExpect(status().isOk());
        assertThat(db.queryForObject("SELECT count(*) FROM md_partner_price_audit WHERE request_id=?::uuid AND confirm_zero_price=(new_unit_price=0)",
            Integer.class,approved.path("requestId").asText())).isEqualTo(2);
        var samePrice=input("-11",first);
        send("confirm",confirm(samePrice,preview(samePrice)).put("confirmZeroPrice",true)).andExpect(status().isOk());
        String query="/compare?currencyCode=JPY&productId="+product+"&size=1&page=";
        assertThat(read(query+"1").get(0).get("mappingId").asText()).isEqualTo(first.toString());
        assertThat(read(query+"2").get(0).get("mappingId").asText()).isEqualTo(second.toString());
        assertThat(read(query+"3").size()).isZero();
        // A second owner can use the same normalized code. Price and code now tie.
        String side=api.contains("customer")?"customer":"supplier";
        UUID another=db.queryForObject("INSERT INTO md_"+side+"(code,name,audit_status) VALUES('TIE','TIE','AUDITED') RETURNING id",UUID.class);
        var data=Map.of("partnerId",another,"productId",product,"partnerProductCode","ABC",
            "prices",Map.of("JPY",Map.of("unitPrice","0","confirmZeroPrice",true,"taxIncluded",true,
                "taxRate","13","reason","同价","requestId",UUID.randomUUID())));
        mvc.perform(post(api+"/mappings").session(user).header(HEADER,account).contentType("application/json")
            .content(JSON.writeValueAsBytes(data))).andExpect(status().isOk());
        var tie=db.queryForObject("SELECT id FROM md_product_partner_code WHERE partner_id=?",UUID.class,another);
        var ordered=List.of(first.toString(),tie.toString()).stream().sorted().toList();
        for(int page=1;page<=2;page++)
            assertThat(read(query+page+"&sortDir=DESC").get(0).get("mappingId").asText()).isEqualTo(ordered.get(page-1));
        audit(opposite);
    }
    void audit(String opposite) throws Exception {
        for(String bad:List.of("fromDate=2026-02-30","source=BAD","currencyCode=ZZZ","fromDate=2025-02-02&toDate=2025-02-01"))
            mvc.perform(get(api+"/audit?"+bad).session(user).header(HEADER,account)).andExpect(status().isBadRequest());
        UUID batch=UUID.randomUUID();
        db.update("""
            INSERT INTO md_partner_price_audit(mapping_id,currency_code,source,old_unit_price,old_tax_rate,old_tax_included,old_version,
              new_unit_price,new_tax_rate,new_tax_included,new_version,reason,batch_id,request_id,operator_id,operator_name,operated_at)
            SELECT ?,'JPY','BATCH',10,13,true,100+n,11,13,true,101+n,'边界',?,gen_random_uuid(),gen_random_uuid(),'测试',
              CASE WHEN n=52 THEN timestamptz '2025-01-02 00:00:00+08' ELSE timestamptz '2025-01-01 00:00:00+08' END
            FROM generate_series(1,52) n
            """,first,batch);
        String q="/audit?currencyCode=&source=&batchId="+batch+"&fromDate=2025-01-01&toDate=2025-01-01";
        var page=read(q);
        assertThat(page.size()).isEqualTo(50);
        var next=read(q+"&cursor="+page.get(49).get("cursor").asText());
        assertThat(next.size()).isOne();
        assertThat(page.get(49).get("cursor").asText()).isGreaterThan(next.get(0).get("cursor").asText());
        mvc.perform(get(opposite+q).session(user).header(HEADER,account)).andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(0));
    }
}

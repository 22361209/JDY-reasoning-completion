package com.bld.erp.masterdata.costing;

import com.fasterxml.jackson.core.*;
import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.module.SimpleModule;
import java.io.IOException;
import java.math.BigDecimal;

/** Keep decimal literals intact before Jackson or a browser can round them. */
final class CostJson {
    private CostJson() {}
    private static final ObjectMapper JSON=new ObjectMapper()
        .enable(JsonParser.Feature.STRICT_DUPLICATE_DETECTION)
        .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS, DeserializationFeature.FAIL_ON_NUMBERS_FOR_ENUMS)
        .disable(DeserializationFeature.ACCEPT_FLOAT_AS_INT)
        .registerModule(new SimpleModule()
            .addDeserializer(BigDecimal.class,new JsonDeserializer<>() {
                @Override public BigDecimal deserialize(JsonParser p,DeserializationContext c) throws IOException {
                    String s=p.getText();
                    if (!s.matches("(0|[1-9][0-9]{0,13})([.][0-9]{1,9})?"))
                        throw JsonMappingException.from(p,"请输入普通十进制数");
                    return new BigDecimal(s);
                }
            }).addSerializer(BigDecimal.class,new JsonSerializer<>() {
                @Override public void serialize(BigDecimal v,JsonGenerator g,SerializerProvider s) throws IOException {
                    g.writeString(v.toPlainString());
                }
            }));
    static <T> T read(String input,Class<T> type) {
        CostMath.check(input!=null && input.length()<=65536 &&
            input.getBytes(java.nio.charset.StandardCharsets.UTF_8).length<=65536);
        return decode(input,type);
    }
    // Stored impact history may legitimately exceed the inbound command limit.
    static JsonNode history(String input) { return decode(input,JsonNode.class); }
    private static <T> T decode(String input,Class<T> type) {
        try {
            T value=JSON.readValue(input,type);
            CostMath.check(value!=null);
            return value;
        } catch (IOException ex) { throw new IllegalArgumentException("核价字段格式错误"); }
    }
    static String write(Object value) {
        try { return JSON.writeValueAsString(value); }
        catch (IOException ex) { throw new IllegalStateException(ex); }
    }
    static JsonNode view(Object data) { return JSON.valueToTree(data); }
}

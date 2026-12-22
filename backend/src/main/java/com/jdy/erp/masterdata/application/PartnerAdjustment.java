package com.jdy.erp.masterdata.application;

import com.jdy.erp.system.tenant.TenantJdbc;
import java.math.*;
import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.core.*;
import com.fasterxml.jackson.databind.annotation.JsonDeserialize;
import java.nio.ByteBuffer;
import java.security.*;
import java.util.*;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.*;

public record PartnerAdjustment(TenantJdbc db,String table,String side,String account,UUID actor) {
    public interface Strict {
        @com.fasterxml.jackson.annotation.JsonAnySetter
        default void reject(String field,Object value) { throw new IllegalArgumentException(field); }
    }
    public static final class Delta extends JsonDeserializer<String> {
        @Override public String deserialize(JsonParser parser,DeserializationContext context) throws java.io.IOException {
            String value=parser.getText();
            if(!validDelta(value)) throw JsonMappingException.from(parser,"请输入非零普通十进制数");
            return value;
        }
    }
    static boolean validDelta(String value) {
        return value!=null && value.matches("-?[0-9]{1,32}(\\.[0-9]{1,32})?") && new BigDecimal(value).signum()!=0;
    }
    public static final class Flag extends JsonDeserializer<Boolean> {
        @Override public Boolean deserialize(JsonParser parser,DeserializationContext context) throws java.io.IOException {
            if(!parser.currentToken().isBoolean()) throw JsonMappingException.from(parser,"请明确选择是否确认");
            return parser.getBooleanValue();
        }
    }
    public record Target(UUID mappingId,Long expectedVersion) implements Strict {}
    public record Preview(List<UUID> mappingIds,PartnerPriceWriter.Currency currencyCode,
        @JsonDeserialize(using=Flag.class) Boolean expectedTaxIncluded,
        String mode,@JsonDeserialize(using=Delta.class) String delta,String reason,
        @JsonDeserialize(using=Flag.class) Boolean confirmZeroPrice) implements Strict {}
    public record Confirm(List<UUID> mappingIds,PartnerPriceWriter.Currency currencyCode,
        @JsonDeserialize(using=Flag.class) Boolean expectedTaxIncluded,
        String mode,@JsonDeserialize(using=Delta.class) String delta,String reason,
        @JsonDeserialize(using=Flag.class) Boolean confirmZeroPrice,UUID requestId,String previewDigest,List<Target> targets) implements Strict {}
    record Detail(UUID mappingId,long expectedVersion,String code,String partner,String oldPrice,String newPrice,
        String difference,String percent,boolean oldZero,boolean unchanged,BigDecimal taxRate,long mappingVersion) {}
    record Plan(String previewDigest,List<Detail> details) {}

    private static void check(boolean valid,boolean stale) {
        if(!valid) throw new ResponseStatusException(stale?CONFLICT:BAD_REQUEST,
            stale?"资料已变化，请重新预览":"请检查目标、币种、税口径、调价幅度、原因和零价确认");
    }
    private static String hash(Object... fields) {
        try {
            var bytes=new com.fasterxml.jackson.databind.ObjectMapper().writeValueAsBytes(fields);
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
        } catch(Exception ex) { throw new IllegalStateException(ex); }
    }
    private List<UUID> ids(Preview p) {
        check(p.mappingIds!=null && !p.mappingIds.isEmpty() && p.mappingIds.size()<=500 &&
            p.mappingIds.stream().allMatch(Objects::nonNull) && new HashSet<>(p.mappingIds).size()==p.mappingIds.size(),false);
        return p.mappingIds.stream().sorted(Comparator.comparing(UUID::toString)).toList();
    }
    private String reason(Preview p) {
        return Objects.toString(p.reason,"").replaceAll("(?U)^\\s+|\\s+$","");
    }
    private String signature(Preview p) {
        return hash(account,actor,side,ids(p),p.currencyCode,p.expectedTaxIncluded,p.mode,p.delta,reason(p),Boolean.TRUE.equals(p.confirmZeroPrice));
    }
    private void lock(UUID[] keys) {
        for(String master:List.of(table,"md_product")) {
            String column=master.equals(table)?"partner_id":"product_id";
            var states=db.queryForList("SELECT enabled AND audit_status='AUDITED' FROM "+master+" WHERE id IN (SELECT "+
                column+" FROM md_product_partner_code WHERE partner_type=? AND id=ANY(?::uuid[])) ORDER BY id FOR UPDATE",Boolean.class,side,keys);
            check(states.stream().allMatch(Boolean.TRUE::equals),true);
        }
        db.queryForList("SELECT id FROM md_product_partner_code WHERE partner_type=? AND id=ANY(?::uuid[]) ORDER BY id FOR UPDATE",side,keys);
    }
    Plan plan(Preview p,boolean locked) {
        var keys=ids(p).toArray(UUID[]::new);
        check(p.currencyCode!=null && p.expectedTaxIncluded!=null && ("PERCENT".equals(p.mode)||"FIXED".equals(p.mode))
            && validDelta(p.delta) && !reason(p).isEmpty(),false);
        var delta=new BigDecimal(p.delta);
        if(locked) lock(keys);
        var rows=db.queryForList("""
            SELECT r.*,m.version mv,m.partner_product_code,b.name FROM md_product_partner_price r
            JOIN md_product_partner_code m ON m.id=r.mapping_id JOIN %s b ON b.id=m.partner_id
            JOIN md_product x ON x.id=m.product_id
            WHERE m.partner_type=? AND m.enabled AND b.enabled AND b.audit_status='AUDITED' AND x.enabled AND x.audit_status='AUDITED'
            AND m.id=ANY(?::uuid[]) AND r.currency_code=? AND r.tax_included=?
            ORDER BY r.mapping_id,r.currency_code
            """.formatted(table)+(locked?" FOR UPDATE OF r":""),side,keys,p.currencyCode.name(),p.expectedTaxIncluded);
        check(rows.size()==keys.length,locked);
        var details=new ArrayList<Detail>();
        for(var row:rows) {
            var old=(BigDecimal)row.get("unit_price");
            var raw=old.add(p.mode.equals("FIXED")?delta:old.multiply(delta.movePointLeft(2)));
            var next=raw.setScale(6,RoundingMode.HALF_UP);
            check(raw.signum()>=0 && next.precision()<=18 && (next.signum()!=0||Boolean.TRUE.equals(p.confirmZeroPrice)),locked);
            var diff=next.subtract(old);
            details.add(new Detail((UUID)row.get("mapping_id"),(long)row.get("version"),(String)row.get("partner_product_code"),
                (String)row.get("name"),old.toPlainString(),next.toPlainString(),diff.toPlainString(),
                old.signum()==0?null:diff.movePointRight(2).divide(old,6,RoundingMode.HALF_UP).toPlainString(),
                old.signum()==0,diff.signum()==0,(BigDecimal)row.get("tax_rate"),(long)row.get("mv")));
        }
        check(details.stream().anyMatch(d->!d.unchanged),locked);
        return new Plan(hash(signature(p),details),details);
    }
    UUID confirm(Confirm c,String username) {
        check(c.requestId!=null && c.previewDigest!=null && c.targets!=null && c.targets.stream().allMatch(t->t!=null&&t.mappingId!=null),false);
        var p=new Preview(c.mappingIds,c.currencyCode,c.expectedTaxIncluded,c.mode,c.delta,c.reason,c.confirmZeroPrice);
        var targets=c.targets.stream().sorted(Comparator.comparing(t->t.mappingId.toString())).toList();
        // Persist the confirmation fingerprint in batch_id, including unchanged targets.
        var bytes=ByteBuffer.wrap(HexFormat.of().parseHex(hash(signature(p),c.requestId,c.previewDigest,targets)));
        var batch=new UUID(bytes.getLong(),bytes.getLong());
        var prior=db.queryForList("""
            SELECT a.source='BATCH' AND a.operator_id=? AND m.partner_type=? AND a.batch_id=?
            FROM md_partner_price_audit a JOIN md_product_partner_code m ON m.id=a.mapping_id WHERE a.request_id=?
            """,Boolean.class,actor,side,batch,c.requestId);
        if(!prior.isEmpty()) {
            check(prior.stream().allMatch(Boolean.TRUE::equals),true);
            return batch;
        }
        var plan=plan(p,true);
        check(plan.previewDigest.equals(c.previewDigest) &&
            plan.details.stream().map(d->new Target(d.mappingId,d.expectedVersion)).toList().equals(targets),true);
        for(var d:plan.details) {
            if(d.unchanged) continue;
            check(db.update("""
                UPDATE md_product_partner_price SET unit_price=?,version=version+1,updated_by=?,updated_at=now()
                WHERE mapping_id=? AND currency_code=? AND version=?
                """,new BigDecimal(d.newPrice),actor,d.mappingId,p.currencyCode.name(),d.expectedVersion)==1,true);
            db.update("""
                INSERT INTO md_partner_price_audit(mapping_id,currency_code,source,old_unit_price,old_tax_rate,old_tax_included,
                  old_version,new_unit_price,new_tax_rate,new_tax_included,new_version,reason,request_id,operator_id,operator_name,
                  confirm_zero_price,batch_id) VALUES(?,?,'BATCH',?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                """,d.mappingId,p.currencyCode.name(),new BigDecimal(d.oldPrice),d.taxRate,p.expectedTaxIncluded,d.expectedVersion,
                new BigDecimal(d.newPrice),d.taxRate,p.expectedTaxIncluded,d.expectedVersion+1,reason(p),c.requestId,actor,username,
                Boolean.TRUE.equals(p.confirmZeroPrice),batch);
        }
        return batch;
    }
}

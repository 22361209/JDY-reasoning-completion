package com.bld.erp.masterdata.application;

import com.bld.erp.shared.application.DocumentFxCalculator.Currency;

import com.bld.erp.shared.application.OperationLogCommand;
import com.bld.erp.shared.application.OperationLogService;
import com.bld.erp.system.security.*;
import com.bld.erp.system.tenant.TenantJdbc;
import java.util.*;
import org.springframework.dao.*;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;
import static com.bld.erp.shared.application.OperationLogCommand.StateField.*;

public abstract class PartnerMappingRepository {
    private final TenantJdbc db;
    private final CurrentPermissionService permissions;
    private final CurrentSessionService session;
    private final OperationLogService log;
    private final String side, prefix, table;

    PartnerMappingRepository(TenantJdbc db, CurrentPermissionService permissions, CurrentSessionService session,
                             OperationLogService log, String side) {
        this.db=db;
        this.permissions=permissions;
        this.session=session;
        this.log=log;
        this.side=side;
        table=side.equals("CUSTOMER")?"md_customer":"md_supplier";
        prefix=side.equals("CUSTOMER")?"master.customerMaterialPrice.":"master.supplierMaterialPrice.";
    }

    private void read() {
        if (!permissions.hasPermission(prefix+"read")) permissions.requirePermission(prefix+"manage");
    }

    public List<Map<String,Object>> options(boolean products,String[] terms) {
        read();
        return db.queryForList("SELECT id,code,name"+(products?"":",default_currency_code AS \"defaultCurrencyCode\"")+" FROM "+(products?"md_product":table)+
            " WHERE enabled AND audit_status='AUDITED' AND NOT EXISTS (SELECT FROM unnest(?::text[]) AS search(term)"+
            " WHERE strpos(lower(code||' '||name),lower(search.term))=0) ORDER BY code LIMIT 100",(Object) terms);
    }

    @com.bld.erp.system.tenant.TenantTransactional(readOnly=true,
        isolation=org.springframework.transaction.annotation.Isolation.REPEATABLE_READ)
    public List<Map<String,Object>> mappings(UUID partner,UUID product,Boolean enabled,String[] terms,int page) {
        read();
        var rows = db.queryForList("""
            SELECT m.id,m.product_id,m.partner_id,m.partner_product_code,m.partner_product_name,m.remark,
                m.is_default,m.enabled,m.version,p.spec,p.code product_code,p.name product_name,b.code partner_code,b.name partner_name
            FROM md_product_partner_code m JOIN md_product p ON p.id=m.product_id JOIN %s b ON b.id=m.partner_id
            WHERE m.partner_type=? AND (?::uuid IS NULL OR m.partner_id=?)
              AND (?::uuid IS NULL OR m.product_id=?) AND (?::boolean IS NULL OR m.enabled=?)
              AND NOT EXISTS (SELECT FROM unnest(?::text[]) AS search(term)
                WHERE strpos(lower(concat_ws(' ',m.partner_product_code,m.partner_product_name,p.code,p.name,b.code,b.name)),lower(search.term))=0)
            ORDER BY b.code,p.code,m.is_default DESC,m.id LIMIT 50 OFFSET ?
            """.formatted(table),side,partner,partner,product,product,enabled,enabled,terms,Math.max(0L,page-1L)*50);
        if (rows.isEmpty()) return rows;
        var ids=rows.stream().map(row -> (UUID)row.get("id")).toArray(UUID[]::new);
        var prices=db.queryForList("""
            SELECT mapping_id,currency_code,unit_price::text,tax_rate,tax_included,version
            FROM md_product_partner_price WHERE mapping_id=ANY(?::uuid[]) ORDER BY currency_code
            """,(Object)ids).stream().collect(java.util.stream.Collectors.groupingBy(row -> row.remove("mapping_id")));
        rows.forEach(row -> row.put("prices",prices.getOrDefault(row.get("id"),List.of())));
        return rows;
    }

    @com.bld.erp.system.tenant.TenantTransactional(readOnly=true,isolation=org.springframework.transaction.annotation.Isolation.REPEATABLE_READ)
    public Object resolve(UUID partnerId,UUID productId,Currency currencyCode) {
        read();
        var resolver=new PartnerPriceResolver(db,table,side);
        var rows=resolver.lookup(partnerId,productId,null,currencyCode.name(),"EXCLUDED","ASC",1,1);
        return Map.of("status",rows.isEmpty()?"NONE":rows.size()==1?"UNIQUE":"MULTIPLE","candidates",rows);
    }

    @com.bld.erp.system.tenant.TenantTransactional(readOnly=true,isolation=org.springframework.transaction.annotation.Isolation.REPEATABLE_READ)
    public List<Map<String,Object>> suggestions(UUID partnerId,String q,Currency currencyCode) {
        read();
        if (q.length()>255) throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"料号过长");
        return new PartnerPriceResolver(db,table,side).suggestions(partnerId,q.strip(),currencyCode.name());
    }

    @com.bld.erp.system.tenant.TenantTransactional(readOnly=true,isolation=org.springframework.transaction.annotation.Isolation.REPEATABLE_READ)
    public Object reverse(UUID partnerId,String partnerCode,Currency currencyCode) {
        read();
        var resolver=new PartnerPriceResolver(db,table,side);
        var rows=resolver.lookup(partnerId,null,partnerCode,currencyCode.name(),"EXCLUDED","ASC",1,1);
        return rows.isEmpty()?Map.of("found",false):Map.of("found",true,"candidate",rows.getFirst());
    }

    @com.bld.erp.system.tenant.TenantTransactional(readOnly=true,isolation=org.springframework.transaction.annotation.Isolation.REPEATABLE_READ)
    public List<Map<String,Object>> benchmarks(UUID[] products) {
        read();
        return new PartnerPriceResolver(db,table,side).compare(products,"CNY","INCLUDED","ASC",1,Integer.MAX_VALUE);
    }

    @com.bld.erp.system.tenant.TenantTransactional(readOnly=true,isolation=org.springframework.transaction.annotation.Isolation.REPEATABLE_READ)
    public Object compare(UUID productId,Currency currencyCode,String taxBasis,String sortDir,int page,int size) {
        read();
        var resolver=new PartnerPriceResolver(db,table,side);
        return resolver.lookup(null,productId,null,currencyCode.name(),taxBasis,sortDir,page,size);
    }

    @com.bld.erp.system.tenant.TenantTransactional(readOnly=true,isolation=org.springframework.transaction.annotation.Isolation.REPEATABLE_READ)
    public Object audit(UUID mappingId,String currencyCode,UUID cursor,UUID batchId,String source,java.time.LocalDate fromDate,java.time.LocalDate toDate) {
        read();
        return PartnerPriceAuditQuery.read(db,side,mappingId,currencyCode,cursor,batchId,source,fromDate,toDate);
    }

    @com.bld.erp.system.tenant.TenantTransactional(readOnly=true,isolation=org.springframework.transaction.annotation.Isolation.REPEATABLE_READ)
    public Object preview(PartnerAdjustment.Preview input) {
        permissions.requirePermission(prefix+"manage");
        return new PartnerAdjustment(db,table,side,session.currentAccountSetId(),UUID.fromString(session.currentUserId())).plan(input,false);
    }

    @com.bld.erp.system.tenant.TenantTransactional
    public Object confirm(PartnerAdjustment.Confirm input) {
        permissions.requirePermission(prefix+"manage");
        PartnerAdjustment.validateConfirm(input);
        var account=session.currentAccountSetId();
        var name=session.currentUsername();
        return Map.of("batchId",write(actor->new PartnerAdjustment(db,table,side,account,actor).confirm(input,name)));
    }

    private Map<String,Object> find(UUID id) {
        return db.queryForList("SELECT * FROM md_product_partner_code WHERE id=? AND partner_type=?",id,side)
            .stream().findFirst().orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND,"对照不存在"));
    }

    private UUID write(java.util.function.Function<UUID,UUID> action) {
        permissions.requirePermission(prefix+"manage");
        var actor=UUID.fromString(session.currentUserId());
        try {
            PartnerWriteLock.acquire(db);
            return action.apply(actor);
        } catch (DuplicateKeyException ex) {
            var message=Objects.toString(ex.getMostSpecificCause().getMessage(),"");
            throw new ResponseStatusException(HttpStatus.CONFLICT,message.contains("partner_default")?"重复默认映射":
                message.contains("partner_active_code")?(side.equals("CUSTOMER")?"重复客户料号":"重复供应商料号"):"重复请求");
        } catch (PessimisticLockingFailureException ex) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,"资料被占用，请重试");
        }
    }

    UUID save(UUID id,UUID owner,UUID item,String code,String name,String remark,Boolean enabled,
              Boolean preferred,Long version,Map<Currency,PartnerPriceWriter.Price> prices) {
        return write(actor -> {
            boolean create=id==null;
            Map<String,Object> old=create?Map.of():find(id);
            UUID partner=create?owner:(UUID)old.get("partner_id");
            UUID product=create?item:(UUID)old.get("product_id");
            boolean active=create || (enabled==null?(boolean)old.get("enabled"):enabled);
            if (!active && Boolean.TRUE.equals(preferred))
                throw new ResponseStatusException(HttpStatus.CONFLICT,"停用对照不能设为默认");
            boolean primary=active && (preferred==null?Boolean.TRUE.equals(old.get("is_default")):preferred);
            if (partner==null || product==null || create && (code==null || code.length()>120 ||
                MasterCodePolicy.externalKey(db, code).isEmpty())
                || name!=null && name.length()>240)
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST,side.equals("CUSTOMER")?"请检查客户、物料、客户料号和客户品名":"请检查供应商、物料、供应商料号和供应商品名");
            PartnerWriteLock.group(db,side,partner,product,active);
            if (!create && !Objects.equals(old.get("version"),version))
                throw new ResponseStatusException(HttpStatus.CONFLICT,"对照已变更，请刷新");
            UUID key=create?UUID.randomUUID():id;
            if (primary) {
                var previous=db.queryForList("""
                    SELECT * FROM md_product_partner_code WHERE partner_type=? AND partner_id=? AND product_id=?
                    AND is_default AND id<>?
                    """,side,partner,product,key);
                for (var row:previous) {
                    var prior=(UUID)row.get("id");
                    db.update("UPDATE md_product_partner_code SET is_default=false,version=version+1,updated_by=?,updated_at=now() WHERE id=?",actor,prior);
                    recordChange(row,find(prior));
                }
            }
            if (create) {
                db.update("""
                    INSERT INTO md_product_partner_code(id,partner_type,customer_id,supplier_id,product_id,partner_product_code,
                        partner_product_name,remark,is_default,created_by,updated_by) VALUES(?,?,?,?,?,?,?,?,?,?,?)
                    """,key,side,side.equals("CUSTOMER")?partner:null,side.equals("SUPPLIER")?partner:null,
                    product,code,name,remark,primary,actor,actor);
            } else {
                db.update("""
                    UPDATE md_product_partner_code SET partner_product_name=coalesce(?,partner_product_name),
                        remark=coalesce(?,remark),enabled=?,is_default=?,updated_by=?,updated_at=now(),version=version+1
                    WHERE id=?
                    """,name,remark,active,primary,actor,id);
            }
            recordChange(old,find(key));
            if (prices!=null) prices.keySet().stream().sorted(Comparator.comparing(Enum::name)).forEach(c ->
                PartnerPriceWriter.put(db,key,c,prices.get(c),actor,session.currentUsername()));
            return key;
        });
    }

    private void recordChange(Map<String,Object> old,Map<String,Object> row) {
        log.logCurrent(OperationLogCommand.success("MASTER_DATA",old.isEmpty()?"CREATE":"UPDATE","md_product_partner_code",
            (UUID)row.get("id"),row.get("partner_product_code").toString(),OperationLogCommand.ActorMode.CURRENT_USER,null,
            old.isEmpty()?Map.of():OperationLogCommand.state(ENABLED,old.get("enabled"),STATUS,old.get("is_default"),DISPLAY_NAME,old.get("partner_product_name")),
            OperationLogCommand.state(ENABLED,row.get("enabled"),STATUS,row.get("is_default"),DISPLAY_NAME,row.get("partner_product_name")),
            "维护物料对照"));
    }

    @com.bld.erp.system.tenant.TenantTransactional
    public UUID put(UUID id,Currency currency,PartnerPriceWriter.Price price) {
        return write(actor -> {
            var row=find(id);
            PartnerWriteLock.group(db,side,(UUID)row.get("partner_id"),(UUID)row.get("product_id"),true);
            if (!Boolean.TRUE.equals(row.get("enabled"))) throw new ResponseStatusException(HttpStatus.CONFLICT,"对照已停用");
            PartnerPriceWriter.put(db,id,currency,price,actor,session.currentUsername());
            return id;
        });
    }
}

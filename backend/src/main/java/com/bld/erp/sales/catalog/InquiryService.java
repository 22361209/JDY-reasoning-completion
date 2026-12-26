package com.bld.erp.sales.catalog;

import com.bld.erp.system.tenant.*;
import com.bld.erp.system.security.*;
import com.bld.erp.shared.application.*;
import com.bld.erp.sales.catalogcore.*;
import java.util.*;
import java.math.BigDecimal;
import org.springframework.stereotype.Service;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.*;
import static com.bld.erp.sales.catalog.CatalogAccess.*;
import static com.bld.erp.sales.catalogcore.InquiryPricingMath.*;
import static org.springframework.transaction.annotation.Isolation.REPEATABLE_READ;
import java.util.function.Function;
import java.security.*;
import javax.crypto.*;
import com.fasterxml.jackson.databind.annotation.JsonDeserialize;
import com.bld.erp.masterdata.application.PartnerPriceWriter.DecimalLiteral;
import static java.nio.charset.StandardCharsets.UTF_8;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.core.JsonProcessingException;

@Service
public class InquiryService {
    private static final int MAX_CONTRACTS=10000;
    private final TenantJdbc db;
    private final CatalogService catalog;
    private final OperationLogService logs;
    private final ObjectMapper mapper;
    private final SecretKey key;
    private final TransactionTemplate receiptWrite;
    private final TransactionTemplate receiptRead;

    InquiryService(TenantJdbc db,CatalogService catalog,OperationLogService logs,ObjectMapper mapper,
            @Qualifier("tenantTransactionManager") PlatformTransactionManager transactions,
            @org.springframework.beans.factory.annotation.Value("${bld.inquiry-preview-key:}") String configured)
            throws GeneralSecurityException {
        this.db=db;
        this.catalog=catalog;
        this.logs=logs;
        this.mapper=mapper;
        receiptWrite=new TransactionTemplate(transactions);
        receiptWrite.setIsolationLevel(TransactionDefinition.ISOLATION_REPEATABLE_READ);
        receiptWrite.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
        receiptRead=new TransactionTemplate(transactions);
        receiptRead.setReadOnly(true);
        receiptRead.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
        if (configured.isBlank()) this.key=KeyGenerator.getInstance("HmacSHA256").generateKey();
        else {
            byte[] bytes=Base64.getDecoder().decode(configured);
            if (bytes.length<32) throw new IllegalArgumentException("询价签名密钥至少 32 字节");
            this.key=new javax.crypto.spec.SecretKeySpec(bytes,"HmacSHA256");
        }
    }

    public record Rights(UUID actor,boolean prices,boolean history,Function<List<String>,Map<UUID,BigDecimal>> targets) {}
    public record Request(String text,String sheet,Integer column,String customerType,UUID customerId,UUID prospectId,
                         String tempCustomerNote,Mode mode,@JsonDeserialize(using=DecimalLiteral.Measurement.class) BigDecimal exchangeRate,
                         Map<Integer,UUID> selections,Map<Integer,UUID> priceProducts,UUID requestId,
                         @JsonDeserialize(contentUsing=DecimalLiteral.class)
                         Map<Integer,BigDecimal> includedPrices,String publicTaxNote,String previewToken,
                         boolean confirmDifferentPrices) {
        public Request {
            if (customerType==null) customerType="TEMP";
            if (mode==null) mode=Mode.UNPRICED;
            if (selections==null) selections=Map.of();
            if (includedPrices==null) includedPrices=Map.of();
            if (priceProducts==null) priceProducts=Map.of();
        }
    }
    public record Input(int row,String number,List<String> warnings) {}
    public record Source(String digest,List<String> sheets,String sheet,int column,List<Input> rows) {}
    public record Candidate(UUID productId,CatalogMatchEngine.Rule rule,int score) {}
    public record Line(Input input,String status,List<Candidate> candidates,UUID productId,String bld,
                       Quote quote,List<String> unmatchedNumbers) {}
    public record Preview(String previewToken,List<String> sheets,String sheet,int column,List<Line> rows,
                          Map<UUID,Map<String,Object>> materialRefs,boolean differentPrices) {
        Set<UUID> products() {
            Set<UUID> ids=new LinkedHashSet<>();
            for (var row:rows) if (row.productId!=null) ids.add(row.productId);
            return ids;
        }

        void validate(Request r,boolean receipt) {
            current(r.previewToken!=null && MessageDigest.isEqual(previewToken.getBytes(UTF_8),r.previewToken.getBytes(UTF_8)));
            for (var row:rows) {
                current(!"CONFLICT".equals(row.status) && !"DISABLED_BLOCKED".equals(row.status));
                if (receipt && row.productId!=null && r.mode!=Mode.UNPRICED)
                    check(row.quote!=null,"已匹配行缺少报价");
            }
            if (receipt && differentPrices && !r.confirmDifferentPrices)
                throw new ResponseStatusException(CONFLICT,"同品异价，请确认后导出");
        }
    }

    static CatalogMatchEngine engine(List<Map<String,Object>> rows) {
        return new CatalogMatchEngine(rows.stream()
            .filter(r->!CatalogMatchEngine.normalize((String)r.get("code")).isEmpty())
            .map(r->new CatalogMatchEngine.Material(r.get("id").toString(),(String)r.get("code"),
                (String)r.get("brand"),(String)r.get("oe1"),(String)r.get("oe2"),(boolean)r.get("enabled"))).toList());
    }

    private long validate(Request r,boolean lock) {
        check(("CUSTOMER".equals(r.customerType))==(r.customerId!=null)
            && ("PROSPECT".equals(r.customerType))==(r.prospectId!=null)
            && Set.of("TEMP","CUSTOMER","PROSPECT").contains(r.customerType)
            && (r.tempCustomerNote==null || r.customerType.equals("TEMP") && r.tempCustomerNote.length()<=500),
            "客户信息无效");
        check(r.mode==Mode.USD ? validNumber(r.exchangeRate,8,10) && r.exchangeRate.signum()>0
            : r.exchangeRate==null,"汇率无效");
        check(r.publicTaxNote==null || r.publicTaxNote.length()<=500,"备注过长");
        if (r.customerType.equals("TEMP")) return 0;
        String sql=r.customerId==null?"SELECT version FROM sales_prospect WHERE id=? AND status='ACTIVE'":
            "SELECT version FROM md_customer WHERE id=? AND enabled";
        var rows=db.queryForList(sql+(lock?" FOR SHARE":""),Long.class,r.customerId==null?r.prospectId:r.customerId);
        current(!rows.isEmpty());
        return rows.getFirst();
    }

    private static boolean validNumber(BigDecimal n,int scale,int digits) {
        return n!=null && n.signum()>=0 && n.scale()<=scale && (long)n.precision()-n.scale()<=digits;
    }

    private record Hit(Input input,String status,Map<UUID,CatalogMatchEngine.Match> matches,UUID selected,List<String> unmatched) {}

    private Hit match(CatalogMatchEngine engine,Input input,UUID selection) {
        var matches=new LinkedHashMap<UUID,CatalogMatchEngine.Match>();
        var unmatched=new ArrayList<String>();
        boolean disabled=false;
        for (var match:engine.matchCell(input.number)) {
            if (match.status()==CatalogMatchEngine.Status.UNMATCHED) unmatched.add(match.input());
            if (match.status()==CatalogMatchEngine.Status.DISABLED_BLOCKED) disabled=true;
            for (var candidate:match.candidates()) matches.putIfAbsent(UUID.fromString(candidate.id()),match);
        }
        if (selection!=null) current(!disabled && matches.containsKey(selection));
        if (disabled) return new Hit(input,"DISABLED_BLOCKED",matches,null,unmatched);
        if (matches.isEmpty()) return new Hit(input,"UNMATCHED",matches,null,unmatched);
        if (matches.size()==1) selection=matches.keySet().iterator().next();
        return new Hit(input,selection==null?"CONFLICT":"MATCHED",matches,selection,unmatched);
    }

    private void references(Map<UUID,Map<String,Object>> items,Request r,Rights rights) {
        if (items.isEmpty()) return;
        UUID[] ids=items.keySet().toArray(UUID[]::new);
        for (var row:items.values()) row.put("available",BigDecimal.ZERO);
        db.queryForList("""
            SELECT product_id,sum(qty_available) available FROM inv_stock_balance
            WHERE product_id=ANY(?::uuid[]) GROUP BY product_id
            """,(Object)ids).forEach(row->items.get(row.get("product_id")).put("available",row.get("available")));
        if (rights.history && r.customerId!=null) {
            var contracts=db.queryForList("""
                SELECT m.product_id,m.partner_product_code AS code,p.currency_code AS currency,p.unit_price AS price,
                   p.tax_included AS "taxIncluded",p.tax_rate AS "taxRate"
                FROM md_product_partner_code m JOIN md_product_partner_price p ON p.mapping_id=m.id
                WHERE m.partner_type='CUSTOMER' AND m.customer_id=? AND m.enabled AND m.product_id=ANY(?::uuid[])
                ORDER BY m.product_id,m.is_default DESC,m.id,p.currency_code LIMIT ?
                """,r.customerId,ids,MAX_CONTRACTS+1);
            check(contracts.size()<=MAX_CONTRACTS,"客户合同价超过 10000 条，请分批询价");
            contracts.stream().collect(java.util.stream.Collectors.groupingBy(row->(UUID)row.get("product_id")))
                .forEach((id,prices)->items.get(id).put("customerContracts",prices));
            db.queryForList("""
                SELECT DISTINCT ON (l.product_id) l.product_id,l.unit_price AS price,h.currency,h.bill_date::text AS date
                FROM sales_out_line l JOIN sales_out h ON h.id=l.bill_id
                WHERE h.customer_id=? AND h.status='AUDITED' AND h.reversed_at IS NULL AND h.red_source_bill_id IS NULL
                  AND l.product_id=ANY(?::uuid[])
                ORDER BY l.product_id,h.bill_date DESC,h.updated_at DESC,h.id,l.line_no DESC
                """,r.customerId,ids).forEach(row->items.get(row.get("product_id")).put("customerHistory",row));
        }
        if (rights.targets!=null) {
            var targets=rights.targets.apply(items.values().stream().map(m->(String)m.get("code")).toList());
            items.forEach((id,row)->row.put("targetIncludedPrice",targets.get(id)));
        }
    }

    @TenantTransactional(readOnly=true,isolation=REPEATABLE_READ)
    public Preview preview(Request r,Source source,Rights rights,boolean verify) {
        return compute(r,source,rights,false,issuedAt(verify?r.previewToken:null));
    }

    private static long issuedAt(String token) {
        long now=java.time.Instant.now().getEpochSecond();
        if (token==null) return now;
        current(token.matches("[0-9]{10}[.][0-9a-f]{64}"));
        long issued=Long.parseLong(token.substring(0,10));
        if (issued>now || now-issued>=1800)
            throw new ResponseStatusException(CONFLICT,"预览已过期，请重新预览");
        return issued;
    }

    private Preview compute(Request r,Source source,Rights rights,boolean lock,long issued) {
        long customerVersion=validate(r,lock);
        var materials=catalog.materials(rights.prices);
        var engine=engine(materials);
        var byId=new HashMap<UUID,Map<String,Object>>();
        for (var row:materials) byId.put((UUID)row.get("id"),row);
        var items=new LinkedHashMap<UUID,Map<String,Object>>();
        // The index owns the source numbers. Avoid repeating long lists for every matched row.
        for (var row:materials) {
            row.remove("oe1");
            row.remove("oe2");
        }
        var hits=new ArrayList<Hit>();
        var selectedRows=new HashSet<Integer>();
        int count=0;
        for (Input input:source.rows) {
            Hit hit=match(engine,input,r.selections.get(input.row));
            hits.add(hit);
            if (hit.selected!=null) selectedRows.add(input.row);
            count+=hit.matches.size();
            check(count<=50000,"候选过多，请分批询价");
            for (var id:hit.matches.keySet()) items.put(id,byId.get(id));
        }
        current(selectedRows.containsAll(r.selections.keySet()) && selectedRows.containsAll(r.includedPrices.keySet()));
        check(r.priceProducts.keySet().equals(r.includedPrices.keySet()),"请按物料重新核价");
        for (Hit hit:hits) if (r.includedPrices.containsKey(hit.input.row)) {
            check(validNumber(r.includedPrices.get(hit.input.row),6,12),"含税报价无效");
            if (!Objects.equals(hit.selected,r.priceProducts.get(hit.input.row)))
                throw new ResponseStatusException(CONFLICT,"匹配物料已变化，请清空旧价后重新核价");
        }
        references(items,r,rights);
        var lines=new ArrayList<Line>();
        var prices=new HashMap<UUID,BigDecimal>();
        boolean different=false;
        for (Hit hit:hits) {
            var candidates=new ArrayList<Candidate>();
            hit.matches.forEach((id,match)->candidates.add(new Candidate(id,match.rule(),match.score())));
            var item=items.get(hit.selected);
            Quote quote=null;
            if (item!=null) {
                BigDecimal n=r.includedPrices.getOrDefault(hit.input.row,(BigDecimal)item.get("standardCatalogPrice"));
                if (r.mode==Mode.UNPRICED) quote=quote(r.mode,null,null,null);
                else if (n!=null) {
                    check(validNumber(n,6,12),"含税报价无效");
                    BigDecimal other=prices.put(hit.selected,n);
                    if (other!=null && other.compareTo(n)!=0) different=true;
                    quote=quote(r.mode,n,r.exchangeRate,r.publicTaxNote);
                }
            }
            lines.add(new Line(hit.input,hit.status,candidates,hit.selected,item==null?null:(String)item.get("code"),quote,hit.unmatched));
        }
        String token=issued+"."+sign(Arrays.asList(issued,r.publicTaxNote,new TreeMap<>(r.priceProducts),TenantContext.requireTenant().accountSetId(),rights.actor,source.digest,
            source.sheet,source.column,r.customerType,r.customerId,r.prospectId,r.tempCustomerNote,customerVersion,
            r.mode,r.exchangeRate,new TreeMap<>(r.selections),new TreeMap<>(r.includedPrices),lines,items));
        return new Preview(token,source.sheets,source.sheet,source.column,lines,items,different);
    }

    private String json(Object data) {
        try { return mapper.writeValueAsString(data); }
        catch (JsonProcessingException e) { throw new IllegalStateException(e); }
    }

    private String sign(Object data) {
        try {
            Mac mac=Mac.getInstance("HmacSHA256");
            mac.init(key);
            return HexFormat.of().formatHex(mac.doFinal(json(data).getBytes(java.nio.charset.StandardCharsets.UTF_8)));
        } catch (GeneralSecurityException e) { throw new IllegalStateException(e); }
    }

    public UUID record(Request r,Source source,Rights rights) {
        check(r.requestId!=null,"缺少回执请求号");
        try {
            return receiptWrite.execute(tx -> insertReceipt(r,source,rights));
        } catch (DuplicateKeyException duplicate) {
            // The losing insert has rolled back. Only replay the same actor, key and signed preview.
            return receiptRead.execute(tx -> {
                var previous=db.queryForList("""
                    SELECT id FROM sales_inquiry_record WHERE created_by=? AND request_id=? AND preview_token=?
                    """,UUID.class,rights.actor,r.requestId,r.previewToken);
                if (previous.isEmpty()) throw duplicate;
                return previous.getFirst();
            });
        }
    }

    private UUID insertReceipt(Request r,Source source,Rights rights) {
        Preview checked=compute(r,source,rights,true,issuedAt(r.previewToken));
        checked.validate(r,true);
        var summary=Map.of("rows",checked.rows.size(),"matched",checked.rows.stream().filter(l->l.productId!=null).count(),
            "differentPrices",checked.differentPrices);
        // Persist what was sent, never internal costing references or supplier details.
        var snapshot=checked.rows.stream().map(l->new Line(l.input,l.status,List.of(),l.productId,l.bld,l.quote,l.unmatchedNumbers)).toList();
        UUID id=db.queryForObject("""
            INSERT INTO sales_inquiry_record(customer_type,customer_id,prospect_id,temp_customer_note,mode,exchange_rate,
                summary,snapshot,created_by,request_id,preview_token) VALUES(?,?,?,?,?,?,?::jsonb,?::jsonb,?,?,?)
            RETURNING id
            """,UUID.class,r.customerType,r.customerId,r.prospectId,r.tempCustomerNote,r.mode.name(),r.exchangeRate,
            json(summary),json(snapshot),rights.actor,r.requestId,r.previewToken);
        audit(logs,"INQUIRY_EXPORT","sales_inquiry_record",id);
        return id;
    }

    // Narrow, account-scoped lookups. Inquiry users need no master-data or price access.
    public Object customers(String q) {
        return db.queryForList("""
            SELECT id,code,name FROM md_customer WHERE enabled
            AND strpos(lower(concat_ws(' ',code,name,short_name)),lower(?))>0
            ORDER BY code,id LIMIT 100
            """,q.strip());
    }

    public Object products(String q) {
        return db.queryForList("""
            SELECT id,code,name,version FROM md_product WHERE enabled
            AND strpos(lower(concat_ws(' ',code,name)),lower(?))>0
            ORDER BY code,id LIMIT 100
            """,q.strip());
    }

    public Object history(UUID customerId,UUID prospectId) {
        return db.queryForList("""
            SELECT id,customer_type AS "customerType",customer_id AS "customerId",prospect_id AS "prospectId",
                mode,created_at AS "createdAt",(summary->>'rows')::int AS rows,(summary->>'matched')::int AS matched
            FROM sales_inquiry_record WHERE (?::uuid IS NULL OR customer_id=?) AND (?::uuid IS NULL OR prospect_id=?)
            ORDER BY created_at DESC,id LIMIT 100
            """,customerId,customerId,prospectId,prospectId);
    }
}

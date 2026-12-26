package com.bld.erp.sales.catalog;

import com.bld.erp.system.tenant.*;
import com.bld.erp.system.security.*;
import com.bld.erp.shared.application.*;
import com.bld.erp.sales.catalogcore.*;
import java.util.*;
import java.math.BigDecimal;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.*;
import static com.bld.erp.sales.catalog.CatalogAccess.*;
import static com.bld.erp.sales.catalogcore.InquiryPricingMath.*;
import static org.springframework.transaction.annotation.Isolation.REPEATABLE_READ;
import java.util.function.Function;
import java.security.*;
import javax.crypto.*;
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

    InquiryService(TenantJdbc db,CatalogService catalog,OperationLogService logs,ObjectMapper mapper)
            throws GeneralSecurityException {
        this.db=db;
        this.catalog=catalog;
        this.logs=logs;
        this.mapper=mapper;
        this.key=KeyGenerator.getInstance("HmacSHA256").generateKey();
    }

    public record Rights(UUID actor,boolean prices,boolean history,Function<List<String>,Map<UUID,BigDecimal>> targets) {}
    public record Request(String text,String sheet,Integer column,String customerType,UUID customerId,UUID prospectId,
                         String tempCustomerNote,Mode mode,BigDecimal exchangeRate,Map<Integer,UUID> selections,
                         Map<Integer,BigDecimal> includedPrices,String publicTaxNote,String previewToken,
                         boolean confirmDifferentPrices) {
        public Request {
            if (customerType==null) customerType="TEMP";
            if (mode==null) mode=Mode.UNPRICED;
            if (selections==null) selections=Map.of();
            if (includedPrices==null) includedPrices=Map.of();
        }
    }
    public record Input(int row,String number,List<String> warnings) {}
    public record Source(String digest,List<String> sheets,String sheet,int column,List<Input> rows) {}
    public record Candidate(UUID productId,CatalogMatchEngine.Rule rule,int score) {}
    public record Line(Input input,String status,List<Candidate> candidates,UUID productId,String bld,
                       Quote quote) {}
    public record Preview(String previewToken,List<String> sheets,String sheet,int column,List<Line> rows,
                          Map<UUID,Map<String,Object>> materialRefs,boolean differentPrices) {
        Set<UUID> products() {
            Set<UUID> ids=new LinkedHashSet<>();
            for (var row:rows) if (row.productId!=null) ids.add(row.productId);
            return ids;
        }

        void validate(Request r,boolean receipt) {
            current(previewToken.equals(r.previewToken));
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

    private record Hit(Input input,String status,Map<UUID,CatalogMatchEngine.Match> matches,UUID selected) {}

    private Hit match(CatalogMatchEngine engine,Input input,UUID selection) {
        var matches=new LinkedHashMap<UUID,CatalogMatchEngine.Match>();
        boolean disabled=false;
        for (var match:engine.matchCell(input.number)) {
            if (match.status()==CatalogMatchEngine.Status.DISABLED_BLOCKED) disabled=true;
            for (var candidate:match.candidates()) matches.putIfAbsent(UUID.fromString(candidate.id()),match);
        }
        if (selection!=null) current(!disabled && matches.containsKey(selection));
        if (disabled) return new Hit(input,"DISABLED_BLOCKED",matches,null);
        if (matches.isEmpty()) return new Hit(input,"UNMATCHED",matches,null);
        if (matches.size()==1) selection=matches.keySet().iterator().next();
        return new Hit(input,selection==null?"CONFLICT":"MATCHED",matches,selection);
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
    public Preview preview(Request r,Source source,Rights rights) {
        return compute(r,source,rights,false);
    }

    private Preview compute(Request r,Source source,Rights rights,boolean lock) {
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
            lines.add(new Line(hit.input,hit.status,candidates,hit.selected,item==null?null:(String)item.get("code"),quote));
        }
        String token=sign(Arrays.asList(TenantContext.requireTenant().accountSetId(),rights.actor,source.digest,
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

    @TenantTransactional(isolation=REPEATABLE_READ)
    public UUID record(Request r,Source source,Rights rights) {
        Preview checked=compute(r,source,rights,true);
        checked.validate(r,true);
        var summary=Map.of("rows",checked.rows.size(),"matched",checked.rows.stream().filter(l->l.productId!=null).count(),
            "differentPrices",checked.differentPrices);
        // Persist what was sent, never internal costing references or supplier details.
        var snapshot=checked.rows.stream().map(l->new Line(l.input,l.status,List.of(),l.productId,l.bld,l.quote)).toList();
        UUID id=db.queryForObject("""
            INSERT INTO sales_inquiry_record(customer_type,customer_id,prospect_id,temp_customer_note,mode,exchange_rate,
                summary,snapshot,created_by) VALUES(?,?,?,?,?,?,?::jsonb,?::jsonb,?) RETURNING id
            """,UUID.class,r.customerType,r.customerId,r.prospectId,r.tempCustomerNote,r.mode.name(),r.exchangeRate,
            json(summary),json(snapshot),rights.actor);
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

package com.bld.erp.masterdata.costing;

import java.math.BigDecimal;
import java.util.*;
import com.bld.erp.masterdata.application.SupplierMaterialPriceService;
import com.bld.erp.shared.application.DocumentFxCalculator.Currency;
import com.bld.erp.system.security.CurrentPermissionService;
import com.bld.erp.system.security.CurrentSessionService;
import com.bld.erp.system.tenant.TenantJdbc;
import com.bld.erp.system.tenant.TenantTransactional;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.transaction.annotation.Isolation.REPEATABLE_READ;
import static org.springframework.http.HttpStatus.*;
import static com.bld.erp.masterdata.costing.CostMath.*;
import static com.bld.erp.masterdata.costing.CostMarket.*;
import static com.bld.erp.masterdata.costing.CostLedger.*;

@Service
@TenantTransactional(readOnly=true,isolation=REPEATABLE_READ)
public class CostService {
    static final String D="master.data.manage", R="master.supplierMaterialPrice.read", M="master.supplierMaterialPrice.manage";
    private final CurrentPermissionService permissions;
    private final TenantJdbc db;
    private final SupplierMaterialPriceService suppliers;
    private final CostCards cards;
    private final CostLedger ledger;
    private final CostMarket market;

    public CostService(CurrentPermissionService permissions,TenantJdbc db,CurrentSessionService session,
                       SupplierMaterialPriceService suppliers) {
        this.permissions=permissions;
        this.db=db;
        this.suppliers=suppliers;
        cards=new CostCards(db);
        ledger=new CostLedger(db,session);
        market=new CostMarket(db);
    }
    private void prices() { if (!permissions.hasPermission(R)) permissions.requirePermission(M); }
    private void engineering() { if (!permissions.hasPermission(D)) prices(); }

    record Selection(List<String> codes,int page) {
        Selection {
            check(page>0 && (codes==null || page==1 && !codes.isEmpty() && codes.size()<=500));
        }
    }
    public List<?> lookup(Selection selection) {
        engineering();
        return cards.selected(selection.codes(),selection.page());
    }
    record Benchmark(CostCards.Card card,Quote quote,List<Comparison> suppliers) {}
    public List<Benchmark> benchmarks(Selection selection) {
        prices();
        var selected=cards.selected(selection.codes(),selection.page());
        if (selected.isEmpty()) return List.of();
        var ids=selected.stream().map(CostCards.Card::productId).toArray(UUID[]::new);
        var pricing=cards.prices(ids,null);
        var offers=suppliers.benchmarks(ids).stream().collect(java.util.stream.Collectors.groupingBy(row->row.get("productId")));
        var cache=new HashMap<UUID,Rates>();
        return selected.stream().map(c->{
            var rates=cache.computeIfAbsent(c.geometry().gradeId(),market::rates);
            var quote=existingQuote(c.geometry(),c.density(),pricing.get(c.productId()),rates.baseKg(),rates.rules());
            return new Benchmark(c,quote,compare(c,quote,offers.getOrDefault(c.productId(),List.of())));
        }).toList();
    }

    /** Sales receives only the comparable target. No supplier queries or quote breakdown. */
    @FunctionalInterface
    public interface SalesTarget {
        BigDecimal lookup(String code,String unit,boolean included);
    }

    // Resolve platform rights once, before the caller starts its tenant read.
    @TenantTransactional(propagation=org.springframework.transaction.annotation.Propagation.NOT_SUPPORTED)
    public SalesTarget salesReference() {
        permissions.requirePermission("sales.order.read");
        return permissions.hasPermission(R) || permissions.hasPermission(M) ? this::salesTarget : null;
    }

    // Only an authorized request can obtain this tenant-only, batched projection.
    @TenantTransactional(propagation=org.springframework.transaction.annotation.Propagation.NOT_SUPPORTED)
    public java.util.function.Function<List<String>,Map<UUID,BigDecimal>> inquiryReference() {
        permissions.requirePermission("sales.inquiry.use");
        if (!permissions.hasPermission(R) && !permissions.hasPermission(M)) return null;
        return codes -> targets(codes,true);
    }

    public Map<UUID,BigDecimal> openTargets(List<String> codes) {
        com.bld.erp.system.security.OpenAccess.require().check(R);
        return targets(codes,false);
    }

    private Map<UUID,BigDecimal> targets(List<String> codes,boolean included) {
        var result=new HashMap<UUID,BigDecimal>();
        var selected=cards.selected(codes,1).stream().filter(card->included || pieceUnit(card)).toList();
        if (selected.isEmpty()) return result;
        var pricing=cards.prices(selected.stream().map(CostCards.Card::productId).toArray(UUID[]::new),null);
        var cache=new HashMap<UUID,Rates>();
        for (var card:selected) {
            var rates=cache.computeIfAbsent(card.geometry().gradeId(),market::rates);
            var quote=existingQuote(card.geometry(),card.density(),pricing.get(card.productId()),rates.baseKg(),rates.rules());
            result.put(card.productId(),included?quote.includedPrice():quote.excludedPrice());
        }
        return result;
    }

    private BigDecimal salesTarget(String code,String unit,boolean included) {
        var selected=cards.selected(List.of(code),1);
        if (selected.size()!=1 || !Objects.equals(selected.getFirst().unit(),unit)) return null;
        var card=selected.getFirst();
        var pricing=cards.prices(new UUID[]{card.productId()},null).get(card.productId());
        var rates=market.rates(card.geometry().gradeId());
        var quote=existingQuote(card.geometry(),card.density(),pricing,rates.baseKg(),rates.rules());
        return included ? quote.includedPrice() : quote.excludedPrice();
    }

    public List<?> products(String search,int page) { engineering(); return cards.products(search,page); }
    public List<?> list(String search,int page) {
        engineering();
        check(page>0);
        return cards.find(null,null,search,50,(page-1L)*50);
    }
    public CostCards.Card card(UUID id) { engineering(); return cards.require(id); }
    public List<Grade> grades() { engineering(); return market.grades(null); }
    record Reference(UUID productId,BigDecimal grossWeightKg,String gradeName,Shape shape,Basis basis,long version,long revision) {}
    public Reference bom(UUID id) {
        engineering();
        var c=cards.require(id);
        if (c.needsRepair()) throw new ResponseStatusException(CONFLICT,"请先修复物料算重参数");
        return new Reference(id,c.weights().effectiveGrossWeightKg(),c.gradeName(),c.geometry().shape(),c.basis(),c.version(),ledger.revision());
    }
    record WeightInput(Geometry geometry,Basis basis) {}
    private BigDecimal density(Geometry g) {
        check(g!=null);
        return g.gradeId()==null?null:market.grade(g.gradeId()).density();
    }
    public Weights preview(WeightInput input) {
        engineering();
        return weights(input.geometry(),density(input.geometry()),input.basis()==null?Basis.NOMINAL:input.basis());
    }
    record GradeInput(String code,String name,BigDecimal density,Long expectedVersion) {}
    @TenantTransactional
    public Grade saveGrade(UUID id,GradeInput input) {
        permissions.requirePermission(D);
        check(id!=null);
        label(input.code(),64); label(input.name(),120); positive(decimal(input.density(),2,6));
        ledger.lock();
        var old=market.grades(id).stream().findFirst().orElse(null);
        expect(input.expectedVersion(),old==null?-1:old.version());
        if (old!=null && old.density().compareTo(input.density())!=0) {
            // Validate existing cards against the new density without reading any price data.
            for (var card:cards.findRawByGrade(id))
                weights(card.geometry(),input.density(),card.basis());
        }
        db.update("""
            INSERT INTO md_cost_grade(id,code,name,density,updated_by) VALUES (?,?,?,?,?)
            ON CONFLICT(id) DO UPDATE SET code=excluded.code,name=excluded.name,density=excluded.density,
              version=md_cost_grade.version+1,updated_by=excluded.updated_by,updated_at=now()
            """,id,input.code(),input.name(),input.density(),ledger.actor());
        var saved=market.grade(id);
        ledger.record(UUID.randomUUID(),"GRADE",id,input,old,saved,List.of(),"牌号及密度维护");
        return saved;
    }

    record GeometryInput(Long expectedVersion,Geometry geometry) {}
    record PriceInput(Long expectedVersion,Pricing pricing) {}
    record CardInput(Long expectedVersion,Geometry geometry,Pricing pricing) {}
    @TenantTransactional
    public CostCards.Card geometry(UUID product,GeometryInput input) {
        permissions.requirePermission(D);
        check(input.geometry()!=null);
        return save(product,new CardInput(input.expectedVersion(),input.geometry(),null));
    }
    @TenantTransactional
    public CostCards.Card pricing(UUID product,PriceInput input) {
        permissions.requirePermission(M);
        check(input.pricing()!=null);
        return save(product,new CardInput(input.expectedVersion(),null,input.pricing()));
    }
    @TenantTransactional
    public CostCards.Card full(UUID product,CardInput input) {
        permissions.requirePermission(D);
        permissions.requirePermission(M);
        check(input.geometry()!=null && input.pricing()!=null);
        return save(product,input);
    }
    private CostCards.Card save(UUID product,CardInput input) {
        ledger.lock();
        if (db.queryForList("SELECT id FROM md_product WHERE id=? AND enabled AND audit_status='AUDITED' FOR SHARE",
            UUID.class,product).isEmpty()) throw new ResponseStatusException(NOT_FOUND,"物料不存在或不可用");
        var old=cards.findRawByProduct(product);
        expect(input.expectedVersion(),old==null?-1:old.version());
        var geometry=input.geometry();
        var pricing=input.pricing();
        check(old!=null || geometry!=null);
        Object before=old;
        if (old!=null && pricing!=null) {
            var previous=cards.pricing(product);
            var rates=market.rates(old.geometry().gradeId());
            before=Map.of("card",old,"pricing",previous,"quote",
                existingQuote(old.geometry(),old.density(),previous,rates.baseKg(),rates.rules()));
        }
        if (geometry!=null) {
            weights(geometry,density(geometry),pricing!=null?pricing.basis():old==null?Basis.NOMINAL:old.basis());
            cards.geometry(product,geometry,ledger.actor());
        }
        Quote priced=null;
        if (pricing!=null) {
            priced=calculate(geometry==null?old.geometry():geometry,pricing);
            cards.pricing(product,pricing,ledger.actor());
        }
        if (old!=null) db.update("UPDATE md_cost_card SET version=version+1 WHERE product_id=?",product);
        var saved=cards.require(product);
        Object after=pricing==null?saved:Map.of("card",saved,"pricing",pricing,"quote",priced);
        ledger.record(UUID.randomUUID(),pricing==null?"GEOMETRY":geometry==null?"PRICING":"CARD",
            product,input,before,after,List.of(),"物料卡维护");
        return saved;
    }
    private Quote calculate(Geometry geometry,Pricing pricing) {
        var density=density(geometry);
        var rates=market.rates(geometry.gradeId());
        return validatePricing(pricing,quote(geometry,density,pricing,rates.baseKg(),rates.rules()));
    }
    public Quote simulate(CardInput input) {
        prices();
        return calculate(input.geometry(),input.pricing());
    }
    record Calculation(CostCards.Card card,Pricing pricing,Quote quote,long revision) {}
    public Calculation current(UUID id) {
        prices();
        var card=cards.require(id);
        var pricing=cards.pricing(id);
        var rates=market.rates(card.geometry().gradeId());
        var current=existingQuote(card.geometry(),card.density(),pricing,rates.baseKg(),rates.rules());
        return new Calculation(card,pricing,current,ledger.revision());
    }
    record Comparison(Object partnerId,Object partnerCode,Object partnerName,Object mappingId,Object partnerProductCode,
                      Object includedPrice,Object excludedPrice,Object taxRate,String status,BigDecimal difference,BigDecimal percent) {}
    public Object comparison(UUID product,int page) {
        prices();
        var current=current(product);
        var c=current.card();
        var rows=(List<?>)suppliers.compare(product,Currency.CNY,"INCLUDED","ASC",page,50);
        return Map.of("target",current,"suppliers",compare(c,current.quote(),rows));
    }
    private static boolean pieceUnit(CostCards.Card c) {
        return Set.of("件","个","只","PCS","PC").contains(c.unit().toUpperCase(Locale.ROOT))
            && (c.purchaseUnit()==null || c.purchaseUnit().isBlank() || c.purchaseUnit().equalsIgnoreCase(c.unit()));
    }
    private List<Comparison> compare(CostCards.Card c,Quote quote,List<?> rows) {
        boolean same=pieceUnit(c);
        var result=new ArrayList<Comparison>();
        var target=quote.includedPrice();
        for (Object row:rows) {
            var m=(Map<?,?>)row;
            var gross=m.get("includedPrice");
            String status=gross==null?"缺人民币现价":!same?"单位待换算":target==null?"待核价":"可比";
            var diff="可比".equals(status)?money(new BigDecimal(gross.toString()).subtract(target)):null;
            result.add(new Comparison(m.get("partnerId"),m.get("partnerCode"),m.get("partnerName"),m.get("mappingId"),m.get("partnerProductCode"),
                gross,m.get("excludedPrice"),m.get("taxRate"),status,diff,diff==null?null:pct(diff,target)));
        }
        return result;
    }
    public Object market(UUID gradeId) {
        prices();
        return Map.of("grade",market.grade(gradeId),"rates",market.rates(gradeId),"revision",ledger.revision());
    }
    private Preview plan(Change change,long revision,boolean confirm) {
        expect(change.expectedRevision(),revision);
        var grade=market.grade(change.gradeId());
        market.verifyRuleOwner(change);
        var digest=cards.impactDigest(grade.id(),confirm,change.expectedImpactDigest());
        var old=market.rates(grade.id());
        var next=old.change(change);
        var impacts=new ArrayList<Impact>();
        var affected=cards.find(null,grade.id(),"",Integer.MAX_VALUE,0);
        var pricing=cards.pricesForGrade(grade.id());
        for (var c:affected) {
            var p=pricing.get(c.productId());
            var before=existingQuote(c.geometry(),grade.density(),p,old.baseKg(),old.rules());
            Quote after;
            try { after=quote(c.geometry(),grade.density(),p,next.baseKg(),next.rules()); }
            catch (IllegalArgumentException invalid) {
                throw new ResponseStatusException(BAD_REQUEST,"物料 "+c.code()+" 调价后算重无效或抵扣后原料成本为负，请检查参数");
            }
            var diff=before.includedPrice()==null || after.includedPrice()==null?null:after.includedPrice().subtract(before.includedPrice());
            impacts.add(new Impact(c.productId(),c.code(),c.name(),c.spec(),p.lockedPriceKg()!=null,before,after,
                diff,diff==null?null:pct(diff,before.includedPrice())));
        }
        return new Preview(revision,digest,old,next,impacts);
    }
    public Preview previewMarket(Change change) {
        permissions.requirePermission(M);
        return plan(change,ledger.revision(),false);
    }
    @TenantTransactional
    public Receipt confirm(Change change) {
        permissions.requirePermission(M);
        long revision=ledger.lock();
        var previous=ledger.replay(change);
        if (previous.isPresent()) return previous.get();
        var preview=plan(change,revision,true);
        market.apply(change,preview.after(),ledger.actor());
        return ledger.record(change.requestId(),"MARKET",change.gradeId(),change,preview.before(),preview.after(),
            preview.impacts(),change.reason());
    }
    public List<?> audit(int page) { permissions.requirePermission(M); return ledger.history(page); }
}

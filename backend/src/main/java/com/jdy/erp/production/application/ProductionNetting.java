package com.jdy.erp.production.application;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.*;
import static com.jdy.erp.production.application.BomQuantityPolicy.*;

/** One allocator per preview. No projected output ever enters the available pool. */
final class ProductionNetting {
    record Key(String tenant,Object product,Object warehouse,Object unit) {}
    private static final Fraction ZERO=of(BigDecimal.ZERO);
    private static final class Lot {
        final String kind;
        final LocalDate date;
        Fraction left;
        Lot(String kind,LocalDate date,Fraction qty) { this.kind=kind; this.date=date; this.left=qty; }
    }
    private final String tenant,target;
    private final Map<String,BigDecimal> overrides;
    private final Set<String> used=new HashSet<>();
    private final Map<Key,List<Lot>> pool=new HashMap<>();
    private final Map<Object,Map<String,Object>> byEdge=new HashMap<>();
    private final Map<Object,List<Map<String,Object>>> edges=new HashMap<>();
    private final Map<Object,Map<String,Object>> products=new HashMap<>(),warehouses=new HashMap<>();
    private final List<Map<String,Object>> rows=new ArrayList<>();
    private final Set<String> anomalies=new LinkedHashSet<>();
    private final Set<Key> targetKeys=new HashSet<>();
    private final Map<Key,Set<String>> peers=new HashMap<>();
    private final Map<String,Fraction> quantities=new TreeMap<>();
    private final Set<Object> ancestors=new HashSet<>();
    private Map<String,Object> root;
    private boolean selected;

    ProductionNetting(String tenant,String target,Map<String,BigDecimal> overrides) {
        this.tenant=tenant;
        this.target=target;
        this.overrides=overrides;
    }

    private static int compare(Fraction a,Fraction b) {
        return a.numerator().multiply(b.denominator()).compareTo(b.numerator().multiply(a.denominator()));
    }
    private static Fraction minus(Fraction a,Fraction b) {
        return new Fraction(a.numerator().multiply(b.denominator()).subtract(b.numerator().multiply(a.denominator())),
            a.denominator().multiply(b.denominator()));
    }
    private static LocalDate date(Object d) { return d==null ? null : LocalDate.parse(d.toString()); }

    private boolean usable(Key k) {
        var p=products.get(k.product);
        var w=warehouses.get(k.warehouse);
        return p!=null && w!=null && Boolean.TRUE.equals(p.get("usable")) && Boolean.TRUE.equals(w.get("usable"))
            && k.unit!=null && k.unit.equals(p.get("unit"));
    }

    Map<String,Object> run(ProductionDemandQuery.Demand demand,ProductionSupplyQuery.Supply supply,LocalDate today) {
        supply.products().forEach(p->products.put(p.get("id"),p));
        supply.warehouses().forEach(w->warehouses.put(w.get("id"),w));
        demand.edges().forEach(e->byEdge.put(e.get("edge"),e));
        demand.edges().forEach(e->edges.computeIfAbsent(e.get("id"),k->new ArrayList<>()).add(e));
        if (!supply.warnings().isEmpty()) anomalies.add("采购订单有预警，未计入");
        for (var s:supply.rows()) {
            var k=new Key(tenant,s.get("product_id"),s.get("warehouse_id"),s.get("unit"));
            var kind=s.get("kind").toString();
            var arrival=date(s.get("plan_delivery_date"));
            if (!usable(k)) { anomalies.add("物料、单位或仓库用途无效"); continue; }
            var lots=pool.computeIfAbsent(k,x->new ArrayList<>());
            if ("stock".equals(kind)) lots.add(new Lot("outsourcingDraft",null,of((BigDecimal)s.get("occupied"))));
            if (!Set.of("stock","draftRequisition").contains(kind) && (arrival==null || arrival.isBefore(today))) {
                anomalies.add("供给缺日期或已逾期"); continue;
            }
            if (s.containsKey("valid") && !Boolean.TRUE.equals(s.get("valid"))) {
                anomalies.add("wip".equals(kind)?"在制缺主料、用量无效或循环":"请购供应商、定价或汇率待核"); continue;
            }
            lots.add(new Lot(kind,arrival,of((BigDecimal)s.get("qty"))));
        }
        pool.values().forEach(l->l.sort(Comparator.comparing(x->x.date,Comparator.nullsFirst(Comparator.naturalOrder()))));
        boolean found=false;
        // SQL already orders the full queue by date NULLS LAST, bill, line, kind, id.
        for (var r:demand.queue()) {
            root=r;
            selected=target.equals(String.valueOf(r.get("plan_id")));
            found|=selected;
            if (r.get("product_id")==null) { anomalies.add("任务缺冻结快照"); continue; }
            var qty=(BigDecimal)r.get("qty");
            if (qty.signum()<0) { anomalies.add("根任务超计划"); continue; }
            if (qty.signum()==0) continue;
            var path=r.get("id").toString();
            if ("PLAN".equals(r.get("kind"))) {
                var lines=edges.get(r.get("bom_id"));
                if (lines==null || !Objects.equals(lines.getFirst().get("product_id"),r.get("product_id"))
                    || !Objects.equals(lines.getFirst().get("version_no"),r.get("bom_version_no"))
                    || r.get("bom_revision")!=null && !r.get("bom_revision").equals(lines.getFirst().get("revision"))) {
                    anomalies.add("计划 BOM 缺失或已换版"); continue;
                }
                expand(r.get("bom_id"),of(qty),path);
            } else {
                var key=new Key(tenant,r.get("product_id"),r.get("warehouse_id"),r.get("unit"));
                var edge=byEdge.get(r.get("source_id"));
                boolean linked=!Boolean.TRUE.equals(r.get("has_child")) && edge!=null
                    && Objects.equals(edge.get("material_id"),key.product) && edge.get("revision").equals(r.get("bom_revision"));
                allocate(key,of(qty),path,linked?edge.get("child"):null,linked && Boolean.TRUE.equals(edge.get("stamping")));
            }
        }
        if (!found || !used.equals(overrides.keySet())) throw new IllegalStateException("计划或释放路径已变化");
        var affected=new HashSet<String>();
        for (Key k:targetKeys) affected.addAll(peers.getOrDefault(k,Set.of()));
        var slot=demand.slots().stream().filter(s->target.equals(String.valueOf(s.get("source_plan_id"))))
            .map(s->s.get("status")).findFirst().orElse("NONE");
        return Map.of("rows",rows,"affectedCount",affected.size(),"anomalies",anomalies,"requisitionStatus",slot);
    }

    Map<String,Fraction> pathQuantities() { return quantities; }

    private void expand(Object bom,Fraction release,String path) {
        if (ancestors.size()>=32 || !ancestors.add(bom)) { anomalies.add("BOM 循环或超深"); return; }
        if (!edges.containsKey(bom)) anomalies.add("子件 BOM 缺失");
        for (var e:edges.getOrDefault(bom,List.of())) {
            var basis=usage((BigDecimal)e.get("material_qty"),(BigDecimal)e.get("product_qty"),(BigDecimal)e.get("legacy"),
                (BigDecimal)e.get("qty_numerator"),(BigDecimal)e.get("qty_denominator"));
            var qty=basis.required(release,(BigDecimal)e.get("loss_rate"),(BigDecimal)e.get("fixed_loss_qty"));
            var child=e.get("child");
            if (e.get("child_bom_id")!=null && (child==null || e.get("child_bom_version_no")!=null
                    && !e.get("child_bom_version_no").equals(e.get("child_version")))) {
                anomalies.add("固定子件版本无效"); child=null;
            }
            allocate(new Key(tenant,e.get("material_id"),e.get("warehouse_id"),e.get("unit")),qty,
                path+"/"+e.get("edge"),child,Boolean.TRUE.equals(e.get("stamping")));
        }
        ancestors.remove(bom);
    }

    private void allocate(Key key,Fraction need,String path,Object child,boolean stamping) {
        if (quantities.size()>=50000) throw new IllegalStateException("队列过大");
        quantities.put(path,need);
        if (!usable(key)) anomalies.add("需求仓库、物料或单位待核");
        var due=date(root.get("need_date"));
        if (due==null) anomalies.add("需求交期未定，仅分配现货");
        var amounts=new TreeMap<String,Fraction>();
        var gap=need;
        for (var lot:pool.getOrDefault(key,List.of())) {
            String kind=lot.kind;
            var take=lot.left;
            if ("purchase".equals(kind) || "wip".equals(kind)) {
                if (due==null || lot.date.isAfter(due)) kind="late";
            }
            if (Set.of("stock","purchase","wip").contains(kind)) {
                if (compare(take,gap)>0) take=gap;
                lot.left=minus(lot.left,take);
                gap=minus(gap,take);
            }
            amounts.merge(kind,take,Fraction::plus);
        }
        var release=gap;
        boolean adjustable=child!=null && stamping && compare(gap,ZERO)>0;
        if (selected && adjustable && overrides.containsKey(path)) {
            release=of(overrides.get(path));
            if (compare(release,gap)<0) throw new IllegalArgumentException("释放量不足");
            used.add(path);
        }
        if (selected) {
            targetKeys.add(key);
            var row=new LinkedHashMap<String,Object>();
            row.put("path",path);
            row.put("depth",ancestors.size());
            row.put("productCode",products.get(key.product).get("code"));
            row.put("warehouse",warehouses.getOrDefault(key.warehouse,Map.of()).get("code"));
            row.put("unit",key.unit);
            row.put("needDate",due==null?"":due.toString());
            row.put("requiredQty",need.display().toPlainString());
            row.put("pendingDraftOccupation","DRAFT".equals(root.get("kind"))?need.display().toPlainString():"0.0000");
            amounts.forEach((k,v)->row.put(k,v.display().toPlainString()));
            row.put("netGap",gap.display().toPlainString());
            row.put("decoupled",minus(need,gap).display().toPlainString());
            row.put("adjustable",adjustable);
            row.put("releaseQty",release.display().toPlainString());
            row.put("projectedSurplus",minus(release,gap).display().toPlainString());
            rows.add(row);
        } else peers.computeIfAbsent(key,k->new HashSet<>()).add(root.get("bill_no").toString());
        if (child!=null && compare(release,ZERO)>0) expand(child,release,path);
    }
}

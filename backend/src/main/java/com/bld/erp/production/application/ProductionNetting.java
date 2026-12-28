package com.bld.erp.production.application;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.*;
import static com.bld.erp.production.application.BomQuantityPolicy.*;

/** One allocator per preview. No projected output ever enters the available pool. */
final class ProductionNetting {
    record Key(String tenant,Object product,Object warehouse,Object unit) {}
    record BoundIssue(Object plan,Object batch,Object product,Object warehouse,Object unit,String reasonCode,String message) {}
    private static final Fraction ZERO=of(BigDecimal.ZERO);
    private static final class Lot {
        final String kind;
        final LocalDate date;
        Object plan, batch;
        String invalidDate;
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
    private final Set<String> blockers=new LinkedHashSet<>();
    private final Map<Key,Fraction> draftUsage=new HashMap<>();
    private final Map<Object,Map<String,Object>> headers=new HashMap<>();
    private final List<BoundIssue> supplyIssues=new ArrayList<>();
    private final List<BoundIssue> otherDemandIssues=new ArrayList<>();
    private final Set<Object> touched=new HashSet<>();
    private void recordDemandIssue(Object product,Object warehouse,Object unit,String reasonCode,String message) {
        if (selected) {
            blockers.add(message);
            anomalies.add(message);
        } else {
            otherDemandIssues.add(new BoundIssue(root.get("plan_id"),root.get("batch_root"),product,warehouse,unit,reasonCode,message));
        }
    }
    private final Set<Key> targetKeys=new HashSet<>();
    private final Map<Key,Set<String>> peers=new HashMap<>();
    private final Map<String,Fraction> quantities=new TreeMap<>();
    private final Set<Object> ancestors=new HashSet<>();
    private Map<String,Object> root;
    private boolean selected;
    record Step(UUID planLineId,int lineNo, UUID taskId,UUID snapshotId,String path,Key key,LocalDate due,
                Object child,Map<String,Object> header,Map<String,Object> edge,String department,
                Fraction need,Fraction gap,Fraction release,boolean purchased) {}
    final List<Step> steps=new ArrayList<>();
    final Map<String,BigDecimal> batches=new TreeMap<>();
    private final Set<String> consumedBatches=new HashSet<>();

    private void track(String path,Key key,Object child,Map<String,Object> edge,Fraction need,Fraction gap,Fraction release) {
        if (!selected || root.get("plan_line_id")==null) return;
        var header=headers.get(child!=null ? child : edge==null ? root.get("bom_id") : edge.get("id"));
        var product=products.get(key.product);
        steps.add(new Step((UUID)root.get("plan_line_id"),((Number)root.get("plan_line_no")).intValue(),
            (UUID)root.get("task_id"),(UUID)root.get("snapshot_id"),path,key,date(root.get("need_date")),
            child,header,edge,(String)root.get("department_code"),need,gap,release,
            child==null && edge!=null && !Boolean.TRUE.equals(root.get("has_child"))
                && !Boolean.TRUE.equals(product.get("is_produce")) && Boolean.TRUE.equals(product.get("is_purchase"))));
    }

    ProductionNetting(String tenant,String target,Map<String,BigDecimal> overrides) {
        this.tenant=tenant;
        this.target=target;
        this.overrides=overrides;
    }

    private static int compare(Fraction a,Fraction b) {
        return a.numerator().multiply(b.denominator()).compareTo(b.numerator().multiply(a.denominator()));
    }
    static Fraction minus(Fraction a,Fraction b) {
        return new Fraction(a.numerator().multiply(b.denominator()).subtract(b.numerator().multiply(a.denominator())),
            a.denominator().multiply(b.denominator()));
    }
    private static LocalDate date(Object d) { return d==null ? null : LocalDate.parse(d.toString()); }

    private final Set<String> outsourced=new LinkedHashSet<>();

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
        demand.headers().forEach(h->headers.put(h.get("id"),h));
        supply.warnings().forEach(w->supplyIssues.add(new BoundIssue(
            null,null,w.get("product_id"),w.get("warehouse_id"),w.get("unit"),"PO_WARNING","采购订单有预警，未计入")));
        for (var s:supply.rows()) {
            var k=new Key(tenant,s.get("product_id"),s.get("warehouse_id"),s.get("unit"));
            var kind=s.get("kind").toString();
            var arrival=date(s.get("plan_delivery_date"));
            if (!usable(k)) {
                supplyIssues.add(new BoundIssue(
                    "wip".equals(kind)?s.get("plan_id"):null,
                    "wip".equals(kind)?s.get("batch_root"):null,
                    k.product,k.warehouse,k.unit,"SUPPLY_UNUSABLE","物料、单位或仓库用途无效"));
                continue;
            }
            var lots=pool.computeIfAbsent(k,x->new ArrayList<>());
            if ("stock".equals(kind)) lots.add(new Lot("outsourcingDraft",null,of((BigDecimal)s.get("occupied"))));
            if ("wip".equals(kind) && !Boolean.TRUE.equals(s.get("stamping"))) {
                supplyIssues.add(new BoundIssue(
                    s.get("plan_id"),s.get("batch_root"),k.product,k.warehouse,k.unit,
                    "WIP_NON_STAMPING","在制车间非冲压或未配置，未计入"));
                continue;
            }
            if (s.containsKey("valid") && !Boolean.TRUE.equals(s.get("valid"))) {
                if ("wip".equals(kind)) {
                    supplyIssues.add(new BoundIssue(
                        s.get("plan_id"),s.get("batch_root"),k.product,k.warehouse,k.unit,
                        "WIP_INVALID","在制缺主料、用量无效或循环"));
                } else {
                    supplyIssues.add(new BoundIssue(
                        null,null,k.product,k.warehouse,k.unit,
                        "REQ_UNPRICED","请购供应商、定价或汇率待核"));
                }
                continue;
            }
            var lot=new Lot(kind,arrival,of((BigDecimal)s.get("qty")));
            lot.plan=s.get("plan_id");
            lot.batch=s.get("batch_root");
            if (Set.of("purchase","wip").contains(kind) && (arrival==null || arrival.isBefore(today))) {
                if (((BigDecimal)s.get("qty")).signum()>0) {
                    var label = "purchase".equals(kind) ? "采购订单" : "生产任务";
                    lot.invalidDate=
                        label + s.get("bill_no") + " 第" + s.get("line_no") + "行，物料" + products.get(k.product).get("code")
                        + (arrival==null ? "缺少交期" : "交期已逾期（" + arrival + "）")
                        + "，请核实剩余数量并补正交期或关闭未执行行后重新试算";
                } else continue;
            }
            lots.add(lot);
        }
        pool.values().forEach(l->l.sort(Comparator.comparing(x->x.date,Comparator.nullsFirst(Comparator.naturalOrder()))));
        boolean found=false;
        // SQL already orders the full queue by date NULLS LAST, bill, line, kind, id.
        for (var r:demand.queue()) {
            root=r;
            selected=target.equals(String.valueOf(r.get("plan_id")));
            found|=selected;
            if (selected) touched.add(r.get("product_id"));
            if (r.get("product_id")==null) {
                if (selected) {
                    var msg=Boolean.TRUE.equals(r.get("inactive_materials"))
                        ? "任务全部主料行已关闭或冻结" : "任务缺冻结快照或无主料";
                    blockers.add(msg);
                    anomalies.add(msg);
                }
                continue;
            }
            var qty=(BigDecimal)r.get("qty");
            if (qty.signum()<0) {
                recordDemandIssue(r.get("product_id"),r.get("warehouse_id"),r.get("unit"),"ROOT_EXCEEDS_PLAN","根任务超计划");
                continue;
            }
            if (qty.signum()==0) continue;
            if (!"PLAN".equals(r.get("kind")) && r.get("bom_revision")==null)
                recordDemandIssue(r.get("product_id"),r.get("warehouse_id"),r.get("unit"),"LEGACY_BOM_REV","历史任务缺 BOM 修订号，未展开下层");
            var path=r.get("id").toString();
            if ("PLAN".equals(r.get("kind"))) {
                var finished=new Key(tenant,r.get("product_id"),r.get("warehouse_id"),r.get("unit"));
                if (usable(finished) && !Boolean.TRUE.equals(products.get(finished.product).get("is_produce"))
                        && Boolean.TRUE.equals(products.get(finished.product).get("is_subcontract"))) {
                    if (selected) outsourced.add(products.get(finished.product).get("code")+" 仅可委外，请另开委外加工单");
                    continue;
                }
                if (!usable(finished) || !Boolean.TRUE.equals(products.get(finished.product).get("is_produce"))) {
                    recordDemandIssue(finished.product,finished.warehouse,finished.unit,"PLAN_FINISHED_UNUSABLE","计划成品、单位或完工仓不可用");
                    continue;
                }
                var header=headers.get(r.get("bom_id"));
                if (invalidRecipe(header,finished.product)) continue;
                if (header==null || !Objects.equals(header.get("product_id"),r.get("product_id"))
                    || !Objects.equals(header.get("version_no"),r.get("bom_version_no"))
                    || r.get("bom_revision")!=null && !r.get("bom_revision").equals(header.get("revision"))) {
                    recordDemandIssue(finished.product,finished.warehouse,finished.unit,"PLAN_BOM_CHANGED","计划 BOM 缺失或已换版");
                    continue;
                }
                if (selected && batches.containsKey(path)) {
                    var batch=batches.get(path);
                    if (batch.compareTo(qty)>0) throw new IllegalStateException("超过可释放数量");
                    consumedBatches.add(path);
                    qty=batch;
                }
                track(path,finished,r.get("bom_id"),null,of(qty),of(qty),of(qty));
                expand(r.get("bom_id"),of(qty),path);
            } else {
                var key=new Key(tenant,r.get("product_id"),r.get("warehouse_id"),r.get("unit"));
                var edge=byEdge.get(r.get("source_id"));
                boolean linked=!Integer.valueOf(1).equals(r.get("policy_version")) && !Boolean.TRUE.equals(r.get("has_child")) && edge!=null
                    && Objects.equals(edge.get("material_id"),key.product) && edge.get("revision").equals(r.get("bom_revision"));
                allocate(key,of(qty),path,edge,linked?edge.get("child"):null,linked && Boolean.TRUE.equals(edge.get("stamping")));
            }
        }
        if (!consumedBatches.equals(batches.keySet()) || !found || !used.equals(overrides.keySet())) throw new IllegalStateException("计划或释放路径已变化");
        // Other plans' or non-eligible warehouses' supply/demand issues stay advisory in anomalies, never blocking target plan.
        for (var si:supplyIssues) {
            if (touched.contains(si.product)) anomalies.add(si.message);
        }
        for (var di:otherDemandIssues) {
            if (touched.contains(di.product)) anomalies.add(di.message);
        }
        var affected=new HashSet<String>();
        for (Key k:targetKeys) affected.addAll(peers.getOrDefault(k,Set.of()));
        var slot=demand.slots().stream().filter(s->target.equals(String.valueOf(s.get("source_plan_id"))))
            .map(s->s.get("status")).findFirst().orElse("NONE");
        return Map.of("outsourced",outsourced,"rows",rows,"affectedCount",affected.size(),
            "anomalies",anomalies,"blockers",List.copyOf(blockers),"requisitionStatus",slot);
    }

    Map<String,Fraction> pathQuantities() { return quantities; }

    private boolean invalidRecipe(Map<String,Object> header,Object product) {
        if (header==null) return false;
        if (!Boolean.TRUE.equals(header.get("has_main"))) recordDemandIssue(product,null,null,"NO_MAIN",ProductionIssuePolicy.NO_MAIN);
        else if (Boolean.TRUE.equals(header.get("ambiguous"))) recordDemandIssue(product,null,null,"AMBIGUOUS_MAIN",ProductionIssuePolicy.UNKNOWN);
        else return false;
        return true;
    }

    private void expand(Object bom,Fraction release,String path) {
        var product=headers.get(bom).get("product_id");
        if (invalidRecipe(headers.get(bom),product)) return;
        if (ancestors.size()>=20 || !ancestors.add(product)) {
            recordDemandIssue(product,null,null,"BOM_CYCLE","BOM 循环或超深");
            return;
        }
        for (var e:edges.getOrDefault(bom,List.of())) {
            var basis=usage((BigDecimal)e.get("material_qty"),(BigDecimal)e.get("product_qty"),(BigDecimal)e.get("legacy"),
                (BigDecimal)e.get("qty_numerator"),(BigDecimal)e.get("qty_denominator"));
            var qty=basis.required(release,(BigDecimal)e.get("loss_rate"),(BigDecimal)e.get("fixed_loss_qty"));
            var child=e.get("child");
            boolean fixed=e.get("child_bom_id")!=null || e.get("child_bom_version_no")!=null || e.get("child_bom_code_snapshot")!=null;
            if (fixed && (child==null || e.get("child_bom_version_no")!=null
                    && !e.get("child_bom_version_no").equals(e.get("child_version")))) {
                recordDemandIssue(product,null,null,"FIXED_CHILD_INVALID","固定子件版本无效");
                child=null;
            }
            allocate(new Key(tenant,e.get("material_id"),e.get("warehouse_id"),e.get("unit")),qty,
                path+"/"+e.get("edge"),e,child,Boolean.TRUE.equals(e.get("stamping")));
        }
        ancestors.remove(product);
    }

    static BigDecimal executable(Fraction value) {
        var qty=value.executable();
        if (qty.precision()>18) throw new IllegalStateException("数量超限");
        return qty;
    }

    private void allocate(Key key,Fraction need,String path,Map<String,Object> edge,Object child,boolean stamping) {
        if (quantities.size()>=50000) throw new IllegalStateException("队列过大");
        quantities.put(path,need);
        if (selected) touched.add(key.product);
        if (!usable(key)) recordDemandIssue(key.product,key.warehouse,key.unit,"DEMAND_UNUSABLE","需求仓库、物料或单位待核");
        var due=date(root.get("need_date"));
        if (due==null) recordDemandIssue(key.product,key.warehouse,key.unit,"DEMAND_NO_DUE","需求交期未定，仅分配现货");
        var amounts=new TreeMap<String,Fraction>();
        var gap=need;
        var invalidDates=new LinkedHashSet<String>();
        for (var lot:pool.getOrDefault(key,List.of())) {
            String kind=lot.kind;
            if ("wip".equals(kind) && (lot.batch==null || lot.plan==null
                    || !lot.batch.equals(root.get("batch_root")) || !lot.plan.equals(root.get("plan_id")))) continue;
            // Apply the very same plan and batch eligibility to undated and dated WIP.
            if (lot.invalidDate!=null) {
                invalidDates.add(lot.invalidDate);
                continue;
            }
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
        if (selected && compare(gap,ZERO)>0) {
            blockers.addAll(invalidDates);
            anomalies.addAll(invalidDates);
            collectEligibleSupplyBlockers(key);
        }
        var priorDraft=draftUsage.getOrDefault(key,ZERO);
        if (!selected && "DRAFT".equals(root.get("kind"))) draftUsage.merge(key,minus(need,gap),Fraction::plus);
        var release=gap;
        boolean adjustable=child!=null && stamping && compare(gap,ZERO)>0;
        if (selected && adjustable && overrides.containsKey(path)) {
            release=of(overrides.get(path));
            if (compare(release,gap)<0) throw new IllegalArgumentException("释放量不足");
            used.add(path);
        }
        if (selected) {
            track(path,key,child,edge,need,gap,release);
            targetKeys.add(key);
            var row=new LinkedHashMap<String,Object>();
            row.put("path",path);
            row.put("depth",ancestors.size());
            row.put("productCode",products.get(key.product).get("code"));
            row.put("warehouse",warehouses.getOrDefault(key.warehouse,Map.of()).get("code"));
            row.put("unit",key.unit);
            row.put("needDate",due==null?"":due.toString());
            row.put("requiredQty",need.display().toPlainString());
            row.put("pendingDraftOccupation",priorDraft.display().toPlainString());
            amounts.forEach((k,v)->row.put(k,v.display().toPlainString()));
            row.put("minReleaseQty",executable(gap).toPlainString());
            row.put("netGap",gap.display().toPlainString());
            row.put("decoupled",minus(need,gap).display().toPlainString());
            row.put("adjustable",adjustable);
            row.put("releaseQty",release.display().toPlainString());
            row.put("projectedSurplus",minus(release,gap).display().toPlainString());
            rows.add(row);
        } else peers.computeIfAbsent(key,k->new HashSet<>()).add(root.get("bill_no").toString());
        if (child!=null && compare(release,ZERO)>0) expand(child,release,path);
    }

    private void collectEligibleSupplyBlockers(Key key) {
        Object targetPlan=root.get("plan_id");
        Object targetBatch=root.get("batch_root");
        for (var si:supplyIssues) {
            if (!Objects.equals(si.product,key.product)) continue;
            switch (si.reasonCode) {
                case "PO_WARNING" -> {
                    if (Objects.equals(si.warehouse,key.warehouse) && Objects.equals(si.unit,key.unit)) {
                        blockers.add(si.message);
                        anomalies.add(si.message);
                    }
                }
                case "WIP_NON_STAMPING", "WIP_INVALID" -> {
                    if (si.plan!=null && si.batch!=null
                            && si.plan.equals(targetPlan) && si.batch.equals(targetBatch)
                            && Objects.equals(si.warehouse,key.warehouse) && Objects.equals(si.unit,key.unit)) {
                        blockers.add(si.message);
                        anomalies.add(si.message);
                    }
                }
                case "SUPPLY_UNUSABLE" -> {
                    if (si.plan!=null && si.batch!=null
                            && si.plan.equals(targetPlan) && si.batch.equals(targetBatch)) {
                        blockers.add(si.message);
                        anomalies.add(si.message);
                    }
                }
                default -> { /* non-blocking advisory */ }
            }
        }
    }
}

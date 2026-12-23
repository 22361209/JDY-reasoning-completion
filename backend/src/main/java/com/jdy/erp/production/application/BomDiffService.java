package com.jdy.erp.production.application;

import java.math.*;
import java.util.*;
import org.springframework.http.HttpStatus;
import com.jdy.erp.system.tenant.TenantJdbc;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;
import com.jdy.erp.production.application.ProductionTaskAppService.BomRequest;
import static com.jdy.erp.production.application.BomQueryService.*;

@Service
public class BomDiffService {
    private final TenantJdbc db;
    private final ProductionTaskAppService tasks;
    private final BomQueryService versions;
    private final TransactionTemplate transactions;

    public BomDiffService(TenantJdbc db, ProductionTaskAppService tasks, BomQueryService versions,
                          @org.springframework.beans.factory.annotation.Qualifier("tenantTransactionManager") PlatformTransactionManager manager) {
        this.versions = versions;
        this.transactions = new TransactionTemplate(manager);
        this.db = db;
        this.tasks = tasks;
    }

    record Line(String materialCode, String qtyText, String productQtyText, String unitUsageText,
                String lossRateText, String fixedLossQtyText, String childBomCode, Integer childBomVersion,
                String lineRemark, String issueMethod, String issueWarehouseCode, @com.fasterxml.jackson.annotation.JsonIgnore BomQuantityPolicy.Fraction ratio) {
        boolean equivalent(Line other) {
            return materialCode.equals(other.materialCode) && ratio.equals(other.ratio)
                && fixedLossQtyText.equals(other.fixedLossQtyText) && lossRateText.equals(other.lossRateText)
                && childBomCode.equals(other.childBomCode) && Objects.equals(childBomVersion,other.childBomVersion)
                && lineRemark.equals(other.lineRemark) && issueMethod.equals(other.issueMethod)
                && issueWarehouseCode.equals(other.issueWarehouseCode);
        }
    }
    record Snapshot(Map<String,String> header, List<Line> lines) {}
    record Change(String type, Line before, Line after) {}

    public Map<String,Object> compare(String baseId, String id, BomRequest draft) {
        if (draft != null) validate(draft);
        final Snapshot proposed;
        try {
            proposed = draft == null ? null : preview(draft);
        } catch (BomQuantityPolicy.InvalidQuantity ex) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,ex.getMessage());
        }
        var snapshots = transactions.execute(status -> {
            BomIntegrity.beginReference(db);
            versions.checkVersion(baseId);
            if (draft == null) versions.checkVersion(id);
            else if (draft.id() != null) versions.checkVersion(draft.id());
            return List.of(saved(baseId), draft == null ? saved(id) : proposed);
        });
        var base = snapshots.getFirst();
        var next = snapshots.getLast();
        var headers = new ArrayList<Map<String,String>>();
        base.header.forEach((key,before) -> {
            var after = next.header.get(key);
            if (!before.equals(after)) headers.add(Map.of("field",key,"before",before,"after",after));
        });
        // Pair identical occurrences first so inserting a repeated component does not shift its siblings.
        var remaining = new ArrayList<>(next.lines);
        var unmatched = new ArrayList<Line>();
        var changes = new ArrayList<Change>();
        for (var line : base.lines) {
            var equivalent = remaining.stream().filter(line::equivalent).findFirst().orElse(null);
            if (equivalent != null) {
                remaining.remove(equivalent);
                changes.add(new Change("UNCHANGED",line,equivalent));
            }
            else unmatched.add(line);
        }
        for (var line : unmatched) {
            var match = remaining.stream().filter(l -> l.materialCode.equals(line.materialCode)).findFirst().orElse(null);
            changes.add(new Change(match == null ? "REMOVED" : "MODIFIED",line,match));
            remaining.remove(match);
        }
        remaining.forEach(line -> changes.add(new Change("ADDED",null,line)));
        return Map.of("headerDiffs",headers,"lineDiffs",changes);
    }

    private static String clean(Object value) { return Objects.toString(value,"").trim(); }
    private static String decimal(Object value) { return text((BigDecimal)value); }

    private Snapshot saved(String id) {
        try {
            return storedSnapshot(tasks.comparisonDetail(uuid(id)));
        } catch (BomQuantityPolicy.InvalidQuantity ex) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,ex.getMessage());
        }
    }

    @SuppressWarnings("unchecked")
    private Snapshot storedSnapshot(Map<String,Object> b) {
        var rows = (List<Map<String,Object>>) b.get("lines");
        return new Snapshot(Map.of("baseQtyText", decimal(b.get("qty")), "remark",clean(b.get("remark")),
            "code",clean(b.get("code")), "productCode",clean(b.get("productCode")), "bomCategory",clean(b.get("bomCategory"))),
            rows.stream().map(l -> new Line(clean(l.get("materialCode")),decimal(l.get("materialQty")),
                decimal(l.get("productQty")),decimal(l.get("unitQty")),decimal(l.get("lossRate")),
                decimal(l.get("fixedLossQty")),clean(l.get("childBomCode")),(Integer)l.get("childBomVersionNo"),
                clean(l.get("lineRemark")),clean(l.get("issueMethod")),clean(l.get("issueWarehouseCode")),
                BomQuantityPolicy.usage(Boolean.TRUE.equals(l.get("missingBasis")) ? null : (BigDecimal) l.get("materialQty"),
                    (BigDecimal) l.get("productQty"), (BigDecimal) l.get("unitQty"), (BigDecimal) l.get("qtyNumerator"),
                    (BigDecimal) l.get("qtyDenominator")).ratio())).toList());
    }

    private BigDecimal number(BigDecimal n, boolean positive) {
        if (!positive && n == null) return BigDecimal.ZERO;
        if (n == null || n.signum() < (positive ? 1 : 0) || n.scale() < -14 || n.scale() > 18
            || n.precision()-n.scale()>14 || n.stripTrailingZeros().scale()>4)
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"请检查用量和损耗");
        return n;
    }

    private static void limit(int max, String... fields) {
        for (var field : fields) if (field != null && field.length() > max)
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"BOM 预览文本过长");
    }

    private static void validate(BomRequest draft) {
        if (draft.lines() == null || draft.lines().isEmpty())
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"BOM 至少需要一条子件明细");
        if (draft.lines().size() > BomIntegrity.MAX_NODES)
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"BOM 预览最多 500 行");
        limit(36,draft.id());
        limit(64,draft.expectedRevision());
        limit(80,draft.code(),draft.productCode());
        limit(120,draft.bomCategory());
        limit(2000,draft.remark());
        for (var line : draft.lines()) {
            if (line == null || clean(line.materialCode()).isEmpty())
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"请补齐物料编码");
            limit(80,line.materialCode(),line.issueWarehouseCode(),line.childBomCode());
            limit(36,line.childBomId());
            limit(40,line.issueMethod());
            limit(2000,line.lineRemark());
        }
    }

    private Snapshot preview(BomRequest draft) {
        var base = number(draft.qty(),true);
        var defaults = new HashMap<String,String>();
        var codes = draft.lines().stream().filter(Objects::nonNull).map(l -> clean(l.materialCode()))
            .toArray(String[]::new);
        db.query("select code,default_warehouse_code from md_product where code=any(?::text[])",
            rs -> { defaults.put(rs.getString(1),clean(rs.getString(2))); }, (Object)codes);
        return new Snapshot(Map.of("baseQtyText",text(base),"remark",clean(draft.remark()),"code",clean(draft.code()),
            "productCode",clean(draft.productCode()),"bomCategory",clean(draft.bomCategory())),
            draft.lines().stream().map(l -> {
                var amount = number(l.materialQty()==null ? l.qty() : l.materialQty(),true);
                var output = l.productQty()==null ? base : number(l.productQty(),true);
                var ratio = l.ratio(amount,output);
                return new Line(clean(l.materialCode()),text(amount),text(output),text(ratio.display()),
                    text(number(l.lossRate(),false)),text(number(l.fixedLossQty(),false)),clean(l.childBomCode()),
                    l.childBomVersionNo(),clean(l.lineRemark()),clean(l.issueMethod()).isEmpty() ? "按单领料" : clean(l.issueMethod()),
                    clean(l.issueWarehouseCode()).isEmpty() ? defaults.getOrDefault(clean(l.materialCode()),"")
                        : clean(l.issueWarehouseCode()),ratio);
            }).toList());
    }
}

package com.jdy.erp.production.application;

import java.math.*;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import com.jdy.erp.production.application.ProductionTaskAppService.BomRequest;
import static com.jdy.erp.production.application.BomQueryService.*;

@Service
public class BomDiffService {
    private final JdbcTemplate db;
    private final ProductionTaskAppService tasks;
    public BomDiffService(JdbcTemplate db, ProductionTaskAppService tasks) {
        this.db = db;
        this.tasks = tasks;
    }

    record Line(String materialCode, String qtyText, String productQtyText, String unitUsageText,
                String lossRateText, String fixedLossQtyText, String childBomCode, Integer childBomVersion,
                String lineRemark, String issueMethod, String issueWarehouseCode) {}
    record Snapshot(Map<String,String> header, List<Line> lines) {}
    record Change(String type, Line before, Line after) {}

    @Transactional
    public Map<String,Object> compare(String baseId, String id, BomRequest draft) {
        BomIntegrity.beginReference(db);
        var base = saved(baseId);
        var next = draft == null ? saved(id) : preview(draft);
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
            if (remaining.remove(line)) changes.add(new Change("UNCHANGED",line,line));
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

    @SuppressWarnings("unchecked")
    private Snapshot saved(String id) {
        var b = tasks.bomDetail(uuid(id));
        var rows = (List<Map<String,Object>>) b.get("lines");
        return new Snapshot(Map.of("baseQtyText", decimal(b.get("qty")), "remark",clean(b.get("remark")),
            "code",clean(b.get("code")), "productCode",clean(b.get("productCode")), "bomCategory",clean(b.get("bomCategory"))),
            rows.stream().map(l -> new Line(clean(l.get("materialCode")),decimal(l.get("materialQty")),
                decimal(l.get("productQty")),decimal(l.get("unitQty")),decimal(l.get("lossRate")),
                decimal(l.get("fixedLossQty")),clean(l.get("childBomCode")),(Integer)l.get("childBomVersionNo"),
                clean(l.get("lineRemark")),clean(l.get("issueMethod")),clean(l.get("issueWarehouseCode")))).toList());
    }

    private BigDecimal number(BigDecimal n, boolean positive) {
        if (!positive && n == null) return BigDecimal.ZERO;
        if (n == null || n.signum() < (positive ? 1 : 0) || n.scale() < -14 || n.scale() > 18
            || n.precision()-n.scale()>14 || n.stripTrailingZeros().scale()>4)
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"请检查用量和损耗");
        return n;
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
                if (l == null || clean(l.materialCode()).isEmpty())
                    throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"请补齐物料编码");
                var amount = number(l.materialQty()==null ? l.qty() : l.materialQty(),true);
                var output = l.productQty()==null ? base : number(l.productQty(),true);
                return new Line(clean(l.materialCode()),text(amount),text(output),text(amount.divide(output,4,RoundingMode.HALF_UP)),
                    text(number(l.lossRate(),false)),text(number(l.fixedLossQty(),false)),clean(l.childBomCode()),
                    l.childBomVersionNo(),clean(l.lineRemark()),clean(l.issueMethod()).isEmpty() ? "按单领料" : clean(l.issueMethod()),
                    clean(l.issueWarehouseCode()).isEmpty() ? defaults.getOrDefault(clean(l.materialCode()),"")
                        : clean(l.issueWarehouseCode()));
            }).toList());
    }
}

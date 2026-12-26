package com.bld.erp.production.multiparent;

import com.bld.erp.production.multiparent.MultiParentTaskEngine.Component;
import com.bld.erp.production.multiparent.MultiParentTaskEngine.Product;
import java.math.BigDecimal;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.UUID;

/** Read view of one product. Material IDs are local to this parent, never task-wide. */
public final class ParentLineBalance {
    public record Material(Component component, BigDecimal unitWithLoss, BigDecimal required,
                           BigDecimal netIssued, BigDecimal materialLoss) {
        public BigDecimal unissued() { return required.subtract(netIssued); }

        void requireCoverage(BigDecimal planned, BigDecimal processed) {
            if (netIssued.subtract(materialLoss).multiply(planned).compareTo(required.multiply(processed)) < 0)
                throw new IllegalStateException("可用净领料不足以覆盖本行良品和终废");
        }
    }

    private final Product product;
    private final LinkedHashMap<UUID, Material> materials = new LinkedHashMap<>();
    private BigDecimal good = BigDecimal.ZERO;
    private BigDecimal finalScrap = BigDecimal.ZERO;
    private boolean issuedBefore;
    private boolean closed;

    ParentLineBalance(Product product) {
        this.product = product;
        for (var component : product.components()) {
            if (component.code().equals(product.code())) throw new IllegalArgumentException("母件不能作为自身子件");
            if (materials.putIfAbsent(component.materialLineId(), component.expand(product.quantity())) != null)
                throw new IllegalArgumentException("同一母件下子件行重复");
        }
    }

    public Product product() { return product; }
    public List<Material> materials() { return List.copyOf(materials.values()); }
    public BigDecimal good() { return good; }
    public BigDecimal finalScrap() { return finalScrap; }
    public BigDecimal processed() { return good.add(finalScrap); }
    public boolean closed() { return closed; }
    public boolean finished() { return closed || processed().compareTo(product.quantity()) == 0; }

    public Material material(UUID id) {
        var row = materials.get(id);
        if (row == null) throw new IllegalArgumentException("子件行不属于当前母件");
        return row;
    }

    private void requireOpen() {
        if (closed) throw new IllegalStateException("该母件行已关闭");
    }

    void requireUnused() {
        requireOpen();
        if (issuedBefore || processed().signum() != 0)
            throw new IllegalStateException("已发生业务的母件行不能删除或改量");
    }

    void close() {
        requireOpen();
        if (processed().signum() != 0 || materials.values().stream().anyMatch(m -> m.netIssued().signum() != 0))
            throw new IllegalStateException("请先核清该行领料及完工");
        closed = true;
    }

    void adjust(UUID id, BigDecimal issuedDelta, BigDecimal lossDelta) {
        requireOpen();
        var old = material(id);
        var net = old.netIssued().add(issuedDelta);
        if (net.signum() < 0 || net.compareTo(old.required()) > 0)
            throw new IllegalStateException("本行退料超过已领量或领料超过应领量");
        var next = new Material(old.component(), old.unitWithLoss(), old.required(), net, old.materialLoss().add(lossDelta));
        next.requireCoverage(product.quantity(), processed());
        materials.put(id, next);
        issuedBefore = true;
    }

    void complete(BigDecimal goodDelta, BigDecimal scrapDelta) {
        requireOpen();
        var delta = goodDelta.add(scrapDelta);
        if (delta.signum() == 0) throw new IllegalArgumentException("良品和终废不能同时为零");
        var next = processed().add(delta);
        if (next.compareTo(product.quantity()) > 0) throw new IllegalStateException("良品加终废超过本行任务量");
        for (var material : materials.values()) material.requireCoverage(product.quantity(), next);
        good = good.add(goodDelta);
        finalScrap = finalScrap.add(scrapDelta);
    }
}

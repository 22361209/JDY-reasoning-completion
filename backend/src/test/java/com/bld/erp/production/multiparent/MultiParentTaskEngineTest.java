package com.bld.erp.production.multiparent;

import com.bld.erp.production.multiparent.MultiParentTaskEngine.Component;
import com.bld.erp.production.multiparent.MultiParentTaskEngine.Product;
import com.bld.erp.production.multiparent.MultiParentTaskEngine.Progress;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;

import static java.math.BigDecimal.*;
import static org.junit.jupiter.api.Assertions.*;

class MultiParentTaskEngineTest {
    private final UUID left = UUID.randomUUID(), right = UUID.randomUUID(), part = UUID.randomUUID();
    private final Component simple = new Component(part, "轴套", ONE, ONE, ZERO, ZERO);

    private Product row(UUID id, String code, String qty, Component... components) {
        return new Product(id, code, "V1", new BigDecimal(qty), LocalDate.of(2026, 12, 26),
                LocalDate.of(2026, 12, id.equals(left) ? 27 : 28), "成品仓", UUID.randomUUID(), List.of(components));
    }

    private MultiParentTaskEngine pair() {
        return new MultiParentTaskEngine(List.of(row(left, "K8044LB", "5", simple), row(right, "K8044RB", "2", simple)));
    }

    @Test void repeatedProductKeepsSourceAndRecomputesOnlyOneBatch() {
        var bom = new Component(part, "管", ONE, valueOf(3), valueOf(5), new BigDecimal("0.1"));
        var first = row(left, "K8044LB", "2", bom);
        var second = row(right, "K8044LB", "5", bom);
        var task = new MultiParentTaskEngine(List.of(first, second));
        var unchanged = task.line(right);
        assertNotEquals(first.sourceLineId(), second.sourceLineId());
        assertEquals("0.4500", task.line(left).material(part).unitWithLoss().toPlainString());
        assertEquals("0.8000", task.line(left).material(part).required().toPlainString());
        task.resize(left, TEN);
        assertEquals("3.6000", task.line(left).material(part).required().toPlainString());
        assertEquals(first.sourceLineId(), task.line(left).product().sourceLineId());
        assertSame(unchanged, task.line(right));
        assertEquals("1.8500", unchanged.material(part).required().toPlainString());
    }

    @Test void roundUpOnlyOnceAtExecutableBoundary() {
        var third = new Component(part, "管", ONE, valueOf(3), ZERO, ZERO);
        var task = new MultiParentTaskEngine(List.of(row(left, "L", "1", third)));
        assertEquals("0.3334", task.line(left).material(part).required().toPlainString());
        task.resize(left, valueOf(3));
        assertEquals("1.0000", task.line(left).material(part).required().toPlainString());
        task.resize(left, new BigDecimal("0.0001"));
        assertEquals("0.0001", task.line(left).material(part).required().toPlainString());
    }

    @Test void returnsAndLossCannotSpendSiblingIssuesOrConsumedMaterials() {
        var task = pair();
        task.issue(left, part, valueOf(5));
        assertThrows(IllegalStateException.class, () -> task.returnMaterial(right, part, ONE));
        assertThrows(IllegalStateException.class, () -> task.complete(right, ONE, ZERO));
        assertThrows(IllegalStateException.class, () -> task.issue(left, part, ONE));
        task.scrapMaterial(left, part, ONE);
        task.complete(left, valueOf(2), ONE);
        task.returnMaterial(left, part, ONE);
        assertThrows(IllegalStateException.class, () -> task.scrapMaterial(left, part, ONE));
        assertThrows(IllegalStateException.class, () -> task.returnMaterial(left, part, ONE));
        assertEquals("4.0000", task.line(left).material(part).netIssued().toPlainString());
        assertEquals(0, task.line(right).material(part).netIssued().signum());
        assertEquals("1.0000", task.line(left).finalScrap().toPlainString());
    }

    @Test void confirmedLossAllowsOnlyItsOwnReplacementAndFullCompletion() {
        var task = new MultiParentTaskEngine(List.of(row(left, "L", "5", simple)));
        var line = task.line(left);
        task.issue(left, part, valueOf(5));
        assertThrows(IllegalStateException.class, () -> task.supplement(left, part, ONE));
        task.scrapMaterial(left, part, ONE);
        var before = line.material(part);
        assertEquals("1.0000", before.supplementRemaining().toPlainString());
        assertThrows(IllegalStateException.class, () -> task.complete(left, valueOf(5), ZERO));
        assertThrows(IllegalStateException.class, () -> task.issue(left, part, ONE));
        assertThrows(IllegalStateException.class, () -> task.supplement(left, part, new BigDecimal("1.0001")));
        assertSame(before, line.material(part));

        task.supplement(left, part, ONE);
        var covered = line.material(part);
        assertEquals("5.0000", covered.required().toPlainString());
        assertEquals("6.0000", covered.netIssued().toPlainString());
        assertEquals("1.0000", covered.materialLoss().toPlainString());
        assertEquals("1.0000", covered.netSupplement().toPlainString());
        assertEquals(0, covered.unissued().signum());
        assertEquals(0, covered.supplementRemaining().signum());
        assertThrows(IllegalStateException.class, () -> task.supplement(left, part, ONE));
        task.complete(left, valueOf(5), ZERO);
        assertEquals("5.0000", line.good().toPlainString());
        assertEquals(0, line.finalScrap().signum());
        assertEquals(Progress.COMPLETED, task.progress());
        assertThrows(IllegalStateException.class, () -> task.returnMaterial(left, part, new BigDecimal("0.0001")));
        assertSame(covered, line.material(part));
        assertEquals(Progress.COMPLETED, task.progress());
    }

    @Test void partialReplacementAndReturnsRespectTheSameParentAndConsumptionFloor() {
        var task = pair();
        task.issue(left, part, valueOf(5));
        task.scrapMaterial(left, part, ONE);
        task.complete(left, valueOf(4), ZERO);
        assertThrows(IllegalStateException.class, () -> task.supplement(right, part, ONE));
        task.supplement(left, part, new BigDecimal("0.6"));
        assertThrows(IllegalStateException.class, () -> task.supplement(left, part, new BigDecimal("0.4001")));
        assertThrows(IllegalStateException.class, () -> task.returnMaterial(left, part, new BigDecimal("0.6001")));
        task.returnMaterial(left, part, new BigDecimal("0.6"));
        assertEquals("1.0000", task.line(left).material(part).supplementRemaining().toPlainString());
        task.supplement(left, part, ONE);
        task.complete(left, ONE, ZERO);
        assertEquals(Progress.PARTIAL, task.progress());
        assertEquals(0, task.line(right).material(part).netIssued().signum());
    }

    @Test void partialThenFullAndNoOverproduction() {
        var task = pair();
        assertEquals(Progress.IN_PROGRESS, task.progress());
        task.issue(left, part, valueOf(5));
        task.complete(left, ONE, ONE);
        assertEquals(Progress.PARTIAL, task.progress());
        assertThrows(IllegalStateException.class, () -> task.complete(left, valueOf(3), ONE));
        assertEquals("2.0000", task.line(left).processed().toPlainString());
        task.complete(left, valueOf(3), ZERO);
        assertEquals(Progress.PARTIAL, task.progress());
        task.issue(right, part, valueOf(2));
        task.complete(right, ZERO, valueOf(2));
        assertEquals(Progress.COMPLETED, task.progress());
        assertThrows(IllegalStateException.class, () -> task.delete(right));
        assertThrows(IllegalStateException.class, () -> task.close(right));
    }

    @Test void lifecycleIsLocalAndHistorySurvivesFullReturn() {
        var task = pair();
        task.issue(left, part, ONE);
        assertThrows(IllegalStateException.class, () -> task.delete(left));
        assertThrows(IllegalStateException.class, () -> task.resize(left, TEN));
        assertThrows(IllegalStateException.class, () -> task.close(left));
        task.returnMaterial(left, part, ONE);
        assertThrows(IllegalStateException.class, () -> task.delete(left));
        task.close(left);
        assertThrows(IllegalStateException.class, () -> task.issue(left, part, ONE));
        task.issue(right, part, valueOf(2));
        task.complete(right, valueOf(2), ZERO);
        assertEquals(Progress.COMPLETED, task.progress());
        var draft = pair();
        draft.delete(left);
        assertThrows(IllegalStateException.class, () -> draft.delete(right));
        assertEquals(1, draft.lines().size());
    }

    @Test void allComponentsMustCoverOutputAndKeysMustMatch() {
        var second = new Component(UUID.randomUUID(), "球头", ONE, ONE, ZERO, ZERO);
        var task = new MultiParentTaskEngine(List.of(row(left, "L", "1", simple, second), row(right, "R", "1", simple)));
        task.issue(left, part, ONE);
        assertThrows(IllegalArgumentException.class, () -> task.issue(right, second.materialLineId(), ONE));
        assertThrows(IllegalArgumentException.class, () -> task.issue(UUID.randomUUID(), part, ONE));
        assertThrows(IllegalStateException.class, () -> task.complete(left, ONE, ZERO));
        assertEquals(0, task.line(left).processed().signum());
        task.delete(right);
        task.issue(left, second.materialLineId(), ONE);
        task.complete(left, ONE, ZERO);
        assertEquals(Progress.COMPLETED, task.progress());
    }

    @Test void invalidInputAndOverflowAreAtomic() {
        var twice = new Component(part, "管", valueOf(2), ONE, ZERO, ZERO);
        var one = row(left, "L", "1", twice);
        var task = new MultiParentTaskEngine(List.of(one));
        for (String bad : List.of("0", "-1", "0.00001", "99999999999999.9999")) {
            assertThrows(IllegalArgumentException.class, () -> task.resize(left, new BigDecimal(bad)));
            assertSame(one, task.line(left).product());
        }
        assertThrows(IllegalArgumentException.class, () -> task.issue(left, part, ZERO));
        assertThrows(IllegalArgumentException.class, () -> task.complete(left, ONE, ONE.negate()));
        assertThrows(IllegalArgumentException.class, () -> new MultiParentTaskEngine(List.of(one, one)));
        assertThrows(IllegalArgumentException.class, () -> new MultiParentTaskEngine(List.of(row(left, "L", "1", twice, twice))));
    }

    @Test void boundExpansionBeforeAllocation() {
        var parts = IntStream.range(0, 500).mapToObj(i -> new Component(UUID.randomUUID(), "管"+i, ONE, ONE, ZERO, ZERO))
                .toArray(Component[]::new);
        var rows = IntStream.range(0, 11).mapToObj(i -> row(UUID.randomUUID(), "L", "1", parts)).toList();
        assertEquals(10, new MultiParentTaskEngine(rows.subList(0, 10)).lines().size());
        assertThrows(IllegalArgumentException.class, () -> new MultiParentTaskEngine(rows));
        var oversized = java.util.Arrays.copyOf(parts, 501);
        oversized[500] = simple;
        assertThrows(IllegalArgumentException.class, () -> row(left, "L", "1", oversized));
        assertThrows(IllegalArgumentException.class, () -> new MultiParentTaskEngine(java.util.Collections.nCopies(101, rows.getFirst())));
    }
}

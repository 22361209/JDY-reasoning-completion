package com.bld.erp.production.weldingsopcore;

import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;

import static com.bld.erp.production.weldingsopcore.WeldingSopPolicy.*;
import static org.junit.jupiter.api.Assertions.*;

class WeldingSopPolicyTest {
    private final UUID product = UUID.randomUUID(), photo = UUID.randomUUID();
    private final Set<String> bom = Set.of("T01");
    private final FixturePhoto fixture = new FixturePhoto(photo, List.of(new Marker("T01", 0, 1)));
    private final Step step = new Step(1, "定位", "两侧对称", UUID.randomUUID(), "点焊");
    private final Surface surface = new Surface(1, .3, .7, "管口", Requirement.NO_SPATTER, "");
    private final Inspection tube = new Inspection(1, "管内无熔珠", Category.TUBE_NO_BEAD, "手电目视", 1);
    private final Inspection bead = new Inspection(2, "排查焊道", Category.WELD_BEAD_SEQUENCE, "敲击", null);

    private Content content(List<Step> steps, List<Surface> surfaces, List<Inspection> items) {
        return new Content("  H-7　", List.of(fixture), steps, UUID.randomUUID(), surfaces, items, "调整定位");
    }
    private final Content valid = content(List.of(step), List.of(surface), List.of(tube, bead));
    private Version first() { return draft(product, valid, bom).publish(null, bom).current(); }

    @Test void publishAndUpgradeOnlyThroughClone() {
        var draft = draft(product, valid, bom);
        assertEquals("H-7", draft.content().fixtureCode());
        assertThrows(UnsupportedOperationException.class, () -> draft.content().steps().clear());
        assertThrows(IllegalStateException.class, draft::cloneDraft);
        assertThrows(IllegalStateException.class, draft::toInspectionChecklist);
        var release = draft.publish(null, bom);
        assertNull(release.obsolete());
        var v1 = release.current();
        assertThrows(IllegalStateException.class, () -> v1.edit(valid, bom));
        assertThrows(IllegalStateException.class, () -> v1.publish(null, bom));
        var clone = v1.cloneDraft();
        assertEquals(Status.DRAFT, clone.status());
        assertThrows(IllegalArgumentException.class, () -> clone.publish(v1, bom));
        var changed = clone.edit(valid, bom);
        var next = changed.publish(v1, bom);
        assertEquals(Status.PUBLISHED, next.current().status());
        assertEquals(2, next.current().version());
        assertEquals(Status.OBSOLETE, next.obsolete().status());
        assertEquals(v1.content(), next.obsolete().content());
        assertThrows(IllegalStateException.class, () -> next.obsolete().edit(valid, bom));
        assertThrows(IllegalStateException.class, next.obsolete()::cloneDraft);
        assertThrows(IllegalStateException.class, next.obsolete()::toInspectionChecklist);
        assertThrows(IllegalArgumentException.class, () -> changed.publish(next.current(), bom));
        assertThrows(IllegalArgumentException.class, () -> changed.publish(null, bom));
        var other = draft(UUID.randomUUID(), valid, bom).publish(null, bom).current();
        assertThrows(IllegalArgumentException.class, () -> changed.publish(other, bom));
    }

    @Test void qualitativeProjectionPreservesOrderAndReferences() {
        assertEquals(List.of(
            new ChecklistItem("weld-1-1", 1, 1, "QUALITATIVE", 1, tube.name(), tube.category(), tube.method(), 1),
            new ChecklistItem("weld-1-2", 2, 2, "QUALITATIVE", 1, bead.name(), bead.category(), bead.method(), null)
        ), first().toInspectionChecklist());
    }

    @Test void incompleteDraftCannotBePublished() {
        var noSteps = content(List.of(), List.of(surface), List.of(tube));
        var noItems = content(List.of(step), List.of(), List.of());
        for (var data : List.of(noSteps, noItems)) {
            var draft = draft(product, data, bom);
            invalid(() -> draft.publish(null, bom));
        }
        invalid(() -> draft(product, valid, Set.of()));
        invalid(() -> draft(product, valid, bom).publish(null, Set.of()));
    }

    @Test void mandatoryTextAndQuota() {
        invalid(() -> new Content("　 ", List.of(), List.of(), null, List.of(), List.of(), ""));
        invalid(() -> new Step(1, "", "焊牢", photo, ""));
        invalid(() -> new Step(1, "焊接", " ", photo, ""));
        invalid(() -> new Surface(1, 0, 1, "面", Requirement.OTHER, " "));
        invalid(() -> new Inspection(1, "管口", Category.SURFACE_CHECK, "", null));
        invalid(() -> new Content("F", java.util.Collections.nCopies(6, fixture), List.of(step), null,
            List.of(), List.of(), ""));
    }

    @Test void invalidMarkersAndSequences() {
        for (double bad : new double[]{-.1, 1.2, Double.NaN, Double.POSITIVE_INFINITY}) {
            invalid(() -> new Marker("T01", bad, .5));
            invalid(() -> new Surface(1, .5, bad, "孔", Requirement.NO_SLAG_IN_BORE, ""));
        }
        invalid(() -> content(List.of(step, step), List.of(), List.of()));
        invalid(() -> content(List.of(new Step(2, "翻面", "焊牢", photo, "")), List.of(), List.of()));
        invalid(() -> content(List.of(), List.of(surface, surface), List.of()));
        invalid(() -> content(List.of(), List.of(new Surface(2, 0, 1, "面", Requirement.FULL_WELD, "")), List.of()));
        invalid(() -> content(List.of(), List.of(surface), List.of(tube, tube)));
        invalid(() -> content(List.of(), List.of(), List.of(bead)));
        invalid(() -> content(List.of(), List.of(), List.of(tube)));
    }

    private static void invalid(org.junit.jupiter.api.function.Executable fn) {
        assertThrows(IllegalArgumentException.class, fn);
    }
}

package com.jdy.erp;

import java.util.List;
import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.assertThat;

class ContextClassOrdererTest {
    @Test void reversePreservesBoundaries() {
        List<Class<?>> classes = List.of(SpecConsistencyTest.class, ProductPresetGovernanceTest.class,
            BomPhase2QueryDiffTest.class, ReportConsistencyTest.class, BomHardeningTest.class, ArchitectureTest.class);
        assertThat(classes.stream().sorted(ContextClassOrderer.order(false)).toList()).containsExactly(
            ArchitectureTest.class, ReportConsistencyTest.class, SpecConsistencyTest.class,
            BomHardeningTest.class, BomPhase2QueryDiffTest.class, ProductPresetGovernanceTest.class);
        assertThat(classes.stream().sorted(ContextClassOrderer.order(true)).toList()).containsExactly(
            ArchitectureTest.class, SpecConsistencyTest.class, ReportConsistencyTest.class,
            BomPhase2QueryDiffTest.class, BomHardeningTest.class, ProductPresetGovernanceTest.class);
    }
}

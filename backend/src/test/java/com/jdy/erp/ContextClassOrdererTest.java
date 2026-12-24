package com.jdy.erp;

import java.util.List;
import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.assertThat;

class ContextClassOrdererTest {
    @Test void reversePreservesBoundaries() throws ClassNotFoundException {
        var classes = new java.util.ArrayList<Class<?>>();
        for (String name : List.of(
            "AccountSetModernizationTest",
            "ArapCutTest",
            "ArchitectureTest",
            "BomHardeningTest",
            "BomPhase2QueryDiffTest",
            "BomQuantityPolicyTest",
            "ContextClassOrdererTest",
            "DbPerTenantHttpSecurityTest",
            "DbPerTenantIsolationTest",
            "ErpTestRebuildTest",
            "FixturePasswordHashTest",
            "ImportDrainRaceTest",
            "JdyErpApplicationTests",
            "OutsourcingBaselineIT",
            "OutsourcingHardeningTest",
            "ProductPresetGovernanceTest",
            "ProductionPreviewTest",
            "ReportConsistencyTest",
            "SpecConsistencyTest",
            "masterdata.application.MasterDataFieldsTest",
            "masterdata.application.PartnerPriceWriterTest",
            "masterdata.application.ProductFitmentTest",
            "system.api.SystemHealthControllerTest",
            "system.application.AccountTargetTest",
            "system.security.RegressionOwnedRuntimeContextTest",
            "system.tenant.BackupFileTest")) {
            classes.add(Class.forName("com.jdy.erp." + name, false, getClass().getClassLoader()));
        }
        assertThat(classes.stream().sorted(ContextClassOrderer.order(false)).map(Class::getSimpleName).toList())
            .containsExactly(
                "ArchitectureTest", "BomQuantityPolicyTest", "ContextClassOrdererTest", "FixturePasswordHashTest", "OutsourcingBaselineIT", "MasterDataFieldsTest", "PartnerPriceWriterTest", "ProductFitmentTest", "SystemHealthControllerTest", "AccountTargetTest", "RegressionOwnedRuntimeContextTest", "BackupFileTest",
                "DbPerTenantHttpSecurityTest",
                "ReportConsistencyTest", "SpecConsistencyTest",
                "BomHardeningTest", "BomPhase2QueryDiffTest", "ProductPresetGovernanceTest",
                "OutsourcingHardeningTest",
                "AccountSetModernizationTest", "ArapCutTest", "DbPerTenantIsolationTest", "ErpTestRebuildTest", "ImportDrainRaceTest", "JdyErpApplicationTests", "ProductionPreviewTest");
        assertThat(classes.stream().sorted(ContextClassOrderer.order(true)).map(Class::getSimpleName).toList())
            .containsExactly(
                "BackupFileTest", "RegressionOwnedRuntimeContextTest", "AccountTargetTest", "SystemHealthControllerTest", "ProductFitmentTest", "PartnerPriceWriterTest", "MasterDataFieldsTest", "OutsourcingBaselineIT", "FixturePasswordHashTest", "ContextClassOrdererTest", "BomQuantityPolicyTest", "ArchitectureTest",
                "DbPerTenantHttpSecurityTest",
                "SpecConsistencyTest", "ReportConsistencyTest",
                "ProductPresetGovernanceTest", "BomPhase2QueryDiffTest", "BomHardeningTest",
                "OutsourcingHardeningTest",
                "ProductionPreviewTest", "JdyErpApplicationTests", "ImportDrainRaceTest", "ErpTestRebuildTest", "DbPerTenantIsolationTest", "ArapCutTest", "AccountSetModernizationTest");
    }
}

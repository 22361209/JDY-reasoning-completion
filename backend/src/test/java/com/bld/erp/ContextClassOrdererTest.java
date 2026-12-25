package com.bld.erp;

import java.util.List;
import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.assertThat;

class ContextClassOrdererTest {
    @Test void reversePreservesBoundaries() throws ClassNotFoundException {
        var classes = new java.util.ArrayList<Class<?>>();
        for (String name : List.of(
            "TradeHttpTest",
            "ImportHttpTest",
            "ProductionHttpTest",
            "PurchaseHttpTest",
            "VendorPoolTest",
            "OutsourcingSettlementTest",
            "OutsourcingConsumptionTest",
            "AccountSetModernizationTest",
            "ArapCutTest",
            "ArchitectureTest",
            "BomHardeningTest",
            "BomPurchaseFlowTest",
            "BomConcurrencyTest",
            "BomWorkbookTest",
            "BomUpgradeTest",
            "WeldLossTest",
            "ProductionPostingTest",
            "TransferLifecycleTest",
            "BomPhase2QueryDiffTest",
            "BomQuantityPolicyTest",
            "ContextClassOrdererTest",
            "DbPerTenantHttpSecurityTest",
            "DbPerTenantIsolationTest",
            "ErpTestRebuildTest",
            "FixturePasswordHashTest",
            "ImportDrainRaceTest",
            "BldErpApplicationTests",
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
            classes.add(Class.forName("com.bld.erp." + name, false, getClass().getClassLoader()));
        }
        assertThat(classes.stream().sorted(ContextClassOrderer.order(false)).map(Class::getSimpleName).toList())
            .containsExactly(
                "ArchitectureTest", "BomQuantityPolicyTest", "ContextClassOrdererTest", "FixturePasswordHashTest", "OutsourcingBaselineIT", "MasterDataFieldsTest", "PartnerPriceWriterTest", "ProductFitmentTest", "SystemHealthControllerTest", "AccountTargetTest", "RegressionOwnedRuntimeContextTest", "BackupFileTest",
                "DbPerTenantHttpSecurityTest", "ImportHttpTest", "ProductionHttpTest", "PurchaseHttpTest", "TradeHttpTest",
                "ReportConsistencyTest", "SpecConsistencyTest",
                "BomConcurrencyTest", "BomHardeningTest", "BomPhase2QueryDiffTest", "BomPurchaseFlowTest", "BomUpgradeTest", "BomWorkbookTest", "OutsourcingConsumptionTest", "OutsourcingSettlementTest", "ProductPresetGovernanceTest", "VendorPoolTest",
                "OutsourcingHardeningTest",
                "ErpTestRebuildTest", "ProductionPostingTest", "TransferLifecycleTest", "WeldLossTest",
                "AccountSetModernizationTest", "ArapCutTest", "BldErpApplicationTests", "DbPerTenantIsolationTest", "ImportDrainRaceTest", "ProductionPreviewTest");
        assertThat(classes.stream().sorted(ContextClassOrderer.order(true)).map(Class::getSimpleName).toList())
            .containsExactly(
                "BackupFileTest", "RegressionOwnedRuntimeContextTest", "AccountTargetTest", "SystemHealthControllerTest", "ProductFitmentTest", "PartnerPriceWriterTest", "MasterDataFieldsTest", "OutsourcingBaselineIT", "FixturePasswordHashTest", "ContextClassOrdererTest", "BomQuantityPolicyTest", "ArchitectureTest",
                "TradeHttpTest", "PurchaseHttpTest", "ProductionHttpTest", "ImportHttpTest", "DbPerTenantHttpSecurityTest",
                "SpecConsistencyTest", "ReportConsistencyTest",
                "VendorPoolTest", "ProductPresetGovernanceTest", "OutsourcingSettlementTest", "OutsourcingConsumptionTest", "BomWorkbookTest", "BomUpgradeTest", "BomPurchaseFlowTest", "BomPhase2QueryDiffTest", "BomHardeningTest", "BomConcurrencyTest",
                "OutsourcingHardeningTest",
                "WeldLossTest", "TransferLifecycleTest", "ProductionPostingTest", "ErpTestRebuildTest",
                "ProductionPreviewTest", "ImportDrainRaceTest", "DbPerTenantIsolationTest", "BldErpApplicationTests", "ArapCutTest", "AccountSetModernizationTest");
    }
}

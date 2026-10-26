import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { assertPreparationManifestCompatibility } from "../helpers/regression-full-preparation.mjs";

const digest = "d1b5c8d4886bef6a6d9a91d3bc9ad9e51913e09bd6541a4cdeb86a86e43f3395";
const current = JSON.parse(readFileSync(new URL("../../config/regression-manifest.json", import.meta.url), "utf8"));
const bytes = value => Buffer.from(JSON.stringify(value, null, 2) + "\n");

// Exact A226 fixture: do not derive historical layers from the evolving current selection.
const a226Layers = {
  "fast": {
    "database": false,
    "timeoutMs": 300000,
    "tests": [
      "PostingPipelineTest",
      "TaxAmountCalculatorTest",
      "BillLifecyclePermissionIntegrationTest"
    ],
    "reuses": [
      "scripts/a85-finance-posting-regression.mjs",
      "scripts/a94-tax-amount-regression.mjs",
      "scripts/a105-bill-lifecycle-regression.mjs"
    ],
    "coverage": "现有过账分派/金额规则/单据权限正负例；无 DB，不代表真实过账、UI 或完整 smoke"
  },
  "db:pilot": {
    "database": true,
    "timeoutMs": 300000,
    "tests": [
      "InventoryFormalPostingTraceIntegrationTest#formalInventoryDocumentsPersistExactSourceFieldsAndReversalLinks"
    ],
    "reuses": [
      "scripts/a147-inventory-source-trace-regression.mjs"
    ],
    "coverage": "原五类库存审核/反审核及双写/来源追溯短链；会话为原测试 mock，不代表真实 HTTP 登录"
  },
  "db:core": {
    "database": true,
    "timeoutMs": 600000,
    "tests": [
      "TenantInventoryIsolationTest#inventoryOpeningBalanceTransactionsAndListRowsAreTenantScoped",
      "TenantPurchaseChainIsolationTest#purchaseRequisitionOrderInReturnAndSummaryAreTenantScoped",
      "TenantSalesChainIsolationTest#salesDocumentsSourceSelectionListsAndInventoryReadsAreTenantScoped",
      "TenantProductionChainIsolationTest#productionPlanTaskIssueCompletionAndKitAnalysisAreTenantScoped"
    ],
    "reuses": [
      "scripts/a119-full-isolation-regression.mjs"
    ],
    "coverage": "原四模块 tenant 主链/同码隔离/库存财务事实；应用服务真实 DB，保留旧 UI、安全、迁移/备份专项入口，不等同全部 area/release/full"
  }
};
const a226Exemption = {
  "script": "scripts/run-layered-regression.mjs",
  "reason": "A226 分层执行入口，由 layers 注册已有 JUnit 断言；不是可被旧 full 递归调用的业务回归脚本。"
};
const a227DatabaseLayer = {
  "database": true,
  "timeoutMs": 300000,
  "tests": [
    "InventoryFormalPostingTraceIntegrationTest#a86OtherStockInSaveAuditReversePreservesExactStockAndSourceFacts"
  ],
  "reuses": [
    "scripts/a86-other-stock-in-regression.mjs"
  ],
  "coverage": "A86真实服务保存/首次入库/审核反审核的精确库存与来源流水；mock会话，不代表真实登录、HTTP/UI、原身份恢复或完整A86通过"
};

test("current, frozen A227 db:a86, A226 and historical manifests remain compatible", () => {
  assertPreparationManifestCompatibility(bytes(current), digest);
  const historical = structuredClone(current);
  delete historical.layers;
  historical.exemptions.pop();
  assertPreparationManifestCompatibility(bytes(historical), digest);
  const a226 = { ...historical, exemptions: [...historical.exemptions, a226Exemption], layers: a226Layers };
  assertPreparationManifestCompatibility(bytes(a226), digest);
  const a227 = structuredClone(a226);
  a227.layers["db:a86"] = a227DatabaseLayer;
  assertPreparationManifestCompatibility(bytes(a227), digest);
});

test("new layer admission cannot authorize unrelated membership, timeout or execution changes", () => {
  for (const change of [
    value => value.full.pop(),
    value => value.smoke.pop(),
    value => value.layers["db:a86"].tests.push("UnreviewedTest"),
    value => value.layers["db:a86"].database = false,
    value => value.layers["db:a86"].timeoutMs++,
    value => value.layers["db:a86"].reuses.pop(),
    value => value.layers.fast.timeoutMs++,
    value => value.layers["db:transactional"].tests.push("UnreviewedTest"),
    value => value.layers["db:transactional"].database = false,
    value => value.layers["db:transactional"].timeoutMs++,
    value => value.layers["db:unreviewed"] = value.layers["db:a86"],
    value => value.exemptions.push(value.exemptions.at(-1)),
    value => value.fullExecutionAllowed = true,
  ]) {
    const modified = structuredClone(current);
    change(modified);
    assert.throws(() => assertPreparationManifestCompatibility(bytes(modified), digest), /PREPARATION_MANIFEST_DIGEST_CHANGED/);
  }
  assert.throws(() => assertPreparationManifestCompatibility(bytes(current), "0".repeat(64)), /PREPARATION_MANIFEST_DIGEST_CHANGED/);
  const duplicate = bytes(current).toString().replace("{", '{"version":1,');
  assert.throws(() => assertPreparationManifestCompatibility(Buffer.from(duplicate), digest), /PREPARATION_MANIFEST_DIGEST_CHANGED/);
});

#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

# Keep Java local to this project instead of relying on the user's shell profile.
source "$ROOT_DIR/scripts/java-env.sh"
ensure_project_java

cd "$ROOT_DIR/backend"
printf '[backend-test] JAVA_HOME=%s\n' "$JAVA_HOME"

if [[ "$#" -eq 0 ]]; then
  # Restrict discovery so an existing target/ cannot re-run retired classes.
  : "${JDY_DB_URL:?Set JDY_DB_URL to an isolated PostgreSQL test instance}"
  [[ "$JDY_DB_URL" == jdbc:postgresql://127.0.0.1:55441/erp_platform && -n "${DBPT_A:-}" ]] || exit 2
  set -- -Dtest=PartnerPriceWriterTest,ProductFitmentTest,ArchitectureTest,BackupFileTest,DbPerTenantHttpSecurityTest,DbPerTenantIsolationTest,OutsourcingBaselineIT,JdyErpApplicationTests,SystemHealthControllerTest,RegressionOwnedRuntimeContextTest,ArapCutTest,ErpTestRebuildTest,AccountSetModernizationTest,AccountTargetTest,ReportConsistencyTest,SpecConsistencyTest,OutsourcingHardeningTest,BomHardeningTest,BomQuantityPolicyTest,ProductionPreviewTest,BomPhase2QueryDiffTest,ProductPresetGovernanceTest test
fi

# A226 resolves the exact cached distribution before resource setup. Executing
# that binary directly makes wrapper bootstrap/download impossible in this mode.
if [[ -n "${JDY_CACHED_MAVEN:-}" ]]; then
  [[ "$JDY_CACHED_MAVEN" = /* && -x "$JDY_CACHED_MAVEN" ]] || exit 1
  exec "$JDY_CACHED_MAVEN" "$@"
fi

exec ./mvnw "$@"

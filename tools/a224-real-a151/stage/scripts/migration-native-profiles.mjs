// Explicit profiles for the five already-selected migration continuations.
// This is not a caller-supplied phase/SQL/resource framework.
const check=(v,c)=>{if(!v)throw Object.assign(new Error(c),{code:c});};
export function migrationNativeProfile(plan) {
 const {task,runId}=plan;
 check(/^[a-f0-9]{12}$/.test(runId),'MIGRATION_RUN_ID_REQUIRED');
 const profiles={
  A141:{mode:'restore_only',databases:[`jdy_a141_mig_${runId}`],phases:['upgrade-current','restore'],historicalTargets:[101,104],users:3},
  A142:{mode:'current_tenant_only',databases:[`jdy_a142_current_${runId}`],phases:['current-tenant'],historicalTargets:[],users:3},
  A143:{mode:'current_tenant_only',databases:[`jdy_a143_current_${runId}`],phases:['current-tenant'],historicalTargets:[],users:3},
  A147:{mode:'restore_only',databases:[`jdy_a147_mig_${runId}`],phases:['upgrade-current','restore'],historicalTargets:[],users:3},
  A151:{mode:'restore_only',databases:[`jdy_a151_mig_${runId}`],phases:['upgrade-current','restore'],historicalTargets:[107],users:3}
 };
 const p=profiles[task]; check(p&&plan.mode===p.mode,'MIGRATION_EXACT_PROFILE_REQUIRED');
 check(JSON.stringify(plan.databases)===JSON.stringify(p.databases),'MIGRATION_EXACT_DATABASES_REQUIRED');
 check(plan.admission?.source===task&&plan.admission?.approved===true&&plan.admission?.futureApprovalId,'MIGRATION_EXACT_ADMISSION_REQUIRED');
 check(plan.admission.userCount===p.users&&plan.admission.approvedUserLimit===p.users&&plan.admission.backendCount===p.phases.length,'MIGRATION_EXACT_BUDGET_REQUIRED');
 check(plan.pg.database==='postgres'&&plan.pg.user==='jdy'&&plan.pg.hostPort===54280&&plan.backend.port===18280,'MIGRATION_FIXED_SUBSTRATE_REQUIRED');
 check(JSON.stringify(Object.keys(plan.backend.phaseConfigs).sort())===JSON.stringify([...p.phases].sort()),'MIGRATION_EXACT_PHASE_CONFIGS_REQUIRED');
 return Object.freeze({...p,databases:Object.freeze(p.databases),phases:Object.freeze(p.phases),historicalTargets:Object.freeze(p.historicalTargets)});
}
export const migrationTasks=Object.freeze(['A141','A142','A143','A147','A151']);

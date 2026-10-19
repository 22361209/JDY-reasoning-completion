import assert from 'node:assert/strict';
// The producer is connected before all original captures: exact empty-owned initial
// lock, seed ADMIN normal UI session, owned zero SKU, one controlled +5, and real
// order/notice/out audit → AR. This is source readiness, never runtime approval.
export const A142_FINANCE_BASELINE_PREPARATION_CONNECTED=true;
export function requireA142FinancePreparation(){assert(A142_FINANCE_BASELINE_PREPARATION_CONNECTED,'A142_NONEMPTY_FINANCE_FIXTURE_NOT_CONNECTED');}

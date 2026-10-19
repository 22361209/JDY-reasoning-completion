const check = (value, code) => { if (!value) throw Object.assign(new Error(code), { code }); };
const lit = value => {
  const text = String(value);
  check(!['$a142_finance_cas$', '$a142_finance_restored$', '$a142_void_complete$'].some(tag => text.includes(tag)), 'A142_RESERVED_SQL_DELIMITER_REFUSED');
  return `'${text.replaceAll("'", "''")}'`;
};
const ident = value => { check(/^[a-z][a-z0-9_]{0,62}$/.test(value), 'A142_SQL_IDENTIFIER_INVALID'); return `"${value}"`; };
const array = values => { check(Array.isArray(values) && values.every(v => typeof v === 'string' && v), 'A142_FINANCE_GRAPH_INVALID'); return `ARRAY[${values.map(lit).join(',')}]::text[]`; };
const raw = text => { check(typeof text === 'string' && text.startsWith('{'), 'A142_RAW_FINANCE_BASELINE_REQUIRED'); return `${lit(text)}::jsonb`; };
export const A142_FINANCIAL_TABLES = Object.freeze(['ar_receivable', 'ar_receipt', 'ar_receipt_fund_line', 'ar_receipt_allocation', 'sales_return_finance_allocation']);
const rows = (schema, table, where = 'TRUE') => `(SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.id),'[]'::jsonb) FROM ${ident(schema)}.${ident(table)} r WHERE ${where})`;

export function financialSnapshotExpression(schema) {
  return `jsonb_build_object(${A142_FINANCIAL_TABLES.flatMap(table => [lit(table), rows(schema, table)]).join(',')})`;
}
export function captureA142Finance(dbScalar, schema) {
  const text = dbScalar(`SELECT (${financialSnapshotExpression(schema)})::text`);
  raw(text); return text; // Never parse/reserialize PostgreSQL numeric/bigint values.
}
export function buildA142FinancialGuards({ schema, baseline, current, sourceBillNos, receiptBillNos, returnBillNos }) {
  const t = table => `${ident(schema)}.${ident(table)}`;
  const source = array(sourceBillNos), receipts = array(receiptBillNos), returns = array(returnBillNos);
  const ownedReceipts = `SELECT id FROM ${t('ar_receipt')} WHERE bill_no=ANY(${receipts})`;
  const ownedAr = `SELECT id FROM ${t('ar_receivable')} WHERE source_bill_no=ANY(${source})`;
  const ownedReturns = `SELECT id FROM ${t('sales_return')} WHERE bill_no=ANY(${returns})`;
  const ownership = {
    ar_receivable: `r.source_bill_no=ANY(${source})`,
    ar_receipt: `r.bill_no=ANY(${receipts})`,
    ar_receipt_fund_line: `r.receipt_id IN (${ownedReceipts})`,
    ar_receipt_allocation: `r.receipt_id IN (${ownedReceipts}) AND r.receivable_id IN (${ownedAr})`,
    sales_return_finance_allocation: `r.sales_return_id IN (${ownedReturns}) AND r.receivable_id IN (${ownedAr})`
  };
  const before = `LOCK TABLE ${A142_FINANCIAL_TABLES.map(t).join(',')} IN SHARE ROW EXCLUSIVE MODE;
    DO $a142_finance_cas$ DECLARE baseline jsonb := ${raw(baseline)}; BEGIN
      IF (${financialSnapshotExpression(schema)}) IS DISTINCT FROM ${raw(current)} THEN
        RAISE EXCEPTION 'A142_FINANCE_COMPLETE_ROW_CAS_CHANGED'; END IF;
      ${A142_FINANCIAL_TABLES.map(table => `
        IF EXISTS (SELECT 1 FROM jsonb_array_elements(baseline->${lit(table)}) original
          LEFT JOIN ${t(table)} r ON r.id::text=original->>'id'
          WHERE to_jsonb(r) IS DISTINCT FROM original) THEN
          RAISE EXCEPTION 'A142_ORIGINAL_FINANCE_ROW_CHANGED'; END IF;
        IF EXISTS (SELECT 1 FROM ${t(table)} r
          WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(baseline->${lit(table)}) original WHERE original->>'id'=r.id::text)
          AND (${ownership[table]}) IS NOT TRUE) THEN RAISE EXCEPTION 'A142_UNOWNED_FINANCE_ROW'; END IF;`).join('\n')}
    END $a142_finance_cas$;`;
  const after = `DO $a142_finance_restored$ BEGIN
    IF (${financialSnapshotExpression(schema)}) IS DISTINCT FROM ${raw(baseline)} THEN
      RAISE EXCEPTION 'A142_COMPLETE_FINANCE_BASELINE_NOT_RESTORED'; END IF;
    END $a142_finance_restored$;`;
  return { before, after };
}

export function voidSnapshotExpression(schema, billNo) {
  const t = table => `${ident(schema)}.${ident(table)}`;
  return `jsonb_build_object('header',(SELECT to_jsonb(header_row) FROM ${t('sales_return')} header_row WHERE header_row.bill_no=${lit(billNo)}),
    'lines',${rows(schema, 'sales_return_line', `r.bill_id IN (SELECT id FROM ${t('sales_return')} WHERE bill_no=${lit(billNo)})`)},
    'finance',${financialSnapshotExpression(schema)}, 'balances',${rows(schema, 'inv_stock_balance')},
    'transactions',${rows(schema, 'inv_stock_txn')},
    'logs',${rows(schema, 'sys_operation_log', `r.action_code='VOID' AND r.target_type='sales_return' AND r.target_no=${lit(billNo)} AND r.success=TRUE`)})`;
}
export function captureA142Void(dbScalar, schema, billNo) { const text = dbScalar(`SELECT (${voidSnapshotExpression(schema, billNo)})::text`); raw(text); return text; }
export function buildA142VoidAssertions({ schema, billNo, before, username, userId, accountSetId }) {
  for (const id of [userId, accountSetId]) check(/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id), 'A142_VOID_IDENTITY_REQUIRED');
  return `DO $a142_void_complete$ DECLARE b jsonb := ${raw(before)}; a jsonb; h jsonb; old_h jsonb; log jsonb; expected_before jsonb; expected_after jsonb;
    fields text[] := ARRAY['status','voided_at','void_reason','void_verified_username','void_verified_at','updated_at','version'];
    BEGIN a := ${voidSnapshotExpression(schema, billNo)}; h := a->'header'; old_h := b->'header';
      IF h IS NULL OR old_h IS NULL OR old_h->>'status'<>'DRAFT' OR h->>'status'<>'VOID'
        OR (h->>'version')::bigint<>(old_h->>'version')::bigint+1
        OR (h-fields) IS DISTINCT FROM (old_h-fields)
        OR h->>'void_verified_username' IS DISTINCT FROM ${lit(username)}
        OR NULLIF(BTRIM(h->>'void_reason'),'') IS NULL OR h->>'voided_at' IS NULL
        OR h->>'voided_at' IS DISTINCT FROM h->>'void_verified_at'
        OR h->>'voided_at' IS DISTINCT FROM h->>'updated_at'
      THEN RAISE EXCEPTION 'A142_VOID_COMPLETE_HEADER_INVALID'; END IF;
      IF (a-ARRAY['header','logs']) IS DISTINCT FROM (b-ARRAY['header','logs'])
      THEN RAISE EXCEPTION 'A142_VOID_BUSINESS_SIDE_EFFECT'; END IF;
      IF jsonb_array_length(b->'logs')<>0 OR jsonb_array_length(a->'logs')<>1
      THEN RAISE EXCEPTION 'A142_VOID_EXACT_SUCCESS_LOG_REQUIRED'; END IF;
      log := (a->'logs')->0;
      expected_before := jsonb_build_object('status','DRAFT','currency',old_h->'currency','amount',old_h->'total_amount','version',old_h->'version',
        'sourceCount',jsonb_array_length(b->'lines'),'quantity',(SELECT COALESCE(sum((line->>'qty')::numeric),0) FROM jsonb_array_elements(b->'lines') line),'settledAmount',0,'outstandingAmount',0);
      expected_after := expected_before || jsonb_build_object('status','VOID','version',h->'version');
      IF log->>'module_code' IS DISTINCT FROM 'SALES' OR log->>'actor_type' IS DISTINCT FROM 'USER'
        OR log->>'actor_username' IS DISTINCT FROM ${lit(username)} OR log->>'operated_by' IS DISTINCT FROM ${lit(userId)}
        OR log->>'account_set_id' IS DISTINCT FROM ${lit(accountSetId)} OR log->>'account_set_code' IS DISTINCT FROM 'BLD-TEST'
        OR log->>'target_id' IS DISTINCT FROM h->>'id'
        OR log->'before_state'->>'status' IS DISTINCT FROM 'DRAFT' OR log->'after_state'->>'status' IS DISTINCT FROM 'VOID'
        OR (log->'before_state') IS DISTINCT FROM expected_before OR (log->'after_state') IS DISTINCT FROM expected_after
      THEN RAISE EXCEPTION 'A142_VOID_LOG_IDENTITY_OR_STATE_INVALID'; END IF;
    END $a142_void_complete$;`;
}

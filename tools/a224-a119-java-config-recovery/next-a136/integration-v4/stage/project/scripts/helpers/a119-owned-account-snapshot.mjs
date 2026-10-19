// A119's owned empty-tenant contract. Changing the managed table set requires
// an explicit fixture update; a same-sized set containing unknown tables fails.
export const a119OwnedTables = Object.freeze([
  "ap_payable", "ap_payment", "ap_payment_allocation", "ap_payment_fund_line",
  "ar_receipt", "ar_receipt_allocation", "ar_receipt_fund_line", "ar_receivable",
  "cash_transfer", "cash_transfer_fact", "delivery_notice", "delivery_notice_line",
  "doc_edit_lock", "document_number_sequence", "inv_safety_stock_setting",
  "inv_stock_balance", "inv_stock_opening", "inv_stock_txn", "md_customer",
  "md_employee", "md_financial_account", "md_import_batch", "md_product",
  "md_product_category", "md_product_name", "md_product_partner_code",
  "md_production_department", "md_supplier", "md_unit", "md_warehouse",
  "other_stock_in", "other_stock_in_line", "other_stock_out", "other_stock_out_line",
  "outsourcing_material_issue", "outsourcing_material_issue_line",
  "outsourcing_receipt", "outsourcing_receipt_line", "outsourcing_return",
  "outsourcing_return_line", "outsourcing_scrap", "outsourcing_scrap_line",
  "outsourcing_surface_process", "outsourcing_work_order",
  "outsourcing_work_order_component", "outsourcing_work_order_line", "prod_bom",
  "prod_bom_line", "production_completion", "production_completion_line",
  "production_material_issue", "production_material_issue_line",
  "production_material_return", "production_material_return_line",
  "production_material_scrap", "production_material_scrap_line", "production_plan",
  "production_plan_line", "production_task", "production_task_material_snapshot",
  "purchase_in", "purchase_in_line", "purchase_order", "purchase_order_line",
  "purchase_plan", "purchase_plan_line", "purchase_requisition",
  "purchase_requisition_line", "purchase_return", "purchase_return_line",
  "sales_order", "sales_order_line", "sales_out", "sales_out_line", "sales_quote",
  "sales_quote_line", "sales_return", "sales_return_finance_allocation",
  "sales_return_line", "stock_count", "stock_count_gain", "stock_count_gain_line",
  "stock_count_line", "stock_count_loss", "stock_count_loss_line", "stock_transfer",
  "stock_transfer_line", "sys_list_filter_preset", "sys_notification_outbox",
  "sys_operation_log", "sys_outbox_event", "sys_print_template"
]);

export const a119DefaultCodes = Object.freeze({
  md_product_category: Object.freeze(["FINISHED", "PACK", "RAW", "SEMI"]),
  md_unit: Object.freeze(["KGS", "PCS", "个", "条", "箱"]),
  md_warehouse: Object.freeze(["CK-001", "CK-002", "CK-003", "CK-004", "CK-005", "CK-006", "CK-007", "CK-008"]),
  md_production_department: Object.freeze(["AZ", "BZ", "CY", "HJ", "JG"])
});

const dataTables = a119OwnedTables.filter(table => table !== "sys_operation_log");
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function assert(value, message) {
  if (!value) throw new Error(`A119 ${message}`);
}

function object(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    && Object.getPrototypeOf(value) === Object.prototype;
}

function keysEqual(value, keys) {
  return object(value) && JSON.stringify(Object.keys(value).sort()) === JSON.stringify([...keys].sort());
}

function same(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function literal(value) {
  return "'" + String(value).replaceAll("'", "''") + "'";
}

function identifier(value) {
  assert(typeof value === "string" && /^[a-z][a-z0-9_]{0,62}$/.test(value), "invalid snapshot SQL identifier");
  return '"' + value + '"';
}

function assertTables(tables) {
  assert(Array.isArray(tables) && same(tables, a119OwnedTables), "unexpected owned schema table set");
}

function assertMetadata(value) {
  assert(keysEqual(value, ["namespaceOid", "tables"]), "invalid snapshot metadata shape");
  assert(typeof value.namespaceOid === "string" && /^[1-9][0-9]*$/.test(value.namespaceOid), "invalid snapshot namespace OID");
  assertTables(value.tables);
}

function assertState(state, accountId) {
  assert(keysEqual(state, ["namespaceOid", "tables", "data", "grants"]), "invalid owned snapshot shape");
  assertMetadata({ namespaceOid: state.namespaceOid, tables: state.tables });
  assert(keysEqual(state.data, dataTables), "incomplete owned table summaries");
  for (const table of dataTables) {
    const summary = state.data[table];
    assert(keysEqual(summary, ["count", "sha256"])
      && Number.isSafeInteger(summary.count) && summary.count >= 0
      && typeof summary.sha256 === "string" && /^[0-9a-f]{64}$/.test(summary.sha256),
    `invalid table summary: ${table}`);
    assert(summary.count === (a119DefaultCodes[table]?.length || 0), `unexpected business rows in ${table}`);
  }
  assert(Array.isArray(state.grants), "invalid account grants shape");
  const grantIds = [];
  for (const grant of state.grants) {
    assert(object(grant) && [grant.id, grant.user_id, grant.account_set_id]
      .every(value => typeof value === "string" && uuidPattern.test(value)), "invalid account grant identity");
    assert(!accountId || grant.account_set_id === accountId, "grant belongs to another account");
    assert(typeof grant.enabled === "boolean" && typeof grant.is_default === "boolean"
      && Number.isSafeInteger(grant.version) && grant.version >= 0
      && typeof grant.role_code === "string" && grant.role_code.length > 0
      && typeof grant.created_at === "string" && grant.created_at.length > 0
      && typeof grant.updated_at === "string" && grant.updated_at.length > 0
      && (grant.employee_code === null || typeof grant.employee_code === "string"),
    "invalid account grant row");
    grantIds.push(grant.id);
  }
  assert(new Set(grantIds).size === grantIds.length && same(grantIds, [...grantIds].sort()), "duplicate or unordered account grants");
}

function metadataSql(schema) {
  return `'namespaceOid', (SELECT oid::text FROM pg_namespace WHERE nspname=${literal(schema)}),
    'tables', (SELECT jsonb_agg(tablename ORDER BY tablename) FROM pg_tables WHERE schemaname=${literal(schema)})`;
}

function summarySql(schema, table) {
  return `SELECT jsonb_build_object('count',count(*),'sha256',encode(public.digest(COALESCE(string_agg(to_jsonb(r)::text,E'\\n' ORDER BY to_jsonb(r)::text),''),'sha256'),'hex')) FROM ${identifier(schema)}.${identifier(table)} r`;
}

// queryJson is supplied by the guarded caller; this module cannot start a
// process or access a database itself. No result is cached between captures.
export function captureA119OwnedAccountState({ account, owner, queryJson }) {
  assert(object(account) && typeof account.id === "string" && uuidPattern.test(account.id)
    && typeof account.schema_name === "string"
    && /^tenant_a119_[0-9a-f]{16}_(?:normal|fault)$/.test(account.schema_name), "invalid owned snapshot account");
  assert(object(owner) && typeof owner.userId === "string" && uuidPattern.test(owner.userId)
    && typeof owner.username === "string" && /^r_[a-z0-9_]{1,58}_[0-9a-f]{12,32}$/.test(owner.username),
  "invalid owned snapshot actor");
  assert(typeof queryJson === "function", "snapshot query callback is required");
  const schema = account.schema_name;
  const metadata = queryJson(`SELECT jsonb_build_object(${metadataSql(schema)})`);
  assertMetadata(metadata);

  const summaries = dataTables.map(table =>
    `SELECT ${literal(table)}::text AS table_name, (${summarySql(schema, table)}) AS summary`
  ).join("\nUNION ALL\n");
  const defaultCodes = Object.keys(a119DefaultCodes).map(table =>
    `${literal(table)}, (SELECT jsonb_agg(code ORDER BY code) FROM ${identifier(schema)}.${identifier(table)})`
  ).join(",\n");
  // Every value in this SELECT shares one PostgreSQL statement snapshot. The
  // repeated metadata detects replacement between discovery and aggregation.
  const aggregate = queryJson(`SELECT jsonb_build_object(
    ${metadataSql(schema)},
    'data', (SELECT jsonb_object_agg(table_name, summary ORDER BY table_name) FROM (${summaries}) AS summaries),
    'defaultCodes', jsonb_build_object(${defaultCodes}),
    'foreignOperationLogCount', (SELECT count(*) FROM ${identifier(schema)}.sys_operation_log
      WHERE actor_username IS DISTINCT FROM ${literal(owner.username)} OR operated_by IS DISTINCT FROM ${literal(owner.userId)}::uuid),
    'grants', (SELECT COALESCE(jsonb_agg(to_jsonb(g) ORDER BY id),'[]'::jsonb)
      FROM public.sys_user_account_set g WHERE account_set_id=${literal(account.id)}::uuid)
  )`);
  assert(keysEqual(aggregate, ["namespaceOid", "tables", "data", "defaultCodes", "foreignOperationLogCount", "grants"]),
    "invalid aggregate snapshot shape");
  assertMetadata({ namespaceOid: aggregate.namespaceOid, tables: aggregate.tables });
  assert(aggregate.namespaceOid === metadata.namespaceOid && same(aggregate.tables, metadata.tables),
    "schema/table identity changed during snapshot");
  assert(aggregate.foreignOperationLogCount === 0, "foreign operation log in owned schema");
  assert(keysEqual(aggregate.defaultCodes, Object.keys(a119DefaultCodes)), "incomplete default code sets");
  for (const [table, expected] of Object.entries(a119DefaultCodes)) {
    const codes = aggregate.defaultCodes[table];
    assert(Array.isArray(codes) && codes.every(code => typeof code === "string")
      && same([...codes].sort(), [...expected].sort()), `unknown default rows in ${table}`);
  }
  const state = {
    namespaceOid: aggregate.namespaceOid,
    tables: aggregate.tables,
    data: Object.fromEntries(dataTables.map(table => [table, aggregate.data?.[table]])),
    grants: aggregate.grants
  };
  // Check the raw key set before projecting into the legacy state shape.
  assert(keysEqual(aggregate.data, dataTables), "incomplete owned table summaries");
  assertState(state, account.id);
  return JSON.parse(JSON.stringify(state));
}

export function assertA119OwnedAccountStateUnchanged(expected, observed) {
  assertState(expected);
  assertState(observed);
  assert(same(expected, observed), "schema/data/grants changed during UI");
}

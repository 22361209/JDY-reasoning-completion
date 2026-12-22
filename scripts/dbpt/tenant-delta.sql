-- Test oracle only. Dropping these columns also removes their scoped indexes and FKs.
ALTER TABLE document_number_sequence DROP account_set_id, ADD UNIQUE(document_type);
ALTER TABLE inv_stock_balance DROP account_set_id, ADD UNIQUE(product_id,warehouse_id);
ALTER TABLE inv_stock_opening DROP account_set_id, ADD UNIQUE(product_id,warehouse_id),
    DROP CONSTRAINT inv_stock_opening_updated_by_fkey, ADD updated_by_name varchar(120);
ALTER TABLE inv_stock_txn DROP account_set_id;
CREATE INDEX idx_inv_stock_txn_account_product_warehouse_time ON inv_stock_txn(product_id, warehouse_id, occurred_at DESC);
CREATE INDEX idx_inv_stock_txn_scope_business_time ON inv_stock_txn(source_bill_date DESC, occurred_at DESC, id DESC);
CREATE INDEX idx_inv_stock_txn_exact_source ON inv_stock_txn(source_bill_type, source_bill_id, source_bill_line_id);
CREATE INDEX idx_inv_stock_txn_reversal ON inv_stock_txn(reversal_of_txn_id) WHERE reversal_of_txn_id IS NOT NULL;
CREATE INDEX idx_inv_stock_txn_exact_posting_fact ON inv_stock_txn(source_bill_type, source_bill_id, source_bill_line_id, posting_action, txn_type)
    WHERE trace_quality = 'EXACT';

ALTER TABLE sys_list_filter_preset DROP CONSTRAINT sys_list_filter_preset_created_by_fkey, ADD created_by_name varchar(120);
ALTER TABLE doc_edit_lock DROP CONSTRAINT doc_edit_lock_holder_user_id_fkey;
ALTER TABLE sales_quote DROP CONSTRAINT sales_quote_created_by_fkey, ADD created_by_name varchar(120);
ALTER TABLE sales_order DROP CONSTRAINT sales_order_created_by_fkey, ADD created_by_name varchar(120);
ALTER TABLE sales_out DROP CONSTRAINT sales_out_created_by_fkey, ADD created_by_name varchar(120);
ALTER TABLE delivery_notice DROP CONSTRAINT delivery_notice_created_by_fkey, ADD created_by_name varchar(120);
ALTER TABLE prod_bom ADD updated_by_name varchar(120);

CREATE TABLE tenant_runtime_state (
    singleton_key boolean PRIMARY KEY DEFAULT true CHECK(singleton_key),
    database_id uuid NOT NULL UNIQUE,
    account_set_id uuid NOT NULL UNIQUE,
    account_set_code varchar(80) NOT NULL,
    initialized boolean NOT NULL DEFAULT false,
    initialized_at timestamptz,
    inventory_opening_locked boolean NOT NULL DEFAULT false,
    inventory_opening_locked_at timestamptz,
    inventory_opening_lock_reason varchar(32),
    first_formal_stock_at timestamptz,
    updated_at timestamptz NOT NULL DEFAULT now(),
    version bigint NOT NULL DEFAULT 0,
    CHECK ((NOT inventory_opening_locked AND inventory_opening_locked_at IS NULL AND inventory_opening_lock_reason IS NULL)
        OR (inventory_opening_locked AND inventory_opening_locked_at IS NOT NULL AND inventory_opening_lock_reason IS NOT NULL
        AND inventory_opening_lock_reason IN ('MANUAL','FIRST_FORMAL_STOCK','EXISTING_FORMAL_STOCK')))
);

-- New databases have no sample balances or legacy company and period labels.
DELETE FROM inv_stock_balance;
UPDATE sys_print_template SET company_name='', header_note='';
ALTER TABLE doc_edit_lock ADD COLUMN holder_generation integer DEFAULT 0 NOT NULL;

CREATE TABLE sys_business_params (
    id integer PRIMARY KEY CHECK (id = 1),
    version bigint NOT NULL DEFAULT 0 CHECK (version >= 0),
    purchase_over_receipt_enabled boolean NOT NULL DEFAULT false,
    purchase_over_receipt_pct numeric(10,4) NOT NULL DEFAULT 5 CHECK (purchase_over_receipt_pct BETWEEN 0 AND 100),
    purchase_over_receipt_fixed bigint NOT NULL DEFAULT 10 CHECK (purchase_over_receipt_fixed BETWEEN 0 AND 99999999999999),
    production_over_completion_enabled boolean NOT NULL DEFAULT false,
    production_over_completion_pct numeric(10,4) NOT NULL DEFAULT 5 CHECK (production_over_completion_pct BETWEEN 0 AND 100),
    production_over_completion_fixed bigint NOT NULL DEFAULT 10 CHECK (production_over_completion_fixed BETWEEN 0 AND 99999999999999),
    allow_direct_purchase_in boolean NOT NULL DEFAULT true,
    updated_by text NOT NULL DEFAULT 'SYSTEM',
    updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO sys_business_params(id) VALUES (1);

ALTER TABLE md_product
    ADD COLUMN purchase_over_receipt_pct_override numeric(10,4) CHECK (purchase_over_receipt_pct_override BETWEEN 0 AND 100),
    ADD COLUMN production_over_completion_pct_override numeric(10,4) CHECK (production_over_completion_pct_override BETWEEN 0 AND 100);

-- Preserve the last positive allocation decision across partial reversals and policy changes.
ALTER TABLE purchase_order_line ADD COLUMN receipt_policy_version bigint, ADD COLUMN receipt_limit numeric(19,4);
ALTER TABLE production_task ADD COLUMN completion_policy_version bigint, ADD COLUMN completion_limit numeric(19,4);

DO $$
DECLARE legacy_count bigint;
BEGIN
    SELECT count(*) INTO legacy_count FROM md_warehouse WHERE allow_negative_stock;
    RAISE NOTICE 'Retiring negative stock flags on % warehouses', legacy_count;
    UPDATE md_warehouse SET allow_negative_stock=false WHERE allow_negative_stock;
END $$;
ALTER TABLE md_warehouse ADD CONSTRAINT warehouse_never_negative CHECK (NOT allow_negative_stock);

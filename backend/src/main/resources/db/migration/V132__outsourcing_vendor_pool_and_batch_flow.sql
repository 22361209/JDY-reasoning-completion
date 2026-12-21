SET LOCAL lock_timeout = '10s';
LOCK TABLE public.sys_account_set IN SHARE MODE;
ALTER TABLE outsourcing_work_order ADD COLUMN supply_mode VARCHAR(32) NOT NULL DEFAULT 'VENDOR_POOL' CHECK (supply_mode IN ('VENDOR_POOL','BACKFLUSH_WAREHOUSE','VENDOR_SUPPLIED')),
    ADD COLUMN close_status VARCHAR(20) NOT NULL DEFAULT 'OPEN' CHECK (close_status IN ('OPEN','CLOSED')),
    ADD COLUMN closed_at TIMESTAMPTZ, ADD COLUMN closed_by TEXT, ADD COLUMN close_reason TEXT;
ALTER TABLE outsourcing_material_issue ADD COLUMN pool_posted BOOLEAN NOT NULL DEFAULT FALSE, ADD COLUMN remark TEXT;
ALTER TABLE outsourcing_receipt ADD COLUMN supply_mode VARCHAR(32) NOT NULL DEFAULT 'VENDOR_POOL' CHECK (supply_mode IN ('VENDOR_POOL','BACKFLUSH_WAREHOUSE','VENDOR_SUPPLIED')),
    ADD COLUMN consumption_posted BOOLEAN NOT NULL DEFAULT FALSE, ADD COLUMN remark TEXT;

CREATE TABLE outsourcing_vendor_pool_balance (
    supplier_id UUID NOT NULL REFERENCES md_supplier(id),
    material_id UUID NOT NULL REFERENCES md_product(id),
    PRIMARY KEY (supplier_id,material_id),
    qty_balance NUMERIC(18,4) NOT NULL DEFAULT 0 CHECK (qty_balance >= 0),
    total_issued_qty NUMERIC(18,4) NOT NULL DEFAULT 0,
    total_consumed_qty NUMERIC(18,4) NOT NULL DEFAULT 0,
    total_returned_qty NUMERIC(18,4) NOT NULL DEFAULT 0,
    total_scrap_qty NUMERIC(18,4) NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(), version BIGINT NOT NULL DEFAULT 0
);
CREATE TABLE outsourcing_vendor_pool_txn (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    supplier_id UUID NOT NULL REFERENCES md_supplier(id),
    material_id UUID NOT NULL REFERENCES md_product(id),
    txn_type TEXT NOT NULL CHECK (txn_type IN ('ISSUE','ISSUE_REVERSE','MATERIAL_RETURN','MATERIAL_RETURN_REVERSE',
        'RECEIPT_CONSUME','RECEIPT_CONSUME_REVERSE','POOL_SCRAP','POOL_SCRAP_REVERSE')),
    delta_qty NUMERIC(18,4) NOT NULL, balance_after NUMERIC(18,4) NOT NULL,
    source_doc_type TEXT NOT NULL, source_bill_no TEXT NOT NULL, work_order_bill_no TEXT,
    biz_date DATE NOT NULL, remark TEXT, created_by TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX outsourcing_vendor_pool_txn_supplier_id_material_id_created_idx ON outsourcing_vendor_pool_txn(supplier_id,material_id,created_at DESC);
-- Reversals append a compensating entry. Account resets/restores use TRUNCATE.
CREATE FUNCTION public.reject_vendor_pool_mutation() RETURNS trigger LANGUAGE plpgsql AS $body$
BEGIN
    RAISE EXCEPTION '委外在制流水仅可追加';
END
$body$;
CREATE TRIGGER vendor_pool_append_only BEFORE UPDATE OR DELETE ON outsourcing_vendor_pool_txn
    FOR EACH ROW EXECUTE FUNCTION public.reject_vendor_pool_mutation();

CREATE TABLE outsourcing_receipt_consumption (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    receipt_id UUID NOT NULL REFERENCES outsourcing_receipt(id) ON DELETE CASCADE,
    line_no INTEGER NOT NULL, UNIQUE(receipt_id,line_no),
    material_id UUID NOT NULL REFERENCES md_product(id),
    warehouse_id UUID REFERENCES md_warehouse(id),
    theoretical_qty NUMERIC(18,4) NOT NULL, actual_qty NUMERIC(18,4) NOT NULL CHECK (actual_qty > 0),
    source_component_id UUID REFERENCES outsourcing_work_order_component(id) ON DELETE SET NULL
);
CREATE TABLE outsourcing_material_return (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(), bill_no VARCHAR(80) NOT NULL UNIQUE,
    supplier_id UUID NOT NULL REFERENCES md_supplier(id), source_work_order_id UUID REFERENCES outsourcing_work_order(id),
    bill_date DATE NOT NULL DEFAULT CURRENT_DATE, remark TEXT,
    status VARCHAR(20) NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','AUDITED','VOID')),
    version BIGINT NOT NULL DEFAULT 0, created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(), created_by TEXT NOT NULL, audited_by TEXT, audited_at TIMESTAMPTZ
);
CREATE TABLE outsourcing_material_return_line (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    document_id UUID NOT NULL REFERENCES outsourcing_material_return(id) ON DELETE CASCADE,
    line_no INTEGER NOT NULL, UNIQUE(document_id,line_no),
    material_id UUID NOT NULL REFERENCES md_product(id),
    qty NUMERIC(18,4) NOT NULL CHECK (qty > 0), warehouse_id UUID NOT NULL REFERENCES md_warehouse(id), remark TEXT
);
CREATE TABLE outsourcing_pool_scrap (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(), bill_no VARCHAR(80) NOT NULL UNIQUE,
    supplier_id UUID NOT NULL REFERENCES md_supplier(id),
    bill_date DATE NOT NULL DEFAULT CURRENT_DATE, remark TEXT,
    status VARCHAR(20) NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','AUDITED','VOID')),
    version BIGINT NOT NULL DEFAULT 0, created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(), created_by TEXT NOT NULL, audited_by TEXT, audited_at TIMESTAMPTZ
);
CREATE TABLE outsourcing_pool_scrap_line (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    document_id UUID NOT NULL REFERENCES outsourcing_pool_scrap(id) ON DELETE CASCADE,
    line_no INTEGER NOT NULL, UNIQUE(document_id,line_no),
    material_id UUID NOT NULL REFERENCES md_product(id),
    qty NUMERIC(18,4) NOT NULL CHECK (qty > 0), reason TEXT NOT NULL
);
INSERT INTO sys_tenant_managed_table(table_name,restore_order) VALUES
    ('outsourcing_vendor_pool_balance',900),
    ('outsourcing_vendor_pool_txn',901),
    ('outsourcing_receipt_consumption',902),
    ('outsourcing_material_return',903),
    ('outsourcing_material_return_line',904),
    ('outsourcing_pool_scrap',905),
    ('outsourcing_pool_scrap_line',906);
DO $$
DECLARE original TEXT; evolved TEXT;
BEGIN
    SELECT pg_get_functiondef('public.jdy_sync_tenant_schema_v98(text,boolean)'::regprocedure) INTO original;
    IF position('IF managed_count <> 92 THEN' IN original)=0
       OR position('IF primary_count <> 92 OR unique_count <> 90 OR foreign_key_count <> 203 OR check_count <> 130 THEN' IN original)=0
       OR position('expected=92/90/203/130' IN original)=0
       OR position('outsourcing_vendor_pool_txn_supplier_id_material_id_created_idx' IN original)<>0 THEN
        RAISE EXCEPTION 'V132 refused unexpected tenant synchronizer topology';
    END IF;
    evolved := replace(original,'IF managed_count <> 92 THEN','IF managed_count <> 99 THEN');
    evolved := replace(evolved,'tenant managed table catalog drifted: expected=92 actual=%','tenant managed table catalog drifted: expected=99 actual=%');
    evolved := replace(evolved,'IF primary_count <> 92 OR unique_count <> 90 OR foreign_key_count <> 203 OR check_count <> 130 THEN',
        'IF primary_count <> 99 OR unique_count <> 95 OR foreign_key_count <> 219 OR check_count <> 140 THEN');
    evolved := replace(evolved,'expected=92/90/203/130','expected=99/95/219/140');
    evolved := replace(evolved,'RETURN managed_count;', $indexes$
        EXECUTE format('CREATE INDEX IF NOT EXISTS outsourcing_vendor_pool_txn_supplier_id_material_id_created_idx ON %I.outsourcing_vendor_pool_txn(supplier_id,material_id,created_at DESC)',tenant_schema);
        EXECUTE format('CREATE OR REPLACE TRIGGER vendor_pool_append_only BEFORE UPDATE OR DELETE ON %I.outsourcing_vendor_pool_txn
            FOR EACH ROW EXECUTE FUNCTION public.reject_vendor_pool_mutation()',tenant_schema);
        RETURN managed_count;
$indexes$);
    IF evolved=original OR position('expected=99/95/219/140' IN evolved)=0
       OR position('outsourcing_vendor_pool_txn_supplier_id_material_id_created_idx' IN evolved)=0 THEN
        RAISE EXCEPTION 'V132 failed to evolve tenant synchronizer';
    END IF;
    EXECUTE evolved;
END $$;

DO $$
DECLARE tenant TEXT;
BEGIN
    FOR tenant IN SELECT DISTINCT BTRIM(schema_name) FROM public.sys_account_set
        WHERE NULLIF(BTRIM(schema_name),'') IS NOT NULL AND LOWER(BTRIM(schema_name))<>'public' ORDER BY 1
    LOOP
        IF tenant !~ '^[a-z][a-z0-9_]{0,62}$' THEN RAISE EXCEPTION 'V132 unsafe tenant schema'; END IF;
        IF EXISTS (SELECT 1 FROM public.sys_account_set_backup WHERE btrim(backup_schema_name)=tenant)
            THEN RAISE EXCEPTION 'V132 tenant overlaps backup'; END IF;
        -- Existing tenants receive only new empty table shells; all constraints are installed by strict synchronization.
        EXECUTE format('CREATE TABLE %I.outsourcing_vendor_pool_balance (LIKE public.outsourcing_vendor_pool_balance INCLUDING DEFAULTS)',tenant);
        EXECUTE format('CREATE TABLE %I.outsourcing_vendor_pool_txn (LIKE public.outsourcing_vendor_pool_txn INCLUDING DEFAULTS)',tenant);
        EXECUTE format('CREATE TABLE %I.outsourcing_receipt_consumption (LIKE public.outsourcing_receipt_consumption INCLUDING DEFAULTS)',tenant);
        EXECUTE format('CREATE TABLE %I.outsourcing_material_return (LIKE public.outsourcing_material_return INCLUDING DEFAULTS)',tenant);
        EXECUTE format('CREATE TABLE %I.outsourcing_material_return_line (LIKE public.outsourcing_material_return_line INCLUDING DEFAULTS)',tenant);
        EXECUTE format('CREATE TABLE %I.outsourcing_pool_scrap (LIKE public.outsourcing_pool_scrap INCLUDING DEFAULTS)',tenant);
        EXECUTE format('CREATE TABLE %I.outsourcing_pool_scrap_line (LIKE public.outsourcing_pool_scrap_line INCLUDING DEFAULTS)',tenant);
        PERFORM public.jdy_sync_tenant_schema(tenant,false);
    END LOOP;
END $$;

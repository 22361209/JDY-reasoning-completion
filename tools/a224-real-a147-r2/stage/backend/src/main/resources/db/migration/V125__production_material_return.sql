-- A200 / F058: partial returns from exact positive material-issue lines.
-- Existing business facts and historical backup schemas are not rewritten.
CREATE TABLE production_material_return (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    bill_no VARCHAR(80) NOT NULL UNIQUE,
    bill_date DATE NOT NULL,
    source_issue_id UUID NOT NULL REFERENCES production_material_issue(id),
    remark TEXT,
    status VARCHAR(40) NOT NULL DEFAULT 'DRAFT',
    close_status VARCHAR(40) NOT NULL DEFAULT 'OPEN',
    frozen_status VARCHAR(40) NOT NULL DEFAULT 'NORMAL',
    version BIGINT NOT NULL DEFAULT 0,
    audited_at TIMESTAMPTZ,
    reversed_at TIMESTAMPTZ,
    voided_at TIMESTAMPTZ,
    void_reason TEXT,
    void_verified_username VARCHAR(80),
    void_verified_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_material_return_status CHECK (status IN ('DRAFT','AUDITED','VOID')),
    CONSTRAINT ck_material_return_close CHECK (close_status = 'OPEN'),
    CONSTRAINT ck_material_return_frozen CHECK (frozen_status = 'NORMAL'),
    CONSTRAINT ck_material_return_version CHECK (version >= 0),
    CONSTRAINT ck_material_return_timestamps CHECK (updated_at >= created_at
        AND (audited_at IS NULL OR audited_at >= created_at)
        AND (reversed_at IS NULL OR reversed_at >= created_at)
        AND (voided_at IS NULL OR voided_at >= created_at)
        AND (void_verified_at IS NULL OR void_verified_at >= created_at))
);
CREATE TABLE production_material_return_line (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    return_id UUID NOT NULL REFERENCES production_material_return(id) ON DELETE CASCADE,
    line_no INTEGER NOT NULL,
    -- Like material scrap, keep the historical UUID after a VOID return and source draft replacement.
    -- Every save/audit validates and locks this UUID under its exact source header.
    source_issue_line_id UUID NOT NULL,
    source_line_no INTEGER NOT NULL,
    product_id UUID NOT NULL REFERENCES md_product(id),
    warehouse_id UUID NOT NULL REFERENCES md_warehouse(id),
    product_code_snapshot VARCHAR(80) NOT NULL,
    product_name_snapshot VARCHAR(200) NOT NULL,
    product_spec_snapshot VARCHAR(200),
    product_unit_snapshot VARCHAR(40) NOT NULL,
    warehouse_code_snapshot VARCHAR(80) NOT NULL,
    issue_qty_snapshot NUMERIC(18,4) NOT NULL,
    qty NUMERIC(18,4) NOT NULL,
    unit_price NUMERIC(18,6) NOT NULL DEFAULT 0,
    amount NUMERIC(18,2) NOT NULL DEFAULT 0,
    line_remark TEXT,
    UNIQUE(return_id,line_no),
    UNIQUE(return_id,source_issue_line_id),
    CONSTRAINT ck_material_return_line_no CHECK (line_no > 0),
    CONSTRAINT ck_material_return_source_line_no CHECK (source_line_no > 0),
    CONSTRAINT ck_material_return_qty CHECK (qty > 0 AND qty <= issue_qty_snapshot),
    CONSTRAINT ck_material_return_issue_qty CHECK (issue_qty_snapshot > 0),
    CONSTRAINT ck_material_return_price CHECK (unit_price >= 0),
    CONSTRAINT ck_material_return_snapshot CHECK (NULLIF(BTRIM(product_code_snapshot),'') IS NOT NULL
        AND NULLIF(BTRIM(product_name_snapshot),'') IS NOT NULL
        AND NULLIF(BTRIM(product_unit_snapshot),'') IS NOT NULL
        AND NULLIF(BTRIM(warehouse_code_snapshot),'') IS NOT NULL)
);
CREATE INDEX idx_material_return_source_status ON production_material_return(source_issue_id,status);
CREATE INDEX idx_material_return_date ON production_material_return(bill_date DESC,id DESC);
CREATE INDEX idx_material_return_line_source ON production_material_return_line(source_issue_line_id);

INSERT INTO sys_tenant_managed_table(table_name,restore_order)
VALUES ('production_material_return',523),('production_material_return_line',524);

-- Strictly evolve the current V120 topology: +2 PK, +3 UNIQUE, +4 tenant FKs, +11 CHECKs.
DO $$
DECLARE original TEXT; evolved TEXT;
BEGIN
    SELECT pg_get_functiondef('public.jdy_sync_tenant_schema_v98(text,boolean)'::regprocedure) INTO original;
    IF position('IF managed_count <> 90 THEN' IN original)=0
       OR position('IF primary_count <> 90 OR unique_count <> 87 OR foreign_key_count <> 199 OR check_count <> 119 THEN' IN original)=0
       OR position('expected=90/87/199/119' IN original)=0
       OR position('idx_material_return_source_status' IN original)<>0 THEN
        RAISE EXCEPTION 'V125 refused unexpected tenant synchronizer topology';
    END IF;
    evolved := replace(original,'IF managed_count <> 90 THEN','IF managed_count <> 92 THEN');
    evolved := replace(evolved,'tenant managed table catalog drifted: expected=90 actual=%','tenant managed table catalog drifted: expected=92 actual=%');
    evolved := replace(evolved,'IF primary_count <> 90 OR unique_count <> 87 OR foreign_key_count <> 199 OR check_count <> 119 THEN',
        'IF primary_count <> 92 OR unique_count <> 90 OR foreign_key_count <> 203 OR check_count <> 130 THEN');
    evolved := replace(evolved,'expected=90/87/199/119','expected=92/90/203/130');
    evolved := replace(evolved,'RETURN managed_count;', $indexes$
        EXECUTE format('CREATE INDEX IF NOT EXISTS idx_material_return_source_status ON %I.production_material_return(source_issue_id,status)',tenant_schema);
        EXECUTE format('CREATE INDEX IF NOT EXISTS idx_material_return_date ON %I.production_material_return(bill_date DESC,id DESC)',tenant_schema);
        EXECUTE format('CREATE INDEX IF NOT EXISTS idx_material_return_line_source ON %I.production_material_return_line(source_issue_line_id)',tenant_schema);
        RETURN managed_count;
$indexes$);
    IF evolved=original OR position('expected=92/90/203/130' IN evolved)=0
       OR position('idx_material_return_source_status' IN evolved)=0 THEN
        RAISE EXCEPTION 'V125 failed to evolve tenant synchronizer';
    END IF;
    EXECUTE evolved;
END $$;

DO $$
DECLARE tenant TEXT;
BEGIN
    FOR tenant IN SELECT DISTINCT BTRIM(schema_name) FROM public.sys_account_set
        WHERE NULLIF(BTRIM(schema_name),'') IS NOT NULL AND LOWER(BTRIM(schema_name))<>'public' ORDER BY 1
    LOOP
        IF tenant !~ '^[a-z][a-z0-9_]{0,62}$' THEN RAISE EXCEPTION 'V125 unsafe tenant schema'; END IF;
        -- Existing tenants receive only new empty table shells; all constraints are installed by strict synchronization.
        EXECUTE format('CREATE TABLE %I.production_material_return (LIKE public.production_material_return INCLUDING DEFAULTS INCLUDING GENERATED INCLUDING IDENTITY)',tenant);
        EXECUTE format('CREATE TABLE %I.production_material_return_line (LIKE public.production_material_return_line INCLUDING DEFAULTS INCLUDING GENERATED INCLUDING IDENTITY)',tenant);
        PERFORM public.jdy_sync_tenant_schema(tenant,false);
    END LOOP;
END $$;

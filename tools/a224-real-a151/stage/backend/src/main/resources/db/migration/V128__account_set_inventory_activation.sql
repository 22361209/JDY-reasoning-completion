-- A214: opening inventory is a one-way setup stage, separate from enabled/initialized.
-- Preserve every existing business row and existing account field. Backup and
-- unregistered schemas are deliberately outside this migration's target set.
SET LOCAL lock_timeout = '10s';

DO $migration$
DECLARE
    tenant_schemas TEXT[];
    target_schema TEXT;
    target_oid OID;
    account RECORD;
    first_formal_at TIMESTAMPTZ;
BEGIN
    PERFORM set_config('search_path', 'pg_catalog', TRUE);
    LOCK TABLE ONLY public.sys_account_set IN ACCESS EXCLUSIVE MODE;
    SELECT COALESCE(array_agg(btrim(schema_name) ORDER BY btrim(schema_name)), ARRAY[]::TEXT[])
      INTO tenant_schemas
      FROM public.sys_account_set
     WHERE nullif(btrim(schema_name), '') IS NOT NULL AND lower(btrim(schema_name)) <> 'public';

    IF EXISTS (SELECT 1 FROM unnest(tenant_schemas) AS registered(schema_name)
               WHERE schema_name !~ '^[a-z][a-z0-9_]{0,62}$') THEN
        RAISE EXCEPTION 'V128 unsafe registered tenant schema';
    END IF;
    IF EXISTS (SELECT 1 FROM unnest(tenant_schemas) AS registered(schema_name)
               GROUP BY schema_name HAVING count(*) <> 1) THEN
        RAISE EXCEPTION 'V128 duplicate registered tenant schema';
    END IF;

    -- Freeze facts while establishing the initial state, including disabled or
    -- uninitialized tenants. A missing or unexpected target rolls back all DDL.
    FOREACH target_schema IN ARRAY array_prepend('public'::TEXT, tenant_schemas) LOOP
        target_oid := to_regclass(format('%I.inv_stock_txn', target_schema));
        IF target_oid IS NULL OR NOT EXISTS (
            SELECT 1 FROM pg_class WHERE oid=target_oid AND relkind='r' AND NOT relispartition
        ) OR EXISTS (SELECT 1 FROM pg_inherits WHERE inhrelid=target_oid OR inhparent=target_oid) THEN
            RAISE EXCEPTION 'V128 registered inventory history must be a standalone table: schema=%', target_schema;
        END IF;
        EXECUTE format('LOCK TABLE ONLY %I.inv_stock_txn IN SHARE MODE', target_schema);
    END LOOP;

    ALTER TABLE ONLY public.sys_account_set
        ADD COLUMN inventory_opening_locked BOOLEAN NOT NULL DEFAULT FALSE,
        ADD COLUMN inventory_opening_locked_at TIMESTAMPTZ,
        ADD COLUMN inventory_opening_lock_reason VARCHAR(32),
        ADD CONSTRAINT ck_sys_account_set_inventory_activation CHECK (
            (NOT inventory_opening_locked AND inventory_opening_locked_at IS NULL
                AND inventory_opening_lock_reason IS NULL)
            OR (inventory_opening_locked AND inventory_opening_locked_at IS NOT NULL
                AND inventory_opening_lock_reason IS NOT NULL
                AND inventory_opening_lock_reason IN ('MANUAL', 'FIRST_FORMAL_STOCK', 'EXISTING_FORMAL_STOCK'))
        );

    FOR account IN SELECT id, COALESCE(NULLIF(btrim(schema_name), ''), 'public') AS schema_name
                     FROM public.sys_account_set ORDER BY id LOOP
        target_schema := CASE WHEN lower(account.schema_name)='public' THEN 'public' ELSE account.schema_name END;
        -- Shared public facts belong to their account UUID. Exclusive tenants
        -- protect all formal facts even if a legacy row has a mismatched scope.
        -- Net zero, reversed, reservation and unknown trace qualities still count.
        EXECUTE format($facts$
            SELECT min(occurred_at) FROM %I.inv_stock_txn
             WHERE trace_quality IS DISTINCT FROM 'TEST'
               AND (txn_type IS DISTINCT FROM 'OPENING_STOCK'
                    OR source_bill_type IS DISTINCT FROM 'OPENING_STOCK')
               %s
        $facts$, target_schema, CASE WHEN target_schema='public' THEN 'AND account_set_id = $1' ELSE '' END)
        INTO first_formal_at USING account.id;
        IF first_formal_at IS NOT NULL THEN
            UPDATE public.sys_account_set
               SET inventory_opening_locked=TRUE, inventory_opening_locked_at=first_formal_at,
                   inventory_opening_lock_reason='EXISTING_FORMAL_STOCK'
             WHERE id=account.id;
        END IF;
    END LOOP;
END
$migration$;

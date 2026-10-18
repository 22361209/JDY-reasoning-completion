-- A187 persists the header remark already exposed and submitted by the shared
-- document UI for six remaining standard document types. Historical NULL
-- values remain NULL: a remark lost before this migration cannot be recreated.

-- Every live schema must expose the six canonical document tables before any
-- DDL is applied. Disabled and uninitialized account sets are still registered
-- live state and must evolve together with public.
DO $$
DECLARE
    target_schema TEXT;
    required_table TEXT;
BEGIN
    FOR target_schema IN
        SELECT 'public'
        UNION
        SELECT DISTINCT btrim(schema_name)
        FROM public.sys_account_set
        WHERE nullif(btrim(schema_name), '') IS NOT NULL
          AND lower(btrim(schema_name)) <> 'public'
        ORDER BY 1
    LOOP
        IF target_schema !~ '^[a-z][a-z0-9_]{0,62}$' THEN
            RAISE EXCEPTION 'V122 schema name is unsafe: schema=%', target_schema;
        END IF;

        FOREACH required_table IN ARRAY ARRAY[
            'purchase_in',
            'production_material_issue',
            'other_stock_in',
            'other_stock_out',
            'stock_count_gain',
            'stock_count_loss'
        ]
        LOOP
            IF to_regclass(format('%I.%I', target_schema, required_table)) IS NULL THEN
                RAISE EXCEPTION 'V122 required live table is missing: schema=% table=%',
                    target_schema, required_table;
            END IF;
        END LOOP;
    END LOOP;
END $$;

-- Every registered backup schema must still exist before public or live DDL
-- starts. Backup contents may be sparse, but a missing registered namespace is
-- topology drift and must not be silently treated as six absent tables.
DO $$
DECLARE
    target_schema TEXT;
BEGIN
    FOR target_schema IN
        SELECT DISTINCT btrim(backup_schema_name)
        FROM public.sys_account_set_backup
        WHERE nullif(btrim(backup_schema_name), '') IS NOT NULL
        ORDER BY 1
    LOOP
        IF target_schema !~ '^[a-z][a-z0-9_]{0,62}$' THEN
            RAISE EXCEPTION 'V122 backup schema name is unsafe: schema=%', target_schema;
        END IF;
        IF to_regnamespace(target_schema) IS NULL THEN
            RAISE EXCEPTION 'V122 registered backup schema is missing: schema=%', target_schema;
        END IF;
    END LOOP;
END $$;

-- Refuse incompatible partial/manual rollouts before public DDL or tenant
-- synchronization can normalize them. An absent column is the expected V121
-- shape; an existing column is accepted only when it already matches V122.
DO $$
DECLARE
    target_schema TEXT;
    target_table TEXT;
    existing_columns INTEGER;
    matching_columns INTEGER;
BEGIN
    FOR target_schema IN
        SELECT 'public'
        UNION
        SELECT DISTINCT btrim(schema_name)
        FROM public.sys_account_set
        WHERE nullif(btrim(schema_name), '') IS NOT NULL
          AND lower(btrim(schema_name)) <> 'public'
        ORDER BY 1
    LOOP
        FOREACH target_table IN ARRAY ARRAY[
            'purchase_in',
            'production_material_issue',
            'other_stock_in',
            'other_stock_out',
            'stock_count_gain',
            'stock_count_loss'
        ]
        LOOP
            SELECT
                count(*),
                count(*) FILTER (
                    WHERE data_type = 'text'
                      AND is_nullable = 'YES'
                      AND column_default IS NULL
                      AND is_generated = 'NEVER'
                      AND is_identity = 'NO'
                )
            INTO existing_columns, matching_columns
            FROM information_schema.columns
            WHERE table_schema = target_schema
              AND table_name = target_table
              AND column_name = 'remark';

            IF existing_columns > 0 AND matching_columns <> 1 THEN
                RAISE EXCEPTION 'V122 preflight live remark column contract mismatch: schema=% table=%',
                    target_schema, target_table;
            END IF;
        END LOOP;
    END LOOP;

    FOR target_schema IN
        SELECT DISTINCT btrim(backup_schema_name)
        FROM public.sys_account_set_backup
        WHERE nullif(btrim(backup_schema_name), '') IS NOT NULL
        ORDER BY 1
    LOOP
        FOREACH target_table IN ARRAY ARRAY[
            'purchase_in',
            'production_material_issue',
            'other_stock_in',
            'other_stock_out',
            'stock_count_gain',
            'stock_count_loss'
        ]
        LOOP
            IF to_regclass(format('%I.%I', target_schema, target_table)) IS NOT NULL THEN
                SELECT
                    count(*),
                    count(*) FILTER (
                        WHERE data_type = 'text'
                          AND is_nullable = 'YES'
                          AND column_default IS NULL
                          AND is_generated = 'NEVER'
                          AND is_identity = 'NO'
                    )
                INTO existing_columns, matching_columns
                FROM information_schema.columns
                WHERE table_schema = target_schema
                  AND table_name = target_table
                  AND column_name = 'remark';

                IF existing_columns > 0 AND matching_columns <> 1 THEN
                    RAISE EXCEPTION 'V122 preflight backup remark column contract mismatch: schema=% table=%',
                        target_schema, target_table;
                END IF;
            END IF;
        END LOOP;
    END LOOP;
END $$;

ALTER TABLE public.purchase_in ADD COLUMN IF NOT EXISTS remark TEXT;
ALTER TABLE public.production_material_issue ADD COLUMN IF NOT EXISTS remark TEXT;
ALTER TABLE public.other_stock_in ADD COLUMN IF NOT EXISTS remark TEXT;
ALTER TABLE public.other_stock_out ADD COLUMN IF NOT EXISTS remark TEXT;
ALTER TABLE public.stock_count_gain ADD COLUMN IF NOT EXISTS remark TEXT;
ALTER TABLE public.stock_count_loss ADD COLUMN IF NOT EXISTS remark TEXT;

-- The strict synchronizer copies the new public columns into every registered
-- tenant and verifies the complete managed topology before returning.
DO $$
DECLARE
    target_schema TEXT;
BEGIN
    FOR target_schema IN
        SELECT DISTINCT btrim(schema_name)
        FROM public.sys_account_set
        WHERE nullif(btrim(schema_name), '') IS NOT NULL
          AND lower(btrim(schema_name)) <> 'public'
        ORDER BY 1
    LOOP
        IF target_schema !~ '^[a-z][a-z0-9_]{0,62}$' THEN
            RAISE EXCEPTION 'V122 schema name is unsafe: schema=%', target_schema;
        END IF;
        PERFORM public.jdy_sync_tenant_schema(target_schema, FALSE);
    END LOOP;
END $$;

-- ADD COLUMN IF NOT EXISTS must not silently accept an incompatible column
-- left by a partial/manual rollout. Verify the exact nullable TEXT/no-default
-- contract in public and every registered live tenant after synchronization.
DO $$
DECLARE
    target_schema TEXT;
    required_table TEXT;
    matching_columns INTEGER;
BEGIN
    FOR target_schema IN
        SELECT 'public'
        UNION
        SELECT DISTINCT btrim(schema_name)
        FROM public.sys_account_set
        WHERE nullif(btrim(schema_name), '') IS NOT NULL
          AND lower(btrim(schema_name)) <> 'public'
        ORDER BY 1
    LOOP
        FOREACH required_table IN ARRAY ARRAY[
            'purchase_in',
            'production_material_issue',
            'other_stock_in',
            'other_stock_out',
            'stock_count_gain',
            'stock_count_loss'
        ]
        LOOP
            SELECT count(*)
            INTO matching_columns
            FROM information_schema.columns
            WHERE table_schema = target_schema
              AND table_name = required_table
              AND column_name = 'remark'
              AND data_type = 'text'
              AND is_nullable = 'YES'
              AND column_default IS NULL
              AND is_generated = 'NEVER'
              AND is_identity = 'NO';
            IF matching_columns <> 1 THEN
                RAISE EXCEPTION 'V122 live remark column contract mismatch: schema=% table=%',
                    target_schema, required_table;
            END IF;
        END LOOP;
    END LOOP;
END $$;

-- Historical backup schemas are data-only and may contain only a subset of
-- business tables. Evolve each table that exists without creating new tables
-- or constraints, preserving the established backup topology contract.
DO $$
DECLARE
    target_schema TEXT;
    target_table TEXT;
    matching_columns INTEGER;
BEGIN
    FOR target_schema IN
        SELECT DISTINCT btrim(backup_schema_name)
        FROM public.sys_account_set_backup
        WHERE nullif(btrim(backup_schema_name), '') IS NOT NULL
        ORDER BY 1
    LOOP
        IF target_schema !~ '^[a-z][a-z0-9_]{0,62}$' THEN
            RAISE EXCEPTION 'V122 backup schema name is unsafe: schema=%', target_schema;
        END IF;
        FOREACH target_table IN ARRAY ARRAY[
            'purchase_in',
            'production_material_issue',
            'other_stock_in',
            'other_stock_out',
            'stock_count_gain',
            'stock_count_loss'
        ]
        LOOP
            IF to_regclass(format('%I.%I', target_schema, target_table)) IS NOT NULL THEN
                EXECUTE format(
                    'ALTER TABLE %I.%I ADD COLUMN IF NOT EXISTS remark TEXT',
                    target_schema,
                    target_table
                );
                SELECT count(*)
                INTO matching_columns
                FROM information_schema.columns
                WHERE table_schema = target_schema
                  AND table_name = target_table
                  AND column_name = 'remark'
                  AND data_type = 'text'
                  AND is_nullable = 'YES'
                  AND column_default IS NULL
                  AND is_generated = 'NEVER'
                  AND is_identity = 'NO';
                IF matching_columns <> 1 THEN
                    RAISE EXCEPTION 'V122 backup remark column contract mismatch: schema=% table=%',
                        target_schema, target_table;
                END IF;
            END IF;
        END LOOP;
    END LOOP;
END $$;

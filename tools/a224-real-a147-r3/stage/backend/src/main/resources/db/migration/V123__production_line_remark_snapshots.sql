-- A188 makes production line remarks a real creation-time lineage:
-- BOM / production-plan authoring -> production-task snapshots -> material
-- issue / product-in target-owned values. Historical NULL values stay NULL;
-- current source rows must never be used to invent an old snapshot.

-- Every registered live schema must expose all six managed tables before any
-- DDL. Disabled and uninitialized account sets are still registered state.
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
            RAISE EXCEPTION 'V123 schema name is unsafe: schema=%', target_schema;
        END IF;

        FOREACH required_table IN ARRAY ARRAY[
            'prod_bom_line',
            'production_plan_line',
            'production_task',
            'production_task_material_snapshot',
            'production_material_issue_line',
            'production_completion_line'
        ]
        LOOP
            IF to_regclass(format('%I.%I', target_schema, required_table)) IS NULL THEN
                RAISE EXCEPTION 'V123 required live table is missing: schema=% table=%',
                    target_schema, required_table;
            END IF;
        END LOOP;
    END LOOP;
END $$;

-- A registered backup namespace may be sparse, but the namespace itself must
-- exist before public or live DDL starts.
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
            RAISE EXCEPTION 'V123 backup schema name is unsafe: schema=%', target_schema;
        END IF;
        IF to_regnamespace(target_schema) IS NULL THEN
            RAISE EXCEPTION 'V123 registered backup schema is missing: schema=%', target_schema;
        END IF;
    END LOOP;
END $$;

-- Refuse incompatible manual/partial rollouts before ADD COLUMN or tenant
-- synchronization can normalize them. Missing is the expected pre-V123 shape;
-- present is accepted only as nullable TEXT without default/generation.
DO $$
DECLARE
    target_schema TEXT;
    target_pair TEXT;
    target_table TEXT;
    target_column TEXT;
    existing_columns INTEGER;
    matching_columns INTEGER;
    target_pairs CONSTANT TEXT[] := ARRAY[
        'prod_bom_line:line_remark',
        'production_plan_line:line_remark',
        'production_task:product_line_remark_snapshot',
        'production_task_material_snapshot:line_remark_snapshot',
        'production_material_issue_line:line_remark',
        'production_completion_line:line_remark'
    ];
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
        FOREACH target_pair IN ARRAY target_pairs
        LOOP
            target_table := split_part(target_pair, ':', 1);
            target_column := split_part(target_pair, ':', 2);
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
              AND column_name = target_column;

            IF existing_columns > 0 AND matching_columns <> 1 THEN
                RAISE EXCEPTION 'V123 preflight live line remark column contract mismatch: schema=% table=% column=%',
                    target_schema, target_table, target_column;
            END IF;
        END LOOP;
    END LOOP;

    FOR target_schema IN
        SELECT DISTINCT btrim(backup_schema_name)
        FROM public.sys_account_set_backup
        WHERE nullif(btrim(backup_schema_name), '') IS NOT NULL
        ORDER BY 1
    LOOP
        FOREACH target_pair IN ARRAY target_pairs
        LOOP
            target_table := split_part(target_pair, ':', 1);
            target_column := split_part(target_pair, ':', 2);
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
                  AND column_name = target_column;

                IF existing_columns > 0 AND matching_columns <> 1 THEN
                    RAISE EXCEPTION 'V123 preflight backup line remark column contract mismatch: schema=% table=% column=%',
                        target_schema, target_table, target_column;
                END IF;
            END IF;
        END LOOP;
    END LOOP;
END $$;

ALTER TABLE public.prod_bom_line
    ADD COLUMN IF NOT EXISTS line_remark TEXT;
ALTER TABLE public.production_plan_line
    ADD COLUMN IF NOT EXISTS line_remark TEXT;
ALTER TABLE public.production_task
    ADD COLUMN IF NOT EXISTS product_line_remark_snapshot TEXT;
ALTER TABLE public.production_task_material_snapshot
    ADD COLUMN IF NOT EXISTS line_remark_snapshot TEXT;
ALTER TABLE public.production_material_issue_line
    ADD COLUMN IF NOT EXISTS line_remark TEXT;
ALTER TABLE public.production_completion_line
    ADD COLUMN IF NOT EXISTS line_remark TEXT;

-- Strict synchronization copies the public columns into every registered live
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
            RAISE EXCEPTION 'V123 schema name is unsafe: schema=%', target_schema;
        END IF;
        PERFORM public.jdy_sync_tenant_schema(target_schema, FALSE);
    END LOOP;
END $$;

-- Verify the exact shape in public and every registered live tenant after
-- synchronization. IF NOT EXISTS is never an incompatible-shape exemption.
DO $$
DECLARE
    target_schema TEXT;
    target_pair TEXT;
    target_table TEXT;
    target_column TEXT;
    matching_columns INTEGER;
    target_pairs CONSTANT TEXT[] := ARRAY[
        'prod_bom_line:line_remark',
        'production_plan_line:line_remark',
        'production_task:product_line_remark_snapshot',
        'production_task_material_snapshot:line_remark_snapshot',
        'production_material_issue_line:line_remark',
        'production_completion_line:line_remark'
    ];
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
        FOREACH target_pair IN ARRAY target_pairs
        LOOP
            target_table := split_part(target_pair, ':', 1);
            target_column := split_part(target_pair, ':', 2);
            SELECT count(*)
            INTO matching_columns
            FROM information_schema.columns
            WHERE table_schema = target_schema
              AND table_name = target_table
              AND column_name = target_column
              AND data_type = 'text'
              AND is_nullable = 'YES'
              AND column_default IS NULL
              AND is_generated = 'NEVER'
              AND is_identity = 'NO';
            IF matching_columns <> 1 THEN
                RAISE EXCEPTION 'V123 live line remark column contract mismatch: schema=% table=% column=%',
                    target_schema, target_table, target_column;
            END IF;
        END LOOP;
    END LOOP;
END $$;

-- Backup schemas are data-only and may contain a subset of managed tables.
-- Evolve only tables that already exist; never create a missing backup table.
DO $$
DECLARE
    target_schema TEXT;
    target_pair TEXT;
    target_table TEXT;
    target_column TEXT;
    matching_columns INTEGER;
    target_pairs CONSTANT TEXT[] := ARRAY[
        'prod_bom_line:line_remark',
        'production_plan_line:line_remark',
        'production_task:product_line_remark_snapshot',
        'production_task_material_snapshot:line_remark_snapshot',
        'production_material_issue_line:line_remark',
        'production_completion_line:line_remark'
    ];
BEGIN
    FOR target_schema IN
        SELECT DISTINCT btrim(backup_schema_name)
        FROM public.sys_account_set_backup
        WHERE nullif(btrim(backup_schema_name), '') IS NOT NULL
        ORDER BY 1
    LOOP
        IF target_schema !~ '^[a-z][a-z0-9_]{0,62}$' THEN
            RAISE EXCEPTION 'V123 backup schema name is unsafe: schema=%', target_schema;
        END IF;
        FOREACH target_pair IN ARRAY target_pairs
        LOOP
            target_table := split_part(target_pair, ':', 1);
            target_column := split_part(target_pair, ':', 2);
            IF to_regclass(format('%I.%I', target_schema, target_table)) IS NOT NULL THEN
                EXECUTE format(
                    'ALTER TABLE %I.%I ADD COLUMN IF NOT EXISTS %I TEXT',
                    target_schema,
                    target_table,
                    target_column
                );
                SELECT count(*)
                INTO matching_columns
                FROM information_schema.columns
                WHERE table_schema = target_schema
                  AND table_name = target_table
                  AND column_name = target_column
                  AND data_type = 'text'
                  AND is_nullable = 'YES'
                  AND column_default IS NULL
                  AND is_generated = 'NEVER'
                  AND is_identity = 'NO';
                IF matching_columns <> 1 THEN
                    RAISE EXCEPTION 'V123 backup line remark column contract mismatch: schema=% table=% column=%',
                        target_schema, target_table, target_column;
                END IF;
            END IF;
        END LOOP;
    END LOOP;
END $$;

-- A213: add the name dictionary to the existing atomic import pipeline.
-- Only the type CHECK changes; backups, unregistered schemas and rows stay intact.
SET LOCAL lock_timeout = '10s';

DO $migration$
DECLARE
    old_definition CONSTANT TEXT := $old$CHECK (import_type::text = ANY (ARRAY['product'::character varying, 'productCategory'::character varying, 'unit'::character varying, 'customer'::character varying, 'supplier'::character varying, 'warehouse'::character varying, 'employee'::character varying, 'financialAccount'::character varying]::text[]))$old$;
    old_reparsed_definition CONSTANT TEXT := $old$CHECK (import_type::text = ANY (ARRAY['product'::character varying::text, 'productCategory'::character varying::text, 'unit'::character varying::text, 'customer'::character varying::text, 'supplier'::character varying::text, 'warehouse'::character varying::text, 'employee'::character varying::text, 'financialAccount'::character varying::text]))$old$;
    desired_definition CONSTANT TEXT := $new$CHECK (import_type::text = ANY (ARRAY['product'::character varying, 'productCategory'::character varying, 'unit'::character varying, 'customer'::character varying, 'supplier'::character varying, 'warehouse'::character varying, 'employee'::character varying, 'financialAccount'::character varying, 'productName'::character varying]::text[]))$new$;
    tenant_schemas TEXT[];
    change_schemas TEXT[] := ARRAY[]::TEXT[];
    target_schema TEXT;
    target_oid OID;
    reference_collation OID;
    column_state RECORD;
    constraint_state RECORD;
    before_state JSONB := '{}'::JSONB;
    constraint_count BIGINT;
BEGIN
    PERFORM set_config('search_path', 'pg_catalog', TRUE);
    LOCK TABLE public.sys_account_set IN SHARE MODE;
    SELECT COALESCE(array_agg(btrim(schema_name) ORDER BY btrim(schema_name)), ARRAY[]::TEXT[])
    INTO tenant_schemas
    FROM public.sys_account_set
    WHERE nullif(btrim(schema_name), '') IS NOT NULL AND lower(btrim(schema_name)) <> 'public';

    IF EXISTS (SELECT 1 FROM unnest(tenant_schemas) AS registered(schema_name)
               WHERE schema_name !~ '^[a-z][a-z0-9_]{0,62}$') THEN
        RAISE EXCEPTION 'V127 unsafe registered tenant schema';
    END IF;
    IF EXISTS (SELECT 1 FROM unnest(tenant_schemas) AS registered(schema_name)
               GROUP BY schema_name HAVING count(*) <> 1) THEN
        RAISE EXCEPTION 'V127 duplicate registered tenant schema';
    END IF;

    -- Freeze all targets before inspecting or changing any definition, including
    -- disabled/uninitialized registered tenants. Do not scan backup schemas.
    FOREACH target_schema IN ARRAY array_prepend('public'::TEXT, tenant_schemas) LOOP
        target_oid := to_regclass(format('%I.md_import_batch', target_schema));
        IF target_oid IS NULL THEN
            RAISE EXCEPTION 'V127 registered import table is missing: schema=%', target_schema;
        END IF;
        EXECUTE format('LOCK TABLE ONLY %I.md_import_batch IN ACCESS EXCLUSIVE MODE', target_schema);
    END LOOP;

    FOREACH target_schema IN ARRAY array_prepend('public'::TEXT, tenant_schemas) LOOP
        target_oid := to_regclass(format('%I.md_import_batch', target_schema));
        IF NOT EXISTS (SELECT 1 FROM pg_class WHERE oid=target_oid AND relkind='r' AND NOT relispartition)
           OR EXISTS (SELECT 1 FROM pg_inherits WHERE inhrelid=target_oid OR inhparent=target_oid) THEN
            RAISE EXCEPTION 'V127 import table must be standalone: schema=%', target_schema;
        END IF;
        SELECT attnum, atttypid, atttypmod, attnotnull, attidentity, attgenerated, attcollation
        INTO column_state FROM pg_attribute
        WHERE attrelid=target_oid AND attname='import_type' AND attnum>0 AND NOT attisdropped;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'V127 import type column is missing: schema=%', target_schema;
        END IF;
        IF column_state.atttypid <> 'pg_catalog.varchar'::regtype OR column_state.atttypmod <> 44
           OR NOT column_state.attnotnull OR column_state.attidentity <> '' OR column_state.attgenerated <> '' THEN
            RAISE EXCEPTION 'V127 unexpected import type column shape: schema=%', target_schema;
        END IF;
        IF target_schema='public' THEN
            reference_collation := column_state.attcollation;
        ELSIF column_state.attcollation <> reference_collation THEN
            RAISE EXCEPTION 'V127 import type collation differs: schema=%', target_schema;
        END IF;
        SELECT contype, convalidated, conislocal, coninhcount, conparentid, connoinherit, conkey,
               pg_get_constraintdef(oid, TRUE) AS definition
        INTO constraint_state FROM pg_constraint
        WHERE conrelid=target_oid AND conname='ck_md_import_batch_type';
        IF NOT FOUND THEN
            RAISE EXCEPTION 'V127 import type constraint is missing: schema=%', target_schema;
        END IF;
        IF constraint_state.contype <> 'c' OR NOT constraint_state.convalidated
           OR NOT constraint_state.conislocal OR constraint_state.coninhcount <> 0
           OR constraint_state.conparentid <> 0 OR constraint_state.connoinherit
           OR constraint_state.conkey IS DISTINCT FROM ARRAY[column_state.attnum]::SMALLINT[] THEN
            RAISE EXCEPTION 'V127 unexpected import type constraint shape: schema=%', target_schema;
        END IF;
        IF constraint_state.definition NOT IN (old_definition, old_reparsed_definition, desired_definition) THEN
            RAISE EXCEPTION 'V127 unknown import type definition: schema=%', target_schema;
        END IF;
        IF constraint_state.definition <> desired_definition THEN
            change_schemas := array_append(change_schemas, target_schema);
        END IF;
        SELECT count(*) INTO constraint_count FROM pg_constraint WHERE conrelid=target_oid;
        before_state := before_state || jsonb_build_object(target_schema,
            jsonb_build_object('tableOid', target_oid::BIGINT, 'constraintCount', constraint_count));
    END LOOP;

    -- Native IN syntax keeps the strict tenant-sync definition canonical.
    FOREACH target_schema IN ARRAY change_schemas LOOP
        EXECUTE format($ddl$ALTER TABLE ONLY %I.md_import_batch
            DROP CONSTRAINT ck_md_import_batch_type,
            ADD CONSTRAINT ck_md_import_batch_type CHECK (import_type IN (
                'product','productCategory','unit','customer','supplier',
                'warehouse','employee','financialAccount','productName'))$ddl$, target_schema);
    END LOOP;

    FOREACH target_schema IN ARRAY array_prepend('public'::TEXT, tenant_schemas) LOOP
        target_oid := to_regclass(format('%I.md_import_batch', target_schema));
        SELECT count(*) INTO constraint_count FROM pg_constraint WHERE conrelid=target_oid;
        IF target_oid IS DISTINCT FROM ((before_state->target_schema->>'tableOid')::BIGINT)::OID
           OR constraint_count <> (before_state->target_schema->>'constraintCount')::BIGINT
           OR NOT EXISTS (SELECT 1 FROM pg_constraint
                WHERE conrelid=target_oid AND conname='ck_md_import_batch_type' AND contype='c'
                  AND convalidated AND conislocal AND coninhcount=0 AND conparentid=0 AND NOT connoinherit
                  AND pg_get_constraintdef(oid,TRUE)=desired_definition) THEN
            RAISE EXCEPTION 'V127 import type verification failed: schema=%', target_schema;
        END IF;
    END LOOP;
END
$migration$;

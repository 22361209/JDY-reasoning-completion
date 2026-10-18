-- A219: a server-owned basis binds return replenishment to immutable source identities.
-- NULL on an audited historical return means pending explicit review; no quantity is backfilled.
-- No managed tables or constraints are added; the application validates the complete basis.
SET LOCAL lock_timeout = '10s';

DO $migration$
DECLARE
    tenant_schemas TEXT[];
    target_schema TEXT;
    target_oid OID;
    reference_columns JSONB;
    target_columns JSONB;
    before_state JSONB := '{}'::JSONB;
    constraint_count BIGINT;
BEGIN
    PERFORM set_config('search_path', 'pg_catalog', TRUE);
    LOCK TABLE ONLY public.sys_account_set IN SHARE MODE;
    SELECT COALESCE(array_agg(btrim(schema_name) ORDER BY btrim(schema_name)), ARRAY[]::TEXT[])
      INTO tenant_schemas
      FROM public.sys_account_set
     WHERE nullif(btrim(schema_name), '') IS NOT NULL AND lower(btrim(schema_name)) <> 'public';

    IF EXISTS (SELECT 1 FROM unnest(tenant_schemas) AS registered(schema_name)
               WHERE schema_name !~ '^[a-z][a-z0-9_]{0,62}$') THEN
        RAISE EXCEPTION 'V130 unsafe registered tenant schema';
    END IF;
    IF EXISTS (SELECT 1 FROM unnest(tenant_schemas) AS registered(schema_name)
               GROUP BY schema_name HAVING count(*) <> 1) THEN
        RAISE EXCEPTION 'V130 duplicate registered tenant schema';
    END IF;

    -- Validate and freeze every registered target before changing any one of them.
    -- Disabled and uninitialized accounts are included; backup/unregistered schemas are not.
    FOREACH target_schema IN ARRAY array_prepend('public'::TEXT, tenant_schemas) LOOP
        target_oid := to_regclass(format('%I.purchase_return', target_schema));
        IF target_oid IS NULL OR NOT EXISTS (
            SELECT 1 FROM pg_class WHERE oid=target_oid AND relkind='r' AND NOT relispartition
        ) OR EXISTS (SELECT 1 FROM pg_inherits WHERE inhrelid=target_oid OR inhparent=target_oid) THEN
            RAISE EXCEPTION 'V130 purchase return must be a standalone table: schema=%', target_schema;
        END IF;
        EXECUTE format('LOCK TABLE ONLY %I.purchase_return IN ACCESS EXCLUSIVE MODE', target_schema);
    END LOOP;

    FOREACH target_schema IN ARRAY array_prepend('public'::TEXT, tenant_schemas) LOOP
        target_oid := to_regclass(format('%I.purchase_return', target_schema));
        IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid=target_oid
                    AND attname='replenishment_basis' AND attnum>0 AND NOT attisdropped) THEN
            RAISE EXCEPTION 'V130 unexpected existing replenishment basis: schema=%', target_schema;
        END IF;
        SELECT jsonb_agg(jsonb_build_array(attname,atttypid,atttypmod,attnotnull,
                                          attidentity,attgenerated,attcollation) ORDER BY attnum)
          INTO target_columns FROM pg_attribute
         WHERE attrelid=target_oid AND attnum>0 AND NOT attisdropped;
        IF target_schema='public' THEN
            reference_columns := target_columns;
            IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid=target_oid
                            AND attname='id' AND atttypid='pg_catalog.uuid'::regtype AND attnotnull)
               OR NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid=target_oid
                               AND attname='version' AND atttypid='pg_catalog.int8'::regtype AND attnotnull) THEN
                RAISE EXCEPTION 'V130 unexpected purchase return identity/version columns';
            END IF;
        ELSIF target_columns IS DISTINCT FROM reference_columns THEN
            RAISE EXCEPTION 'V130 registered purchase return columns differ: schema=%', target_schema;
        END IF;
        SELECT count(*) INTO constraint_count FROM pg_constraint WHERE conrelid=target_oid;
        before_state := before_state || jsonb_build_object(target_schema,
            jsonb_build_object('oid',target_oid::BIGINT,'constraints',constraint_count));
    END LOOP;

    FOREACH target_schema IN ARRAY array_prepend('public'::TEXT, tenant_schemas) LOOP
        EXECUTE format('ALTER TABLE ONLY %I.purchase_return ADD COLUMN replenishment_basis JSONB', target_schema);
        EXECUTE format('COMMENT ON COLUMN %I.purchase_return.replenishment_basis IS %L', target_schema,
            'Server-owned purchase return replenishment basis; NULL on an audited return requires explicit historical review.');
    END LOOP;

    FOREACH target_schema IN ARRAY array_prepend('public'::TEXT, tenant_schemas) LOOP
        target_oid := to_regclass(format('%I.purchase_return', target_schema));
        SELECT count(*) INTO constraint_count FROM pg_constraint WHERE conrelid=target_oid;
        IF target_oid IS DISTINCT FROM ((before_state->target_schema->>'oid')::BIGINT)::OID
           OR constraint_count <> (before_state->target_schema->>'constraints')::BIGINT
           OR NOT EXISTS (
               SELECT 1 FROM pg_attribute a LEFT JOIN pg_attrdef d
                 ON d.adrelid=a.attrelid AND d.adnum=a.attnum
                WHERE a.attrelid=target_oid AND a.attname='replenishment_basis'
                  AND a.attnum>0 AND NOT a.attisdropped AND a.atttypid='pg_catalog.jsonb'::regtype
                  AND a.atttypmod=-1 AND NOT a.attnotnull AND a.attidentity='' AND a.attgenerated=''
                  AND d.oid IS NULL
           ) THEN
            RAISE EXCEPTION 'V130 replenishment basis column verification failed: schema=%', target_schema;
        END IF;
    END LOOP;
END
$migration$;

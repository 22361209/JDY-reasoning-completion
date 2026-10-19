-- Source-only candidate. Execute the entire pinned file with ON_ERROR_STOP=1.
-- The result is valid only after DO succeeds and the connection exits closed.
-- This tests receiver typmods, not the historical fixture SQL or business clauses.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL search_path = pg_catalog;
SET LOCAL statement_timeout = '5s';
SET LOCAL lock_timeout = '1s';

DO $a136_unit_typemod$
DECLARE
    p public.md_product%ROWTYPE;
    c public.stock_count_line%ROWTYPE;
    old_code CONSTANT text := 'A136_CURRENT_' || '5c10dd82f694406fb17277e012047778' || '_0_U';
    new_code CONSTANT text := 'A136U' || '5c10dd82f694406fb17277e012047778' || '_0';
    metadata_ok boolean;
    product_old_rejected boolean := false;
    snapshot_old_rejected boolean := false;
BEGIN
    IF pg_catalog.current_setting('transaction_read_only') IS DISTINCT FROM 'on'
       OR pg_catalog.current_setting('transaction_isolation') IS DISTINCT FROM 'repeatable read'
       OR pg_catalog.char_length(old_code) IS DISTINCT FROM 49
       OR pg_catalog.octet_length(old_code) IS DISTINCT FROM 49
       OR pg_catalog.char_length(new_code) IS DISTINCT FROM 39
       OR pg_catalog.octet_length(new_code) IS DISTINCT FROM 39 THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'A136_UNIT_TYPEMOD_SCOPE_REFUSED';
    END IF;

    -- pg_attribute is catalog metadata; neither public table's rows are read.
    -- varchar(n) stores n + VARHDRSZ (4) in atttypmod.
    SELECT pg_catalog.count(a.attnum) = 2
           AND COALESCE(pg_catalog.bool_and(
               a.atttypid = 'pg_catalog.varchar'::pg_catalog.regtype
               AND a.atttypmod = 44
           ), false)
      INTO metadata_ok
      FROM (VALUES
          ('public.md_product'::pg_catalog.regclass, 'unit'),
          ('public.stock_count_line'::pg_catalog.regclass, 'product_unit_snapshot')
      ) AS required(relid, column_name)
      LEFT JOIN pg_catalog.pg_attribute AS a
        ON a.attrelid = required.relid
       AND a.attname = required.column_name
       AND a.attnum > 0
       AND NOT a.attisdropped;
    IF metadata_ok IS DISTINCT FROM true THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'A136_UNIT_TYPEMOD_METADATA_REFUSED';
    END IF;

    BEGIN
        p.unit := old_code;
    EXCEPTION WHEN SQLSTATE '22001' THEN
        product_old_rejected := true;
    END;
    BEGIN
        c.product_unit_snapshot := old_code;
    EXCEPTION WHEN SQLSTATE '22001' THEN
        snapshot_old_rejected := true;
    END;
    IF product_old_rejected IS DISTINCT FROM true
       OR snapshot_old_rejected IS DISTINCT FROM true THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'A136_UNIT_TYPEMOD_OLD_RECEIVER_REFUSED';
    END IF;

    -- No explicit bounded-varchar cast: these are the actual row-field receivers.
    p.unit := new_code;
    c.product_unit_snapshot := new_code;
    IF p.unit IS DISTINCT FROM new_code
       OR c.product_unit_snapshot IS DISTINCT FROM new_code
       OR pg_catalog.char_length(p.unit) IS DISTINCT FROM 39
       OR pg_catalog.octet_length(p.unit) IS DISTINCT FROM 39
       OR pg_catalog.char_length(c.product_unit_snapshot) IS DISTINCT FROM 39
       OR pg_catalog.octet_length(c.product_unit_snapshot) IS DISTINCT FROM 39 THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'A136_UNIT_TYPEMOD_NEW_RECEIVER_REFUSED';
    END IF;
END;
$a136_unit_typemod$ LANGUAGE plpgsql;

-- Fixed booleans attest only the preceding successful DO in this transaction.
SELECT pg_catalog.json_build_object(
    'oldProductUnitRejected22001', true,
    'oldSnapshotRejected22001', true,
    'newProductUnitExact39', true,
    'newSnapshotExact39', true,
    'productUnitVarchar40', true,
    'snapshotVarchar40', true
) AS a136_unit_typemod_result;
ROLLBACK;

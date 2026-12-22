-- One canonical record per object. Exclude only Flyway metadata and extension internals.
WITH relations AS (
    SELECT * FROM pg_class WHERE relnamespace='public'::regnamespace
        AND relname <> 'flyway_schema_history' AND relkind IN ('r','p','S','v','m','f')
)
SELECT json_build_array('relation', relname, relkind, relpersistence, relrowsecurity, reloptions)
FROM relations
UNION ALL
SELECT json_build_array('column', relname, row_number() OVER (PARTITION BY relname ORDER BY attnum),
    attname, format_type(atttypid,atttypmod), attnotnull, pg_get_expr(adbin,adrelid),
    attidentity, attgenerated, attcollation::regcollation)
FROM relations r JOIN pg_attribute a ON a.attrelid=r.oid
LEFT JOIN pg_attrdef ON adrelid=r.oid AND adnum=attnum
WHERE attnum>0 AND NOT attisdropped
UNION ALL
SELECT json_build_array('constraint',relname,conname,pg_get_constraintdef(c.oid),convalidated)
FROM relations r JOIN pg_constraint c ON conrelid=r.oid
UNION ALL
SELECT json_build_array('index',relname,pg_get_indexdef(indexrelid),indisvalid)
FROM relations r JOIN pg_index ON indrelid=r.oid
UNION ALL
SELECT json_build_array('trigger',relname,pg_get_triggerdef(t.oid),tgenabled)
FROM relations r JOIN pg_trigger t ON tgrelid=r.oid WHERE NOT tgisinternal
UNION ALL
SELECT json_build_array('sequence',relname,seqtypid::regtype,seqstart,seqincrement,
    seqmax,seqmin,seqcache,seqcycle)
FROM relations r JOIN pg_sequence ON seqrelid=r.oid
UNION ALL
SELECT json_build_array('function',pg_get_functiondef(p.oid))
FROM pg_proc p WHERE pronamespace='public'::regnamespace
AND NOT EXISTS (SELECT FROM pg_depend WHERE classid='pg_proc'::regclass AND objid=p.oid AND deptype='e')
UNION ALL
SELECT json_build_array('extension',extname,extversion) FROM pg_extension;

-- Run with psql -X -v ON_ERROR_STOP=1 -f scripts/check-default-accounts.sql
\set ON_ERROR_STOP on
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SELECT current_database(), current_user;
SELECT username AS enabled_seed_account
FROM public.sys_user
WHERE enabled AND lower(username) IN ('admin', 'warehouse', 'finance')
ORDER BY username;

DO $check$
BEGIN
    IF EXISTS (
        SELECT 1 FROM public.sys_user
        WHERE enabled AND lower(username) IN ('admin', 'warehouse', 'finance')
    ) THEN
        RAISE EXCEPTION 'Deployment blocked: disable enabled V20 accounts before exposing ERP';
    END IF;
END;
$check$;
COMMIT;

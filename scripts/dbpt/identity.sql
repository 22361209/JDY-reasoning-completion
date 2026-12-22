-- Resolve role from database. Reject any other naming scheme.
SELECT 1 / (:'db' ~ '^erp_(platform|t_[0-9a-f]{32})$')::int AS valid,
       CASE WHEN :'db' = 'erp_platform' THEN 'erp_platform_runtime'
            ELSE :'db' || '_rt' END AS runtime
\gset

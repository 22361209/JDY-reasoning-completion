ALTER TABLE md_import_batch
    DROP CONSTRAINT ck_md_import_batch_type,
    ADD CONSTRAINT ck_md_import_batch_type CHECK (import_type IN
        ('product','productCategory','unit','customer','supplier','warehouse','employee',
         'financialAccount','productName','bom','bomUpgrade','productVehicle','productOe',
         'customerMaterialPrice','supplierMaterialPrice')),
    ADD COLUMN partner_price_plan jsonb,
    ADD CONSTRAINT ck_md_import_partner_price CHECK (
        CASE WHEN import_type IN ('customerMaterialPrice','supplierMaterialPrice') THEN
            partner_price_plan IS NOT NULL AND jsonb_typeof(partner_price_plan)='object'
            AND partner_price_plan <> '{}'::jsonb AND fitment_mode IS NULL
            AND fitment_plan IS NULL AND bom_summary IS NULL
        ELSE partner_price_plan IS NULL END
    );

ALTER TABLE md_import_batch
    DROP CONSTRAINT ck_md_import_batch_status,
    DROP CONSTRAINT ck_md_import_batch_state,
    ADD CONSTRAINT ck_md_import_batch_status CHECK (
        status IN ('VALIDATED','INVALID','STALE','FAILED','EXPIRED')
        OR status = CASE WHEN partner_price_plan IS NULL THEN 'COMMITTED' ELSE 'CONFIRMED' END),
    ADD CONSTRAINT ck_md_import_batch_state CHECK (((((status)::text = 'VALIDATED'::text) AND (total_rows > 0) AND (valid_rows = total_rows) AND (error_rows = 0) AND (committed_rows = 0) AND (committed_at IS NULL) AND (jsonb_array_length(rows_payload) > 0)) OR ((status IN ('INVALID', 'STALE', 'FAILED')) AND (committed_rows = 0) AND (committed_at IS NULL)) OR (((status)::text IN ('COMMITTED','CONFIRMED')) AND (total_rows > 0) AND (valid_rows = total_rows) AND (error_rows = 0) AND (committed_rows = total_rows) AND (committed_at IS NOT NULL) AND (rows_payload = '[]'::jsonb) AND (payload_cleared_at IS NOT NULL)) OR (((status)::text = 'EXPIRED'::text) AND (committed_rows = 0) AND (committed_at IS NULL) AND (rows_payload = '[]'::jsonb) AND (payload_cleared_at IS NOT NULL))));

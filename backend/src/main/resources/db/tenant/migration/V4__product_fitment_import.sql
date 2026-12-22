ALTER TABLE md_import_batch
    DROP CONSTRAINT ck_md_import_batch_type,
    ADD CONSTRAINT ck_md_import_batch_type CHECK (import_type IN
        ('product','productCategory','unit','customer','supplier','warehouse','employee',
         'financialAccount','productName','bom','bomUpgrade','productVehicle','productOe')),
    ADD COLUMN fitment_mode varchar(16),
    ADD COLUMN fitment_plan jsonb,
    ADD CONSTRAINT ck_md_import_fitment CHECK (
        CASE WHEN import_type IN ('productVehicle','productOe') THEN
            fitment_mode IS NOT NULL AND fitment_mode IN ('ADD','MERGE','REPLACE')
            AND fitment_plan IS NOT NULL AND jsonb_typeof(fitment_plan)='object' AND bom_summary IS NULL
        ELSE fitment_mode IS NULL AND fitment_plan IS NULL END
    );

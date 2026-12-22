ALTER TABLE md_import_batch DROP CONSTRAINT ck_md_import_batch_type,
    ADD CONSTRAINT ck_md_import_batch_type CHECK (import_type IN
    ('product','productCategory','unit','customer','supplier','warehouse','employee',
     'financialAccount','productName','bom','bomUpgrade'));
CREATE INDEX idx_import_committed_hash ON md_import_batch(account_set_id,file_sha256)
    WHERE status='COMMITTED';
ALTER TABLE md_import_batch ADD COLUMN bom_summary text;

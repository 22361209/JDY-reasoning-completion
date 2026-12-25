ALTER TABLE sys_print_template_revision
    DROP CONSTRAINT sys_print_template_revision_schema_version_check,
    ADD CONSTRAINT sys_print_template_revision_schema_version_check CHECK (schema_version IN (1, 2));

ALTER TABLE sys_print_template ADD COLUMN archived_at timestamptz;

ALTER TABLE sys_print_template
    ADD version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
    ADD published_revision_no integer,
    ADD draft_revision_no integer,
    ADD updated_by varchar(120) NOT NULL DEFAULT '',
    ADD builtin_pointer boolean NOT NULL DEFAULT false;

CREATE TABLE sys_print_template_revision (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    template_id uuid NOT NULL REFERENCES sys_print_template(id) ON DELETE RESTRICT,
    revision_no integer NOT NULL CHECK (revision_no >= 1),
    schema_version integer NOT NULL CHECK (schema_version = 1),
    status varchar(16) NOT NULL CHECK (status IN ('DRAFT','PUBLISHED')),
    layout_json jsonb NOT NULL,
    change_summary varchar(240) NOT NULL DEFAULT '',
    created_by varchar(120) NOT NULL DEFAULT '',
    published_by varchar(120),
    created_at timestamptz NOT NULL DEFAULT now(),
    published_at timestamptz,
    CHECK ((status='PUBLISHED' AND published_by IS NOT NULL AND btrim(published_by)<>'' AND published_at IS NOT NULL)
        OR (status='DRAFT' AND published_by IS NULL AND published_at IS NULL)),
    UNIQUE (template_id, revision_no)
);
CREATE INDEX print_revision_status ON sys_print_template_revision(template_id,status);

CREATE FUNCTION protect_print_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.status = 'PUBLISHED' THEN
        RAISE EXCEPTION 'Published revision is immutable';
    END IF;
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
END
$$;
CREATE TRIGGER print_revision_guard BEFORE UPDATE OR DELETE ON sys_print_template_revision
    FOR EACH ROW EXECUTE FUNCTION protect_print_revision();

ALTER TABLE sys_print_template
    ADD CHECK (published_revision_no IS NULL OR published_revision_no >= 1),
    ADD CHECK (draft_revision_no IS NULL OR draft_revision_no >= 1),
    ADD FOREIGN KEY (id,published_revision_no) REFERENCES sys_print_template_revision(template_id,revision_no),
    ADD FOREIGN KEY (id,draft_revision_no) REFERENCES sys_print_template_revision(template_id,revision_no) ON UPDATE CASCADE;

CREATE UNIQUE INDEX uq_sys_print_template_builtin_pointer ON sys_print_template
    (document_type, COALESCE(role_code,'*')) WHERE builtin_pointer;

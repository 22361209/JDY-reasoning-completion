-- One physical database per account set. Platform identities never become tenant FKs.
CREATE TABLE sys_user_workbench_pref (
    user_id uuid PRIMARY KEY,
    pinned_entries jsonb NOT NULL CHECK (
        jsonb_typeof(pinned_entries) = 'array' AND jsonb_array_length(pinned_entries) <= 80
    ),
    visible_sections jsonb NOT NULL CHECK (jsonb_typeof(visible_sections) = 'object'),
    updated_at timestamptz NOT NULL DEFAULT now(),
    version BIGINT NOT NULL DEFAULT 0,
    last_request_id uuid,
    last_request_digest bytea
);

-- One physical database per account set. Platform identities never become tenant FKs.
CREATE TABLE sys_user_workbench_pref (
    user_id uuid PRIMARY KEY,
    pinned_entries jsonb NOT NULL CHECK (
        jsonb_typeof(pinned_entries) = 'array' AND jsonb_array_length(pinned_entries) <= 80
    ),
    visible_sections jsonb NOT NULL CHECK (jsonb_typeof(visible_sections) = 'object'),
    updated_at timestamptz NOT NULL DEFAULT now(),
    version BIGINT NOT NULL DEFAULT 0
);

-- Immutable result of each successful command, including the resolved defaults of a reset.
CREATE TABLE sys_user_workbench_pref_request (
    user_id uuid NOT NULL,
    request_id uuid NOT NULL,
    request_digest bytea NOT NULL,
    version bigint NOT NULL,
    pinned_entries jsonb NOT NULL,
    visible_sections jsonb NOT NULL,
    PRIMARY KEY (user_id, request_id)
);

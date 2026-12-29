CREATE TABLE sys_api_token (
    id uuid PRIMARY KEY,
    name varchar(120) NOT NULL,
    token_prefix varchar(24) NOT NULL,
    token_hash varchar(64) NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
    account_set_id uuid NOT NULL REFERENCES sys_account_set(id),
    role_code varchar(64) NOT NULL REFERENCES sys_role(code) CHECK (role_code <> 'ADMIN'),
    scopes text NOT NULL CHECK (jsonb_typeof(scopes::jsonb) = 'array' AND jsonb_array_length(scopes::jsonb) > 0),
    allow_write_draft boolean NOT NULL DEFAULT false,
    rate_limit_per_min int NOT NULL DEFAULT 60 CHECK (rate_limit_per_min BETWEEN 1 AND 600),
    expires_at timestamptz,
    revoked_at timestamptz,
    revoked_by uuid,
    last_used_at timestamptz,
    last_used_ip varchar(64),
    -- Shared by all application instances. last_used_at identifies the minute.
    minute_calls int NOT NULL DEFAULT 0 CHECK (minute_calls BETWEEN 0 AND 600),
    created_by uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    version bigint NOT NULL DEFAULT 0,
    CHECK ((revoked_at IS NULL) = (revoked_by IS NULL))
);
CREATE INDEX sys_api_token_account ON sys_api_token(account_set_id);
CREATE INDEX sys_api_token_role ON sys_api_token(role_code);

-- Engineering data survives business resets, like BOMs and quality specifications.
CREATE TABLE welding_sop (
 product_id uuid PRIMARY KEY REFERENCES md_product(id),
 revision bigint NOT NULL DEFAULT 0 CHECK (revision >= 0)
);
-- Each successful edit is an immutable audit snapshot and idempotency receipt.
CREATE TABLE welding_sop_revision (
 product_id uuid REFERENCES welding_sop(product_id), revision bigint CHECK (revision > 0),
 edition integer NOT NULL CHECK (edition > 0), actor uuid NOT NULL, request_id uuid NOT NULL,
 fingerprint text NOT NULL CHECK (length(fingerprint)=64), published boolean NOT NULL,
 bom_id uuid NOT NULL, bom_revision text NOT NULL, content jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(product_id,revision), UNIQUE(actor,request_id), UNIQUE(product_id,revision,edition)
);
CREATE TABLE welding_sop_version (
 product_id uuid, edition integer, revision bigint NOT NULL,
 status text NOT NULL CHECK(status IN ('DRAFT','PUBLISHED','OBSOLETE')),
 PRIMARY KEY(product_id,edition),
 FOREIGN KEY(product_id,revision,edition) REFERENCES welding_sop_revision(product_id,revision,edition)
);
CREATE UNIQUE INDEX welding_sop_current ON welding_sop_version(product_id) WHERE status='PUBLISHED';
CREATE UNIQUE INDEX welding_sop_draft ON welding_sop_version(product_id) WHERE status='DRAFT';
CREATE TABLE welding_sop_file (
 id uuid PRIMARY KEY, product_id uuid NOT NULL, revision bigint NOT NULL, photo_id uuid NOT NULL,
 mime text NOT NULL CHECK(mime IN ('image/jpeg','image/png','image/webp')),
 bytes integer NOT NULL CHECK(bytes BETWEEN 1 AND 400000),
 sha256 text NOT NULL CHECK(length(sha256)=64), UNIQUE(product_id,photo_id),
 FOREIGN KEY(product_id,revision) REFERENCES welding_sop_revision(product_id,revision)
);
CREATE TABLE welding_sop_step (
 product_id uuid, revision bigint, line_no integer CHECK(line_no>0),
 title text NOT NULL, key_points text NOT NULL, hint text, photo_id uuid,
 PRIMARY KEY(product_id,revision,line_no),
 FOREIGN KEY(product_id,revision) REFERENCES welding_sop_revision(product_id,revision),
 FOREIGN KEY(product_id,photo_id) REFERENCES welding_sop_file(product_id,photo_id)
);

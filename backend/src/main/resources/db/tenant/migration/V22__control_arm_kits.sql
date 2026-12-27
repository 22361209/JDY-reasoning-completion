-- Independent sales kits. A kit has no stock account. Only its components are posted.
CREATE TABLE sales_kit (
 id uuid PRIMARY KEY, code varchar(80) NOT NULL UNIQUE,
 version bigint NOT NULL CHECK(version>0),
 revision bigint NOT NULL CHECK(revision BETWEEN 1 AND version)
);
CREATE TABLE sales_kit_revision (
 kit_id uuid REFERENCES sales_kit, revision bigint NOT NULL,
 name varchar(200) NOT NULL, customer_code varchar(120) NOT NULL,
 published boolean NOT NULL, PRIMARY KEY(kit_id,revision)
);
CREATE TABLE sales_kit_part (
 kit_id uuid NOT NULL, revision bigint NOT NULL, product_id uuid REFERENCES md_product,
 line_no smallint NOT NULL CHECK(line_no BETWEEN 1 AND 64),
 source text NOT NULL CHECK(source IN ('made','purchased','carton','packaging')),
 per_kit numeric(16,4) NOT NULL CHECK(per_kit>0 AND (source<>'carton' OR per_kit=1)),
 position_name varchar(120) NOT NULL,
 PRIMARY KEY(kit_id,revision,product_id), UNIQUE(kit_id,revision,line_no),
 FOREIGN KEY(kit_id,revision) REFERENCES sales_kit_revision
);
CREATE UNIQUE INDEX sales_kit_carton ON sales_kit_part(kit_id,revision) WHERE source='carton';
CREATE TABLE sales_kit_offer (
 kit_id uuid NOT NULL, revision bigint NOT NULL, product_id uuid NOT NULL,
 supplier_id uuid REFERENCES md_supplier, slot smallint NOT NULL CHECK(slot BETWEEN 1 AND 3),
 price numeric(20,8) NOT NULL CHECK(price>=0), days integer CHECK(days>=0), preferred boolean NOT NULL,
 PRIMARY KEY(kit_id,revision,product_id,supplier_id), UNIQUE(kit_id,revision,product_id,slot),
 FOREIGN KEY(kit_id,revision,product_id) REFERENCES sales_kit_part
);
CREATE UNIQUE INDEX sales_kit_preferred ON sales_kit_offer(kit_id,revision,product_id) WHERE preferred;
CREATE TABLE sales_kit_receipt (
 request_id uuid PRIMARY KEY, actor uuid NOT NULL, fingerprint text NOT NULL,
 result jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE sales_kit_dispatch (
 id uuid PRIMARY KEY, kit_id uuid NOT NULL, revision bigint NOT NULL,
 warehouse_id uuid NOT NULL REFERENCES md_warehouse, boxes integer NOT NULL CHECK(boxes>0),
 counted jsonb NOT NULL CHECK(jsonb_array_length(counted)=boxes),
 bill_no varchar(64) UNIQUE NOT NULL, audited_by uuid NOT NULL, audited_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(kit_id,revision) REFERENCES sales_kit_revision
);
CREATE TABLE sales_kit_dispatch_line (
 id uuid PRIMARY KEY, dispatch_id uuid NOT NULL REFERENCES sales_kit_dispatch,
 product_id uuid NOT NULL REFERENCES md_product, qty numeric(18,4) NOT NULL CHECK(qty>0),
 UNIQUE(dispatch_id,product_id)
);

CREATE INDEX sales_kit_dispatch_kit ON sales_kit_dispatch(kit_id);
CREATE INDEX sales_kit_receipt_last_split ON sales_kit_receipt
    ((result->>'kit'), (result->>'warehouse'), ((result->>'version')::bigint) DESC)
    WHERE result->>'groups' IS NOT NULL;

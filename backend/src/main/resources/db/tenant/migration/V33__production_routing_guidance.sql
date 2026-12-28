-- Like BOMs, these are engineering master data and survive a business reset.
CREATE TABLE prod_routing (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 code varchar(80) NOT NULL UNIQUE CHECK (btrim(code) <> ''),
 name varchar(160) NOT NULL CHECK (btrim(name) <> ''),
 is_template boolean NOT NULL,
 status text NOT NULL CHECK (status IN ('ENABLED','DISABLED')),
 version bigint NOT NULL DEFAULT 0 CHECK (version >= 0),
 remark varchar(1000) NOT NULL DEFAULT '',
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 created_by uuid NOT NULL, updated_by uuid NOT NULL
);

CREATE TABLE prod_routing_step (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 routing_id uuid NOT NULL REFERENCES prod_routing(id),
 seq integer NOT NULL CHECK (seq > 0),
 step_name varchar(120) NOT NULL CHECK (btrim(step_name) <> ''),
 exec_mode text NOT NULL CHECK (exec_mode IN ('IN_HOUSE','OUTSOURCE')),
 workshop varchar(120) NOT NULL DEFAULT '',
 vendor_id uuid REFERENCES md_supplier(id),
 next_destination varchar(200) NOT NULL CHECK (btrim(next_destination) <> ''),
 work_instruction varchar(500) NOT NULL DEFAULT '',
 sop_id uuid REFERENCES welding_sop(product_id),
 UNIQUE (routing_id,seq),
 CHECK ((exec_mode='IN_HOUSE' AND vendor_id IS NULL AND btrim(workshop)<>'')
     OR (exec_mode='OUTSOURCE' AND workshop=''))
);

CREATE TABLE prod_product_routing (
 product_id uuid PRIMARY KEY REFERENCES md_product(id),
 routing_id uuid NOT NULL REFERENCES prod_routing(id),
 updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid NOT NULL
);
CREATE INDEX prod_product_routing_lookup ON prod_product_routing(routing_id,product_id);

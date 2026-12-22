CREATE FUNCTION vehicle_key_v1(value text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
 SELECT upper(trim(regexp_replace(normalize(coalesce(value,''), NFKC), '[[:space:]]+', ' ', 'g')))
$$;
CREATE FUNCTION oe_key_v1(value text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
 SELECT upper(regexp_replace(normalize(coalesce(value,''), NFKC), '[[:space:]./_\\‐‑‒–—―−-]+', '', 'g'))
$$;

CREATE TABLE md_vehicle_model (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    version bigint NOT NULL DEFAULT 0 CHECK(version>=0),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    created_by uuid, updated_by uuid,
    name_zh varchar(160) NOT NULL,
    zh_key text GENERATED ALWAYS AS (vehicle_key_v1(name_zh)) STORED NOT NULL,
    name_en varchar(160) NOT NULL,
    en_key text GENERATED ALWAYS AS (vehicle_key_v1(name_en)) STORED NOT NULL,
    aliases text[] NOT NULL DEFAULT '{}',
    enabled boolean NOT NULL DEFAULT true,
    CHECK(zh_key<>'' AND en_key<>''),
    UNIQUE(zh_key,en_key)
);
CREATE INDEX model_aliases ON md_vehicle_model USING gin(aliases);
CREATE INDEX model_english ON md_vehicle_model(en_key);

CREATE TABLE md_product_vehicle (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    version bigint NOT NULL DEFAULT 0 CHECK(version>=0),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    created_by uuid, updated_by uuid,
    product_id uuid NOT NULL REFERENCES md_product(id) ON DELETE CASCADE,
    is_primary boolean NOT NULL DEFAULT false,
    sort_no integer NOT NULL DEFAULT 0 CHECK(sort_no>=0),
    remark varchar(500),
    name_zh varchar(160),
    zh_key text GENERATED ALWAYS AS (vehicle_key_v1(name_zh)) STORED NOT NULL,
    name_en varchar(160),
    en_key text GENERATED ALWAYS AS (vehicle_key_v1(name_en)) STORED NOT NULL,
    model_id uuid REFERENCES md_vehicle_model(id) ON DELETE RESTRICT,
    CHECK(zh_key<>'' OR en_key<>''),
    UNIQUE(product_id,zh_key,en_key)
);
CREATE UNIQUE INDEX vehicle_model_once ON md_product_vehicle(product_id,model_id) WHERE model_id IS NOT NULL;
CREATE INDEX vehicle_model_usage ON md_product_vehicle(model_id,product_id);
CREATE INDEX vehicle_chinese ON md_product_vehicle(zh_key,product_id);
CREATE INDEX vehicle_english ON md_product_vehicle(en_key,product_id);
CREATE UNIQUE INDEX product_vehicle_primary ON md_product_vehicle(product_id) WHERE is_primary;
CREATE INDEX product_vehicle_sort ON md_product_vehicle(product_id,sort_no,id);

CREATE TABLE md_product_oe (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    version bigint NOT NULL DEFAULT 0 CHECK(version>=0),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    created_by uuid, updated_by uuid,
    product_id uuid NOT NULL REFERENCES md_product(id) ON DELETE CASCADE,
    is_primary boolean NOT NULL DEFAULT false,
    sort_no integer NOT NULL DEFAULT 0 CHECK(sort_no>=0),
    remark varchar(500),
    oe_no varchar(120) NOT NULL,
    oe_no_norm text GENERATED ALWAYS AS (oe_key_v1(oe_no)) STORED NOT NULL CHECK(oe_no_norm<>''),
    UNIQUE(product_id,oe_no_norm)
);
CREATE INDEX oe_lookup ON md_product_oe(oe_no_norm,product_id);
CREATE INDEX oe_prefix ON md_product_oe(oe_no_norm text_pattern_ops);
CREATE UNIQUE INDEX product_oe_primary ON md_product_oe(product_id) WHERE is_primary;
CREATE INDEX product_oe_sort ON md_product_oe(product_id,sort_no,id);

-- Separator-only legacy values must be reviewed before opening the tenant.
DO $$ BEGIN
 IF EXISTS (SELECT FROM md_product WHERE vehicle_key_v1(oe_no)<>'' AND oe_key_v1(oe_no)='') THEN
   RAISE EXCEPTION 'Review legacy OE separators before migration';
 END IF;
END $$;
UPDATE md_product SET oe_no=NULL WHERE oe_no IS NOT NULL AND vehicle_key_v1(oe_no)='';
INSERT INTO md_product_oe(product_id,oe_no,is_primary)
SELECT id,oe_no,true FROM md_product WHERE oe_no IS NOT NULL
ON CONFLICT(product_id,oe_no_norm) DO NOTHING;

DO $$ BEGIN
 IF EXISTS (
    SELECT FROM md_product p LEFT JOIN md_product_oe o ON o.product_id=p.id AND o.is_primary
    WHERE p.oe_no IS DISTINCT FROM o.oe_no
 ) THEN RAISE EXCEPTION 'Primary OE backfill mismatch';
 END IF;
END $$;

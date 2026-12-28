ALTER TABLE md_product ADD COLUMN catalog_visible boolean NOT NULL DEFAULT false;

-- UNION also terminates on a historical parent cycle.
CREATE FUNCTION catalog_default_categories() RETURNS SETOF uuid
LANGUAGE sql STABLE AS $$
    WITH RECURSIVE finished(id, code) AS (
        SELECT id, code FROM md_product_category WHERE code = 'CPZC'
        UNION
        SELECT c.id, c.code FROM md_product_category c JOIN finished p ON c.parent_code = p.code
    )
    SELECT id FROM finished
$$;

UPDATE md_product SET catalog_visible = true
WHERE product_category_id IN (SELECT catalog_default_categories());

CREATE TABLE export_template (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    business_type varchar(64) NOT NULL DEFAULT 'PRODUCT_CATALOG',
    name varchar(80) NOT NULL CHECK (btrim(name) <> ''),
    language varchar(2) NOT NULL CHECK (language IN ('zh','en')),
    heading varchar(160) NOT NULL,
    logo text NOT NULL DEFAULT '' CHECK (length(logo) <= 350000),
    contact varchar(240) NOT NULL DEFAULT '',
    columns_json jsonb NOT NULL CHECK (jsonb_typeof(columns_json)='array'),
    include_price boolean NOT NULL DEFAULT false,
    include_packaging boolean NOT NULL DEFAULT false,
    enabled boolean NOT NULL DEFAULT true,
    is_default boolean NOT NULL DEFAULT false CHECK (NOT is_default OR enabled),
    version bigint NOT NULL DEFAULT 0,
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (business_type, language, name)
);
CREATE UNIQUE INDEX export_template_default ON export_template(business_type, language) WHERE is_default;

INSERT INTO export_template(name,language,heading,contact,columns_json,is_default)
SELECT name,lang,title,footer,'["bld","photo","brand","name","models","oe1","oe2","price","packQty","net","gross","box","bag","volume"]'::jsonb,true
FROM (VALUES ('BLD 中文品牌版','zh','BLD   |   产品目录','BLD   ·   询价与订货请联系销售代表'),
             ('BLD English','en','BLD   |   PRODUCT CATALOG','BLD   ·   Contact your sales representative for orders and enquiries'))
     AS presets(name,lang,title,footer);

-- Master and system configuration survive business data clearing. Keep their receipts too.
CREATE TABLE catalog_write_receipt (
    actor_id uuid NOT NULL,
    request_id uuid NOT NULL,
    operation varchar(32) NOT NULL,
    payload_hash bytea NOT NULL,
    result jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (actor_id, request_id)
);

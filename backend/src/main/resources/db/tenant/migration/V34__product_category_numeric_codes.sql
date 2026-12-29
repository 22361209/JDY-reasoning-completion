ALTER TABLE md_product_category
    ADD COLUMN default_catalog_visible boolean NOT NULL DEFAULT false;

-- Snapshot the V31 root and its complete subtree before changing any codes.
UPDATE md_product_category SET default_catalog_visible = true
WHERE id IN (SELECT catalog_default_categories());

CREATE OR REPLACE FUNCTION catalog_default_categories() RETURNS SETOF uuid
LANGUAGE sql STABLE AS $$
    WITH RECURSIVE visible(id, code) AS (
        SELECT id, code FROM md_product_category WHERE default_catalog_visible
        UNION
        SELECT c.id, c.code FROM md_product_category c JOIN visible p ON c.parent_code = p.code
    )
    SELECT id FROM visible
$$;

-- Phase 1: materialize a disjoint, one-to-one map. Reserve numeric values even
-- when their spelling differs (1, 01, 001). N candidates suffice for N rows.
CREATE TEMP TABLE v34_category_map ON COMMIT DROP AS
WITH legacy AS (
    SELECT id, code, row_number() OVER (ORDER BY
        -- V1 seed identities in original order, independent of editable labels and legacy sorting.
        array_position(ARRAY[
            '71a19b7e-07c0-4a47-a37e-da9aa9d356e6'::uuid,
            '0da89681-711e-4f00-a90d-5fe95549a36a'::uuid,
            'd9c16720-8b90-4e9e-8aa7-22c103eb86c4'::uuid,
            '298fcf3f-3f8c-425f-837c-802d99754d83'::uuid,
            '432e80be-222b-4b87-bc31-0453d8ba4aae'::uuid,
            '81c23021-a65b-44bc-9582-d27a326d8105'::uuid,
            '67af57eb-93ed-498b-880e-d406ce06b929'::uuid,
            'fe595c41-89bb-4006-9366-bd8a3ad3b259'::uuid,
            'ec91ad09-d35d-48e5-ae34-e6e0344883c1'::uuid,
            '310f2e78-c12b-4dad-99f9-37b58370ba38'::uuid,
            '851a0e91-f363-4f0d-8b6a-52acc5c976cd'::uuid,
            '36a5e6ed-c814-4072-8587-9dbd118e7d72'::uuid,
            'd3dfcb3a-e3f9-4113-b5b1-d15b79381641'::uuid,
            'adc555cd-885a-47cc-bd44-3c58133dfaee'::uuid,
            'e7486bf3-9749-4494-8d1d-56eb2e93e082'::uuid
        ], id) NULLS LAST,
        sort_no, code COLLATE "C", id) AS pos
    FROM md_product_category WHERE code !~ '^[0-9]+$'
), reserved AS MATERIALIZED (
    SELECT code::numeric AS value FROM md_product_category WHERE code ~ '^[0-9]+$'
), available AS (
    SELECT n, row_number() OVER (ORDER BY n) AS pos
    FROM generate_series(1::bigint, (SELECT count(*) FROM md_product_category)) AS g(n)
    WHERE NOT EXISTS (SELECT FROM reserved WHERE value = n)
)
SELECT id, code AS old_code, lpad(n::text, greatest(3, length(n::text)), '0') AS new_code
FROM legacy JOIN available USING (pos);

-- Phase 2: parent_code is the only code reference. Products and name scopes
-- reference the unchanged UUID. Never rewrite material visibility or documents.
UPDATE md_product_category c SET parent_code = m.new_code
FROM v34_category_map m WHERE c.parent_code = m.old_code;
UPDATE md_product_category c SET code = m.new_code
FROM v34_category_map m WHERE c.id = m.id;
ALTER TABLE md_product_category ADD CONSTRAINT md_product_category_numeric_code
    CHECK (code ~ '^[0-9]+$');

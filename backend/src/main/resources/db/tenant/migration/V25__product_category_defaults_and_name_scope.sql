ALTER TABLE md_product_category
    ADD COLUMN default_is_purchase boolean,
    ADD COLUMN default_is_sale boolean,
    ADD COLUMN default_is_inventory boolean,
    ADD COLUMN default_is_produce boolean,
    ADD COLUMN default_is_subcontract boolean,
    ADD COLUMN default_unit_code varchar(80) REFERENCES md_unit(code),
    ADD COLUMN default_warehouse_code varchar(80) REFERENCES md_warehouse(code);

ALTER TABLE md_product_name ADD COLUMN is_universal boolean NOT NULL DEFAULT true;

CREATE TABLE md_product_name_category (
    name_id uuid NOT NULL REFERENCES md_product_name(id),
    category_id uuid NOT NULL REFERENCES md_product_category(id),
    PRIMARY KEY (name_id, category_id)
);
CREATE INDEX idx_md_product_name_category_category_name ON md_product_name_category(category_id, name_id);

-- Preserve historical values and a read-only compatibility projection for document snapshots.
ALTER TABLE md_product RENAME COLUMN net_weight TO net_weight_kg;
ALTER TABLE md_product RENAME COLUMN gross_weight TO gross_weight_kg;
ALTER TABLE md_product
 ALTER COLUMN net_weight_kg TYPE numeric(24,8),
 ALTER COLUMN gross_weight_kg TYPE numeric(24,8);
ALTER TABLE md_product
 ADD net_weight numeric(24,8) GENERATED ALWAYS AS (net_weight_kg) STORED,
 ADD gross_weight numeric(24,8) GENERATED ALWAYS AS (gross_weight_kg) STORED,
 ADD pack_qty integer CHECK(pack_qty>0),
 ADD outer_box_spec varchar(60), ADD inner_bag_spec varchar(60),
 ADD unit_volume_cbm numeric(18,8) CHECK(unit_volume_cbm>=0 AND unit_volume_cbm<'NaN'),
 ADD CHECK(net_weight_kg>=0 AND net_weight_kg<'NaN'),
 ADD CHECK(gross_weight_kg>=0 AND gross_weight_kg<'NaN');

-- Preserve inconsistent legacy measurements during upgrade, but enforce every future write.
ALTER TABLE md_product ADD CONSTRAINT md_product_weight_order
 CHECK(gross_weight_kg>=net_weight_kg) NOT VALID;

ALTER TABLE md_product_oe ADD number_kind varchar(5) NOT NULL DEFAULT 'OE'
 CHECK(number_kind IN ('OE','BRAND'));

CREATE TABLE sales_catalog_profile (
 product_id uuid PRIMARY KEY REFERENCES md_product(id),
 brand_series varchar(120), brand_series_en varchar(120),
 item_name_en varchar(200), item_name_zh varchar(200),
 product_state varchar(80), product_state_en varchar(80),
 standard_catalog_price numeric(18,6) CHECK(standard_catalog_price>=0 AND standard_catalog_price<'NaN'),
 catalog_visible_zh boolean NOT NULL DEFAULT true, catalog_visible_en boolean NOT NULL DEFAULT true,
 version bigint NOT NULL DEFAULT 1 CHECK(version>0), updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE SEQUENCE sales_prospect_no;
CREATE TABLE sales_prospect (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 code text NOT NULL UNIQUE DEFAULT ('POT-' || to_char(nextval('sales_prospect_no'),'FM9999999999999990000')),
 short_name varchar(120) NOT NULL,
 name_key text GENERATED ALWAYS AS (vehicle_key_v1(short_name)) STORED UNIQUE NOT NULL CHECK(name_key<>''),
 country_region varchar(160) NOT NULL CHECK(btrim(country_region)<>''),
 contact_info varchar(120) NOT NULL CHECK(btrim(contact_info)<>''),
 owner_user_id uuid NOT NULL, status text NOT NULL DEFAULT 'ACTIVE' CHECK(status IN ('ACTIVE','PROMOTED','DISABLED')),
 promoted_customer_id uuid UNIQUE REFERENCES md_customer(id),
 CHECK((status='PROMOTED')=(promoted_customer_id IS NOT NULL)),
 version bigint NOT NULL DEFAULT 0 CHECK(version>=0),
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sales_inquiry_record (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 customer_type text NOT NULL CHECK(customer_type IN ('CUSTOMER','PROSPECT','TEMP')),
 customer_id uuid REFERENCES md_customer(id), prospect_id uuid REFERENCES sales_prospect(id),
 temp_customer_note varchar(500),
 CHECK ((customer_type='CUSTOMER')=(customer_id IS NOT NULL)
    AND (customer_type='PROSPECT')=(prospect_id IS NOT NULL)
    AND (customer_type='TEMP' OR temp_customer_note IS NULL)),
 mode text NOT NULL CHECK(mode IN ('UNPRICED','TAX_INCLUDED','TAX_EXCLUDED','USD')),
 exchange_rate numeric(18,8), tax_rate numeric(8,4) NOT NULL DEFAULT 0.1 CHECK(tax_rate=0.1),
 CHECK((mode='USD')=(exchange_rate IS NOT NULL) AND exchange_rate>0 AND exchange_rate<'NaN'),
 summary jsonb NOT NULL, snapshot jsonb NOT NULL, created_by uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX inquiry_prospect_history ON sales_inquiry_record(prospect_id,created_at);
CREATE INDEX inquiry_customer_history ON sales_inquiry_record(customer_id,created_at);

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
 ADD unit_volume_cbm numeric(18,8) CHECK(unit_volume_cbm>=0 AND unit_volume_cbm<'NaN');

ALTER TABLE md_product
 ADD CHECK(net_weight_kg>=0 AND net_weight_kg<'NaN') NOT VALID,
 ADD CHECK(gross_weight_kg>=0 AND gross_weight_kg<'NaN') NOT VALID;

-- Legacy ratios must not block unrelated lifecycle operations.
CREATE FUNCTION check_product_weight_order() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.gross_weight_kg < NEW.net_weight_kg THEN
   RAISE EXCEPTION 'md_product_weight_order' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER md_product_weight_order BEFORE INSERT OR UPDATE OF net_weight_kg, gross_weight_kg
 ON md_product FOR EACH ROW EXECUTE FUNCTION check_product_weight_order();

DROP TRIGGER trg_fill_product_material_snapshot_attrs ON delivery_notice_line;
ALTER TABLE delivery_notice_line ALTER net_weight_snapshot TYPE numeric(24,8), ALTER gross_weight_snapshot TYPE numeric(24,8);
CREATE TRIGGER trg_fill_product_material_snapshot_attrs BEFORE INSERT OR UPDATE OF product_id, product_unit_snapshot, net_weight_snapshot, gross_weight_snapshot ON public.delivery_notice_line FOR EACH ROW EXECUTE FUNCTION public.fill_product_material_snapshot_attrs();
DROP TRIGGER trg_fill_product_material_snapshot_attrs ON other_stock_in_line;
ALTER TABLE other_stock_in_line ALTER net_weight_snapshot TYPE numeric(24,8), ALTER gross_weight_snapshot TYPE numeric(24,8);
CREATE TRIGGER trg_fill_product_material_snapshot_attrs BEFORE INSERT OR UPDATE OF product_id, product_unit_snapshot, net_weight_snapshot, gross_weight_snapshot ON public.other_stock_in_line FOR EACH ROW EXECUTE FUNCTION public.fill_product_material_snapshot_attrs();
DROP TRIGGER trg_fill_product_material_snapshot_attrs ON other_stock_out_line;
ALTER TABLE other_stock_out_line ALTER net_weight_snapshot TYPE numeric(24,8), ALTER gross_weight_snapshot TYPE numeric(24,8);
CREATE TRIGGER trg_fill_product_material_snapshot_attrs BEFORE INSERT OR UPDATE OF product_id, product_unit_snapshot, net_weight_snapshot, gross_weight_snapshot ON public.other_stock_out_line FOR EACH ROW EXECUTE FUNCTION public.fill_product_material_snapshot_attrs();
ALTER TABLE outsourcing_material_issue_line ALTER net_weight_snapshot TYPE numeric(24,8), ALTER gross_weight_snapshot TYPE numeric(24,8);
ALTER TABLE outsourcing_receipt_line ALTER net_weight_snapshot TYPE numeric(24,8), ALTER gross_weight_snapshot TYPE numeric(24,8);
ALTER TABLE outsourcing_return_line ALTER net_weight_snapshot TYPE numeric(24,8), ALTER gross_weight_snapshot TYPE numeric(24,8);
ALTER TABLE outsourcing_scrap_line ALTER net_weight_snapshot TYPE numeric(24,8), ALTER gross_weight_snapshot TYPE numeric(24,8);
ALTER TABLE outsourcing_work_order_component ALTER net_weight_snapshot TYPE numeric(24,8), ALTER gross_weight_snapshot TYPE numeric(24,8);
ALTER TABLE outsourcing_work_order_line ALTER net_weight_snapshot TYPE numeric(24,8), ALTER gross_weight_snapshot TYPE numeric(24,8);
DROP TRIGGER trg_fill_product_material_snapshot_attrs ON production_completion_line;
ALTER TABLE production_completion_line ALTER net_weight_snapshot TYPE numeric(24,8), ALTER gross_weight_snapshot TYPE numeric(24,8);
CREATE TRIGGER trg_fill_product_material_snapshot_attrs BEFORE INSERT OR UPDATE OF product_id, product_unit_snapshot, net_weight_snapshot, gross_weight_snapshot ON public.production_completion_line FOR EACH ROW EXECUTE FUNCTION public.fill_product_material_snapshot_attrs();
DROP TRIGGER trg_fill_product_material_snapshot_attrs ON production_material_issue_line;
ALTER TABLE production_material_issue_line ALTER net_weight_snapshot TYPE numeric(24,8), ALTER gross_weight_snapshot TYPE numeric(24,8);
CREATE TRIGGER trg_fill_product_material_snapshot_attrs BEFORE INSERT OR UPDATE OF product_id, product_unit_snapshot, net_weight_snapshot, gross_weight_snapshot ON public.production_material_issue_line FOR EACH ROW EXECUTE FUNCTION public.fill_product_material_snapshot_attrs();
DROP TRIGGER trg_fill_product_material_snapshot_attrs ON production_plan;
ALTER TABLE production_plan ALTER net_weight_snapshot TYPE numeric(24,8), ALTER gross_weight_snapshot TYPE numeric(24,8);
CREATE TRIGGER trg_fill_product_material_snapshot_attrs BEFORE INSERT OR UPDATE OF product_id, product_unit_snapshot, net_weight_snapshot, gross_weight_snapshot ON public.production_plan FOR EACH ROW EXECUTE FUNCTION public.fill_product_material_snapshot_attrs();
ALTER TABLE production_plan_line ALTER net_weight_snapshot TYPE numeric(24,8), ALTER gross_weight_snapshot TYPE numeric(24,8);
DROP TRIGGER trg_fill_product_material_snapshot_attrs ON production_task;
ALTER TABLE production_task ALTER net_weight_snapshot TYPE numeric(24,8), ALTER gross_weight_snapshot TYPE numeric(24,8);
CREATE TRIGGER trg_fill_product_material_snapshot_attrs BEFORE INSERT OR UPDATE OF product_id, product_unit_snapshot, net_weight_snapshot, gross_weight_snapshot ON public.production_task FOR EACH ROW EXECUTE FUNCTION public.fill_product_material_snapshot_attrs();
DROP TRIGGER trg_fill_product_material_snapshot_attrs ON production_task_material_snapshot;
ALTER TABLE production_task_material_snapshot ALTER net_weight_snapshot TYPE numeric(24,8), ALTER gross_weight_snapshot TYPE numeric(24,8);
CREATE TRIGGER trg_fill_product_material_snapshot_attrs BEFORE INSERT OR UPDATE OF product_id, product_unit_snapshot, net_weight_snapshot, gross_weight_snapshot ON public.production_task_material_snapshot FOR EACH ROW EXECUTE FUNCTION public.fill_product_material_snapshot_attrs();
DROP TRIGGER trg_fill_product_material_snapshot_attrs ON purchase_in_line;
ALTER TABLE purchase_in_line ALTER net_weight_snapshot TYPE numeric(24,8), ALTER gross_weight_snapshot TYPE numeric(24,8);
CREATE TRIGGER trg_fill_product_material_snapshot_attrs BEFORE INSERT OR UPDATE OF product_id, product_unit_snapshot, net_weight_snapshot, gross_weight_snapshot ON public.purchase_in_line FOR EACH ROW EXECUTE FUNCTION public.fill_product_material_snapshot_attrs();
DROP TRIGGER trg_fill_product_material_snapshot_attrs ON purchase_order_line;
ALTER TABLE purchase_order_line ALTER net_weight_snapshot TYPE numeric(24,8), ALTER gross_weight_snapshot TYPE numeric(24,8);
CREATE TRIGGER trg_fill_product_material_snapshot_attrs BEFORE INSERT OR UPDATE OF product_id, product_unit_snapshot, net_weight_snapshot, gross_weight_snapshot ON public.purchase_order_line FOR EACH ROW EXECUTE FUNCTION public.fill_product_material_snapshot_attrs();
ALTER TABLE purchase_plan_line ALTER net_weight_snapshot TYPE numeric(24,8), ALTER gross_weight_snapshot TYPE numeric(24,8);
ALTER TABLE purchase_requisition_line ALTER net_weight_snapshot TYPE numeric(24,8), ALTER gross_weight_snapshot TYPE numeric(24,8);
DROP TRIGGER trg_fill_product_material_snapshot_attrs ON purchase_return_line;
ALTER TABLE purchase_return_line ALTER net_weight_snapshot TYPE numeric(24,8), ALTER gross_weight_snapshot TYPE numeric(24,8);
CREATE TRIGGER trg_fill_product_material_snapshot_attrs BEFORE INSERT OR UPDATE OF product_id, product_unit_snapshot, net_weight_snapshot, gross_weight_snapshot ON public.purchase_return_line FOR EACH ROW EXECUTE FUNCTION public.fill_product_material_snapshot_attrs();
DROP TRIGGER trg_fill_product_material_snapshot_attrs ON sales_order_line;
ALTER TABLE sales_order_line ALTER net_weight_snapshot TYPE numeric(24,8), ALTER gross_weight_snapshot TYPE numeric(24,8);
CREATE TRIGGER trg_fill_product_material_snapshot_attrs BEFORE INSERT OR UPDATE OF product_id, product_unit_snapshot, net_weight_snapshot, gross_weight_snapshot ON public.sales_order_line FOR EACH ROW EXECUTE FUNCTION public.fill_product_material_snapshot_attrs();
DROP TRIGGER trg_fill_product_material_snapshot_attrs ON sales_out_line;
ALTER TABLE sales_out_line ALTER net_weight_snapshot TYPE numeric(24,8), ALTER gross_weight_snapshot TYPE numeric(24,8);
CREATE TRIGGER trg_fill_product_material_snapshot_attrs BEFORE INSERT OR UPDATE OF product_id, product_unit_snapshot, net_weight_snapshot, gross_weight_snapshot ON public.sales_out_line FOR EACH ROW EXECUTE FUNCTION public.fill_product_material_snapshot_attrs();
DROP TRIGGER trg_fill_product_material_snapshot_attrs ON sales_quote_line;
ALTER TABLE sales_quote_line ALTER net_weight_snapshot TYPE numeric(24,8), ALTER gross_weight_snapshot TYPE numeric(24,8);
CREATE TRIGGER trg_fill_product_material_snapshot_attrs BEFORE INSERT OR UPDATE OF product_id, product_unit_snapshot, net_weight_snapshot, gross_weight_snapshot ON public.sales_quote_line FOR EACH ROW EXECUTE FUNCTION public.fill_product_material_snapshot_attrs();
ALTER TABLE sales_return_line ALTER net_weight_snapshot TYPE numeric(24,8), ALTER gross_weight_snapshot TYPE numeric(24,8);
DROP TRIGGER trg_fill_product_material_snapshot_attrs ON stock_count_gain_line;
ALTER TABLE stock_count_gain_line ALTER net_weight_snapshot TYPE numeric(24,8), ALTER gross_weight_snapshot TYPE numeric(24,8);
CREATE TRIGGER trg_fill_product_material_snapshot_attrs BEFORE INSERT OR UPDATE OF product_id, product_unit_snapshot, net_weight_snapshot, gross_weight_snapshot ON public.stock_count_gain_line FOR EACH ROW EXECUTE FUNCTION public.fill_product_material_snapshot_attrs();
DROP TRIGGER trg_fill_product_material_snapshot_attrs ON stock_count_line;
ALTER TABLE stock_count_line ALTER net_weight_snapshot TYPE numeric(24,8), ALTER gross_weight_snapshot TYPE numeric(24,8);
CREATE TRIGGER trg_fill_product_material_snapshot_attrs BEFORE INSERT OR UPDATE OF product_id, product_unit_snapshot, net_weight_snapshot, gross_weight_snapshot ON public.stock_count_line FOR EACH ROW EXECUTE FUNCTION public.fill_product_material_snapshot_attrs();
DROP TRIGGER trg_fill_product_material_snapshot_attrs ON stock_count_loss_line;
ALTER TABLE stock_count_loss_line ALTER net_weight_snapshot TYPE numeric(24,8), ALTER gross_weight_snapshot TYPE numeric(24,8);
CREATE TRIGGER trg_fill_product_material_snapshot_attrs BEFORE INSERT OR UPDATE OF product_id, product_unit_snapshot, net_weight_snapshot, gross_weight_snapshot ON public.stock_count_loss_line FOR EACH ROW EXECUTE FUNCTION public.fill_product_material_snapshot_attrs();
DROP TRIGGER trg_fill_product_material_snapshot_attrs ON stock_transfer_line;
ALTER TABLE stock_transfer_line ALTER net_weight_snapshot TYPE numeric(24,8), ALTER gross_weight_snapshot TYPE numeric(24,8);
CREATE TRIGGER trg_fill_product_material_snapshot_attrs BEFORE INSERT OR UPDATE OF product_id, product_unit_snapshot, net_weight_snapshot, gross_weight_snapshot ON public.stock_transfer_line FOR EACH ROW EXECUTE FUNCTION public.fill_product_material_snapshot_attrs();

ALTER TABLE md_product_oe ADD number_kind varchar(5) NOT NULL DEFAULT 'OE'
 CHECK(number_kind IN ('OE','BRAND'));

CREATE TABLE sales_catalog_profile (
 product_id uuid PRIMARY KEY REFERENCES md_product(id) ON DELETE CASCADE,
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
 request_id uuid, preview_token text, UNIQUE(created_by,request_id),
 summary jsonb NOT NULL, snapshot jsonb NOT NULL, created_by uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX inquiry_prospect_history ON sales_inquiry_record(prospect_id,created_at);
CREATE INDEX inquiry_customer_history ON sales_inquiry_record(customer_id,created_at);

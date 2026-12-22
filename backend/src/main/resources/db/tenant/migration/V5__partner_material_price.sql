LOCK TABLE md_product_partner_code IN ACCESS EXCLUSIVE MODE;

CREATE FUNCTION partner_code_norm(text) RETURNS text LANGUAGE sql IMMUTABLE STRICT AS $$
 SELECT upper(btrim($1, E' \t\n\r\013\f\u00a0\u3000'))
$$;

DO $$
DECLARE g record;
BEGIN
 FOR g IN SELECT partner_type, coalesce(customer_id,supplier_id) owner_id,
    partner_code_norm(partner_product_code) norm, enabled,
    count(DISTINCT product_id) products,
    json_agg(json_build_array(id,product_id,partner_product_code)) details
    FROM md_product_partner_code GROUP BY 1,2,3,4
    HAVING count(*)>1 OR partner_code_norm(partner_product_code)=''
 LOOP
    IF g.enabled OR g.norm='' THEN
        RAISE EXCEPTION '空码或启用重复编码 %', row_to_json(g);
    END IF;
    RAISE WARNING '停用重复编码 %', row_to_json(g);
 END LOOP;
END $$;

ALTER TABLE md_product_partner_code
 ADD partner_id uuid GENERATED ALWAYS AS (coalesce(customer_id,supplier_id)) STORED,
 ADD partner_code_norm text GENERATED ALWAYS AS (partner_code_norm(partner_product_code)) STORED,
 ADD is_default boolean NOT NULL DEFAULT false,
 ADD version bigint NOT NULL DEFAULT 0 CHECK(version>=0),
 ADD created_by uuid, ADD updated_by uuid,
 ADD CHECK(partner_code_norm<>''), ADD CHECK(NOT is_default OR enabled);
CREATE UNIQUE INDEX partner_active_code ON md_product_partner_code(partner_type,partner_id,partner_code_norm) WHERE enabled;
CREATE UNIQUE INDEX partner_default ON md_product_partner_code(partner_type,partner_id,product_id) WHERE enabled AND is_default;
CREATE INDEX partner_lookup ON md_product_partner_code(partner_type,partner_id,product_id,enabled,id);
CREATE INDEX partner_product ON md_product_partner_code(partner_type,product_id,partner_id,id);
DROP INDEX uq_product_partner_code_customer, uq_product_partner_code_supplier;

CREATE TABLE md_product_partner_price (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 mapping_id uuid NOT NULL REFERENCES md_product_partner_code(id) ON DELETE RESTRICT,
 currency_code varchar(3) NOT NULL CHECK(currency_code IN ('CNY','USD','EUR','HKD','JPY','GBP')),
 unit_price numeric(18,6) NOT NULL CHECK(unit_price>=0 AND unit_price<1e12),
 tax_included boolean NOT NULL,
 tax_rate numeric(9,4) NOT NULL CHECK(tax_rate BETWEEN 0 AND 100),
 version bigint NOT NULL DEFAULT 0 CHECK(version>=0),
 created_by uuid NOT NULL, updated_by uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(mapping_id,currency_code)
);
CREATE INDEX partner_compare ON md_product_partner_price(currency_code,unit_price,mapping_id);
CREATE TABLE md_partner_price_audit (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 mapping_id uuid NOT NULL, currency_code varchar(3) NOT NULL,
 source varchar(8) NOT NULL CHECK(source IN ('MANUAL','BATCH','IMPORT')),
 old_unit_price numeric(18,6), old_tax_included boolean, old_tax_rate numeric(9,4),
 new_unit_price numeric(18,6) NOT NULL, new_tax_included boolean NOT NULL, new_tax_rate numeric(9,4) NOT NULL,
 old_version bigint, new_version bigint NOT NULL,
 reason text NOT NULL CHECK(btrim(reason)<>''), batch_id uuid, request_id uuid NOT NULL,
 confirm_zero_price boolean NOT NULL DEFAULT false,
 operator_id uuid NOT NULL, operator_name varchar(200) NOT NULL,
 operated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(mapping_id,currency_code) REFERENCES md_product_partner_price(mapping_id,currency_code),
 UNIQUE(mapping_id,currency_code,new_version), UNIQUE(request_id,mapping_id,currency_code),
 CHECK(old_unit_price>=0 AND old_unit_price<1e12 AND old_tax_rate BETWEEN 0 AND 100),
 CHECK(new_unit_price>=0 AND new_unit_price<1e12 AND new_tax_rate BETWEEN 0 AND 100),
 CHECK(source='MANUAL' OR batch_id IS NOT NULL),
 CHECK((num_nonnulls(old_unit_price,old_tax_included,old_tax_rate,old_version)=0 AND new_version=0)
 OR (num_nonnulls(old_unit_price,old_tax_included,old_tax_rate,old_version)=4 AND new_version=old_version+1 AND old_version>=0))
);
CREATE UNIQUE INDEX partner_audit_manual_request ON md_partner_price_audit(request_id) WHERE source='MANUAL';
CREATE INDEX partner_audit_time ON md_partner_price_audit(mapping_id,currency_code,operated_at DESC,id);
CREATE INDEX partner_audit_batch ON md_partner_price_audit(batch_id,operated_at DESC) WHERE batch_id IS NOT NULL;

CREATE FUNCTION reject_partner_audit_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 RAISE EXCEPTION '价格审计记录只允许追加';
END $$;
CREATE TRIGGER partner_audit_append_only BEFORE UPDATE OR DELETE ON md_partner_price_audit
 FOR EACH ROW EXECUTE FUNCTION reject_partner_audit_change();

ALTER TABLE md_customer ADD default_currency_code varchar(3) NOT NULL DEFAULT 'CNY' CHECK(default_currency_code IN ('CNY','USD','EUR','HKD','JPY','GBP'));
ALTER TABLE md_supplier ADD default_currency_code varchar(3) NOT NULL DEFAULT 'CNY' CHECK(default_currency_code IN ('CNY','USD','EUR','HKD','JPY','GBP'));

LOCK TABLE sales_quote, sales_quote_line IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
 IF EXISTS (SELECT FROM sales_quote_line WHERE abs(unit_price)>=1e12) THEN
    RAISE EXCEPTION 'sales_quote_line 单价溢出';
 END IF;
END $$;
ALTER TABLE sales_quote_line ALTER unit_price TYPE numeric(18,6);
ALTER TABLE sales_quote
 ADD currency_code varchar(3), ADD CHECK(currency_code IN ('CNY','USD','EUR','HKD','JPY','GBP')),
 ADD exchange_rate numeric(18,6),
 ADD fx_status varchar(16) NOT NULL DEFAULT 'LEGACY_UNKNOWN',
 ADD base_amount numeric(18,2), ADD base_net_amount numeric(18,2), ADD base_tax_amount numeric(18,2),
 ADD CHECK((fx_status='KNOWN' AND currency_code IS NOT NULL AND exchange_rate IS NOT NULL
    AND exchange_rate>0 AND exchange_rate<1e12 AND (currency_code<>'CNY' OR exchange_rate=1))
    OR (fx_status='LEGACY_UNKNOWN' AND exchange_rate IS NULL AND base_amount IS NULL
        AND base_net_amount IS NULL AND base_tax_amount IS NULL));
ALTER TABLE sales_quote_line
 ADD currency_code varchar(3), ADD CHECK(currency_code IN ('CNY','USD','EUR','HKD','JPY','GBP')),
 ADD exchange_rate numeric(18,6),
 ADD fx_status varchar(16) NOT NULL DEFAULT 'LEGACY_UNKNOWN',
 ADD base_amount numeric(18,2), ADD base_net_amount numeric(18,2), ADD base_tax_amount numeric(18,2),
 ADD CHECK((fx_status='KNOWN' AND currency_code IS NOT NULL AND exchange_rate IS NOT NULL
    AND exchange_rate>0 AND exchange_rate<1e12 AND (currency_code<>'CNY' OR exchange_rate=1))
    OR (fx_status='LEGACY_UNKNOWN' AND exchange_rate IS NULL AND base_amount IS NULL
        AND base_net_amount IS NULL AND base_tax_amount IS NULL));
ALTER TABLE sales_quote_line
 ADD partner_mapping_id uuid REFERENCES md_product_partner_code(id) ON DELETE RESTRICT,
 ADD partner_material_code varchar(120), ADD partner_material_name varchar(240),
 ADD tax_included boolean, ADD original_unit_price numeric(18,6),
 ADD price_source varchar(32), ADD price_version bigint,
 ADD CHECK(abs(unit_price)<1e12), ADD CHECK(abs(original_unit_price)<1e12);
UPDATE sales_quote_line SET partner_material_code=customer_material_code;

LOCK TABLE sales_order, sales_order_line IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
 IF EXISTS (SELECT FROM sales_order_line WHERE abs(unit_price)>=1e12) THEN
    RAISE EXCEPTION 'sales_order_line 单价溢出';
 END IF;
END $$;
ALTER TABLE sales_order_line ALTER unit_price TYPE numeric(18,6);
ALTER TABLE sales_order
 DROP CONSTRAINT ck_sales_order_currency, ADD CHECK(currency IN ('CNY','USD','EUR','HKD','JPY','GBP')),
 ADD exchange_rate numeric(18,6),
 ADD fx_status varchar(16) NOT NULL DEFAULT 'LEGACY_UNKNOWN',
 ADD base_amount numeric(18,2), ADD base_net_amount numeric(18,2), ADD base_tax_amount numeric(18,2),
 ADD CHECK((fx_status='KNOWN' AND currency IS NOT NULL AND exchange_rate IS NOT NULL
    AND exchange_rate>0 AND exchange_rate<1e12 AND (currency<>'CNY' OR exchange_rate=1))
    OR (fx_status='LEGACY_UNKNOWN' AND exchange_rate IS NULL AND base_amount IS NULL
        AND base_net_amount IS NULL AND base_tax_amount IS NULL));
ALTER TABLE sales_order_line
 ADD currency_code varchar(3), ADD CHECK(currency_code IN ('CNY','USD','EUR','HKD','JPY','GBP')),
 ADD exchange_rate numeric(18,6),
 ADD fx_status varchar(16) NOT NULL DEFAULT 'LEGACY_UNKNOWN',
 ADD base_amount numeric(18,2), ADD base_net_amount numeric(18,2), ADD base_tax_amount numeric(18,2),
 ADD CHECK((fx_status='KNOWN' AND currency_code IS NOT NULL AND exchange_rate IS NOT NULL
    AND exchange_rate>0 AND exchange_rate<1e12 AND (currency_code<>'CNY' OR exchange_rate=1))
    OR (fx_status='LEGACY_UNKNOWN' AND exchange_rate IS NULL AND base_amount IS NULL
        AND base_net_amount IS NULL AND base_tax_amount IS NULL));
ALTER TABLE sales_order_line
 ADD partner_mapping_id uuid REFERENCES md_product_partner_code(id) ON DELETE RESTRICT,
 ADD partner_material_code varchar(120), ADD partner_material_name varchar(240),
 ADD tax_included boolean, ADD original_unit_price numeric(18,6),
 ADD price_source varchar(32), ADD price_version bigint,
 ADD CHECK(abs(unit_price)<1e12), ADD CHECK(abs(original_unit_price)<1e12);
UPDATE sales_order_line SET partner_material_code=customer_material_code;
-- Only CNY has an evidenced conversion rate in the old schema (exactly one).
DO $$ BEGIN
 IF EXISTS (SELECT FROM sales_order h LEFT JOIN sales_order_line d ON d.order_id=h.id
    WHERE h.currency='CNY' GROUP BY h.id
    HAVING greatest(abs(h.total_amount), abs(sum(d.amount)), abs(sum(d.tax_amount)),
        abs(sum(d.price_tax_total)), max(abs(d.amount)), max(abs(d.tax_amount)), max(abs(d.price_tax_total)))>=1e16)
 THEN RAISE EXCEPTION 'sales_order 本位金额溢出'; END IF;
END $$;
UPDATE sales_order_line d SET currency_code=h.currency FROM sales_order h WHERE d.order_id=h.id;
UPDATE sales_order_line SET exchange_rate=1,fx_status='KNOWN',base_amount=price_tax_total,
 base_net_amount=amount,base_tax_amount=tax_amount WHERE currency_code='CNY';
UPDATE sales_order h SET exchange_rate=1,fx_status='KNOWN',base_amount=total_amount,
 base_net_amount=(SELECT coalesce(sum(amount),0) FROM sales_order_line WHERE order_id=h.id),
 base_tax_amount=(SELECT coalesce(sum(tax_amount),0) FROM sales_order_line WHERE order_id=h.id)
 WHERE currency='CNY';

LOCK TABLE delivery_notice, delivery_notice_line IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
 IF EXISTS (SELECT FROM delivery_notice_line WHERE abs(unit_price)>=1e12) THEN
    RAISE EXCEPTION 'delivery_notice_line 单价溢出';
 END IF;
END $$;
ALTER TABLE delivery_notice_line ALTER unit_price TYPE numeric(18,6);
ALTER TABLE delivery_notice
 DROP CONSTRAINT ck_delivery_notice_currency, ADD CHECK(currency IN ('CNY','USD','EUR','HKD','JPY','GBP')),
 ADD exchange_rate numeric(18,6),
 ADD fx_status varchar(16) NOT NULL DEFAULT 'LEGACY_UNKNOWN',
 ADD base_amount numeric(18,2), ADD base_net_amount numeric(18,2), ADD base_tax_amount numeric(18,2),
 ADD CHECK((fx_status='KNOWN' AND currency IS NOT NULL AND exchange_rate IS NOT NULL
    AND exchange_rate>0 AND exchange_rate<1e12 AND (currency<>'CNY' OR exchange_rate=1))
    OR (fx_status='LEGACY_UNKNOWN' AND exchange_rate IS NULL AND base_amount IS NULL
        AND base_net_amount IS NULL AND base_tax_amount IS NULL));
ALTER TABLE delivery_notice_line
 ADD currency_code varchar(3), ADD CHECK(currency_code IN ('CNY','USD','EUR','HKD','JPY','GBP')),
 ADD exchange_rate numeric(18,6),
 ADD fx_status varchar(16) NOT NULL DEFAULT 'LEGACY_UNKNOWN',
 ADD base_amount numeric(18,2), ADD base_net_amount numeric(18,2), ADD base_tax_amount numeric(18,2),
 ADD CHECK((fx_status='KNOWN' AND currency_code IS NOT NULL AND exchange_rate IS NOT NULL
    AND exchange_rate>0 AND exchange_rate<1e12 AND (currency_code<>'CNY' OR exchange_rate=1))
    OR (fx_status='LEGACY_UNKNOWN' AND exchange_rate IS NULL AND base_amount IS NULL
        AND base_net_amount IS NULL AND base_tax_amount IS NULL));
ALTER TABLE delivery_notice_line
 ADD partner_mapping_id uuid REFERENCES md_product_partner_code(id) ON DELETE RESTRICT,
 ADD partner_material_code varchar(120), ADD partner_material_name varchar(240),
 ADD tax_included boolean, ADD original_unit_price numeric(18,6),
 ADD price_source varchar(32), ADD price_version bigint,
 ADD CHECK(abs(unit_price)<1e12), ADD CHECK(abs(original_unit_price)<1e12);
UPDATE delivery_notice_line SET partner_material_code=customer_material_code;
-- Only CNY has an evidenced conversion rate in the old schema (exactly one).
DO $$ BEGIN
 IF EXISTS (SELECT FROM delivery_notice h LEFT JOIN delivery_notice_line d ON d.bill_id=h.id
    WHERE h.currency='CNY' GROUP BY h.id
    HAVING greatest(abs(h.total_amount), abs(sum(d.amount)), abs(sum(d.tax_amount)),
        abs(sum(d.price_tax_total)), max(abs(d.amount)), max(abs(d.tax_amount)), max(abs(d.price_tax_total)))>=1e16)
 THEN RAISE EXCEPTION 'delivery_notice 本位金额溢出'; END IF;
END $$;
UPDATE delivery_notice_line d SET currency_code=h.currency FROM delivery_notice h WHERE d.bill_id=h.id;
UPDATE delivery_notice_line SET exchange_rate=1,fx_status='KNOWN',base_amount=price_tax_total,
 base_net_amount=amount,base_tax_amount=tax_amount WHERE currency_code='CNY';
UPDATE delivery_notice h SET exchange_rate=1,fx_status='KNOWN',base_amount=total_amount,
 base_net_amount=(SELECT coalesce(sum(amount),0) FROM delivery_notice_line WHERE bill_id=h.id),
 base_tax_amount=(SELECT coalesce(sum(tax_amount),0) FROM delivery_notice_line WHERE bill_id=h.id)
 WHERE currency='CNY';

LOCK TABLE sales_out, sales_out_line IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
 IF EXISTS (SELECT FROM sales_out_line WHERE abs(unit_price)>=1e12) THEN
    RAISE EXCEPTION 'sales_out_line 单价溢出';
 END IF;
END $$;
ALTER TABLE sales_out_line ALTER unit_price TYPE numeric(18,6);
ALTER TABLE sales_out
 DROP CONSTRAINT ck_sales_out_currency, ADD CHECK(currency IN ('CNY','USD','EUR','HKD','JPY','GBP')),
 ADD exchange_rate numeric(18,6),
 ADD fx_status varchar(16) NOT NULL DEFAULT 'LEGACY_UNKNOWN',
 ADD base_amount numeric(18,2), ADD base_net_amount numeric(18,2), ADD base_tax_amount numeric(18,2),
 ADD CHECK((fx_status='KNOWN' AND currency IS NOT NULL AND exchange_rate IS NOT NULL
    AND exchange_rate>0 AND exchange_rate<1e12 AND (currency<>'CNY' OR exchange_rate=1))
    OR (fx_status='LEGACY_UNKNOWN' AND exchange_rate IS NULL AND base_amount IS NULL
        AND base_net_amount IS NULL AND base_tax_amount IS NULL));
ALTER TABLE sales_out_line
 ADD currency_code varchar(3), ADD CHECK(currency_code IN ('CNY','USD','EUR','HKD','JPY','GBP')),
 ADD exchange_rate numeric(18,6),
 ADD fx_status varchar(16) NOT NULL DEFAULT 'LEGACY_UNKNOWN',
 ADD base_amount numeric(18,2), ADD base_net_amount numeric(18,2), ADD base_tax_amount numeric(18,2),
 ADD CHECK((fx_status='KNOWN' AND currency_code IS NOT NULL AND exchange_rate IS NOT NULL
    AND exchange_rate>0 AND exchange_rate<1e12 AND (currency_code<>'CNY' OR exchange_rate=1))
    OR (fx_status='LEGACY_UNKNOWN' AND exchange_rate IS NULL AND base_amount IS NULL
        AND base_net_amount IS NULL AND base_tax_amount IS NULL));
ALTER TABLE sales_out_line
 ADD partner_mapping_id uuid REFERENCES md_product_partner_code(id) ON DELETE RESTRICT,
 ADD partner_material_code varchar(120), ADD partner_material_name varchar(240),
 ADD tax_included boolean, ADD original_unit_price numeric(18,6),
 ADD price_source varchar(32), ADD price_version bigint,
 ADD CHECK(abs(unit_price)<1e12), ADD CHECK(abs(original_unit_price)<1e12);
UPDATE sales_out_line SET partner_material_code=customer_material_code;
-- Only CNY has an evidenced conversion rate in the old schema (exactly one).
DO $$ BEGIN
 IF EXISTS (SELECT FROM sales_out h LEFT JOIN sales_out_line d ON d.bill_id=h.id
    WHERE h.currency='CNY' GROUP BY h.id
    HAVING greatest(abs(h.total_amount), abs(sum(d.amount)), abs(sum(d.tax_amount)),
        abs(sum(d.price_tax_total)), max(abs(d.amount)), max(abs(d.tax_amount)), max(abs(d.price_tax_total)))>=1e16)
 THEN RAISE EXCEPTION 'sales_out 本位金额溢出'; END IF;
END $$;
UPDATE sales_out_line d SET currency_code=h.currency FROM sales_out h WHERE d.bill_id=h.id;
UPDATE sales_out_line SET exchange_rate=1,fx_status='KNOWN',base_amount=price_tax_total,
 base_net_amount=amount,base_tax_amount=tax_amount WHERE currency_code='CNY';
UPDATE sales_out h SET exchange_rate=1,fx_status='KNOWN',base_amount=total_amount,
 base_net_amount=(SELECT coalesce(sum(amount),0) FROM sales_out_line WHERE bill_id=h.id),
 base_tax_amount=(SELECT coalesce(sum(tax_amount),0) FROM sales_out_line WHERE bill_id=h.id)
 WHERE currency='CNY';

LOCK TABLE sales_return, sales_return_line IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
 IF EXISTS (SELECT FROM sales_return_line WHERE abs(unit_price)>=1e12) THEN
    RAISE EXCEPTION 'sales_return_line 单价溢出';
 END IF;
END $$;
ALTER TABLE sales_return_line ALTER unit_price TYPE numeric(18,6);
ALTER TABLE sales_return
 DROP CONSTRAINT ck_sales_return_currency, ADD CHECK(currency IN ('CNY','USD','EUR','HKD','JPY','GBP')),
 ADD exchange_rate numeric(18,6),
 ADD fx_status varchar(16) NOT NULL DEFAULT 'LEGACY_UNKNOWN',
 ADD base_amount numeric(18,2), ADD base_net_amount numeric(18,2), ADD base_tax_amount numeric(18,2),
 ADD CHECK((fx_status='KNOWN' AND currency IS NOT NULL AND exchange_rate IS NOT NULL
    AND exchange_rate>0 AND exchange_rate<1e12 AND (currency<>'CNY' OR exchange_rate=1))
    OR (fx_status='LEGACY_UNKNOWN' AND exchange_rate IS NULL AND base_amount IS NULL
        AND base_net_amount IS NULL AND base_tax_amount IS NULL));
ALTER TABLE sales_return_line
 ADD currency_code varchar(3), ADD CHECK(currency_code IN ('CNY','USD','EUR','HKD','JPY','GBP')),
 ADD exchange_rate numeric(18,6),
 ADD fx_status varchar(16) NOT NULL DEFAULT 'LEGACY_UNKNOWN',
 ADD base_amount numeric(18,2), ADD base_net_amount numeric(18,2), ADD base_tax_amount numeric(18,2),
 ADD CHECK((fx_status='KNOWN' AND currency_code IS NOT NULL AND exchange_rate IS NOT NULL
    AND exchange_rate>0 AND exchange_rate<1e12 AND (currency_code<>'CNY' OR exchange_rate=1))
    OR (fx_status='LEGACY_UNKNOWN' AND exchange_rate IS NULL AND base_amount IS NULL
        AND base_net_amount IS NULL AND base_tax_amount IS NULL));
ALTER TABLE sales_return_line
 ADD partner_mapping_id uuid REFERENCES md_product_partner_code(id) ON DELETE RESTRICT,
 ADD partner_material_code varchar(120), ADD partner_material_name varchar(240),
 ADD tax_included boolean, ADD original_unit_price numeric(18,6),
 ADD price_source varchar(32), ADD price_version bigint,
 ADD CHECK(abs(unit_price)<1e12), ADD CHECK(abs(original_unit_price)<1e12);
-- Only CNY has an evidenced conversion rate in the old schema (exactly one).
DO $$ BEGIN
 IF EXISTS (SELECT FROM sales_return h LEFT JOIN sales_return_line d ON d.bill_id=h.id
    WHERE h.currency='CNY' GROUP BY h.id
    HAVING greatest(abs(h.total_amount), abs(sum(d.amount)), abs(sum(d.tax_amount)),
        abs(sum(d.price_tax_total)), max(abs(d.amount)), max(abs(d.tax_amount)), max(abs(d.price_tax_total)))>=1e16)
 THEN RAISE EXCEPTION 'sales_return 本位金额溢出'; END IF;
END $$;
UPDATE sales_return_line d SET currency_code=h.currency FROM sales_return h WHERE d.bill_id=h.id;
UPDATE sales_return_line SET exchange_rate=1,fx_status='KNOWN',base_amount=price_tax_total,
 base_net_amount=amount,base_tax_amount=tax_amount WHERE currency_code='CNY';
UPDATE sales_return h SET exchange_rate=1,fx_status='KNOWN',base_amount=total_amount,
 base_net_amount=(SELECT coalesce(sum(amount),0) FROM sales_return_line WHERE bill_id=h.id),
 base_tax_amount=(SELECT coalesce(sum(tax_amount),0) FROM sales_return_line WHERE bill_id=h.id)
 WHERE currency='CNY';

LOCK TABLE purchase_requisition, purchase_requisition_line IN ACCESS EXCLUSIVE MODE;
ALTER TABLE purchase_requisition_line ADD unit_price numeric(18,6), ADD tax_rate numeric(9,4);
ALTER TABLE purchase_requisition_line ADD amount numeric(18,2), ADD tax_amount numeric(18,2), ADD price_tax_total numeric(18,2);
ALTER TABLE purchase_requisition
 ADD currency_code varchar(3), ADD CHECK(currency_code IN ('CNY','USD','EUR','HKD','JPY','GBP')),
 ADD exchange_rate numeric(18,6),
 ADD fx_status varchar(16) NOT NULL DEFAULT 'LEGACY_UNKNOWN',
 ADD base_amount numeric(18,2), ADD base_net_amount numeric(18,2), ADD base_tax_amount numeric(18,2),
 ADD CHECK((fx_status='KNOWN' AND currency_code IS NOT NULL AND exchange_rate IS NOT NULL
    AND exchange_rate>0 AND exchange_rate<1e12 AND (currency_code<>'CNY' OR exchange_rate=1))
    OR (fx_status='LEGACY_UNKNOWN' AND exchange_rate IS NULL AND base_amount IS NULL
        AND base_net_amount IS NULL AND base_tax_amount IS NULL));
ALTER TABLE purchase_requisition_line
 ADD currency_code varchar(3), ADD CHECK(currency_code IN ('CNY','USD','EUR','HKD','JPY','GBP')),
 ADD exchange_rate numeric(18,6),
 ADD fx_status varchar(16) NOT NULL DEFAULT 'LEGACY_UNKNOWN',
 ADD base_amount numeric(18,2), ADD base_net_amount numeric(18,2), ADD base_tax_amount numeric(18,2),
 ADD CHECK((fx_status='KNOWN' AND currency_code IS NOT NULL AND exchange_rate IS NOT NULL
    AND exchange_rate>0 AND exchange_rate<1e12 AND (currency_code<>'CNY' OR exchange_rate=1))
    OR (fx_status='LEGACY_UNKNOWN' AND exchange_rate IS NULL AND base_amount IS NULL
        AND base_net_amount IS NULL AND base_tax_amount IS NULL));
ALTER TABLE purchase_requisition_line
 ADD partner_mapping_id uuid REFERENCES md_product_partner_code(id) ON DELETE RESTRICT,
 ADD partner_material_code varchar(120), ADD partner_material_name varchar(240),
 ADD tax_included boolean, ADD original_unit_price numeric(18,6),
 ADD price_source varchar(32), ADD price_version bigint,
 ADD CHECK(abs(unit_price)<1e12), ADD CHECK(abs(original_unit_price)<1e12);
UPDATE purchase_requisition_line SET partner_material_code=supplier_material_code;

LOCK TABLE purchase_plan, purchase_plan_line IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
 IF EXISTS (SELECT FROM purchase_plan_line WHERE abs(unit_price_snapshot)>=1e12) THEN
    RAISE EXCEPTION 'purchase_plan_line 单价溢出';
 END IF;
END $$;
ALTER TABLE purchase_plan_line ALTER unit_price_snapshot TYPE numeric(18,6);
ALTER TABLE purchase_plan ADD total_amount numeric(18,2);
ALTER TABLE purchase_plan_line ADD amount numeric(18,2), ADD tax_amount numeric(18,2), ADD price_tax_total numeric(18,2);
ALTER TABLE purchase_plan
 ADD currency_code varchar(3), ADD CHECK(currency_code IN ('CNY','USD','EUR','HKD','JPY','GBP')),
 ADD exchange_rate numeric(18,6),
 ADD fx_status varchar(16) NOT NULL DEFAULT 'LEGACY_UNKNOWN',
 ADD base_amount numeric(18,2), ADD base_net_amount numeric(18,2), ADD base_tax_amount numeric(18,2),
 ADD CHECK((fx_status='KNOWN' AND currency_code IS NOT NULL AND exchange_rate IS NOT NULL
    AND exchange_rate>0 AND exchange_rate<1e12 AND (currency_code<>'CNY' OR exchange_rate=1))
    OR (fx_status='LEGACY_UNKNOWN' AND exchange_rate IS NULL AND base_amount IS NULL
        AND base_net_amount IS NULL AND base_tax_amount IS NULL));
ALTER TABLE purchase_plan_line
 ADD currency_code varchar(3), ADD CHECK(currency_code IN ('CNY','USD','EUR','HKD','JPY','GBP')),
 ADD exchange_rate numeric(18,6),
 ADD fx_status varchar(16) NOT NULL DEFAULT 'LEGACY_UNKNOWN',
 ADD base_amount numeric(18,2), ADD base_net_amount numeric(18,2), ADD base_tax_amount numeric(18,2),
 ADD CHECK((fx_status='KNOWN' AND currency_code IS NOT NULL AND exchange_rate IS NOT NULL
    AND exchange_rate>0 AND exchange_rate<1e12 AND (currency_code<>'CNY' OR exchange_rate=1))
    OR (fx_status='LEGACY_UNKNOWN' AND exchange_rate IS NULL AND base_amount IS NULL
        AND base_net_amount IS NULL AND base_tax_amount IS NULL));
ALTER TABLE purchase_plan_line
 ADD partner_mapping_id uuid REFERENCES md_product_partner_code(id) ON DELETE RESTRICT,
 ADD partner_material_code varchar(120), ADD partner_material_name varchar(240),
 ADD tax_included boolean, ADD original_unit_price numeric(18,6),
 ADD price_source varchar(32), ADD price_version bigint,
 ADD CHECK(abs(unit_price_snapshot)<1e12), ADD CHECK(abs(original_unit_price)<1e12);

LOCK TABLE purchase_order, purchase_order_line IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
 IF EXISTS (SELECT FROM purchase_order_line WHERE abs(unit_price)>=1e12) THEN
    RAISE EXCEPTION 'purchase_order_line 单价溢出';
 END IF;
END $$;
ALTER TABLE purchase_order_line ALTER unit_price TYPE numeric(18,6);
ALTER TABLE purchase_order
 DROP CONSTRAINT ck_purchase_order_currency, ADD CHECK(currency IN ('CNY','USD','EUR','HKD','JPY','GBP')),
 ADD exchange_rate numeric(18,6),
 ADD fx_status varchar(16) NOT NULL DEFAULT 'LEGACY_UNKNOWN',
 ADD base_amount numeric(18,2), ADD base_net_amount numeric(18,2), ADD base_tax_amount numeric(18,2),
 ADD CHECK((fx_status='KNOWN' AND currency IS NOT NULL AND exchange_rate IS NOT NULL
    AND exchange_rate>0 AND exchange_rate<1e12 AND (currency<>'CNY' OR exchange_rate=1))
    OR (fx_status='LEGACY_UNKNOWN' AND exchange_rate IS NULL AND base_amount IS NULL
        AND base_net_amount IS NULL AND base_tax_amount IS NULL));
ALTER TABLE purchase_order_line
 ADD currency_code varchar(3), ADD CHECK(currency_code IN ('CNY','USD','EUR','HKD','JPY','GBP')),
 ADD exchange_rate numeric(18,6),
 ADD fx_status varchar(16) NOT NULL DEFAULT 'LEGACY_UNKNOWN',
 ADD base_amount numeric(18,2), ADD base_net_amount numeric(18,2), ADD base_tax_amount numeric(18,2),
 ADD CHECK((fx_status='KNOWN' AND currency_code IS NOT NULL AND exchange_rate IS NOT NULL
    AND exchange_rate>0 AND exchange_rate<1e12 AND (currency_code<>'CNY' OR exchange_rate=1))
    OR (fx_status='LEGACY_UNKNOWN' AND exchange_rate IS NULL AND base_amount IS NULL
        AND base_net_amount IS NULL AND base_tax_amount IS NULL));
ALTER TABLE purchase_order_line
 ADD partner_mapping_id uuid REFERENCES md_product_partner_code(id) ON DELETE RESTRICT,
 ADD partner_material_code varchar(120), ADD partner_material_name varchar(240),
 ADD tax_included boolean, ADD original_unit_price numeric(18,6),
 ADD price_source varchar(32), ADD price_version bigint,
 ADD CHECK(abs(unit_price)<1e12), ADD CHECK(abs(original_unit_price)<1e12);
UPDATE purchase_order_line SET partner_material_code=supplier_material_code;
-- Only CNY has an evidenced conversion rate in the old schema (exactly one).
DO $$ BEGIN
 IF EXISTS (SELECT FROM purchase_order h LEFT JOIN purchase_order_line d ON d.order_id=h.id
    WHERE h.currency='CNY' GROUP BY h.id
    HAVING greatest(abs(h.total_amount), abs(sum(d.amount)), abs(sum(d.tax_amount)),
        abs(sum(d.price_tax_total)), max(abs(d.amount)), max(abs(d.tax_amount)), max(abs(d.price_tax_total)))>=1e16)
 THEN RAISE EXCEPTION 'purchase_order 本位金额溢出'; END IF;
END $$;
UPDATE purchase_order_line d SET currency_code=h.currency FROM purchase_order h WHERE d.order_id=h.id;
UPDATE purchase_order_line SET exchange_rate=1,fx_status='KNOWN',base_amount=price_tax_total,
 base_net_amount=amount,base_tax_amount=tax_amount WHERE currency_code='CNY';
UPDATE purchase_order h SET exchange_rate=1,fx_status='KNOWN',base_amount=total_amount,
 base_net_amount=(SELECT coalesce(sum(amount),0) FROM purchase_order_line WHERE order_id=h.id),
 base_tax_amount=(SELECT coalesce(sum(tax_amount),0) FROM purchase_order_line WHERE order_id=h.id)
 WHERE currency='CNY';

LOCK TABLE purchase_in, purchase_in_line IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
 IF EXISTS (SELECT FROM purchase_in_line WHERE abs(unit_price)>=1e12) THEN
    RAISE EXCEPTION 'purchase_in_line 单价溢出';
 END IF;
END $$;
ALTER TABLE purchase_in_line ALTER unit_price TYPE numeric(18,6);
ALTER TABLE purchase_in
 DROP CONSTRAINT ck_purchase_in_currency, ADD CHECK(currency IN ('CNY','USD','EUR','HKD','JPY','GBP')),
 ADD exchange_rate numeric(18,6),
 ADD fx_status varchar(16) NOT NULL DEFAULT 'LEGACY_UNKNOWN',
 ADD base_amount numeric(18,2), ADD base_net_amount numeric(18,2), ADD base_tax_amount numeric(18,2),
 ADD CHECK((fx_status='KNOWN' AND currency IS NOT NULL AND exchange_rate IS NOT NULL
    AND exchange_rate>0 AND exchange_rate<1e12 AND (currency<>'CNY' OR exchange_rate=1))
    OR (fx_status='LEGACY_UNKNOWN' AND exchange_rate IS NULL AND base_amount IS NULL
        AND base_net_amount IS NULL AND base_tax_amount IS NULL));
ALTER TABLE purchase_in_line
 ADD currency_code varchar(3), ADD CHECK(currency_code IN ('CNY','USD','EUR','HKD','JPY','GBP')),
 ADD exchange_rate numeric(18,6),
 ADD fx_status varchar(16) NOT NULL DEFAULT 'LEGACY_UNKNOWN',
 ADD base_amount numeric(18,2), ADD base_net_amount numeric(18,2), ADD base_tax_amount numeric(18,2),
 ADD CHECK((fx_status='KNOWN' AND currency_code IS NOT NULL AND exchange_rate IS NOT NULL
    AND exchange_rate>0 AND exchange_rate<1e12 AND (currency_code<>'CNY' OR exchange_rate=1))
    OR (fx_status='LEGACY_UNKNOWN' AND exchange_rate IS NULL AND base_amount IS NULL
        AND base_net_amount IS NULL AND base_tax_amount IS NULL));
ALTER TABLE purchase_in_line
 ADD partner_mapping_id uuid REFERENCES md_product_partner_code(id) ON DELETE RESTRICT,
 ADD partner_material_code varchar(120), ADD partner_material_name varchar(240),
 ADD tax_included boolean, ADD original_unit_price numeric(18,6),
 ADD price_source varchar(32), ADD price_version bigint,
 ADD CHECK(abs(unit_price)<1e12), ADD CHECK(abs(original_unit_price)<1e12);
-- Only CNY has an evidenced conversion rate in the old schema (exactly one).
DO $$ BEGIN
 IF EXISTS (SELECT FROM purchase_in h LEFT JOIN purchase_in_line d ON d.bill_id=h.id
    WHERE h.currency='CNY' GROUP BY h.id
    HAVING greatest(abs(h.total_amount), abs(sum(d.amount)), abs(sum(d.tax_amount)),
        abs(sum(d.price_tax_total)), max(abs(d.amount)), max(abs(d.tax_amount)), max(abs(d.price_tax_total)))>=1e16)
 THEN RAISE EXCEPTION 'purchase_in 本位金额溢出'; END IF;
END $$;
UPDATE purchase_in_line d SET currency_code=h.currency FROM purchase_in h WHERE d.bill_id=h.id;
UPDATE purchase_in_line SET exchange_rate=1,fx_status='KNOWN',base_amount=price_tax_total,
 base_net_amount=amount,base_tax_amount=tax_amount WHERE currency_code='CNY';
UPDATE purchase_in h SET exchange_rate=1,fx_status='KNOWN',base_amount=total_amount,
 base_net_amount=(SELECT coalesce(sum(amount),0) FROM purchase_in_line WHERE bill_id=h.id),
 base_tax_amount=(SELECT coalesce(sum(tax_amount),0) FROM purchase_in_line WHERE bill_id=h.id)
 WHERE currency='CNY';

LOCK TABLE purchase_return, purchase_return_line IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
 IF EXISTS (SELECT FROM purchase_return_line WHERE abs(unit_price)>=1e12) THEN
    RAISE EXCEPTION 'purchase_return_line 单价溢出';
 END IF;
END $$;
ALTER TABLE purchase_return_line ALTER unit_price TYPE numeric(18,6);
ALTER TABLE purchase_return
 ADD currency_code varchar(3), ADD CHECK(currency_code IN ('CNY','USD','EUR','HKD','JPY','GBP')),
 ADD exchange_rate numeric(18,6),
 ADD fx_status varchar(16) NOT NULL DEFAULT 'LEGACY_UNKNOWN',
 ADD base_amount numeric(18,2), ADD base_net_amount numeric(18,2), ADD base_tax_amount numeric(18,2),
 ADD CHECK((fx_status='KNOWN' AND currency_code IS NOT NULL AND exchange_rate IS NOT NULL
    AND exchange_rate>0 AND exchange_rate<1e12 AND (currency_code<>'CNY' OR exchange_rate=1))
    OR (fx_status='LEGACY_UNKNOWN' AND exchange_rate IS NULL AND base_amount IS NULL
        AND base_net_amount IS NULL AND base_tax_amount IS NULL));
ALTER TABLE purchase_return_line
 ADD currency_code varchar(3), ADD CHECK(currency_code IN ('CNY','USD','EUR','HKD','JPY','GBP')),
 ADD exchange_rate numeric(18,6),
 ADD fx_status varchar(16) NOT NULL DEFAULT 'LEGACY_UNKNOWN',
 ADD base_amount numeric(18,2), ADD base_net_amount numeric(18,2), ADD base_tax_amount numeric(18,2),
 ADD CHECK((fx_status='KNOWN' AND currency_code IS NOT NULL AND exchange_rate IS NOT NULL
    AND exchange_rate>0 AND exchange_rate<1e12 AND (currency_code<>'CNY' OR exchange_rate=1))
    OR (fx_status='LEGACY_UNKNOWN' AND exchange_rate IS NULL AND base_amount IS NULL
        AND base_net_amount IS NULL AND base_tax_amount IS NULL));
ALTER TABLE purchase_return_line
 ADD partner_mapping_id uuid REFERENCES md_product_partner_code(id) ON DELETE RESTRICT,
 ADD partner_material_code varchar(120), ADD partner_material_name varchar(240),
 ADD tax_included boolean, ADD original_unit_price numeric(18,6),
 ADD price_source varchar(32), ADD price_version bigint,
 ADD CHECK(abs(unit_price)<1e12), ADD CHECK(abs(original_unit_price)<1e12);
UPDATE purchase_return r SET currency_code=q.cc FROM (
 SELECT l.bill_id,min(i.currency) cc FROM purchase_return_line l
 JOIN purchase_return h ON h.id=l.bill_id
 LEFT JOIN purchase_in i ON i.bill_no=l.source_in_no AND i.supplier_id=h.supplier_id
 LEFT JOIN purchase_in_line d ON d.bill_id=i.id AND d.line_no=l.source_line_no AND d.product_id=l.product_id
 GROUP BY l.bill_id HAVING count(*)=count(d.id) AND count(DISTINCT i.currency)=1
) q WHERE q.bill_id=r.id;
-- Only CNY has an evidenced conversion rate in the old schema (exactly one).
DO $$ BEGIN
 IF EXISTS (SELECT FROM purchase_return h LEFT JOIN purchase_return_line d ON d.bill_id=h.id
    WHERE h.currency_code='CNY' GROUP BY h.id
    HAVING greatest(abs(h.total_amount), abs(sum(d.amount)), abs(sum(d.tax_amount)),
        abs(sum(d.price_tax_total)), max(abs(d.amount)), max(abs(d.tax_amount)), max(abs(d.price_tax_total)))>=1e16)
 THEN RAISE EXCEPTION 'purchase_return 本位金额溢出'; END IF;
END $$;
UPDATE purchase_return_line d SET currency_code=h.currency_code FROM purchase_return h WHERE d.bill_id=h.id;
UPDATE purchase_return_line SET exchange_rate=1,fx_status='KNOWN',base_amount=price_tax_total,
 base_net_amount=amount,base_tax_amount=tax_amount WHERE currency_code='CNY';
UPDATE purchase_return h SET exchange_rate=1,fx_status='KNOWN',base_amount=total_amount,
 base_net_amount=(SELECT coalesce(sum(amount),0) FROM purchase_return_line WHERE bill_id=h.id),
 base_tax_amount=(SELECT coalesce(sum(tax_amount),0) FROM purchase_return_line WHERE bill_id=h.id)
 WHERE currency_code='CNY';

-- Rows present before V5 are distinguishable from inserts by the transitional writers.
ALTER TABLE sales_out ADD legacy_fx_source boolean NOT NULL DEFAULT true;
ALTER TABLE sales_out ALTER legacy_fx_source SET DEFAULT false;
ALTER TABLE purchase_in ADD legacy_fx_source boolean NOT NULL DEFAULT true;
ALTER TABLE purchase_in ALTER legacy_fx_source SET DEFAULT false;

CREATE FUNCTION guard_legacy_fx_source() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE blocked boolean;
BEGIN
 CASE TG_TABLE_NAME
 WHEN 'sales_out' THEN
    SELECT legacy_fx_source AND fx_status='LEGACY_UNKNOWN' INTO blocked FROM sales_out WHERE id=NEW.red_source_bill_id;
 WHEN 'purchase_in' THEN
    SELECT legacy_fx_source AND fx_status='LEGACY_UNKNOWN' INTO blocked FROM purchase_in WHERE id=NEW.red_source_bill_id;
 WHEN 'sales_return_line' THEN
    SELECT h.legacy_fx_source AND h.fx_status='LEGACY_UNKNOWN' INTO blocked
    FROM sales_out_line d JOIN sales_out h ON h.id=d.bill_id WHERE d.id=NEW.source_out_line_id;
 WHEN 'purchase_return_line' THEN
    SELECT legacy_fx_source AND fx_status='LEGACY_UNKNOWN' INTO blocked FROM purchase_in WHERE bill_no=NEW.source_in_no;
 WHEN 'sales_return' THEN
    SELECT EXISTS(SELECT FROM sales_return_line r JOIN sales_out_line d ON d.id=r.source_out_line_id
        JOIN sales_out h ON h.id=d.bill_id WHERE r.bill_id=NEW.id AND h.legacy_fx_source AND h.fx_status='LEGACY_UNKNOWN') INTO blocked;
 WHEN 'purchase_return' THEN
    SELECT EXISTS(SELECT FROM purchase_return_line r JOIN purchase_in h ON h.bill_no=r.source_in_no
        WHERE r.bill_id=NEW.id AND h.legacy_fx_source AND h.fx_status='LEGACY_UNKNOWN') INTO blocked;
 END CASE;
 IF blocked THEN
    RAISE EXCEPTION '来源单缺少历史汇率证据，暂不能退货或红冲' USING ERRCODE='PFX01';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER legacy_fx_guard BEFORE INSERT OR UPDATE OF red_source_bill_id, status ON sales_out
 FOR EACH ROW WHEN (NEW.red_source_bill_id IS NOT NULL AND NEW.status<>'VOID') EXECUTE FUNCTION guard_legacy_fx_source();
CREATE TRIGGER legacy_fx_guard BEFORE INSERT OR UPDATE OF red_source_bill_id, status ON purchase_in
 FOR EACH ROW WHEN (NEW.red_source_bill_id IS NOT NULL AND NEW.status<>'VOID') EXECUTE FUNCTION guard_legacy_fx_source();
CREATE TRIGGER legacy_fx_guard BEFORE INSERT OR UPDATE OF source_out_line_id ON sales_return_line
 FOR EACH ROW EXECUTE FUNCTION guard_legacy_fx_source();
CREATE TRIGGER legacy_fx_guard BEFORE INSERT OR UPDATE OF source_in_no ON purchase_return_line
 FOR EACH ROW EXECUTE FUNCTION guard_legacy_fx_source();
CREATE TRIGGER legacy_fx_guard BEFORE UPDATE OF status ON sales_return
 FOR EACH ROW WHEN (NEW.status='AUDITED' AND OLD.status<>'AUDITED') EXECUTE FUNCTION guard_legacy_fx_source();
CREATE TRIGGER legacy_fx_guard BEFORE UPDATE OF status ON purchase_return
 FOR EACH ROW WHEN (NEW.status='AUDITED' AND OLD.status<>'AUDITED') EXECUTE FUNCTION guard_legacy_fx_source();

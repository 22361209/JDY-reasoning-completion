CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA public;

CREATE FUNCTION public.fill_product_material_snapshot_attrs() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
    material_attrs RECORD;
BEGIN
    IF NEW.product_id IS NULL THEN
        RETURN NEW;
    END IF;

    SELECT unit, net_weight, gross_weight
    INTO material_attrs
    FROM md_product
    WHERE id = NEW.product_id;

    IF NOT FOUND THEN
        RETURN NEW;
    END IF;

    IF TG_OP = 'INSERT' OR NEW.product_id IS DISTINCT FROM OLD.product_id THEN
        NEW.product_unit_snapshot := material_attrs.unit;
        NEW.net_weight_snapshot := material_attrs.net_weight;
        NEW.gross_weight_snapshot := material_attrs.gross_weight;
    ELSE
        NEW.product_unit_snapshot := COALESCE(NULLIF(NEW.product_unit_snapshot, ''), material_attrs.unit);
        NEW.net_weight_snapshot := COALESCE(NEW.net_weight_snapshot, material_attrs.net_weight);
        NEW.gross_weight_snapshot := COALESCE(NEW.gross_weight_snapshot, material_attrs.gross_weight);
    END IF;

    RETURN NEW;
END;
$$;

CREATE FUNCTION public.reject_vendor_pool_mutation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    RAISE EXCEPTION '委外在制流水仅可追加';
END
$$;

CREATE TABLE public.cash_transfer (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    bill_no character varying(80) NOT NULL,
    bill_date date NOT NULL,
    source_account_id uuid NOT NULL,
    target_account_id uuid NOT NULL,
    currency character varying(8) NOT NULL,
    amount numeric(18,2) DEFAULT 0 NOT NULL,
    remark text,
    status character varying(40) DEFAULT 'DRAFT'::character varying NOT NULL,
    audited_at timestamp with time zone,
    reversed_at timestamp with time zone,
    version bigint DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ck_cash_transfer_accounts_differ CHECK ((source_account_id <> target_account_id)),
    CONSTRAINT ck_cash_transfer_amount CHECK ((amount >= (0)::numeric)),
    CONSTRAINT ck_cash_transfer_currency CHECK ((currency IN ('CNY', 'USD'))),
    CONSTRAINT ck_cash_transfer_status CHECK ((status IN ('DRAFT', 'AUDITED'))),
    CONSTRAINT ck_cash_transfer_timestamps CHECK (((updated_at >= created_at) AND ((audited_at IS NULL) OR (audited_at >= created_at)) AND ((reversed_at IS NULL) OR (reversed_at >= created_at)))),
    CONSTRAINT ck_cash_transfer_version CHECK ((version >= 0))
);

CREATE TABLE public.cash_transfer_fact (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    cash_transfer_id uuid NOT NULL,
    account_id uuid NOT NULL,
    currency character varying(8) NOT NULL,
    amount_delta numeric(18,2) NOT NULL,
    posting_action character varying(24) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    posting_version bigint NOT NULL,
    CONSTRAINT ck_cash_transfer_fact_currency CHECK ((currency IN ('CNY', 'USD'))),
    CONSTRAINT ck_cash_transfer_fact_delta CHECK ((amount_delta <> (0)::numeric)),
    CONSTRAINT ck_cash_transfer_fact_posting_version CHECK ((posting_version > 0))
);

CREATE TABLE public.delivery_notice (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    bill_no character varying(80) NOT NULL,
    customer_id uuid NOT NULL,
    bill_date date NOT NULL,
    department character varying(120),
    status character varying(40) DEFAULT 'DRAFT'::character varying NOT NULL,
    close_status character varying(40) DEFAULT 'OPEN'::character varying NOT NULL,
    frozen_status character varying(40) DEFAULT 'NORMAL'::character varying NOT NULL,
    total_amount numeric(18,2) DEFAULT 0 NOT NULL,
    owner_name character varying(120),
    remark text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version bigint DEFAULT 0 NOT NULL,
    close_reason text,
    closed_by uuid,
    closed_at timestamp with time zone,
    frozen_reason text,
    frozen_by uuid,
    frozen_at timestamp with time zone,
    void_reason text,
    void_verified_username character varying(80),
    void_verified_at timestamp with time zone,
    voided_at timestamp with time zone,
    currency character varying(8) DEFAULT 'CNY'::character varying NOT NULL,
    created_by_name character varying(120),
    CONSTRAINT ck_delivery_notice_currency CHECK ((currency IN ('CNY', 'USD')))
);

CREATE TABLE public.delivery_notice_line (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    bill_id uuid NOT NULL,
    line_no integer NOT NULL,
    source_order_no character varying(80),
    source_line_no integer,
    product_id uuid NOT NULL,
    warehouse_id uuid NOT NULL,
    qty numeric(18,4) NOT NULL,
    unit_price numeric(18,2) NOT NULL,
    amount numeric(18,2) NOT NULL,
    tax_rate numeric(8,4) DEFAULT 13 NOT NULL,
    tax_amount numeric(18,2) DEFAULT 0 NOT NULL,
    price_tax_total numeric(18,2) DEFAULT 0 NOT NULL,
    line_remark text,
    plan_delivery_date date,
    line_close_status character varying(40) DEFAULT 'OPEN'::character varying NOT NULL,
    line_frozen_status character varying(40) DEFAULT 'NORMAL'::character varying NOT NULL,
    line_close_reason text,
    line_frozen_reason text,
    customer_material_code character varying(120),
    customer_order_no character varying(120),
    product_code_snapshot character varying(80),
    product_name_snapshot character varying(200),
    product_spec_snapshot character varying(200),
    product_unit_snapshot character varying(40),
    net_weight_snapshot numeric(18,2),
    gross_weight_snapshot numeric(18,2)
);

CREATE TABLE public.doc_edit_lock (
    document_type character varying(80) NOT NULL,
    bill_no character varying(80) NOT NULL,
    holder_user_id uuid NOT NULL,
    holder_username character varying(80) NOT NULL,
    holder_display_name character varying(120) NOT NULL,
    acquired_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL
);

CREATE TABLE public.document_number_sequence (
    document_type character varying(80) NOT NULL,
    prefix character varying(24) NOT NULL,
    last_number bigint DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    width integer DEFAULT 6 NOT NULL,
    description character varying(160),
    enabled boolean DEFAULT true NOT NULL,
    version bigint DEFAULT 0 NOT NULL,
    CONSTRAINT ck_document_number_sequence_last_number CHECK (((last_number >= 0) AND ((last_number)::numeric <= (power((10)::numeric, (width)::numeric) - (1)::numeric)))),
    CONSTRAINT ck_document_number_sequence_prefix CHECK (((prefix)::text ~ '^[A-Za-z0-9_-]{1,24}$'::text)),
    CONSTRAINT ck_document_number_sequence_version CHECK ((version >= 0)),
    CONSTRAINT ck_document_number_sequence_width CHECK (((width >= 3) AND (width <= 12)))
);

CREATE TABLE public.inv_safety_stock_setting (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    product_id uuid NOT NULL,
    warehouse_id uuid NOT NULL,
    safety_qty numeric(18,4) NOT NULL,
    max_qty numeric(18,4),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version bigint DEFAULT 0 NOT NULL,
    CONSTRAINT ck_inv_safety_stock_setting_qty CHECK (((safety_qty >= (0)::numeric) AND ((max_qty IS NULL) OR (max_qty >= safety_qty))))
);

CREATE TABLE public.inv_stock_balance (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    product_id uuid NOT NULL,
    warehouse_id uuid NOT NULL,
    qty_on_hand numeric(18,4) DEFAULT 0 NOT NULL,
    qty_available numeric(18,4) DEFAULT 0 NOT NULL,
    qty_reserved numeric(18,4) DEFAULT 0 NOT NULL,
    unit_cost numeric(18,6),
    amount numeric(18,2),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version bigint DEFAULT 0 NOT NULL,
    CONSTRAINT ck_inv_stock_balance_qty_nonnegative CHECK (((qty_on_hand >= (0)::numeric) AND (qty_available >= (0)::numeric) AND (qty_reserved >= (0)::numeric)))
);

CREATE TABLE public.inv_stock_opening (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    product_id uuid NOT NULL,
    warehouse_id uuid NOT NULL,
    qty numeric(18,4) DEFAULT 0 NOT NULL,
    unit_cost numeric(18,6),
    amount numeric(18,2),
    remark text,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by_name character varying(120),
    CONSTRAINT ck_inv_stock_opening_qty_nonnegative CHECK ((qty >= (0)::numeric))
);

CREATE TABLE public.inv_stock_txn (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    txn_type character varying(80) NOT NULL,
    product_id uuid NOT NULL,
    warehouse_id uuid NOT NULL,
    qty_delta numeric(18,4) NOT NULL,
    source_bill_type character varying(80) NOT NULL,
    source_bill_id uuid NOT NULL,
    source_bill_line_id uuid,
    unit_cost numeric(18,6),
    amount numeric(18,2),
    occurred_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    source_bill_no character varying(80),
    source_bill_date date,
    posting_action character varying(24),
    qty_on_hand_after numeric(18,4),
    trace_quality character varying(24),
    reversal_of_txn_id uuid
);

CREATE SEQUENCE public.md_customer_system_no_seq
    START WITH 200000001
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

CREATE TABLE public.md_customer (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    code character varying(80) NOT NULL,
    name character varying(200) NOT NULL,
    contact character varying(120),
    phone character varying(80),
    region character varying(160),
    enabled boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version bigint DEFAULT 0 NOT NULL,
    short_name character varying(120),
    customer_level character varying(80) DEFAULT '普通客户'::character varying NOT NULL,
    tax_no character varying(120),
    address character varying(300),
    credit_limit numeric(18,2),
    settlement_method character varying(80) DEFAULT '月结'::character varying NOT NULL,
    owner_name character varying(120),
    remark text,
    system_no bigint DEFAULT nextval('public.md_customer_system_no_seq'::regclass) NOT NULL,
    audit_status character varying(40) DEFAULT 'DRAFT'::character varying NOT NULL
);

CREATE SEQUENCE public.md_employee_system_no_seq
    START WITH 600000001
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

CREATE TABLE public.md_employee (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    system_no bigint DEFAULT nextval('public.md_employee_system_no_seq'::regclass) NOT NULL,
    code character varying(80) NOT NULL,
    name character varying(200) NOT NULL,
    "position" character varying(120),
    department character varying(160),
    phone character varying(80),
    email character varying(200),
    remark text,
    enabled boolean DEFAULT true NOT NULL,
    audit_status character varying(40) DEFAULT 'DRAFT'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version bigint DEFAULT 0 NOT NULL,
    CONSTRAINT ck_md_employee_audit_status CHECK ((audit_status IN ('DRAFT', 'AUDITED')))
);

CREATE SEQUENCE public.md_financial_account_system_no_seq
    START WITH 700000001
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

CREATE TABLE public.md_financial_account (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    system_no bigint DEFAULT nextval('public.md_financial_account_system_no_seq'::regclass) NOT NULL,
    code character varying(80) NOT NULL,
    name character varying(200) NOT NULL,
    account_type character varying(40) NOT NULL,
    bank_name character varying(200),
    account_no character varying(120),
    account_holder character varying(200),
    currency character varying(8) DEFAULT 'CNY'::character varying NOT NULL,
    remark text,
    enabled boolean DEFAULT true NOT NULL,
    audit_status character varying(40) DEFAULT 'DRAFT'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version bigint DEFAULT 0 NOT NULL,
    CONSTRAINT ck_md_financial_account_audit_status CHECK ((audit_status IN ('DRAFT', 'AUDITED'))),
    CONSTRAINT ck_md_financial_account_bank_fields CHECK (((((account_type)::text = 'CASH'::text) AND (bank_name IS NULL) AND (account_no IS NULL) AND (account_holder IS NULL)) OR ((account_type IN ('BANK', 'DEPOSIT')) AND (NULLIF(btrim((bank_name)::text), ''::text) IS NOT NULL) AND (NULLIF(btrim((account_no)::text), ''::text) IS NOT NULL) AND (NULLIF(btrim((account_holder)::text), ''::text) IS NOT NULL)))),
    CONSTRAINT ck_md_financial_account_currency CHECK ((currency IN ('CNY', 'USD'))),
    CONSTRAINT ck_md_financial_account_type CHECK ((account_type IN ('CASH', 'BANK', 'DEPOSIT')))
);

CREATE TABLE public.md_import_batch (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    account_set_id uuid NOT NULL,
    account_set_code character varying(80) NOT NULL,
    created_by uuid NOT NULL,
    created_by_username character varying(80) NOT NULL,
    import_type character varying(40) NOT NULL,
    template_version integer DEFAULT 1 NOT NULL,
    original_file_name character varying(255) NOT NULL,
    file_sha256 character varying(64) NOT NULL,
    file_size_bytes bigint NOT NULL,
    status character varying(20) NOT NULL,
    total_rows integer DEFAULT 0 NOT NULL,
    valid_rows integer DEFAULT 0 NOT NULL,
    error_rows integer DEFAULT 0 NOT NULL,
    committed_rows integer DEFAULT 0 NOT NULL,
    rows_payload jsonb DEFAULT '[]'::jsonb NOT NULL,
    failure_reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    committed_at timestamp with time zone,
    payload_cleared_at timestamp with time zone,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version bigint DEFAULT 0 NOT NULL,
    CONSTRAINT ck_md_import_batch_account_snapshot CHECK (((NULLIF(btrim((account_set_code)::text), ''::text) IS NOT NULL) AND (NULLIF(btrim((created_by_username)::text), ''::text) IS NOT NULL))),
    CONSTRAINT ck_md_import_batch_counts CHECK ((total_rows BETWEEN 0 AND 5000 AND ((valid_rows >= 0) AND (valid_rows <= total_rows)) AND ((error_rows >= 0) AND (error_rows <= total_rows)) AND ((committed_rows >= 0) AND (committed_rows <= total_rows)) AND ((valid_rows + error_rows) <= total_rows))),
    CONSTRAINT ck_md_import_batch_failure_reason CHECK ((((failure_reason IS NULL) OR ((NULLIF(btrim(failure_reason), ''::text) IS NOT NULL) AND (char_length(failure_reason) <= 1000))) AND (((status)::text <> 'FAILED'::text) OR (NULLIF(btrim(failure_reason), ''::text) IS NOT NULL)))),
    CONSTRAINT ck_md_import_batch_file_integrity CHECK ((((file_sha256)::text ~ '^[0-9a-f]{64}$'::text) AND (file_size_bytes > 0) AND (file_size_bytes <= 10485760))),
    CONSTRAINT ck_md_import_batch_file_name CHECK (((NULLIF(btrim((original_file_name)::text), ''::text) IS NOT NULL) AND (lower((original_file_name)::text) ~~ '%.xlsx'::text))),
    CONSTRAINT ck_md_import_batch_rows_payload CHECK (((jsonb_typeof(rows_payload) = 'array'::text) AND (jsonb_array_length(rows_payload) <= 5000))),
    CONSTRAINT ck_md_import_batch_state CHECK (((((status)::text = 'VALIDATED'::text) AND (total_rows > 0) AND (valid_rows = total_rows) AND (error_rows = 0) AND (committed_rows = 0) AND (committed_at IS NULL) AND (jsonb_array_length(rows_payload) > 0)) OR ((status IN ('INVALID', 'STALE', 'FAILED')) AND (committed_rows = 0) AND (committed_at IS NULL)) OR (((status)::text = 'COMMITTED'::text) AND (total_rows > 0) AND (valid_rows = total_rows) AND (error_rows = 0) AND (committed_rows = total_rows) AND (committed_at IS NOT NULL) AND (rows_payload = '[]'::jsonb) AND (payload_cleared_at IS NOT NULL)) OR (((status)::text = 'EXPIRED'::text) AND (committed_rows = 0) AND (committed_at IS NULL) AND (rows_payload = '[]'::jsonb) AND (payload_cleared_at IS NOT NULL)))),
    CONSTRAINT ck_md_import_batch_status CHECK ((status IN ('VALIDATED', 'INVALID', 'COMMITTED', 'STALE', 'FAILED', 'EXPIRED'))),
    CONSTRAINT ck_md_import_batch_template_version CHECK ((template_version = 1)),
    CONSTRAINT ck_md_import_batch_timestamps CHECK (((expires_at > created_at) AND (updated_at >= created_at) AND ((committed_at IS NULL) OR (committed_at >= created_at)) AND ((payload_cleared_at IS NULL) OR (payload_cleared_at >= created_at)))),
    CONSTRAINT ck_md_import_batch_type CHECK ((import_type IN ('product', 'productCategory', 'unit', 'customer', 'supplier', 'warehouse', 'employee', 'financialAccount', 'productName'))),
    CONSTRAINT ck_md_import_batch_version CHECK ((version >= 0))
);

CREATE SEQUENCE public.md_product_system_no_seq
    START WITH 100000001
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

CREATE TABLE public.md_product (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    code character varying(80) NOT NULL,
    name character varying(200) NOT NULL,
    spec character varying(200),
    unit character varying(40) NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by uuid,
    version bigint DEFAULT 0 NOT NULL,
    category character varying(120) DEFAULT '成品总成'::character varying NOT NULL,
    default_sale_price numeric(18,6),
    short_name character varying(120),
    barcode character varying(120),
    brand character varying(120),
    product_type character varying(80) DEFAULT '成品'::character varying NOT NULL,
    tax_rate numeric(8,4) DEFAULT 13 NOT NULL,
    cost_price numeric(18,6),
    min_sale_price numeric(18,6),
    remark text,
    is_purchase boolean DEFAULT false NOT NULL,
    is_sale boolean DEFAULT false NOT NULL,
    is_inventory boolean DEFAULT true NOT NULL,
    is_produce boolean DEFAULT false NOT NULL,
    is_subcontract boolean DEFAULT false NOT NULL,
    default_warehouse_code character varying(80),
    sale_unit character varying(80),
    purchase_unit character varying(80),
    bom_unit character varying(80),
    default_supplier_code character varying(80),
    issue_warehouse_code character varying(80),
    issue_method character varying(80) DEFAULT '按单领料'::character varying NOT NULL,
    default_workshop character varying(120),
    system_no bigint DEFAULT nextval('public.md_product_system_no_seq'::regclass) NOT NULL,
    oe_no character varying(120),
    position_name character varying(120),
    surface_treatment character varying(120),
    min_stock_qty numeric(18,4),
    safety_stock_qty numeric(18,4),
    max_stock_qty numeric(18,4),
    purchase_price numeric(18,6),
    max_purchase_price numeric(18,6),
    subcontract_price numeric(18,6),
    wholesale_price numeric(18,6),
    retail_price numeric(18,6),
    net_weight numeric(18,2),
    gross_weight numeric(18,2),
    audit_status character varying(40) DEFAULT 'DRAFT'::character varying NOT NULL,
    drawing_file_name character varying(255),
    drawing_file_data text,
    image_file_names text,
    image_file_data text,
    product_category_id uuid NOT NULL,
    unit_id uuid NOT NULL,
    default_warehouse_id uuid,
    default_supplier_id uuid,
    default_workshop_id uuid
);

CREATE TABLE public.md_product_category (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    code character varying(80) NOT NULL,
    name character varying(120) NOT NULL,
    parent_code character varying(80),
    sort_no integer DEFAULT 0 NOT NULL,
    remark text,
    enabled boolean DEFAULT true NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    version bigint DEFAULT 0 NOT NULL,
    audit_status character varying(40) DEFAULT 'DRAFT'::character varying NOT NULL
);

CREATE TABLE public.md_product_name (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    code character varying(200) NOT NULL,
    name character varying(200) NOT NULL,
    remark text,
    enabled boolean DEFAULT true NOT NULL,
    audit_status character varying(20) DEFAULT 'DRAFT'::character varying NOT NULL,
    version bigint DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ck_md_product_name_audit_status CHECK ((audit_status IN ('DRAFT', 'AUDITED')))
);

CREATE TABLE public.md_product_partner_code (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    product_id uuid NOT NULL,
    partner_type character varying(20) NOT NULL,
    customer_id uuid,
    supplier_id uuid,
    partner_product_code character varying(120) NOT NULL,
    partner_product_name character varying(240),
    enabled boolean DEFAULT true NOT NULL,
    remark text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ck_product_partner_owner CHECK (((((partner_type)::text = 'CUSTOMER'::text) AND (customer_id IS NOT NULL) AND (supplier_id IS NULL)) OR (((partner_type)::text = 'SUPPLIER'::text) AND (supplier_id IS NOT NULL) AND (customer_id IS NULL)))),
    CONSTRAINT ck_product_partner_type CHECK ((partner_type IN ('CUSTOMER', 'SUPPLIER')))
);

CREATE SEQUENCE public.md_production_department_system_no_seq
    START WITH 500000001
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

CREATE TABLE public.md_production_department (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    system_no bigint DEFAULT nextval('public.md_production_department_system_no_seq'::regclass) NOT NULL,
    code character varying(80) NOT NULL,
    name character varying(160) NOT NULL,
    manager character varying(120),
    remark text,
    enabled boolean DEFAULT true NOT NULL,
    audit_status character varying(40) DEFAULT 'DRAFT'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version bigint DEFAULT 0 NOT NULL
);

CREATE SEQUENCE public.md_supplier_system_no_seq
    START WITH 300000001
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

CREATE TABLE public.md_supplier (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    code character varying(80) NOT NULL,
    name character varying(200) NOT NULL,
    contact character varying(120),
    phone character varying(80),
    enabled boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version bigint DEFAULT 0 NOT NULL,
    short_name character varying(120),
    supplier_level character varying(80) DEFAULT '普通供应商'::character varying NOT NULL,
    tax_no character varying(120),
    address character varying(300),
    bank_account character varying(200),
    settlement_method character varying(80) DEFAULT '月结'::character varying NOT NULL,
    owner_name character varying(120),
    remark text,
    system_no bigint DEFAULT nextval('public.md_supplier_system_no_seq'::regclass) NOT NULL,
    audit_status character varying(40) DEFAULT 'DRAFT'::character varying NOT NULL
);

CREATE TABLE public.md_unit (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    code character varying(80) NOT NULL,
    name character varying(120) NOT NULL,
    decimal_places integer DEFAULT 0 NOT NULL,
    sort_no integer DEFAULT 0 NOT NULL,
    remark text,
    enabled boolean DEFAULT true NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    version bigint DEFAULT 0 NOT NULL,
    audit_status character varying(40) DEFAULT 'DRAFT'::character varying NOT NULL
);

CREATE SEQUENCE public.md_warehouse_system_no_seq
    START WITH 400000001
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

CREATE TABLE public.md_warehouse (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    code character varying(80) NOT NULL,
    name character varying(200) NOT NULL,
    allow_negative_stock boolean DEFAULT false NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by uuid,
    version bigint DEFAULT 0 NOT NULL,
    warehouse_type character varying(80) DEFAULT '普通仓'::character varying NOT NULL,
    manager character varying(120),
    phone character varying(80),
    address character varying(300),
    remark text,
    system_no bigint DEFAULT nextval('public.md_warehouse_system_no_seq'::regclass) NOT NULL,
    audit_status character varying(40) DEFAULT 'DRAFT'::character varying NOT NULL
);

CREATE TABLE public.other_stock_in (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    bill_no character varying(80) NOT NULL,
    bill_date date NOT NULL,
    department character varying(120),
    business_type character varying(80) DEFAULT '其他入库'::character varying NOT NULL,
    status character varying(40) DEFAULT 'DRAFT'::character varying NOT NULL,
    total_amount numeric(18,2) DEFAULT 0 NOT NULL,
    owner_name character varying(120),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by uuid,
    reversed_at timestamp with time zone,
    voided_at timestamp with time zone,
    version bigint DEFAULT 0 NOT NULL,
    close_status character varying(40) DEFAULT 'OPEN'::character varying NOT NULL,
    close_reason text,
    closed_by uuid,
    closed_at timestamp with time zone,
    frozen_status character varying(40) DEFAULT 'NORMAL'::character varying NOT NULL,
    frozen_reason text,
    frozen_by uuid,
    frozen_at timestamp with time zone,
    void_reason text,
    void_verified_username character varying(80),
    void_verified_at timestamp with time zone,
    remark text
);

CREATE TABLE public.other_stock_in_line (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    bill_id uuid NOT NULL,
    line_no integer NOT NULL,
    product_id uuid NOT NULL,
    warehouse_id uuid NOT NULL,
    qty numeric(18,4) NOT NULL,
    unit_price numeric(18,6) DEFAULT 0 NOT NULL,
    amount numeric(18,2) DEFAULT 0 NOT NULL,
    line_remark text,
    line_close_status character varying(40) DEFAULT 'OPEN'::character varying NOT NULL,
    line_close_reason text,
    line_frozen_status character varying(40) DEFAULT 'NORMAL'::character varying NOT NULL,
    line_frozen_reason text,
    product_code_snapshot character varying(80),
    product_name_snapshot character varying(200),
    product_spec_snapshot character varying(200),
    product_unit_snapshot character varying(40),
    net_weight_snapshot numeric(18,2),
    gross_weight_snapshot numeric(18,2)
);

CREATE TABLE public.other_stock_out (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    bill_no character varying(80) NOT NULL,
    bill_date date NOT NULL,
    department character varying(120),
    business_type character varying(80) DEFAULT '其他出库'::character varying NOT NULL,
    status character varying(40) DEFAULT 'DRAFT'::character varying NOT NULL,
    total_amount numeric(18,2) DEFAULT 0 NOT NULL,
    owner_name character varying(120),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by uuid,
    reversed_at timestamp with time zone,
    voided_at timestamp with time zone,
    version bigint DEFAULT 0 NOT NULL,
    close_status character varying(40) DEFAULT 'OPEN'::character varying NOT NULL,
    close_reason text,
    closed_by uuid,
    closed_at timestamp with time zone,
    frozen_status character varying(40) DEFAULT 'NORMAL'::character varying NOT NULL,
    frozen_reason text,
    frozen_by uuid,
    frozen_at timestamp with time zone,
    void_reason text,
    void_verified_username character varying(80),
    void_verified_at timestamp with time zone,
    remark text
);

CREATE TABLE public.other_stock_out_line (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    bill_id uuid NOT NULL,
    line_no integer NOT NULL,
    product_id uuid NOT NULL,
    warehouse_id uuid NOT NULL,
    qty numeric(18,4) NOT NULL,
    unit_price numeric(18,6) DEFAULT 0 NOT NULL,
    amount numeric(18,2) DEFAULT 0 NOT NULL,
    line_remark text,
    line_close_status character varying(40) DEFAULT 'OPEN'::character varying NOT NULL,
    line_close_reason text,
    line_frozen_status character varying(40) DEFAULT 'NORMAL'::character varying NOT NULL,
    line_frozen_reason text,
    product_code_snapshot character varying(80),
    product_name_snapshot character varying(200),
    product_spec_snapshot character varying(200),
    product_unit_snapshot character varying(40),
    net_weight_snapshot numeric(18,2),
    gross_weight_snapshot numeric(18,2)
);

CREATE TABLE public.outsourcing_material_issue (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    bill_no character varying(80) NOT NULL,
    source_work_order_id uuid NOT NULL,
    source_work_order_no character varying(80),
    supplier_id uuid NOT NULL,
    supplier_code_snapshot character varying(80),
    supplier_name_snapshot character varying(200),
    bill_date date DEFAULT CURRENT_DATE NOT NULL,
    status character varying(40) DEFAULT 'DRAFT'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version bigint DEFAULT 0 NOT NULL,
    pool_posted boolean DEFAULT false NOT NULL,
    remark text,
    client_request_id character varying(64)
);

CREATE TABLE public.outsourcing_material_issue_line (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    issue_id uuid NOT NULL,
    line_no integer NOT NULL,
    source_component_id uuid,
    product_id uuid NOT NULL,
    product_code_snapshot character varying(80),
    product_name_snapshot character varying(200),
    product_spec_snapshot character varying(200),
    product_unit_snapshot character varying(40),
    net_weight_snapshot numeric(18,2),
    gross_weight_snapshot numeric(18,2),
    warehouse_id uuid,
    warehouse_code_snapshot character varying(80),
    qty numeric(18,4) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.outsourcing_material_return (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    bill_no character varying(80) NOT NULL,
    supplier_id uuid NOT NULL,
    source_work_order_id uuid,
    bill_date date DEFAULT CURRENT_DATE NOT NULL,
    remark text,
    status character varying(20) DEFAULT 'DRAFT'::character varying NOT NULL,
    version bigint DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by text NOT NULL,
    audited_by text,
    audited_at timestamp with time zone,
    posted_line_numbers jsonb DEFAULT '{}'::jsonb NOT NULL,
    CONSTRAINT outsourcing_material_return_status_check CHECK (((status)::text = ANY (ARRAY['DRAFT'::text, 'AUDITED'::text, 'VOID'::text])))
);

CREATE TABLE public.outsourcing_material_return_line (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    document_id uuid NOT NULL,
    line_no integer NOT NULL,
    material_id uuid NOT NULL,
    qty numeric(18,4) NOT NULL,
    warehouse_id uuid NOT NULL,
    remark text,
    CONSTRAINT outsourcing_material_return_line_qty_check CHECK ((qty > (0)::numeric))
);

CREATE TABLE public.outsourcing_pool_scrap (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    bill_no character varying(80) NOT NULL,
    supplier_id uuid NOT NULL,
    bill_date date DEFAULT CURRENT_DATE NOT NULL,
    remark text,
    status character varying(20) DEFAULT 'DRAFT'::character varying NOT NULL,
    version bigint DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by text NOT NULL,
    audited_by text,
    audited_at timestamp with time zone,
    CONSTRAINT outsourcing_pool_scrap_status_check CHECK (((status)::text = ANY (ARRAY['DRAFT'::text, 'AUDITED'::text, 'VOID'::text])))
);

CREATE TABLE public.outsourcing_pool_scrap_line (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    document_id uuid NOT NULL,
    line_no integer NOT NULL,
    material_id uuid NOT NULL,
    qty numeric(18,4) NOT NULL,
    reason text NOT NULL,
    CONSTRAINT outsourcing_pool_scrap_line_qty_check CHECK ((qty > (0)::numeric))
);

CREATE TABLE public.outsourcing_receipt (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    bill_no character varying(80) NOT NULL,
    source_work_order_id uuid NOT NULL,
    source_work_order_no character varying(80),
    supplier_id uuid NOT NULL,
    supplier_code_snapshot character varying(80),
    supplier_name_snapshot character varying(200),
    bill_date date DEFAULT CURRENT_DATE NOT NULL,
    status character varying(40) DEFAULT 'DRAFT'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version bigint DEFAULT 0 NOT NULL,
    supply_mode character varying(32) DEFAULT 'VENDOR_POOL'::character varying NOT NULL,
    consumption_posted boolean DEFAULT false NOT NULL,
    remark text,
    client_request_id character varying(64),
    source_bom_id uuid,
    posted_line_numbers jsonb DEFAULT '{}'::jsonb NOT NULL,
    CONSTRAINT outsourcing_receipt_supply_mode_check CHECK (((supply_mode)::text = ANY (ARRAY['VENDOR_POOL'::text, 'BACKFLUSH_WAREHOUSE'::text, 'VENDOR_SUPPLIED'::text])))
);

CREATE TABLE public.outsourcing_receipt_consumption (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    receipt_id uuid NOT NULL,
    line_no integer NOT NULL,
    material_id uuid NOT NULL,
    warehouse_id uuid,
    theoretical_qty numeric(18,4) NOT NULL,
    actual_qty numeric(18,4) NOT NULL,
    source_component_id uuid,
    required_snapshot numeric(18,4),
    manual_actual boolean DEFAULT false NOT NULL,
    CONSTRAINT outsourcing_receipt_consumption_check CHECK (((actual_qty >= (0)::numeric) AND (theoretical_qty >= (0)::numeric) AND ((actual_qty > (0)::numeric) OR (theoretical_qty = (0)::numeric))))
);

CREATE TABLE public.outsourcing_receipt_line (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    receipt_id uuid NOT NULL,
    line_no integer NOT NULL,
    source_work_order_line_id uuid,
    product_id uuid NOT NULL,
    product_code_snapshot character varying(80),
    product_name_snapshot character varying(200),
    product_spec_snapshot character varying(200),
    product_unit_snapshot character varying(40),
    net_weight_snapshot numeric(18,2),
    gross_weight_snapshot numeric(18,2),
    warehouse_id uuid,
    warehouse_code_snapshot character varying(80),
    qty numeric(18,4) NOT NULL,
    returned_qty numeric(18,4) DEFAULT 0 NOT NULL,
    scrapped_qty numeric(18,4) DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.outsourcing_return (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    bill_no character varying(80) NOT NULL,
    source_receipt_id uuid NOT NULL,
    source_receipt_no character varying(80),
    supplier_id uuid NOT NULL,
    supplier_code_snapshot character varying(80),
    supplier_name_snapshot character varying(200),
    bill_date date DEFAULT CURRENT_DATE NOT NULL,
    status character varying(40) DEFAULT 'DRAFT'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version bigint DEFAULT 0 NOT NULL
);

CREATE TABLE public.outsourcing_return_line (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    return_id uuid NOT NULL,
    line_no integer NOT NULL,
    source_receipt_line_id uuid,
    product_id uuid NOT NULL,
    product_code_snapshot character varying(80),
    product_name_snapshot character varying(200),
    product_spec_snapshot character varying(200),
    product_unit_snapshot character varying(40),
    net_weight_snapshot numeric(18,2),
    gross_weight_snapshot numeric(18,2),
    warehouse_id uuid,
    warehouse_code_snapshot character varying(80),
    qty numeric(18,4) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.outsourcing_scrap (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    bill_no character varying(80) NOT NULL,
    source_receipt_id uuid NOT NULL,
    source_receipt_no character varying(80),
    supplier_id uuid NOT NULL,
    supplier_code_snapshot character varying(80),
    supplier_name_snapshot character varying(200),
    bill_date date DEFAULT CURRENT_DATE NOT NULL,
    status character varying(40) DEFAULT 'DRAFT'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version bigint DEFAULT 0 NOT NULL
);

CREATE TABLE public.outsourcing_scrap_line (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    scrap_id uuid NOT NULL,
    line_no integer NOT NULL,
    source_receipt_line_id uuid,
    product_id uuid NOT NULL,
    product_code_snapshot character varying(80),
    product_name_snapshot character varying(200),
    product_spec_snapshot character varying(200),
    product_unit_snapshot character varying(40),
    net_weight_snapshot numeric(18,2),
    gross_weight_snapshot numeric(18,2),
    warehouse_id uuid,
    warehouse_code_snapshot character varying(80),
    qty numeric(18,4) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.outsourcing_vendor_pool_balance (
    supplier_id uuid NOT NULL,
    material_id uuid NOT NULL,
    qty_balance numeric(18,4) DEFAULT 0 NOT NULL,
    total_issued_qty numeric(18,4) DEFAULT 0 NOT NULL,
    total_consumed_qty numeric(18,4) DEFAULT 0 NOT NULL,
    total_returned_qty numeric(18,4) DEFAULT 0 NOT NULL,
    total_scrap_qty numeric(18,4) DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version bigint DEFAULT 0 NOT NULL,
    total_opening_qty numeric(18,4) DEFAULT 0 NOT NULL,
    CONSTRAINT outsourcing_vendor_pool_balance_check CHECK ((qty_balance = ((((total_opening_qty + total_issued_qty) - total_returned_qty) - total_consumed_qty) - total_scrap_qty))),
    CONSTRAINT outsourcing_vendor_pool_balance_qty_balance_check CHECK ((qty_balance >= (0)::numeric)),
    CONSTRAINT outsourcing_vendor_pool_balance_total_consumed_qty_check CHECK ((total_consumed_qty >= (0)::numeric)),
    CONSTRAINT outsourcing_vendor_pool_balance_total_issued_qty_check CHECK ((total_issued_qty >= (0)::numeric)),
    CONSTRAINT outsourcing_vendor_pool_balance_total_opening_qty_check CHECK ((total_opening_qty >= (0)::numeric)),
    CONSTRAINT outsourcing_vendor_pool_balance_total_returned_qty_check CHECK ((total_returned_qty >= (0)::numeric)),
    CONSTRAINT outsourcing_vendor_pool_balance_total_scrap_qty_check CHECK ((total_scrap_qty >= (0)::numeric))
);

CREATE TABLE public.outsourcing_vendor_pool_txn (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    supplier_id uuid NOT NULL,
    material_id uuid NOT NULL,
    txn_type text NOT NULL,
    delta_qty numeric(18,4) NOT NULL,
    balance_after numeric(18,4) NOT NULL,
    source_doc_type text NOT NULL,
    source_bill_no text NOT NULL,
    work_order_bill_no text,
    biz_date date NOT NULL,
    remark text,
    created_by text NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT outsourcing_vendor_pool_txn_balance_after_check CHECK ((balance_after >= (0)::numeric)),
    CONSTRAINT outsourcing_vendor_pool_txn_txn_type_check CHECK ((txn_type = ANY (ARRAY['OPENING_INIT'::text, 'ISSUE'::text, 'ISSUE_REVERSE'::text, 'MATERIAL_RETURN'::text, 'MATERIAL_RETURN_REVERSE'::text, 'RECEIPT_CONSUME'::text, 'RECEIPT_CONSUME_REVERSE'::text, 'POOL_SCRAP'::text, 'POOL_SCRAP_REVERSE'::text])))
);

CREATE TABLE public.outsourcing_work_order (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    bill_no character varying(80) NOT NULL,
    supplier_id uuid NOT NULL,
    supplier_code_snapshot character varying(80),
    supplier_name_snapshot character varying(200),
    bill_date date DEFAULT CURRENT_DATE NOT NULL,
    status character varying(40) DEFAULT 'DRAFT'::character varying NOT NULL,
    remark text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version bigint DEFAULT 0 NOT NULL,
    source_completion_id uuid,
    source_bill_no character varying(80),
    supply_mode character varying(32) DEFAULT 'VENDOR_POOL'::character varying NOT NULL,
    close_status character varying(20) DEFAULT 'OPEN'::character varying NOT NULL,
    closed_at timestamp with time zone,
    closed_by text,
    close_reason text,
    legacy_wip_reconciled boolean DEFAULT false NOT NULL,
    CONSTRAINT outsourcing_work_order_close_status_check CHECK (((close_status)::text = ANY (ARRAY['OPEN'::text, 'CLOSED'::text]))),
    CONSTRAINT outsourcing_work_order_supply_mode_check CHECK (((supply_mode)::text = ANY (ARRAY['VENDOR_POOL'::text, 'BACKFLUSH_WAREHOUSE'::text, 'VENDOR_SUPPLIED'::text])))
);

CREATE TABLE public.outsourcing_work_order_component (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    work_order_id uuid NOT NULL,
    line_no integer NOT NULL,
    source_bom_line_id uuid,
    product_id uuid NOT NULL,
    product_code_snapshot character varying(80),
    product_name_snapshot character varying(200),
    product_spec_snapshot character varying(200),
    product_unit_snapshot character varying(40),
    net_weight_snapshot numeric(18,2),
    gross_weight_snapshot numeric(18,2),
    warehouse_id uuid,
    warehouse_code_snapshot character varying(80),
    unit_qty numeric(18,6),
    required_qty numeric(18,4) NOT NULL,
    issued_qty numeric(18,4) DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.outsourcing_work_order_line (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    work_order_id uuid NOT NULL,
    line_no integer NOT NULL,
    product_id uuid NOT NULL,
    product_code_snapshot character varying(80),
    product_name_snapshot character varying(200),
    product_spec_snapshot character varying(200),
    product_unit_snapshot character varying(40),
    net_weight_snapshot numeric(18,2),
    gross_weight_snapshot numeric(18,2),
    bom_id uuid,
    bom_code_snapshot character varying(80),
    bom_version_no integer,
    warehouse_id uuid,
    warehouse_code_snapshot character varying(80),
    qty numeric(18,4) NOT NULL,
    issued_qty numeric(18,4) DEFAULT 0 NOT NULL,
    received_qty numeric(18,4) DEFAULT 0 NOT NULL,
    plan_delivery_date date,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.prod_bom (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    code character varying(80) NOT NULL,
    product_id uuid NOT NULL,
    qty numeric(18,4) DEFAULT 1 NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    version_no integer DEFAULT 1 NOT NULL,
    is_current boolean DEFAULT true NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    audit_status character varying(40) DEFAULT 'AUDITED'::character varying NOT NULL,
    bom_category character varying(120),
    remark text,
    updated_by uuid,
    updated_by_name character varying(120)
);

CREATE TABLE public.prod_bom_line (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    bom_id uuid NOT NULL,
    line_no integer NOT NULL,
    material_id uuid NOT NULL,
    qty numeric(18,4) NOT NULL,
    product_qty numeric(18,4) DEFAULT 1 NOT NULL,
    material_qty numeric(18,4),
    unit_qty numeric(18,4),
    issue_method character varying(40) DEFAULT '按单领料'::character varying NOT NULL,
    issue_warehouse_id uuid,
    issue_warehouse_code character varying(80),
    fixed_loss_qty numeric(18,4) DEFAULT 0 NOT NULL,
    loss_rate numeric(9,4) DEFAULT 0 NOT NULL,
    child_bom_id uuid,
    child_bom_code_snapshot character varying(80),
    child_bom_version_no integer,
    line_remark text
);

CREATE TABLE public.production_completion (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    bill_no character varying(80) NOT NULL,
    task_id uuid NOT NULL,
    qty numeric(18,4) NOT NULL,
    status character varying(40) DEFAULT 'DRAFT'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    reversed_at timestamp with time zone,
    red_source_bill_id uuid,
    version integer DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    voided_at timestamp with time zone,
    close_status character varying(40) DEFAULT 'OPEN'::character varying NOT NULL,
    close_reason text,
    closed_by uuid,
    closed_at timestamp with time zone,
    frozen_status character varying(40) DEFAULT 'NORMAL'::character varying NOT NULL,
    frozen_reason text,
    frozen_by uuid,
    frozen_at timestamp with time zone,
    void_reason text,
    void_verified_username character varying(80),
    void_verified_at timestamp with time zone,
    source_issue_id uuid,
    remark text
);

CREATE TABLE public.production_completion_line (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    completion_id uuid NOT NULL,
    line_no integer NOT NULL,
    product_id uuid NOT NULL,
    warehouse_id uuid NOT NULL,
    qty numeric(18,4) NOT NULL,
    unit_price numeric(18,6) DEFAULT 1 NOT NULL,
    amount numeric(18,2) DEFAULT 0 NOT NULL,
    line_close_status character varying(40) DEFAULT 'OPEN'::character varying NOT NULL,
    line_close_reason text,
    line_frozen_status character varying(40) DEFAULT 'NORMAL'::character varying NOT NULL,
    line_frozen_reason text,
    product_code_snapshot character varying(80),
    product_name_snapshot character varying(200),
    product_spec_snapshot character varying(200),
    product_unit_snapshot character varying(40),
    net_weight_snapshot numeric(18,2),
    gross_weight_snapshot numeric(18,2),
    line_remark text
);

CREATE TABLE public.production_material_issue (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    bill_no character varying(80) NOT NULL,
    task_id uuid NOT NULL,
    status character varying(40) DEFAULT 'DRAFT'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    reversed_at timestamp with time zone,
    red_source_bill_id uuid,
    version integer DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    voided_at timestamp with time zone,
    close_status character varying(40) DEFAULT 'OPEN'::character varying NOT NULL,
    close_reason text,
    closed_by uuid,
    closed_at timestamp with time zone,
    frozen_status character varying(40) DEFAULT 'NORMAL'::character varying NOT NULL,
    frozen_reason text,
    frozen_by uuid,
    frozen_at timestamp with time zone,
    void_reason text,
    void_verified_username character varying(80),
    void_verified_at timestamp with time zone,
    remark text
);

CREATE TABLE public.production_material_issue_line (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    issue_id uuid NOT NULL,
    line_no integer NOT NULL,
    product_id uuid NOT NULL,
    warehouse_id uuid NOT NULL,
    qty numeric(18,4) NOT NULL,
    unit_price numeric(18,6) DEFAULT 1 NOT NULL,
    amount numeric(18,2) DEFAULT 0 NOT NULL,
    line_close_status character varying(40) DEFAULT 'OPEN'::character varying NOT NULL,
    line_close_reason text,
    line_frozen_status character varying(40) DEFAULT 'NORMAL'::character varying NOT NULL,
    line_frozen_reason text,
    product_code_snapshot character varying(80),
    product_name_snapshot character varying(200),
    product_spec_snapshot character varying(200),
    product_unit_snapshot character varying(40),
    net_weight_snapshot numeric(18,2),
    gross_weight_snapshot numeric(18,2),
    line_remark text
);

CREATE TABLE public.production_material_return (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    bill_no character varying(80) NOT NULL,
    bill_date date NOT NULL,
    source_issue_id uuid NOT NULL,
    remark text,
    status character varying(40) DEFAULT 'DRAFT'::character varying NOT NULL,
    close_status character varying(40) DEFAULT 'OPEN'::character varying NOT NULL,
    frozen_status character varying(40) DEFAULT 'NORMAL'::character varying NOT NULL,
    version bigint DEFAULT 0 NOT NULL,
    audited_at timestamp with time zone,
    reversed_at timestamp with time zone,
    voided_at timestamp with time zone,
    void_reason text,
    void_verified_username character varying(80),
    void_verified_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ck_material_return_close CHECK (((close_status)::text = 'OPEN'::text)),
    CONSTRAINT ck_material_return_frozen CHECK (((frozen_status)::text = 'NORMAL'::text)),
    CONSTRAINT ck_material_return_status CHECK ((status IN ('DRAFT', 'AUDITED', 'VOID'))),
    CONSTRAINT ck_material_return_timestamps CHECK (((updated_at >= created_at) AND ((audited_at IS NULL) OR (audited_at >= created_at)) AND ((reversed_at IS NULL) OR (reversed_at >= created_at)) AND ((voided_at IS NULL) OR (voided_at >= created_at)) AND ((void_verified_at IS NULL) OR (void_verified_at >= created_at)))),
    CONSTRAINT ck_material_return_version CHECK ((version >= 0))
);

CREATE TABLE public.production_material_return_line (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    return_id uuid NOT NULL,
    line_no integer NOT NULL,
    source_issue_line_id uuid NOT NULL,
    source_line_no integer NOT NULL,
    product_id uuid NOT NULL,
    warehouse_id uuid NOT NULL,
    product_code_snapshot character varying(80) NOT NULL,
    product_name_snapshot character varying(200) NOT NULL,
    product_spec_snapshot character varying(200),
    product_unit_snapshot character varying(40) NOT NULL,
    warehouse_code_snapshot character varying(80) NOT NULL,
    issue_qty_snapshot numeric(18,4) NOT NULL,
    qty numeric(18,4) NOT NULL,
    unit_price numeric(18,6) DEFAULT 0 NOT NULL,
    amount numeric(18,2) DEFAULT 0 NOT NULL,
    line_remark text,
    CONSTRAINT ck_material_return_issue_qty CHECK ((issue_qty_snapshot > (0)::numeric)),
    CONSTRAINT ck_material_return_line_no CHECK ((line_no > 0)),
    CONSTRAINT ck_material_return_price CHECK ((unit_price >= (0)::numeric)),
    CONSTRAINT ck_material_return_qty CHECK (((qty > (0)::numeric) AND (qty <= issue_qty_snapshot))),
    CONSTRAINT ck_material_return_snapshot CHECK (((NULLIF(btrim((product_code_snapshot)::text), ''::text) IS NOT NULL) AND (NULLIF(btrim((product_name_snapshot)::text), ''::text) IS NOT NULL) AND (NULLIF(btrim((product_unit_snapshot)::text), ''::text) IS NOT NULL) AND (NULLIF(btrim((warehouse_code_snapshot)::text), ''::text) IS NOT NULL))),
    CONSTRAINT ck_material_return_source_line_no CHECK ((source_line_no > 0))
);

CREATE TABLE public.production_material_scrap (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    bill_no character varying(80) NOT NULL,
    bill_date date NOT NULL,
    business_type character varying(40) DEFAULT 'PRODUCTION_SCRAP'::character varying NOT NULL,
    source_issue_id uuid NOT NULL,
    workshop_id uuid NOT NULL,
    workshop_code_snapshot character varying(80) NOT NULL,
    workshop_name_snapshot character varying(160) NOT NULL,
    status character varying(40) DEFAULT 'DRAFT'::character varying NOT NULL,
    close_status character varying(40) DEFAULT 'OPEN'::character varying NOT NULL,
    frozen_status character varying(40) DEFAULT 'NORMAL'::character varying NOT NULL,
    audited_at timestamp with time zone,
    reversed_at timestamp with time zone,
    version bigint DEFAULT 0 NOT NULL,
    voided_at timestamp with time zone,
    void_reason text,
    void_verified_username character varying(80),
    void_verified_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ck_production_material_scrap_business_type CHECK (((business_type)::text = 'PRODUCTION_SCRAP'::text)),
    CONSTRAINT ck_production_material_scrap_close_status CHECK ((close_status IN ('OPEN', 'CLOSED'))),
    CONSTRAINT ck_production_material_scrap_frozen_status CHECK ((frozen_status IN ('NORMAL', 'FROZEN'))),
    CONSTRAINT ck_production_material_scrap_status CHECK ((status IN ('DRAFT', 'AUDITED', 'VOID'))),
    CONSTRAINT ck_production_material_scrap_timestamps CHECK (((updated_at >= created_at) AND ((audited_at IS NULL) OR (audited_at >= created_at)) AND ((reversed_at IS NULL) OR (reversed_at >= created_at)) AND ((voided_at IS NULL) OR (voided_at >= created_at)) AND ((void_verified_at IS NULL) OR (void_verified_at >= created_at)))),
    CONSTRAINT ck_production_material_scrap_version CHECK ((version >= 0)),
    CONSTRAINT ck_production_material_scrap_workshop_snapshot CHECK (((NULLIF(btrim((workshop_code_snapshot)::text), ''::text) IS NOT NULL) AND (NULLIF(btrim((workshop_name_snapshot)::text), ''::text) IS NOT NULL)))
);

CREATE TABLE public.production_material_scrap_line (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    scrap_id uuid NOT NULL,
    line_no integer NOT NULL,
    source_issue_line_id uuid NOT NULL,
    product_id uuid NOT NULL,
    product_code_snapshot character varying(80) NOT NULL,
    product_name_snapshot character varying(200) NOT NULL,
    product_spec_snapshot character varying(200),
    product_unit_snapshot character varying(40) NOT NULL,
    source_warehouse_id uuid NOT NULL,
    source_warehouse_code_snapshot character varying(80) NOT NULL,
    issue_qty_snapshot numeric(18,4) NOT NULL,
    available_scrap_qty_snapshot numeric(18,4) NOT NULL,
    scrap_qty numeric(18,4) DEFAULT 0 NOT NULL,
    scrap_reason text,
    reissue_qty numeric(18,4) DEFAULT 0 NOT NULL,
    is_stock_in boolean DEFAULT false NOT NULL,
    target_warehouse_id uuid,
    target_warehouse_code_snapshot character varying(80),
    stock_in_status character varying(24) DEFAULT 'NOT_REQUIRED'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ck_production_material_scrap_line_available_qty CHECK (((available_scrap_qty_snapshot >= (0)::numeric) AND (available_scrap_qty_snapshot <= issue_qty_snapshot))),
    CONSTRAINT ck_production_material_scrap_line_issue_qty CHECK ((issue_qty_snapshot > (0)::numeric)),
    CONSTRAINT ck_production_material_scrap_line_no CHECK ((line_no > 0)),
    CONSTRAINT ck_production_material_scrap_line_product_snapshot CHECK (((NULLIF(btrim((product_code_snapshot)::text), ''::text) IS NOT NULL) AND (NULLIF(btrim((product_name_snapshot)::text), ''::text) IS NOT NULL) AND (NULLIF(btrim((product_unit_snapshot)::text), ''::text) IS NOT NULL))),
    CONSTRAINT ck_production_material_scrap_line_reason CHECK (((scrap_reason IS NULL) OR ((NULLIF(btrim(scrap_reason), ''::text) IS NOT NULL) AND (char_length(scrap_reason) <= 1000)))),
    CONSTRAINT ck_production_material_scrap_line_reissue_qty CHECK (((reissue_qty >= (0)::numeric) AND (reissue_qty <= scrap_qty))),
    CONSTRAINT ck_production_material_scrap_line_scrap_qty CHECK ((scrap_qty >= (0)::numeric)),
    CONSTRAINT ck_production_material_scrap_line_source_warehouse_snapshot CHECK ((NULLIF(btrim((source_warehouse_code_snapshot)::text), ''::text) IS NOT NULL)),
    CONSTRAINT ck_production_material_scrap_line_stock_in_status CHECK ((((NOT is_stock_in) AND ((stock_in_status)::text = 'NOT_REQUIRED'::text)) OR (is_stock_in AND (stock_in_status IN ('PENDING', 'STOCKED_IN', 'REVERSED'))))),
    CONSTRAINT ck_production_material_scrap_line_target_warehouse CHECK ((((NOT is_stock_in) AND (target_warehouse_id IS NULL) AND (target_warehouse_code_snapshot IS NULL)) OR (is_stock_in AND (target_warehouse_id IS NOT NULL) AND (NULLIF(btrim((target_warehouse_code_snapshot)::text), ''::text) IS NOT NULL))))
);

CREATE TABLE public.production_plan (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    bill_no character varying(80) NOT NULL,
    bom_id uuid NOT NULL,
    product_id uuid NOT NULL,
    warehouse_id uuid NOT NULL,
    planned_qty numeric(18,4) NOT NULL,
    source_type character varying(40) DEFAULT 'SELF'::character varying NOT NULL,
    status character varying(40) DEFAULT 'DRAFT'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    product_code_snapshot character varying(80),
    product_name_snapshot character varying(200),
    product_spec_snapshot character varying(200),
    product_unit_snapshot character varying(40),
    net_weight_snapshot numeric(18,2),
    gross_weight_snapshot numeric(18,2),
    department_code character varying(80),
    bom_code_snapshot character varying(80),
    bom_version_no integer,
    plan_delivery_date date,
    in_progress_qty numeric(18,4) DEFAULT 0 NOT NULL
);

CREATE TABLE public.production_plan_line (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    plan_id uuid NOT NULL,
    line_no integer NOT NULL,
    bom_id uuid NOT NULL,
    product_id uuid NOT NULL,
    product_code_snapshot character varying(80) NOT NULL,
    product_name_snapshot character varying(200) NOT NULL,
    product_spec_snapshot character varying(200),
    product_unit_snapshot character varying(40),
    net_weight_snapshot numeric(18,2),
    gross_weight_snapshot numeric(18,2),
    warehouse_id uuid NOT NULL,
    department_code character varying(80),
    bom_code_snapshot character varying(80) NOT NULL,
    bom_version_no integer NOT NULL,
    planned_qty numeric(18,4) NOT NULL,
    plan_delivery_date date,
    in_progress_qty numeric(18,4) DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    expand_multilevel_tasks boolean DEFAULT false NOT NULL,
    generate_purchase_requisition boolean DEFAULT true NOT NULL,
    line_remark text,
    CONSTRAINT ck_production_plan_line_no CHECK ((line_no > 0)),
    CONSTRAINT ck_production_plan_line_progress CHECK ((in_progress_qty >= (0)::numeric)),
    CONSTRAINT ck_production_plan_line_qty CHECK ((planned_qty > (0)::numeric))
);

CREATE TABLE public.production_task (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    bill_no character varying(80) NOT NULL,
    bom_id uuid NOT NULL,
    product_id uuid NOT NULL,
    warehouse_id uuid NOT NULL,
    qty numeric(18,4) NOT NULL,
    issued_qty numeric(18,4) DEFAULT 0 NOT NULL,
    completed_qty numeric(18,4) DEFAULT 0 NOT NULL,
    status character varying(40) DEFAULT 'DRAFT'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    plan_id uuid,
    product_code_snapshot character varying(80),
    product_name_snapshot character varying(200),
    product_spec_snapshot character varying(200),
    product_unit_snapshot character varying(40),
    net_weight_snapshot numeric(18,2),
    gross_weight_snapshot numeric(18,2),
    department_code character varying(80),
    bom_code_snapshot character varying(80),
    bom_version_no integer,
    close_status character varying(40) DEFAULT 'OPEN'::character varying NOT NULL,
    close_reason text,
    closed_by uuid,
    closed_at timestamp with time zone,
    frozen_status character varying(40) DEFAULT 'NORMAL'::character varying NOT NULL,
    frozen_reason text,
    frozen_by uuid,
    frozen_at timestamp with time zone,
    voided_at timestamp with time zone,
    void_reason text,
    void_verified_username character varying(80),
    void_verified_at timestamp with time zone,
    version bigint DEFAULT 0 NOT NULL,
    plan_line_id uuid,
    source_kind character varying(40) DEFAULT 'MANUAL'::character varying NOT NULL,
    parent_task_id uuid,
    root_task_id uuid,
    source_bom_line_id uuid,
    source_level integer DEFAULT 0 NOT NULL,
    bom_path character varying(1000),
    product_line_remark_snapshot text,
    CONSTRAINT ck_production_task_source_level CHECK ((source_level >= 0)),
    CONSTRAINT ck_production_task_source_shape CHECK (((((source_kind)::text = 'BOM_CHILD'::text) AND (parent_task_id IS NOT NULL) AND (source_bom_line_id IS NOT NULL) AND (source_level > 0)) OR ((((source_kind)::text = 'MANUAL'::text) OR ((source_kind)::text = 'PLAN_ROOT'::text)) AND (parent_task_id IS NULL) AND (source_level = 0))))
);

CREATE TABLE public.production_task_material_snapshot (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    task_id uuid NOT NULL,
    line_no integer NOT NULL,
    source_bom_line_id uuid,
    product_id uuid NOT NULL,
    unit_qty numeric(18,4) NOT NULL,
    required_qty numeric(18,4) NOT NULL,
    issued_qty numeric(18,4) DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    product_code_snapshot character varying(80),
    product_name_snapshot character varying(200),
    product_spec_snapshot character varying(200),
    product_unit_snapshot character varying(40),
    net_weight_snapshot numeric(18,2),
    gross_weight_snapshot numeric(18,2),
    bom_code_snapshot character varying(80),
    bom_version_no integer,
    line_close_status character varying(40) DEFAULT 'OPEN'::character varying NOT NULL,
    line_close_reason text,
    line_frozen_status character varying(40) DEFAULT 'NORMAL'::character varying NOT NULL,
    line_frozen_reason text,
    issue_warehouse_id uuid,
    issue_warehouse_code_snapshot character varying(80),
    issue_method_snapshot character varying(40),
    line_remark_snapshot text
);

CREATE TABLE public.purchase_in (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    bill_no character varying(80) NOT NULL,
    source_order_id uuid,
    supplier_id uuid NOT NULL,
    bill_date date NOT NULL,
    department character varying(120),
    status character varying(40) DEFAULT 'DRAFT'::character varying NOT NULL,
    total_amount numeric(18,2) DEFAULT 0 NOT NULL,
    owner_name character varying(120),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version bigint DEFAULT 0 NOT NULL,
    reversed_at timestamp with time zone,
    voided_at timestamp with time zone,
    red_source_bill_id uuid,
    close_status character varying(40) DEFAULT 'OPEN'::character varying NOT NULL,
    close_reason text,
    closed_by uuid,
    closed_at timestamp with time zone,
    frozen_status character varying(40) DEFAULT 'NORMAL'::character varying NOT NULL,
    frozen_reason text,
    frozen_by uuid,
    frozen_at timestamp with time zone,
    void_reason text,
    void_verified_username character varying(80),
    void_verified_at timestamp with time zone,
    currency character varying(8) DEFAULT 'CNY'::character varying NOT NULL,
    remark text,
    CONSTRAINT ck_purchase_in_currency CHECK ((currency IN ('CNY', 'USD')))
);

CREATE TABLE public.purchase_in_line (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    bill_id uuid NOT NULL,
    line_no integer NOT NULL,
    product_id uuid NOT NULL,
    warehouse_id uuid NOT NULL,
    qty numeric(18,4) NOT NULL,
    unit_price numeric(18,2) NOT NULL,
    amount numeric(18,2) NOT NULL,
    source_line_no integer,
    line_remark character varying(200),
    tax_rate numeric(9,4) DEFAULT 13 NOT NULL,
    tax_amount numeric(18,2) DEFAULT 0 NOT NULL,
    price_tax_total numeric(18,2) DEFAULT 0 NOT NULL,
    source_order_no character varying(64),
    line_close_status character varying(40) DEFAULT 'OPEN'::character varying NOT NULL,
    line_close_reason text,
    line_frozen_status character varying(40) DEFAULT 'NORMAL'::character varying NOT NULL,
    line_frozen_reason text,
    product_code_snapshot character varying(80),
    product_name_snapshot character varying(200),
    product_spec_snapshot character varying(200),
    product_unit_snapshot character varying(40),
    net_weight_snapshot numeric(18,2),
    gross_weight_snapshot numeric(18,2)
);

CREATE TABLE public.purchase_order (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    bill_no character varying(80) NOT NULL,
    supplier_id uuid NOT NULL,
    bill_date date NOT NULL,
    department character varying(120),
    status character varying(40) DEFAULT 'DRAFT'::character varying NOT NULL,
    in_status character varying(40) DEFAULT 'NOT_IN'::character varying NOT NULL,
    total_amount numeric(18,2) DEFAULT 0 NOT NULL,
    owner_name character varying(120),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version bigint DEFAULT 0 NOT NULL,
    voided_at timestamp with time zone,
    close_status character varying(40) DEFAULT 'OPEN'::character varying NOT NULL,
    close_reason text,
    closed_by uuid,
    closed_at timestamp with time zone,
    frozen_status character varying(40) DEFAULT 'NORMAL'::character varying NOT NULL,
    frozen_reason text,
    frozen_by uuid,
    frozen_at timestamp with time zone,
    void_reason text,
    void_verified_username character varying(80),
    void_verified_at timestamp with time zone,
    currency character varying(8) DEFAULT 'CNY'::character varying NOT NULL,
    remark text,
    CONSTRAINT ck_purchase_order_currency CHECK ((currency IN ('CNY', 'USD')))
);

CREATE TABLE public.purchase_order_line (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    order_id uuid NOT NULL,
    line_no integer NOT NULL,
    product_id uuid NOT NULL,
    warehouse_id uuid,
    qty numeric(18,4) NOT NULL,
    unit_price numeric(18,2) NOT NULL,
    amount numeric(18,2) NOT NULL,
    received_qty numeric(18,4) DEFAULT 0 NOT NULL,
    line_remark character varying(200),
    tax_rate numeric(9,4) DEFAULT 13 NOT NULL,
    tax_amount numeric(18,2) DEFAULT 0 NOT NULL,
    price_tax_total numeric(18,2) DEFAULT 0 NOT NULL,
    line_close_status character varying(40) DEFAULT 'OPEN'::character varying NOT NULL,
    line_close_reason text,
    line_frozen_status character varying(40) DEFAULT 'NORMAL'::character varying NOT NULL,
    line_frozen_reason text,
    supplier_material_code character varying(120) DEFAULT ''::character varying NOT NULL,
    plan_delivery_date date,
    product_code_snapshot character varying(80),
    product_name_snapshot character varying(200),
    product_spec_snapshot character varying(200),
    product_unit_snapshot character varying(40),
    net_weight_snapshot numeric(18,2),
    gross_weight_snapshot numeric(18,2),
    source_requisition_no character varying(80),
    source_requisition_line_no integer,
    source_purchase_plan_id uuid,
    source_purchase_plan_line_id uuid,
    source_purchase_plan_no character varying(80),
    source_purchase_plan_line_no integer
);

CREATE TABLE public.purchase_plan (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    bill_no character varying(80) NOT NULL,
    source_requisition_id uuid NOT NULL,
    source_requisition_no character varying(80) NOT NULL,
    supplier_id uuid NOT NULL,
    supplier_code_snapshot character varying(80) NOT NULL,
    supplier_name_snapshot character varying(200) NOT NULL,
    bill_date date DEFAULT CURRENT_DATE NOT NULL,
    department character varying(120),
    status character varying(40) DEFAULT 'DRAFT'::character varying NOT NULL,
    owner_name character varying(120),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version bigint DEFAULT 0 NOT NULL,
    CONSTRAINT ck_purchase_plan_status CHECK ((status IN ('DRAFT', 'AUDITED')))
);

CREATE TABLE public.purchase_plan_line (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    plan_id uuid NOT NULL,
    line_no integer NOT NULL,
    source_requisition_line_id uuid NOT NULL,
    source_requisition_no character varying(80) NOT NULL,
    source_requisition_line_no integer NOT NULL,
    product_id uuid NOT NULL,
    product_code_snapshot character varying(80) NOT NULL,
    product_name_snapshot character varying(200) NOT NULL,
    product_spec_snapshot character varying(200),
    product_unit_snapshot character varying(40),
    net_weight_snapshot numeric(18,2),
    gross_weight_snapshot numeric(18,2),
    warehouse_id uuid,
    qty numeric(18,4) NOT NULL,
    plan_delivery_date date,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    ordered_qty numeric(18,4) DEFAULT 0 NOT NULL,
    unit_price_snapshot numeric(18,4) DEFAULT 0 NOT NULL,
    tax_rate_snapshot numeric(8,4) DEFAULT 13 NOT NULL,
    CONSTRAINT ck_purchase_plan_line_no CHECK ((line_no > 0)),
    CONSTRAINT ck_purchase_plan_line_qty CHECK ((qty > (0)::numeric))
);

CREATE TABLE public.purchase_requisition (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    bill_no character varying(80) NOT NULL,
    source_plan_id uuid,
    source_plan_no character varying(80),
    supplier_id uuid,
    supplier_code_snapshot character varying(80),
    supplier_name_snapshot character varying(200),
    bill_date date DEFAULT CURRENT_DATE NOT NULL,
    department character varying(120),
    status character varying(40) DEFAULT 'DRAFT'::character varying NOT NULL,
    total_amount numeric(18,2) DEFAULT 0 NOT NULL,
    owner_name character varying(120),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version bigint DEFAULT 0 NOT NULL
);

CREATE TABLE public.purchase_requisition_line (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    requisition_id uuid NOT NULL,
    line_no integer NOT NULL,
    source_plan_id uuid,
    source_plan_no character varying(80),
    source_bom_line_id uuid,
    product_id uuid NOT NULL,
    product_code_snapshot character varying(80),
    product_name_snapshot character varying(200),
    product_spec_snapshot character varying(200),
    product_unit_snapshot character varying(40),
    net_weight_snapshot numeric(18,2),
    gross_weight_snapshot numeric(18,2),
    supplier_material_code character varying(120),
    warehouse_id uuid,
    qty numeric(18,4) NOT NULL,
    ordered_qty numeric(18,4) DEFAULT 0 NOT NULL,
    plan_delivery_date date,
    line_close_status character varying(40) DEFAULT 'OPEN'::character varying NOT NULL,
    line_frozen_status character varying(40) DEFAULT 'NORMAL'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    source_plan_line_id uuid,
    supplier_id uuid,
    supplier_code_snapshot character varying(80),
    supplier_name_snapshot character varying(200),
    planned_qty numeric(18,4) DEFAULT 0 NOT NULL,
    source_task_id uuid,
    source_level integer DEFAULT 0 NOT NULL,
    source_bom_code_snapshot character varying(80),
    source_bom_version_no integer,
    source_bom_line_no integer,
    source_bom_path character varying(1000),
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ck_purchase_requisition_line_no CHECK ((line_no > 0)),
    CONSTRAINT ck_purchase_requisition_line_planned_qty CHECK (((planned_qty >= (0)::numeric) AND (planned_qty <= qty))),
    CONSTRAINT ck_purchase_requisition_line_qty CHECK ((qty > (0)::numeric)),
    CONSTRAINT ck_purchase_requisition_line_source_level CHECK ((source_level >= 0))
);

CREATE TABLE public.purchase_return (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    bill_no character varying(80) NOT NULL,
    supplier_id uuid NOT NULL,
    bill_date date NOT NULL,
    department character varying(120),
    status character varying(40) DEFAULT 'DRAFT'::character varying NOT NULL,
    total_amount numeric(18,2) DEFAULT 0 NOT NULL,
    owner_name character varying(120),
    remark text,
    close_status character varying(40) DEFAULT 'OPEN'::character varying NOT NULL,
    close_reason text,
    closed_by character varying(120),
    closed_at timestamp with time zone,
    frozen_status character varying(40) DEFAULT 'NORMAL'::character varying NOT NULL,
    frozen_reason text,
    frozen_by character varying(120),
    frozen_at timestamp with time zone,
    reversed_at timestamp with time zone,
    voided_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version bigint DEFAULT 0 NOT NULL,
    replenishment_basis jsonb
);

COMMENT ON COLUMN public.purchase_return.replenishment_basis IS 'Server-owned purchase return replenishment basis; NULL on an audited return requires explicit historical review.';

CREATE TABLE public.purchase_return_line (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    bill_id uuid NOT NULL,
    line_no integer NOT NULL,
    source_in_no character varying(64),
    source_line_no integer,
    product_id uuid NOT NULL,
    warehouse_id uuid NOT NULL,
    qty numeric(18,4) NOT NULL,
    unit_price numeric(18,2) NOT NULL,
    amount numeric(18,2) NOT NULL,
    tax_rate numeric(9,4) DEFAULT 13 NOT NULL,
    tax_amount numeric(18,2) DEFAULT 0 NOT NULL,
    price_tax_total numeric(18,2) DEFAULT 0 NOT NULL,
    line_remark text,
    line_close_status character varying(40) DEFAULT 'OPEN'::character varying NOT NULL,
    line_close_reason text,
    line_frozen_status character varying(40) DEFAULT 'NORMAL'::character varying NOT NULL,
    line_frozen_reason text,
    product_code_snapshot character varying(80),
    product_name_snapshot character varying(200),
    product_spec_snapshot character varying(200),
    product_unit_snapshot character varying(40),
    net_weight_snapshot numeric(18,2),
    gross_weight_snapshot numeric(18,2)
);

CREATE TABLE public.sales_order (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    bill_no character varying(80) NOT NULL,
    customer_id uuid NOT NULL,
    bill_date date NOT NULL,
    department character varying(120),
    status character varying(40) DEFAULT 'DRAFT'::character varying NOT NULL,
    total_amount numeric(18,2) DEFAULT 0 NOT NULL,
    owner_name character varying(120),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version bigint DEFAULT 0 NOT NULL,
    out_status character varying(40) DEFAULT 'NOT_OUT'::character varying NOT NULL,
    reversed_at timestamp with time zone,
    voided_at timestamp with time zone,
    remark character varying(500),
    created_by uuid,
    close_status character varying(40) DEFAULT 'OPEN'::character varying NOT NULL,
    close_reason text,
    closed_by uuid,
    closed_at timestamp with time zone,
    frozen_status character varying(40) DEFAULT 'NORMAL'::character varying NOT NULL,
    frozen_reason text,
    frozen_by uuid,
    frozen_at timestamp with time zone,
    void_reason text,
    void_verified_username character varying(80),
    void_verified_at timestamp with time zone,
    close_mode character varying(40),
    currency character varying(8) DEFAULT 'CNY'::character varying NOT NULL,
    created_by_name character varying(120),
    CONSTRAINT ck_sales_order_currency CHECK ((currency IN ('CNY', 'USD')))
);

CREATE TABLE public.sales_order_line (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    order_id uuid NOT NULL,
    line_no integer NOT NULL,
    product_id uuid NOT NULL,
    warehouse_id uuid,
    qty numeric(18,4) NOT NULL,
    unit_price numeric(18,2) NOT NULL,
    amount numeric(18,2) NOT NULL,
    shipped_qty numeric(18,4) DEFAULT 0 NOT NULL,
    line_remark character varying(200),
    plan_delivery_date date,
    tax_rate numeric(9,4) DEFAULT 13 NOT NULL,
    tax_amount numeric(18,2) DEFAULT 0 NOT NULL,
    price_tax_total numeric(18,2) DEFAULT 0 NOT NULL,
    line_close_status character varying(40) DEFAULT 'OPEN'::character varying NOT NULL,
    line_close_reason text,
    line_frozen_status character varying(40) DEFAULT 'NORMAL'::character varying NOT NULL,
    line_frozen_reason text,
    source_order_no character varying(80),
    source_line_no integer,
    customer_material_code character varying(120),
    customer_order_no character varying(120),
    product_code_snapshot character varying(80),
    product_name_snapshot character varying(200),
    product_spec_snapshot character varying(200),
    product_unit_snapshot character varying(40),
    net_weight_snapshot numeric(18,2),
    gross_weight_snapshot numeric(18,2)
);

CREATE TABLE public.sales_out (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    bill_no character varying(80) NOT NULL,
    source_order_id uuid,
    customer_id uuid NOT NULL,
    bill_date date NOT NULL,
    department character varying(120),
    status character varying(40) DEFAULT 'DRAFT'::character varying NOT NULL,
    total_amount numeric(18,2) DEFAULT 0 NOT NULL,
    owner_name character varying(120),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version bigint DEFAULT 0 NOT NULL,
    reversed_at timestamp with time zone,
    voided_at timestamp with time zone,
    red_source_bill_id uuid,
    remark character varying(500),
    created_by uuid,
    close_status character varying(40) DEFAULT 'OPEN'::character varying NOT NULL,
    close_reason text,
    closed_by uuid,
    closed_at timestamp with time zone,
    frozen_status character varying(40) DEFAULT 'NORMAL'::character varying NOT NULL,
    frozen_reason text,
    frozen_by uuid,
    frozen_at timestamp with time zone,
    void_reason text,
    void_verified_username character varying(80),
    void_verified_at timestamp with time zone,
    source_delivery_notice_id uuid,
    currency character varying(8) DEFAULT 'CNY'::character varying NOT NULL,
    created_by_name character varying(120),
    CONSTRAINT ck_sales_out_currency CHECK ((currency IN ('CNY', 'USD')))
);

CREATE TABLE public.sales_out_line (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    bill_id uuid NOT NULL,
    line_no integer NOT NULL,
    product_id uuid NOT NULL,
    warehouse_id uuid NOT NULL,
    qty numeric(18,4) NOT NULL,
    unit_price numeric(18,2) NOT NULL,
    amount numeric(18,2) NOT NULL,
    source_line_no integer,
    line_remark character varying(200),
    plan_delivery_date date,
    tax_rate numeric(9,4) DEFAULT 13 NOT NULL,
    tax_amount numeric(18,2) DEFAULT 0 NOT NULL,
    price_tax_total numeric(18,2) DEFAULT 0 NOT NULL,
    source_order_no character varying(64),
    line_close_status character varying(40) DEFAULT 'OPEN'::character varying NOT NULL,
    line_close_reason text,
    line_frozen_status character varying(40) DEFAULT 'NORMAL'::character varying NOT NULL,
    line_frozen_reason text,
    source_delivery_notice_no character varying(80),
    source_delivery_line_no integer,
    customer_material_code character varying(120),
    customer_order_no character varying(120),
    product_code_snapshot character varying(80),
    product_name_snapshot character varying(200),
    product_spec_snapshot character varying(200),
    product_unit_snapshot character varying(40),
    net_weight_snapshot numeric(18,2),
    gross_weight_snapshot numeric(18,2)
);

CREATE TABLE public.sales_quote (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    bill_no character varying(80) NOT NULL,
    customer_id uuid NOT NULL,
    bill_date date NOT NULL,
    department character varying(120),
    status character varying(40) DEFAULT 'DRAFT'::character varying NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    total_amount numeric(18,2) DEFAULT 0 NOT NULL,
    owner_name character varying(120),
    remark character varying(500),
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version bigint DEFAULT 0 NOT NULL,
    valid_until date NOT NULL,
    created_by_name character varying(120)
);

CREATE TABLE public.sales_quote_line (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    quote_id uuid NOT NULL,
    line_no integer NOT NULL,
    product_id uuid NOT NULL,
    warehouse_id uuid,
    qty numeric(18,4),
    unit_price numeric(18,2) NOT NULL,
    amount numeric(18,2) DEFAULT 0 NOT NULL,
    tax_rate numeric(8,4) DEFAULT 13 NOT NULL,
    tax_amount numeric(18,2) DEFAULT 0 NOT NULL,
    price_tax_total numeric(18,2) DEFAULT 0 NOT NULL,
    line_remark character varying(500),
    plan_delivery_date date,
    customer_material_code character varying(120),
    customer_order_no character varying(120),
    product_code_snapshot character varying(80),
    product_name_snapshot character varying(200),
    product_spec_snapshot character varying(200),
    product_unit_snapshot character varying(40),
    net_weight_snapshot numeric(18,2),
    gross_weight_snapshot numeric(18,2)
);

CREATE TABLE public.sales_return (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    bill_no character varying(80) NOT NULL,
    customer_id uuid NOT NULL,
    bill_date date NOT NULL,
    department character varying(120),
    status character varying(40) DEFAULT 'DRAFT'::character varying NOT NULL,
    total_amount numeric(18,2) DEFAULT 0 NOT NULL,
    currency character varying(8) NOT NULL,
    owner_name character varying(120),
    remark text,
    close_status character varying(40) DEFAULT 'OPEN'::character varying NOT NULL,
    close_reason text,
    closed_by uuid,
    closed_at timestamp with time zone,
    frozen_status character varying(40) DEFAULT 'NORMAL'::character varying NOT NULL,
    frozen_reason text,
    frozen_by uuid,
    frozen_at timestamp with time zone,
    reversed_at timestamp with time zone,
    voided_at timestamp with time zone,
    void_reason text,
    void_verified_username character varying(80),
    void_verified_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version bigint DEFAULT 0 NOT NULL,
    CONSTRAINT ck_sales_return_close_status CHECK ((close_status IN ('OPEN', 'CLOSED'))),
    CONSTRAINT ck_sales_return_currency CHECK ((currency IN ('CNY', 'USD'))),
    CONSTRAINT ck_sales_return_frozen_status CHECK ((frozen_status IN ('NORMAL', 'FROZEN'))),
    CONSTRAINT ck_sales_return_status CHECK ((status IN ('DRAFT', 'AUDITED', 'VOID'))),
    CONSTRAINT ck_sales_return_total_amount CHECK ((total_amount >= (0)::numeric)),
    CONSTRAINT ck_sales_return_version CHECK ((version >= 0))
);

CREATE TABLE public.sales_return_line (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    bill_id uuid NOT NULL,
    line_no integer NOT NULL,
    source_out_line_id uuid NOT NULL,
    source_out_no character varying(80) NOT NULL,
    source_line_no integer NOT NULL,
    product_id uuid NOT NULL,
    product_code_snapshot character varying(80) NOT NULL,
    product_name_snapshot character varying(200) NOT NULL,
    product_spec_snapshot character varying(200),
    product_unit_snapshot character varying(80),
    net_weight_snapshot numeric(18,4),
    gross_weight_snapshot numeric(18,4),
    warehouse_id uuid NOT NULL,
    qty numeric(18,4) NOT NULL,
    unit_price numeric(18,2) NOT NULL,
    amount numeric(18,2) NOT NULL,
    tax_rate numeric(9,4) DEFAULT 0 NOT NULL,
    tax_amount numeric(18,2) DEFAULT 0 NOT NULL,
    price_tax_total numeric(18,2) DEFAULT 0 NOT NULL,
    line_remark text,
    line_close_status character varying(40) DEFAULT 'OPEN'::character varying NOT NULL,
    line_close_reason text,
    line_frozen_status character varying(40) DEFAULT 'NORMAL'::character varying NOT NULL,
    line_frozen_reason text,
    CONSTRAINT ck_sales_return_line_amount CHECK ((amount >= (0)::numeric)),
    CONSTRAINT ck_sales_return_line_close_status CHECK ((line_close_status IN ('OPEN', 'CLOSED'))),
    CONSTRAINT ck_sales_return_line_frozen_status CHECK ((line_frozen_status IN ('NORMAL', 'FROZEN'))),
    CONSTRAINT ck_sales_return_line_no CHECK ((line_no > 0)),
    CONSTRAINT ck_sales_return_line_price_tax_total CHECK ((price_tax_total >= (0)::numeric)),
    CONSTRAINT ck_sales_return_line_qty CHECK ((qty > (0)::numeric)),
    CONSTRAINT ck_sales_return_line_source_no CHECK ((source_line_no > 0)),
    CONSTRAINT ck_sales_return_line_tax_amount CHECK ((tax_amount >= (0)::numeric)),
    CONSTRAINT ck_sales_return_line_tax_rate CHECK ((tax_rate >= (0)::numeric)),
    CONSTRAINT ck_sales_return_line_unit_price CHECK ((unit_price >= (0)::numeric))
);

CREATE TABLE public.stock_count (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    bill_no character varying(80) NOT NULL,
    bill_date date NOT NULL,
    department character varying(120),
    document_type character varying(80) DEFAULT 'STK_StockCountInput'::character varying NOT NULL,
    business_type character varying(80) DEFAULT '盘点单'::character varying NOT NULL,
    status character varying(40) DEFAULT 'DRAFT'::character varying NOT NULL,
    owner_name character varying(120),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by uuid,
    reversed_at timestamp with time zone,
    voided_at timestamp with time zone,
    version bigint DEFAULT 0 NOT NULL,
    close_status character varying(40) DEFAULT 'OPEN'::character varying NOT NULL,
    close_reason text,
    closed_by uuid,
    closed_at timestamp with time zone,
    frozen_status character varying(40) DEFAULT 'NORMAL'::character varying NOT NULL,
    frozen_reason text,
    frozen_by uuid,
    frozen_at timestamp with time zone,
    void_reason text,
    void_verified_username character varying(80),
    void_verified_at timestamp with time zone,
    remark text,
    baseline_registry jsonb
);

COMMENT ON COLUMN public.stock_count.baseline_registry IS 'Server-owned bill-local stock count basis registry; NULL is unknown historical metadata.';

CREATE TABLE public.stock_count_gain (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    bill_no character varying(80) NOT NULL,
    bill_date date NOT NULL,
    department character varying(120),
    document_type character varying(80) DEFAULT 'STK_StockCountGain'::character varying NOT NULL,
    business_type character varying(80) DEFAULT '盘盈单'::character varying NOT NULL,
    status character varying(40) DEFAULT 'DRAFT'::character varying NOT NULL,
    total_amount numeric(18,2) DEFAULT 0 NOT NULL,
    owner_name character varying(120),
    source_bill_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by uuid,
    reversed_at timestamp with time zone,
    voided_at timestamp with time zone,
    version bigint DEFAULT 0 NOT NULL,
    close_status character varying(40) DEFAULT 'OPEN'::character varying NOT NULL,
    close_reason text,
    closed_by uuid,
    closed_at timestamp with time zone,
    frozen_status character varying(40) DEFAULT 'NORMAL'::character varying NOT NULL,
    frozen_reason text,
    frozen_by uuid,
    frozen_at timestamp with time zone,
    void_reason text,
    void_verified_username character varying(80),
    void_verified_at timestamp with time zone,
    remark text
);

CREATE TABLE public.stock_count_gain_line (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    bill_id uuid NOT NULL,
    line_no integer NOT NULL,
    product_id uuid NOT NULL,
    warehouse_id uuid NOT NULL,
    source_bill_id uuid,
    source_line_no integer,
    qty numeric(18,4) NOT NULL,
    unit_price numeric(18,6) DEFAULT 0 NOT NULL,
    amount numeric(18,2) DEFAULT 0 NOT NULL,
    line_remark text,
    line_close_status character varying(40) DEFAULT 'OPEN'::character varying NOT NULL,
    line_close_reason text,
    line_frozen_status character varying(40) DEFAULT 'NORMAL'::character varying NOT NULL,
    line_frozen_reason text,
    product_code_snapshot character varying(80),
    product_name_snapshot character varying(200),
    product_spec_snapshot character varying(200),
    product_unit_snapshot character varying(40),
    net_weight_snapshot numeric(18,2),
    gross_weight_snapshot numeric(18,2)
);

CREATE TABLE public.stock_count_line (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    bill_id uuid NOT NULL,
    line_no integer NOT NULL,
    product_id uuid NOT NULL,
    warehouse_id uuid NOT NULL,
    system_qty numeric(18,4) DEFAULT 0 NOT NULL,
    counted_qty numeric(18,4) NOT NULL,
    diff_qty numeric(18,4) NOT NULL,
    unit_price numeric(18,6) DEFAULT 0 NOT NULL,
    line_remark text,
    line_close_status character varying(40) DEFAULT 'OPEN'::character varying NOT NULL,
    line_close_reason text,
    line_frozen_status character varying(40) DEFAULT 'NORMAL'::character varying NOT NULL,
    line_frozen_reason text,
    product_code_snapshot character varying(80),
    product_name_snapshot character varying(200),
    product_spec_snapshot character varying(200),
    product_unit_snapshot character varying(40),
    net_weight_snapshot numeric(18,2),
    gross_weight_snapshot numeric(18,2)
);

CREATE TABLE public.stock_count_loss (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    bill_no character varying(80) NOT NULL,
    bill_date date NOT NULL,
    department character varying(120),
    document_type character varying(80) DEFAULT 'STK_StockCountLoss'::character varying NOT NULL,
    business_type character varying(80) DEFAULT '盘亏单'::character varying NOT NULL,
    status character varying(40) DEFAULT 'DRAFT'::character varying NOT NULL,
    total_amount numeric(18,2) DEFAULT 0 NOT NULL,
    owner_name character varying(120),
    source_bill_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by uuid,
    reversed_at timestamp with time zone,
    voided_at timestamp with time zone,
    version bigint DEFAULT 0 NOT NULL,
    close_status character varying(40) DEFAULT 'OPEN'::character varying NOT NULL,
    close_reason text,
    closed_by uuid,
    closed_at timestamp with time zone,
    frozen_status character varying(40) DEFAULT 'NORMAL'::character varying NOT NULL,
    frozen_reason text,
    frozen_by uuid,
    frozen_at timestamp with time zone,
    void_reason text,
    void_verified_username character varying(80),
    void_verified_at timestamp with time zone,
    remark text
);

CREATE TABLE public.stock_count_loss_line (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    bill_id uuid NOT NULL,
    line_no integer NOT NULL,
    product_id uuid NOT NULL,
    warehouse_id uuid NOT NULL,
    source_bill_id uuid,
    source_line_no integer,
    qty numeric(18,4) NOT NULL,
    unit_price numeric(18,6) DEFAULT 0 NOT NULL,
    amount numeric(18,2) DEFAULT 0 NOT NULL,
    line_remark text,
    line_close_status character varying(40) DEFAULT 'OPEN'::character varying NOT NULL,
    line_close_reason text,
    line_frozen_status character varying(40) DEFAULT 'NORMAL'::character varying NOT NULL,
    line_frozen_reason text,
    product_code_snapshot character varying(80),
    product_name_snapshot character varying(200),
    product_spec_snapshot character varying(200),
    product_unit_snapshot character varying(40),
    net_weight_snapshot numeric(18,2),
    gross_weight_snapshot numeric(18,2)
);

CREATE TABLE public.stock_transfer (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    bill_no character varying(80) NOT NULL,
    bill_date date NOT NULL,
    department character varying(120),
    transfer_type character varying(80) DEFAULT 'STK_TransferDirect'::character varying NOT NULL,
    business_type character varying(80) DEFAULT '直接调拨'::character varying NOT NULL,
    status character varying(40) DEFAULT 'DRAFT'::character varying NOT NULL,
    owner_name character varying(120),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by uuid,
    reversed_at timestamp with time zone,
    voided_at timestamp with time zone,
    version bigint DEFAULT 0 NOT NULL,
    close_status character varying(40) DEFAULT 'OPEN'::character varying NOT NULL,
    close_reason text,
    closed_by uuid,
    closed_at timestamp with time zone,
    frozen_status character varying(40) DEFAULT 'NORMAL'::character varying NOT NULL,
    frozen_reason text,
    frozen_by uuid,
    frozen_at timestamp with time zone,
    void_reason text,
    void_verified_username character varying(80),
    void_verified_at timestamp with time zone,
    remark text
);

CREATE TABLE public.stock_transfer_line (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    bill_id uuid NOT NULL,
    line_no integer NOT NULL,
    product_id uuid NOT NULL,
    source_warehouse_id uuid NOT NULL,
    target_warehouse_id uuid NOT NULL,
    qty numeric(18,4) NOT NULL,
    unit_price numeric(18,6) DEFAULT 0 NOT NULL,
    amount numeric(18,2) DEFAULT 0 NOT NULL,
    line_remark text,
    line_close_status character varying(40) DEFAULT 'OPEN'::character varying NOT NULL,
    line_close_reason text,
    line_frozen_status character varying(40) DEFAULT 'NORMAL'::character varying NOT NULL,
    line_frozen_reason text,
    product_code_snapshot character varying(80),
    product_name_snapshot character varying(200),
    product_spec_snapshot character varying(200),
    product_unit_snapshot character varying(40),
    net_weight_snapshot numeric(18,2),
    gross_weight_snapshot numeric(18,2)
);

CREATE TABLE public.sys_list_filter_preset (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    list_key character varying(120) NOT NULL,
    name character varying(120) NOT NULL,
    query jsonb DEFAULT '{}'::jsonb NOT NULL,
    column_filters jsonb DEFAULT '{}'::jsonb NOT NULL,
    shared boolean DEFAULT true NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    is_default boolean DEFAULT false NOT NULL,
    read_only boolean DEFAULT false NOT NULL,
    role_code character varying(80),
    user_name character varying(120),
    created_by_name character varying(120)
);

CREATE TABLE public.sys_operation_log (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    module_code character varying(80) NOT NULL,
    action_code character varying(80) NOT NULL,
    target_type character varying(120) NOT NULL,
    target_id uuid,
    before_state jsonb,
    after_state jsonb,
    success boolean NOT NULL,
    failure_reason text,
    operated_by uuid,
    operated_at timestamp with time zone DEFAULT now() NOT NULL,
    account_set_id uuid,
    account_set_code character varying(80) DEFAULT ''::character varying NOT NULL,
    account_set_name character varying(200) DEFAULT ''::character varying NOT NULL,
    actor_type character varying(32) NOT NULL,
    actor_username character varying(80),
    actor_display_name character varying(120),
    target_no character varying(200) DEFAULT ''::character varying NOT NULL,
    CONSTRAINT ck_sys_operation_log_actor_provenance CHECK (((((actor_type)::text = 'USER'::text) AND (operated_by IS NOT NULL) AND (NULLIF(btrim((actor_username)::text), ''::text) IS NOT NULL) AND ((actor_display_name IS NULL) OR (NULLIF(btrim((actor_display_name)::text), ''::text) IS NOT NULL))) OR ((actor_type IN ('SYSTEM', 'ANONYMOUS', 'HISTORICAL_UNKNOWN')) AND (operated_by IS NULL) AND (actor_username IS NULL) AND (actor_display_name IS NULL)))),
    CONSTRAINT ck_sys_operation_log_actor_type CHECK ((actor_type IN ('USER', 'SYSTEM', 'ANONYMOUS', 'HISTORICAL_UNKNOWN'))),
    CONSTRAINT ck_sys_operation_log_failure_reason CHECK ((success OR (NULLIF(btrim(failure_reason), ''::text) IS NOT NULL)))
);

CREATE TABLE public.sys_print_template (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    document_type character varying(80) NOT NULL,
    template_code character varying(80) NOT NULL,
    template_name character varying(120) NOT NULL,
    company_name character varying(200) NOT NULL,
    header_note character varying(240) DEFAULT ''::character varying NOT NULL,
    footer_note character varying(240) DEFAULT ''::character varying NOT NULL,
    show_signature boolean DEFAULT true NOT NULL,
    show_seal boolean DEFAULT true NOT NULL,
    is_default boolean DEFAULT true NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    role_code character varying(80),
    paper_size character varying(20) DEFAULT 'A4'::character varying NOT NULL,
    page_orientation character varying(20) DEFAULT 'PORTRAIT'::character varying NOT NULL,
    margin_top_mm numeric(6,2) DEFAULT 12 NOT NULL,
    margin_right_mm numeric(6,2) DEFAULT 12 NOT NULL,
    margin_bottom_mm numeric(6,2) DEFAULT 12 NOT NULL,
    margin_left_mm numeric(6,2) DEFAULT 12 NOT NULL,
    copy_count integer DEFAULT 1 NOT NULL
);

CREATE TABLE public.tenant_runtime_state (
    singleton_key boolean DEFAULT true NOT NULL,
    database_id uuid NOT NULL,
    account_set_id uuid NOT NULL,
    account_set_code character varying(80) NOT NULL,
    initialized boolean DEFAULT false NOT NULL,
    initialized_at timestamp with time zone,
    inventory_opening_locked boolean DEFAULT false NOT NULL,
    inventory_opening_locked_at timestamp with time zone,
    inventory_opening_lock_reason character varying(32),
    first_formal_stock_at timestamp with time zone,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version bigint DEFAULT 0 NOT NULL,
    CONSTRAINT tenant_runtime_state_check CHECK ((((NOT inventory_opening_locked) AND (inventory_opening_locked_at IS NULL) AND (inventory_opening_lock_reason IS NULL)) OR (inventory_opening_locked AND (inventory_opening_locked_at IS NOT NULL) AND (inventory_opening_lock_reason IS NOT NULL) AND (inventory_opening_lock_reason IN ('MANUAL', 'FIRST_FORMAL_STOCK', 'EXISTING_FORMAL_STOCK'))))),
    CONSTRAINT tenant_runtime_state_singleton_key_check CHECK (singleton_key)
);

ALTER TABLE ONLY public.cash_transfer_fact
    ADD CONSTRAINT cash_transfer_fact_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.cash_transfer
    ADD CONSTRAINT cash_transfer_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.delivery_notice
    ADD CONSTRAINT delivery_notice_bill_no_key UNIQUE (bill_no);

ALTER TABLE ONLY public.delivery_notice_line
    ADD CONSTRAINT delivery_notice_line_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.delivery_notice
    ADD CONSTRAINT delivery_notice_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.doc_edit_lock
    ADD CONSTRAINT doc_edit_lock_pkey PRIMARY KEY (document_type, bill_no);

ALTER TABLE ONLY public.document_number_sequence
    ADD CONSTRAINT document_number_sequence_document_type_key UNIQUE (document_type);

ALTER TABLE ONLY public.document_number_sequence
    ADD CONSTRAINT document_number_sequence_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.inv_safety_stock_setting
    ADD CONSTRAINT inv_safety_stock_setting_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.inv_stock_balance
    ADD CONSTRAINT inv_stock_balance_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.inv_stock_balance
    ADD CONSTRAINT inv_stock_balance_product_id_warehouse_id_key UNIQUE (product_id, warehouse_id);

ALTER TABLE ONLY public.inv_stock_opening
    ADD CONSTRAINT inv_stock_opening_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.inv_stock_opening
    ADD CONSTRAINT inv_stock_opening_product_id_warehouse_id_key UNIQUE (product_id, warehouse_id);

ALTER TABLE ONLY public.inv_stock_txn
    ADD CONSTRAINT inv_stock_txn_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.md_customer
    ADD CONSTRAINT md_customer_code_key UNIQUE (code);

ALTER TABLE ONLY public.md_customer
    ADD CONSTRAINT md_customer_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.md_employee
    ADD CONSTRAINT md_employee_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.md_financial_account
    ADD CONSTRAINT md_financial_account_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.md_import_batch
    ADD CONSTRAINT md_import_batch_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.md_product_category
    ADD CONSTRAINT md_product_category_code_key UNIQUE (code);

ALTER TABLE ONLY public.md_product_category
    ADD CONSTRAINT md_product_category_name_key UNIQUE (name);

ALTER TABLE ONLY public.md_product_category
    ADD CONSTRAINT md_product_category_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.md_product
    ADD CONSTRAINT md_product_code_key UNIQUE (code);

ALTER TABLE ONLY public.md_product_name
    ADD CONSTRAINT md_product_name_code_key UNIQUE (code);

ALTER TABLE ONLY public.md_product_name
    ADD CONSTRAINT md_product_name_name_key UNIQUE (name);

ALTER TABLE ONLY public.md_product_name
    ADD CONSTRAINT md_product_name_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.md_product_partner_code
    ADD CONSTRAINT md_product_partner_code_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.md_product
    ADD CONSTRAINT md_product_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.md_production_department
    ADD CONSTRAINT md_production_department_code_key UNIQUE (code);

ALTER TABLE ONLY public.md_production_department
    ADD CONSTRAINT md_production_department_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.md_supplier
    ADD CONSTRAINT md_supplier_code_key UNIQUE (code);

ALTER TABLE ONLY public.md_supplier
    ADD CONSTRAINT md_supplier_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.md_unit
    ADD CONSTRAINT md_unit_code_key UNIQUE (code);

ALTER TABLE ONLY public.md_unit
    ADD CONSTRAINT md_unit_name_key UNIQUE (name);

ALTER TABLE ONLY public.md_unit
    ADD CONSTRAINT md_unit_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.md_warehouse
    ADD CONSTRAINT md_warehouse_code_key UNIQUE (code);

ALTER TABLE ONLY public.md_warehouse
    ADD CONSTRAINT md_warehouse_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.other_stock_in
    ADD CONSTRAINT other_stock_in_bill_no_key UNIQUE (bill_no);

ALTER TABLE ONLY public.other_stock_in_line
    ADD CONSTRAINT other_stock_in_line_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.other_stock_in
    ADD CONSTRAINT other_stock_in_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.other_stock_out
    ADD CONSTRAINT other_stock_out_bill_no_key UNIQUE (bill_no);

ALTER TABLE ONLY public.other_stock_out_line
    ADD CONSTRAINT other_stock_out_line_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.other_stock_out
    ADD CONSTRAINT other_stock_out_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.outsourcing_material_issue
    ADD CONSTRAINT outsourcing_material_issue_bill_no_key UNIQUE (bill_no);

ALTER TABLE ONLY public.outsourcing_material_issue_line
    ADD CONSTRAINT outsourcing_material_issue_line_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.outsourcing_material_issue
    ADD CONSTRAINT outsourcing_material_issue_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.outsourcing_material_return
    ADD CONSTRAINT outsourcing_material_return_bill_no_key UNIQUE (bill_no);

ALTER TABLE ONLY public.outsourcing_material_return_line
    ADD CONSTRAINT outsourcing_material_return_line_document_id_line_no_key UNIQUE (document_id, line_no);

ALTER TABLE ONLY public.outsourcing_material_return_line
    ADD CONSTRAINT outsourcing_material_return_line_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.outsourcing_material_return
    ADD CONSTRAINT outsourcing_material_return_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.outsourcing_pool_scrap
    ADD CONSTRAINT outsourcing_pool_scrap_bill_no_key UNIQUE (bill_no);

ALTER TABLE ONLY public.outsourcing_pool_scrap_line
    ADD CONSTRAINT outsourcing_pool_scrap_line_document_id_line_no_key UNIQUE (document_id, line_no);

ALTER TABLE ONLY public.outsourcing_pool_scrap_line
    ADD CONSTRAINT outsourcing_pool_scrap_line_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.outsourcing_pool_scrap
    ADD CONSTRAINT outsourcing_pool_scrap_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.outsourcing_receipt
    ADD CONSTRAINT outsourcing_receipt_bill_no_key UNIQUE (bill_no);

ALTER TABLE ONLY public.outsourcing_receipt_consumption
    ADD CONSTRAINT outsourcing_receipt_consumption_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.outsourcing_receipt_consumption
    ADD CONSTRAINT outsourcing_receipt_consumption_receipt_id_line_no_key UNIQUE (receipt_id, line_no);

ALTER TABLE ONLY public.outsourcing_receipt_line
    ADD CONSTRAINT outsourcing_receipt_line_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.outsourcing_receipt
    ADD CONSTRAINT outsourcing_receipt_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.outsourcing_return
    ADD CONSTRAINT outsourcing_return_bill_no_key UNIQUE (bill_no);

ALTER TABLE ONLY public.outsourcing_return_line
    ADD CONSTRAINT outsourcing_return_line_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.outsourcing_return
    ADD CONSTRAINT outsourcing_return_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.outsourcing_scrap
    ADD CONSTRAINT outsourcing_scrap_bill_no_key UNIQUE (bill_no);

ALTER TABLE ONLY public.outsourcing_scrap_line
    ADD CONSTRAINT outsourcing_scrap_line_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.outsourcing_scrap
    ADD CONSTRAINT outsourcing_scrap_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.outsourcing_vendor_pool_balance
    ADD CONSTRAINT outsourcing_vendor_pool_balance_pkey PRIMARY KEY (supplier_id, material_id);

ALTER TABLE ONLY public.outsourcing_vendor_pool_txn
    ADD CONSTRAINT outsourcing_vendor_pool_txn_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.outsourcing_work_order
    ADD CONSTRAINT outsourcing_work_order_bill_no_key UNIQUE (bill_no);

ALTER TABLE ONLY public.outsourcing_work_order_component
    ADD CONSTRAINT outsourcing_work_order_component_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.outsourcing_work_order_line
    ADD CONSTRAINT outsourcing_work_order_line_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.outsourcing_work_order
    ADD CONSTRAINT outsourcing_work_order_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.prod_bom_line
    ADD CONSTRAINT prod_bom_line_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.prod_bom
    ADD CONSTRAINT prod_bom_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.production_completion
    ADD CONSTRAINT production_completion_bill_no_key UNIQUE (bill_no);

ALTER TABLE ONLY public.production_completion_line
    ADD CONSTRAINT production_completion_line_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.production_completion
    ADD CONSTRAINT production_completion_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.production_material_issue
    ADD CONSTRAINT production_material_issue_bill_no_key UNIQUE (bill_no);

ALTER TABLE ONLY public.production_material_issue_line
    ADD CONSTRAINT production_material_issue_line_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.production_material_issue
    ADD CONSTRAINT production_material_issue_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.production_material_return
    ADD CONSTRAINT production_material_return_bill_no_key UNIQUE (bill_no);

ALTER TABLE ONLY public.production_material_return_line
    ADD CONSTRAINT production_material_return_li_return_id_source_issue_line_i_key UNIQUE (return_id, source_issue_line_id);

ALTER TABLE ONLY public.production_material_return_line
    ADD CONSTRAINT production_material_return_line_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.production_material_return_line
    ADD CONSTRAINT production_material_return_line_return_id_line_no_key UNIQUE (return_id, line_no);

ALTER TABLE ONLY public.production_material_return
    ADD CONSTRAINT production_material_return_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.production_material_scrap_line
    ADD CONSTRAINT production_material_scrap_line_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.production_material_scrap
    ADD CONSTRAINT production_material_scrap_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.production_plan
    ADD CONSTRAINT production_plan_bill_no_key UNIQUE (bill_no);

ALTER TABLE ONLY public.production_plan_line
    ADD CONSTRAINT production_plan_line_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.production_plan
    ADD CONSTRAINT production_plan_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.production_task
    ADD CONSTRAINT production_task_bill_no_key UNIQUE (bill_no);

ALTER TABLE ONLY public.production_task_material_snapshot
    ADD CONSTRAINT production_task_material_snapshot_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.production_task
    ADD CONSTRAINT production_task_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.purchase_in
    ADD CONSTRAINT purchase_in_bill_no_key UNIQUE (bill_no);

ALTER TABLE ONLY public.purchase_in_line
    ADD CONSTRAINT purchase_in_line_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.purchase_in
    ADD CONSTRAINT purchase_in_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.purchase_order
    ADD CONSTRAINT purchase_order_bill_no_key UNIQUE (bill_no);

ALTER TABLE ONLY public.purchase_order_line
    ADD CONSTRAINT purchase_order_line_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.purchase_order
    ADD CONSTRAINT purchase_order_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.purchase_plan
    ADD CONSTRAINT purchase_plan_bill_no_key UNIQUE (bill_no);

ALTER TABLE ONLY public.purchase_plan_line
    ADD CONSTRAINT purchase_plan_line_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.purchase_plan_line
    ADD CONSTRAINT purchase_plan_line_source_requisition_line_id_key UNIQUE (source_requisition_line_id);

ALTER TABLE ONLY public.purchase_plan
    ADD CONSTRAINT purchase_plan_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.purchase_requisition
    ADD CONSTRAINT purchase_requisition_bill_no_key UNIQUE (bill_no);

ALTER TABLE ONLY public.purchase_requisition_line
    ADD CONSTRAINT purchase_requisition_line_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.purchase_requisition
    ADD CONSTRAINT purchase_requisition_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.purchase_return
    ADD CONSTRAINT purchase_return_bill_no_key UNIQUE (bill_no);

ALTER TABLE ONLY public.purchase_return_line
    ADD CONSTRAINT purchase_return_line_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.purchase_return
    ADD CONSTRAINT purchase_return_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.sales_order
    ADD CONSTRAINT sales_order_bill_no_key UNIQUE (bill_no);

ALTER TABLE ONLY public.sales_order_line
    ADD CONSTRAINT sales_order_line_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.sales_order
    ADD CONSTRAINT sales_order_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.sales_out
    ADD CONSTRAINT sales_out_bill_no_key UNIQUE (bill_no);

ALTER TABLE ONLY public.sales_out_line
    ADD CONSTRAINT sales_out_line_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.sales_out
    ADD CONSTRAINT sales_out_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.sales_quote
    ADD CONSTRAINT sales_quote_bill_no_key UNIQUE (bill_no);

ALTER TABLE ONLY public.sales_quote_line
    ADD CONSTRAINT sales_quote_line_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.sales_quote
    ADD CONSTRAINT sales_quote_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.sales_return_line
    ADD CONSTRAINT sales_return_line_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.sales_return
    ADD CONSTRAINT sales_return_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.stock_count
    ADD CONSTRAINT stock_count_bill_no_key UNIQUE (bill_no);

ALTER TABLE ONLY public.stock_count_gain
    ADD CONSTRAINT stock_count_gain_bill_no_key UNIQUE (bill_no);

ALTER TABLE ONLY public.stock_count_gain_line
    ADD CONSTRAINT stock_count_gain_line_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.stock_count_gain
    ADD CONSTRAINT stock_count_gain_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.stock_count_line
    ADD CONSTRAINT stock_count_line_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.stock_count_loss
    ADD CONSTRAINT stock_count_loss_bill_no_key UNIQUE (bill_no);

ALTER TABLE ONLY public.stock_count_loss_line
    ADD CONSTRAINT stock_count_loss_line_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.stock_count_loss
    ADD CONSTRAINT stock_count_loss_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.stock_count
    ADD CONSTRAINT stock_count_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.stock_transfer
    ADD CONSTRAINT stock_transfer_bill_no_key UNIQUE (bill_no);

ALTER TABLE ONLY public.stock_transfer_line
    ADD CONSTRAINT stock_transfer_line_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.stock_transfer
    ADD CONSTRAINT stock_transfer_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.sys_list_filter_preset
    ADD CONSTRAINT sys_list_filter_preset_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.sys_operation_log
    ADD CONSTRAINT sys_operation_log_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.sys_print_template
    ADD CONSTRAINT sys_print_template_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.tenant_runtime_state
    ADD CONSTRAINT tenant_runtime_state_account_set_id_key UNIQUE (account_set_id);

ALTER TABLE ONLY public.tenant_runtime_state
    ADD CONSTRAINT tenant_runtime_state_database_id_key UNIQUE (database_id);

ALTER TABLE ONLY public.tenant_runtime_state
    ADD CONSTRAINT tenant_runtime_state_pkey PRIMARY KEY (singleton_key);

ALTER TABLE ONLY public.cash_transfer
    ADD CONSTRAINT uq_cash_transfer_bill_no UNIQUE (bill_no);

ALTER TABLE ONLY public.cash_transfer_fact
    ADD CONSTRAINT uq_cash_transfer_fact_leg UNIQUE (cash_transfer_id, account_id, posting_action, posting_version);

ALTER TABLE ONLY public.delivery_notice_line
    ADD CONSTRAINT uq_delivery_notice_line_no UNIQUE (bill_id, line_no);

ALTER TABLE ONLY public.inv_safety_stock_setting
    ADD CONSTRAINT uq_inv_safety_stock_setting_product_warehouse UNIQUE (product_id, warehouse_id);

ALTER TABLE ONLY public.md_employee
    ADD CONSTRAINT uq_md_employee_code UNIQUE (code);

ALTER TABLE ONLY public.md_financial_account
    ADD CONSTRAINT uq_md_financial_account_code UNIQUE (code);

ALTER TABLE ONLY public.other_stock_in_line
    ADD CONSTRAINT uq_other_stock_in_line_no UNIQUE (bill_id, line_no);

ALTER TABLE ONLY public.other_stock_out_line
    ADD CONSTRAINT uq_other_stock_out_line_no UNIQUE (bill_id, line_no);

ALTER TABLE ONLY public.outsourcing_material_issue_line
    ADD CONSTRAINT uq_outsourcing_material_issue_line_no UNIQUE (issue_id, line_no);

ALTER TABLE ONLY public.outsourcing_receipt_line
    ADD CONSTRAINT uq_outsourcing_receipt_line_no UNIQUE (receipt_id, line_no);

ALTER TABLE ONLY public.outsourcing_return_line
    ADD CONSTRAINT uq_outsourcing_return_line_no UNIQUE (return_id, line_no);

ALTER TABLE ONLY public.outsourcing_scrap_line
    ADD CONSTRAINT uq_outsourcing_scrap_line_no UNIQUE (scrap_id, line_no);

ALTER TABLE ONLY public.outsourcing_work_order_component
    ADD CONSTRAINT uq_outsourcing_work_order_component_no UNIQUE (work_order_id, line_no);

ALTER TABLE ONLY public.outsourcing_work_order_line
    ADD CONSTRAINT uq_outsourcing_work_order_line_no UNIQUE (work_order_id, line_no);

ALTER TABLE ONLY public.prod_bom_line
    ADD CONSTRAINT uq_prod_bom_line_no UNIQUE (bom_id, line_no);

ALTER TABLE ONLY public.production_completion_line
    ADD CONSTRAINT uq_production_completion_line_no UNIQUE (completion_id, line_no);

ALTER TABLE ONLY public.production_material_issue_line
    ADD CONSTRAINT uq_production_issue_line_no UNIQUE (issue_id, line_no);

ALTER TABLE ONLY public.production_material_scrap
    ADD CONSTRAINT uq_production_material_scrap_bill_no UNIQUE (bill_no);

ALTER TABLE ONLY public.production_material_scrap_line
    ADD CONSTRAINT uq_production_material_scrap_line_no UNIQUE (scrap_id, line_no);

ALTER TABLE ONLY public.production_material_scrap_line
    ADD CONSTRAINT uq_production_material_scrap_line_source UNIQUE (scrap_id, source_issue_line_id);

ALTER TABLE ONLY public.production_plan_line
    ADD CONSTRAINT uq_production_plan_line_no UNIQUE (plan_id, line_no);

ALTER TABLE ONLY public.production_task_material_snapshot
    ADD CONSTRAINT uq_production_task_material_snapshot_line UNIQUE (task_id, line_no);

ALTER TABLE ONLY public.purchase_in_line
    ADD CONSTRAINT uq_purchase_in_line_no UNIQUE (bill_id, line_no);

ALTER TABLE ONLY public.purchase_order_line
    ADD CONSTRAINT uq_purchase_order_line_no UNIQUE (order_id, line_no);

ALTER TABLE ONLY public.purchase_plan_line
    ADD CONSTRAINT uq_purchase_plan_line_no UNIQUE (plan_id, line_no);

ALTER TABLE ONLY public.purchase_requisition_line
    ADD CONSTRAINT uq_purchase_requisition_line_no UNIQUE (requisition_id, line_no);

ALTER TABLE ONLY public.purchase_return_line
    ADD CONSTRAINT uq_purchase_return_line_no UNIQUE (bill_id, line_no);

ALTER TABLE ONLY public.sales_order_line
    ADD CONSTRAINT uq_sales_order_line_no UNIQUE (order_id, line_no);

ALTER TABLE ONLY public.sales_out_line
    ADD CONSTRAINT uq_sales_out_line_no UNIQUE (bill_id, line_no);

ALTER TABLE ONLY public.sales_quote_line
    ADD CONSTRAINT uq_sales_quote_line_no UNIQUE (quote_id, line_no);

ALTER TABLE ONLY public.sales_return
    ADD CONSTRAINT uq_sales_return_bill_no UNIQUE (bill_no);

ALTER TABLE ONLY public.sales_return_line
    ADD CONSTRAINT uq_sales_return_line_no UNIQUE (bill_id, line_no);

ALTER TABLE ONLY public.sales_return_line
    ADD CONSTRAINT uq_sales_return_line_source UNIQUE (bill_id, source_out_line_id);

ALTER TABLE ONLY public.stock_count_gain_line
    ADD CONSTRAINT uq_stock_count_gain_line_no UNIQUE (bill_id, line_no);

ALTER TABLE ONLY public.stock_count_line
    ADD CONSTRAINT uq_stock_count_line_no UNIQUE (bill_id, line_no);

ALTER TABLE ONLY public.stock_count_loss_line
    ADD CONSTRAINT uq_stock_count_loss_line_no UNIQUE (bill_id, line_no);

ALTER TABLE ONLY public.stock_transfer_line
    ADD CONSTRAINT uq_stock_transfer_line_no UNIQUE (bill_id, line_no);

ALTER TABLE ONLY public.sys_print_template
    ADD CONSTRAINT uq_sys_print_template_doc_code UNIQUE (document_type, template_code);

CREATE INDEX idx_cash_transfer_fact_account ON public.cash_transfer_fact USING btree (account_id, currency, created_at DESC);

CREATE INDEX idx_cash_transfer_source_date ON public.cash_transfer USING btree (source_account_id, bill_date DESC, id DESC);

CREATE INDEX idx_cash_transfer_status_date ON public.cash_transfer USING btree (status, bill_date DESC, id DESC);

CREATE INDEX idx_cash_transfer_target_date ON public.cash_transfer USING btree (target_account_id, bill_date DESC, id DESC);

CREATE INDEX idx_delivery_notice_customer_date ON public.delivery_notice USING btree (customer_id, bill_date DESC);

CREATE INDEX idx_delivery_notice_line_source ON public.delivery_notice_line USING btree (source_order_no, source_line_no);

CREATE INDEX idx_doc_edit_lock_expires_at ON public.doc_edit_lock USING btree (expires_at);

CREATE INDEX idx_inv_safety_stock_setting_product_warehouse ON public.inv_safety_stock_setting USING btree (product_id, warehouse_id);

CREATE INDEX idx_inv_stock_txn_account_product_warehouse_time ON public.inv_stock_txn USING btree (product_id, warehouse_id, occurred_at DESC);

CREATE INDEX idx_inv_stock_txn_exact_posting_fact ON public.inv_stock_txn USING btree (source_bill_type, source_bill_id, source_bill_line_id, posting_action, txn_type) WHERE ((trace_quality)::text = 'EXACT'::text);

CREATE INDEX idx_inv_stock_txn_exact_source ON public.inv_stock_txn USING btree (source_bill_type, source_bill_id, source_bill_line_id);

CREATE INDEX idx_inv_stock_txn_reversal ON public.inv_stock_txn USING btree (reversal_of_txn_id) WHERE (reversal_of_txn_id IS NOT NULL);

CREATE INDEX idx_inv_stock_txn_scope_business_time ON public.inv_stock_txn USING btree (source_bill_date DESC, occurred_at DESC, id DESC);

CREATE INDEX idx_inv_stock_txn_source ON public.inv_stock_txn USING btree (source_bill_type, source_bill_id);

CREATE INDEX idx_material_return_date ON public.production_material_return USING btree (bill_date DESC, id DESC);

CREATE INDEX idx_material_return_line_source ON public.production_material_return_line USING btree (source_issue_line_id);

CREATE INDEX idx_material_return_source_status ON public.production_material_return USING btree (source_issue_id, status);

CREATE INDEX idx_md_employee_enabled_audit_code ON public.md_employee USING btree (enabled, audit_status, code);

CREATE INDEX idx_md_financial_account_enabled_audit_code ON public.md_financial_account USING btree (enabled, audit_status, code);

CREATE INDEX idx_md_import_batch_owner_created ON public.md_import_batch USING btree (account_set_id, created_by, created_at DESC);

CREATE INDEX idx_md_import_batch_status_expiry ON public.md_import_batch USING btree (status, expires_at);

CREATE INDEX idx_md_product_category_id ON public.md_product USING btree (product_category_id);

CREATE INDEX idx_md_product_default_supplier_id ON public.md_product USING btree (default_supplier_id);

CREATE INDEX idx_md_product_default_warehouse_id ON public.md_product USING btree (default_warehouse_id);

CREATE INDEX idx_md_product_default_workshop_id ON public.md_product USING btree (default_workshop_id);

CREATE INDEX idx_md_product_name_status ON public.md_product_name USING btree (enabled, audit_status, name);

CREATE INDEX idx_md_product_unit_id ON public.md_product USING btree (unit_id);

CREATE INDEX idx_other_stock_in_line_product_warehouse ON public.other_stock_in_line USING btree (product_id, warehouse_id);

CREATE INDEX idx_other_stock_in_status_date ON public.other_stock_in USING btree (status, bill_date DESC);

CREATE INDEX idx_other_stock_out_line_product_warehouse ON public.other_stock_out_line USING btree (product_id, warehouse_id);

CREATE INDEX idx_other_stock_out_status_date ON public.other_stock_out USING btree (status, bill_date DESC);

CREATE INDEX idx_outsourcing_issue_status_created ON public.outsourcing_material_issue USING btree (status, created_at DESC);

CREATE INDEX idx_outsourcing_receipt_status_created ON public.outsourcing_receipt USING btree (status, created_at DESC);

CREATE INDEX idx_outsourcing_return_status_created ON public.outsourcing_return USING btree (status, created_at DESC);

CREATE INDEX idx_outsourcing_scrap_status_created ON public.outsourcing_scrap USING btree (status, created_at DESC);

CREATE INDEX idx_outsourcing_work_order_source_bill ON public.outsourcing_work_order USING btree (source_bill_no);

CREATE INDEX idx_outsourcing_work_order_source_completion ON public.outsourcing_work_order USING btree (source_completion_id);

CREATE INDEX idx_outsourcing_work_order_status_created ON public.outsourcing_work_order USING btree (status, created_at DESC);

CREATE INDEX idx_prod_bom_audit_current ON public.prod_bom USING btree (audit_status, enabled, is_current);

CREATE INDEX idx_prod_bom_line_material ON public.prod_bom_line USING btree (material_id, bom_id);

CREATE INDEX idx_prod_bom_updated_by ON public.prod_bom USING btree (updated_by);

CREATE INDEX idx_production_completion_red_source_bill ON public.production_completion USING btree (red_source_bill_id);

CREATE INDEX idx_production_completion_source_issue ON public.production_completion USING btree (source_issue_id);

CREATE INDEX idx_production_material_issue_red_source_bill ON public.production_material_issue USING btree (red_source_bill_id);

CREATE INDEX idx_production_material_scrap_line_product ON public.production_material_scrap_line USING btree (product_id, scrap_id);

CREATE INDEX idx_production_material_scrap_line_source ON public.production_material_scrap_line USING btree (source_issue_line_id);

CREATE INDEX idx_production_material_scrap_line_stock_in ON public.production_material_scrap_line USING btree (stock_in_status, target_warehouse_id) WHERE is_stock_in;

CREATE INDEX idx_production_material_scrap_source_status ON public.production_material_scrap USING btree (source_issue_id, status);

CREATE INDEX idx_production_material_scrap_status_date ON public.production_material_scrap USING btree (status, bill_date DESC, id DESC);

CREATE INDEX idx_production_material_scrap_workshop_date ON public.production_material_scrap USING btree (workshop_id, bill_date DESC, id DESC);

CREATE INDEX idx_production_plan_line_bom ON public.production_plan_line USING btree (bom_id, plan_id, line_no);

CREATE INDEX idx_production_plan_line_product ON public.production_plan_line USING btree (product_id, plan_id, line_no);

CREATE INDEX idx_production_plan_status_created ON public.production_plan USING btree (status, created_at DESC);

CREATE INDEX idx_production_task_lifecycle ON public.production_task USING btree (status, close_status, frozen_status);

CREATE INDEX idx_production_task_material_snapshot_lifecycle ON public.production_task_material_snapshot USING btree (task_id, line_close_status, line_frozen_status);

CREATE INDEX idx_production_task_material_snapshot_task ON public.production_task_material_snapshot USING btree (task_id, line_no);

CREATE INDEX idx_production_task_parent ON public.production_task USING btree (parent_task_id);

CREATE INDEX idx_production_task_plan ON public.production_task USING btree (plan_id);

CREATE INDEX idx_production_task_plan_line ON public.production_task USING btree (plan_line_id);

CREATE INDEX idx_production_task_plan_source ON public.production_task USING btree (plan_line_id, source_kind);

CREATE INDEX idx_production_task_root ON public.production_task USING btree (root_task_id, source_level);

CREATE INDEX idx_production_task_source_bom_line ON public.production_task USING btree (source_bom_line_id);

CREATE INDEX idx_production_task_status_created ON public.production_task USING btree (status, created_at DESC);

CREATE INDEX idx_purchase_in_line_source_order ON public.purchase_in_line USING btree (source_order_no, source_line_no);

CREATE INDEX idx_purchase_in_red_source_bill ON public.purchase_in USING btree (red_source_bill_id);

CREATE INDEX idx_purchase_order_lifecycle ON public.purchase_order USING btree (status, close_status, frozen_status);

CREATE INDEX idx_purchase_order_line_lifecycle ON public.purchase_order_line USING btree (order_id, line_close_status, line_frozen_status);

CREATE INDEX idx_purchase_order_line_source_plan ON public.purchase_order_line USING btree (source_purchase_plan_no, source_purchase_plan_line_no);

CREATE INDEX idx_purchase_order_supplier_date ON public.purchase_order USING btree (supplier_id, bill_date DESC);

CREATE INDEX idx_purchase_plan_line_product ON public.purchase_plan_line USING btree (product_id, plan_id, line_no);

CREATE INDEX idx_purchase_plan_source ON public.purchase_plan USING btree (source_requisition_id, bill_date DESC);

CREATE INDEX idx_purchase_plan_status ON public.purchase_plan USING btree (status, updated_at DESC);

CREATE INDEX idx_purchase_plan_supplier ON public.purchase_plan USING btree (supplier_id, bill_date DESC);

CREATE INDEX idx_purchase_requisition_line_plan_line ON public.purchase_requisition_line USING btree (source_plan_line_id);

CREATE INDEX idx_purchase_requisition_line_source ON public.purchase_requisition_line USING btree (source_plan_no, source_bom_line_id);

CREATE INDEX idx_purchase_requisition_line_source_task ON public.purchase_requisition_line USING btree (source_task_id);

CREATE INDEX idx_purchase_requisition_line_supplier ON public.purchase_requisition_line USING btree (supplier_id);

CREATE INDEX idx_purchase_requisition_status_created ON public.purchase_requisition USING btree (status, created_at DESC);

CREATE INDEX idx_purchase_requisition_supplier ON public.purchase_requisition USING btree (supplier_id, bill_date DESC);

CREATE INDEX idx_purchase_return_lifecycle ON public.purchase_return USING btree (status, close_status, frozen_status);

CREATE INDEX idx_purchase_return_line_lifecycle ON public.purchase_return_line USING btree (bill_id, line_close_status, line_frozen_status);

CREATE INDEX idx_purchase_return_line_source_in ON public.purchase_return_line USING btree (source_in_no, source_line_no);

CREATE INDEX idx_purchase_return_supplier_date ON public.purchase_return USING btree (supplier_id, bill_date DESC);

CREATE INDEX idx_sales_order_close_mode ON public.sales_order USING btree (close_status, close_mode);

CREATE INDEX idx_sales_order_customer_date ON public.sales_order USING btree (customer_id, bill_date DESC);

CREATE INDEX idx_sales_order_lifecycle ON public.sales_order USING btree (status, close_status, frozen_status);

CREATE INDEX idx_sales_order_line_lifecycle ON public.sales_order_line USING btree (order_id, line_close_status, line_frozen_status);

CREATE INDEX idx_sales_order_line_source_order ON public.sales_order_line USING btree (source_order_no, source_line_no);

CREATE INDEX idx_sales_out_line_source_delivery ON public.sales_out_line USING btree (source_delivery_notice_no, source_delivery_line_no);

CREATE INDEX idx_sales_out_line_source_order ON public.sales_out_line USING btree (source_order_no, source_line_no);

CREATE INDEX idx_sales_out_red_source_bill ON public.sales_out USING btree (red_source_bill_id);

CREATE INDEX idx_sales_out_source_delivery_notice ON public.sales_out USING btree (source_delivery_notice_id);

CREATE INDEX idx_sales_quote_customer_date ON public.sales_quote USING btree (customer_id, bill_date DESC, updated_at DESC);

CREATE INDEX idx_sales_quote_line_product ON public.sales_quote_line USING btree (product_id);

CREATE INDEX idx_sales_quote_valid_until ON public.sales_quote USING btree (valid_until);

CREATE INDEX idx_sales_return_customer_date ON public.sales_return USING btree (customer_id, bill_date DESC);

CREATE INDEX idx_sales_return_line_product_warehouse ON public.sales_return_line USING btree (product_id, warehouse_id);

CREATE INDEX idx_sales_return_line_source ON public.sales_return_line USING btree (source_out_no, source_line_no);

CREATE INDEX idx_sales_return_line_source_id ON public.sales_return_line USING btree (source_out_line_id);

CREATE INDEX idx_sales_return_status_date ON public.sales_return USING btree (status, bill_date DESC);

CREATE INDEX idx_stock_count_gain_line_product_warehouse ON public.stock_count_gain_line USING btree (product_id, warehouse_id);

CREATE INDEX idx_stock_count_gain_status_date ON public.stock_count_gain USING btree (status, bill_date DESC);

CREATE INDEX idx_stock_count_line_product_warehouse ON public.stock_count_line USING btree (product_id, warehouse_id);

CREATE INDEX idx_stock_count_loss_line_product_warehouse ON public.stock_count_loss_line USING btree (product_id, warehouse_id);

CREATE INDEX idx_stock_count_loss_status_date ON public.stock_count_loss USING btree (status, bill_date DESC);

CREATE INDEX idx_stock_count_status_date ON public.stock_count USING btree (status, bill_date DESC);

CREATE INDEX idx_stock_transfer_line_product_warehouse ON public.stock_transfer_line USING btree (product_id, source_warehouse_id, target_warehouse_id);

CREATE INDEX idx_stock_transfer_status_date ON public.stock_transfer USING btree (status, bill_date DESC);

CREATE INDEX idx_sys_list_filter_preset_key_updated ON public.sys_list_filter_preset USING btree (list_key, updated_at DESC);

CREATE INDEX idx_sys_list_filter_preset_scope ON public.sys_list_filter_preset USING btree (list_key, role_code, user_name, updated_at DESC);

CREATE INDEX idx_sys_operation_log_account_time ON public.sys_operation_log USING btree (account_set_code, operated_at DESC);

CREATE INDEX idx_sys_operation_log_actor_time ON public.sys_operation_log USING btree (actor_type, actor_username, operated_at DESC);

CREATE INDEX idx_sys_operation_log_operated_at ON public.sys_operation_log USING btree (operated_at DESC);

CREATE INDEX idx_sys_operation_log_target_no_time ON public.sys_operation_log USING btree (target_type, target_no, operated_at DESC);

CREATE INDEX idx_sys_operation_log_target_time ON public.sys_operation_log USING btree (target_type, target_id, operated_at DESC);

CREATE INDEX idx_sys_print_template_role_scope ON public.sys_print_template USING btree (document_type, role_code, is_default DESC, updated_at DESC);

CREATE UNIQUE INDEX outsourcing_material_issue_source_work_order_id_client_requ_idx ON public.outsourcing_material_issue USING btree (source_work_order_id, client_request_id) WHERE (client_request_id IS NOT NULL);

CREATE UNIQUE INDEX outsourcing_receipt_source_work_order_id_client_request_id_idx ON public.outsourcing_receipt USING btree (source_work_order_id, client_request_id) WHERE (client_request_id IS NOT NULL);

CREATE INDEX outsourcing_vendor_pool_txn_supplier_id_material_id_created_idx ON public.outsourcing_vendor_pool_txn USING btree (supplier_id, material_id, created_at DESC);

CREATE UNIQUE INDEX uq_md_customer_system_no ON public.md_customer USING btree (system_no);

CREATE UNIQUE INDEX uq_md_employee_system_no ON public.md_employee USING btree (system_no);

CREATE UNIQUE INDEX uq_md_financial_account_system_no ON public.md_financial_account USING btree (system_no);

CREATE UNIQUE INDEX uq_md_product_system_no ON public.md_product USING btree (system_no);

CREATE UNIQUE INDEX uq_md_production_department_system_no ON public.md_production_department USING btree (system_no);

CREATE UNIQUE INDEX uq_md_supplier_system_no ON public.md_supplier USING btree (system_no);

CREATE UNIQUE INDEX uq_md_warehouse_system_no ON public.md_warehouse USING btree (system_no);

CREATE UNIQUE INDEX uq_prod_bom_current_code ON public.prod_bom USING btree (code) WHERE ((enabled = true) AND (is_current = true));

CREATE UNIQUE INDEX uq_prod_bom_current_product ON public.prod_bom USING btree (product_id) WHERE ((enabled = true) AND (is_current = true));

CREATE UNIQUE INDEX uq_prod_bom_product_version ON public.prod_bom USING btree (product_id, version_no);

CREATE UNIQUE INDEX uq_product_partner_code_customer ON public.md_product_partner_code USING btree (product_id, customer_id, partner_product_code) WHERE (((partner_type)::text = 'CUSTOMER'::text) AND (enabled = true));

CREATE UNIQUE INDEX uq_product_partner_code_supplier ON public.md_product_partner_code USING btree (product_id, supplier_id, partner_product_code) WHERE (((partner_type)::text = 'SUPPLIER'::text) AND (enabled = true));

CREATE UNIQUE INDEX uq_production_task_parent_bom_line ON public.production_task USING btree (parent_task_id, source_bom_line_id) WHERE ((parent_task_id IS NOT NULL) AND ((status)::text <> 'VOID'::text));

CREATE UNIQUE INDEX uq_sys_list_filter_preset_default_scope ON public.sys_list_filter_preset USING btree (list_key, COALESCE(role_code, '*'::character varying), COALESCE(user_name, '*'::character varying)) WHERE is_default;

CREATE UNIQUE INDEX uq_sys_list_filter_preset_scope_name ON public.sys_list_filter_preset USING btree (list_key, name, COALESCE(role_code, '*'::character varying), COALESCE(user_name, '*'::character varying));

CREATE UNIQUE INDEX uq_sys_print_template_default_role ON public.sys_print_template USING btree (document_type, COALESCE(role_code, '*'::character varying)) WHERE (is_default AND enabled);

CREATE TRIGGER trg_fill_product_material_snapshot_attrs BEFORE INSERT OR UPDATE OF product_id, product_unit_snapshot, net_weight_snapshot, gross_weight_snapshot ON public.delivery_notice_line FOR EACH ROW EXECUTE FUNCTION public.fill_product_material_snapshot_attrs();

CREATE TRIGGER trg_fill_product_material_snapshot_attrs BEFORE INSERT OR UPDATE OF product_id, product_unit_snapshot, net_weight_snapshot, gross_weight_snapshot ON public.other_stock_in_line FOR EACH ROW EXECUTE FUNCTION public.fill_product_material_snapshot_attrs();

CREATE TRIGGER trg_fill_product_material_snapshot_attrs BEFORE INSERT OR UPDATE OF product_id, product_unit_snapshot, net_weight_snapshot, gross_weight_snapshot ON public.other_stock_out_line FOR EACH ROW EXECUTE FUNCTION public.fill_product_material_snapshot_attrs();

CREATE TRIGGER trg_fill_product_material_snapshot_attrs BEFORE INSERT OR UPDATE OF product_id, product_unit_snapshot, net_weight_snapshot, gross_weight_snapshot ON public.production_completion_line FOR EACH ROW EXECUTE FUNCTION public.fill_product_material_snapshot_attrs();

CREATE TRIGGER trg_fill_product_material_snapshot_attrs BEFORE INSERT OR UPDATE OF product_id, product_unit_snapshot, net_weight_snapshot, gross_weight_snapshot ON public.production_material_issue_line FOR EACH ROW EXECUTE FUNCTION public.fill_product_material_snapshot_attrs();

CREATE TRIGGER trg_fill_product_material_snapshot_attrs BEFORE INSERT OR UPDATE OF product_id, product_unit_snapshot, net_weight_snapshot, gross_weight_snapshot ON public.production_plan FOR EACH ROW EXECUTE FUNCTION public.fill_product_material_snapshot_attrs();

CREATE TRIGGER trg_fill_product_material_snapshot_attrs BEFORE INSERT OR UPDATE OF product_id, product_unit_snapshot, net_weight_snapshot, gross_weight_snapshot ON public.production_task FOR EACH ROW EXECUTE FUNCTION public.fill_product_material_snapshot_attrs();

CREATE TRIGGER trg_fill_product_material_snapshot_attrs BEFORE INSERT OR UPDATE OF product_id, product_unit_snapshot, net_weight_snapshot, gross_weight_snapshot ON public.production_task_material_snapshot FOR EACH ROW EXECUTE FUNCTION public.fill_product_material_snapshot_attrs();

CREATE TRIGGER trg_fill_product_material_snapshot_attrs BEFORE INSERT OR UPDATE OF product_id, product_unit_snapshot, net_weight_snapshot, gross_weight_snapshot ON public.purchase_in_line FOR EACH ROW EXECUTE FUNCTION public.fill_product_material_snapshot_attrs();

CREATE TRIGGER trg_fill_product_material_snapshot_attrs BEFORE INSERT OR UPDATE OF product_id, product_unit_snapshot, net_weight_snapshot, gross_weight_snapshot ON public.purchase_order_line FOR EACH ROW EXECUTE FUNCTION public.fill_product_material_snapshot_attrs();

CREATE TRIGGER trg_fill_product_material_snapshot_attrs BEFORE INSERT OR UPDATE OF product_id, product_unit_snapshot, net_weight_snapshot, gross_weight_snapshot ON public.purchase_return_line FOR EACH ROW EXECUTE FUNCTION public.fill_product_material_snapshot_attrs();

CREATE TRIGGER trg_fill_product_material_snapshot_attrs BEFORE INSERT OR UPDATE OF product_id, product_unit_snapshot, net_weight_snapshot, gross_weight_snapshot ON public.sales_order_line FOR EACH ROW EXECUTE FUNCTION public.fill_product_material_snapshot_attrs();

CREATE TRIGGER trg_fill_product_material_snapshot_attrs BEFORE INSERT OR UPDATE OF product_id, product_unit_snapshot, net_weight_snapshot, gross_weight_snapshot ON public.sales_out_line FOR EACH ROW EXECUTE FUNCTION public.fill_product_material_snapshot_attrs();

CREATE TRIGGER trg_fill_product_material_snapshot_attrs BEFORE INSERT OR UPDATE OF product_id, product_unit_snapshot, net_weight_snapshot, gross_weight_snapshot ON public.sales_quote_line FOR EACH ROW EXECUTE FUNCTION public.fill_product_material_snapshot_attrs();

CREATE TRIGGER trg_fill_product_material_snapshot_attrs BEFORE INSERT OR UPDATE OF product_id, product_unit_snapshot, net_weight_snapshot, gross_weight_snapshot ON public.stock_count_gain_line FOR EACH ROW EXECUTE FUNCTION public.fill_product_material_snapshot_attrs();

CREATE TRIGGER trg_fill_product_material_snapshot_attrs BEFORE INSERT OR UPDATE OF product_id, product_unit_snapshot, net_weight_snapshot, gross_weight_snapshot ON public.stock_count_line FOR EACH ROW EXECUTE FUNCTION public.fill_product_material_snapshot_attrs();

CREATE TRIGGER trg_fill_product_material_snapshot_attrs BEFORE INSERT OR UPDATE OF product_id, product_unit_snapshot, net_weight_snapshot, gross_weight_snapshot ON public.stock_count_loss_line FOR EACH ROW EXECUTE FUNCTION public.fill_product_material_snapshot_attrs();

CREATE TRIGGER trg_fill_product_material_snapshot_attrs BEFORE INSERT OR UPDATE OF product_id, product_unit_snapshot, net_weight_snapshot, gross_weight_snapshot ON public.stock_transfer_line FOR EACH ROW EXECUTE FUNCTION public.fill_product_material_snapshot_attrs();

CREATE TRIGGER vendor_pool_append_only BEFORE DELETE OR UPDATE ON public.outsourcing_vendor_pool_txn FOR EACH ROW EXECUTE FUNCTION public.reject_vendor_pool_mutation();

ALTER TABLE ONLY public.cash_transfer_fact
    ADD CONSTRAINT cash_transfer_fact_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.md_financial_account(id);

ALTER TABLE ONLY public.cash_transfer_fact
    ADD CONSTRAINT cash_transfer_fact_cash_transfer_id_fkey FOREIGN KEY (cash_transfer_id) REFERENCES public.cash_transfer(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.delivery_notice
    ADD CONSTRAINT delivery_notice_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.md_customer(id);

ALTER TABLE ONLY public.delivery_notice_line
    ADD CONSTRAINT delivery_notice_line_bill_id_fkey FOREIGN KEY (bill_id) REFERENCES public.delivery_notice(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.delivery_notice_line
    ADD CONSTRAINT delivery_notice_line_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.md_product(id);

ALTER TABLE ONLY public.delivery_notice_line
    ADD CONSTRAINT delivery_notice_line_warehouse_id_fkey FOREIGN KEY (warehouse_id) REFERENCES public.md_warehouse(id);

ALTER TABLE ONLY public.cash_transfer
    ADD CONSTRAINT fk_cash_transfer_source_account FOREIGN KEY (source_account_id) REFERENCES public.md_financial_account(id);

ALTER TABLE ONLY public.cash_transfer
    ADD CONSTRAINT fk_cash_transfer_target_account FOREIGN KEY (target_account_id) REFERENCES public.md_financial_account(id);

ALTER TABLE ONLY public.md_product
    ADD CONSTRAINT fk_md_product_category_ref FOREIGN KEY (product_category_id) REFERENCES public.md_product_category(id);

ALTER TABLE ONLY public.md_product
    ADD CONSTRAINT fk_md_product_default_supplier_ref FOREIGN KEY (default_supplier_id) REFERENCES public.md_supplier(id);

ALTER TABLE ONLY public.md_product
    ADD CONSTRAINT fk_md_product_default_warehouse_ref FOREIGN KEY (default_warehouse_id) REFERENCES public.md_warehouse(id);

ALTER TABLE ONLY public.md_product
    ADD CONSTRAINT fk_md_product_default_workshop_ref FOREIGN KEY (default_workshop_id) REFERENCES public.md_production_department(id);

ALTER TABLE ONLY public.md_product
    ADD CONSTRAINT fk_md_product_unit_ref FOREIGN KEY (unit_id) REFERENCES public.md_unit(id);

ALTER TABLE ONLY public.production_material_scrap_line
    ADD CONSTRAINT fk_production_material_scrap_line_header FOREIGN KEY (scrap_id) REFERENCES public.production_material_scrap(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.production_material_scrap_line
    ADD CONSTRAINT fk_production_material_scrap_line_product FOREIGN KEY (product_id) REFERENCES public.md_product(id);

ALTER TABLE ONLY public.production_material_scrap_line
    ADD CONSTRAINT fk_production_material_scrap_line_source_warehouse FOREIGN KEY (source_warehouse_id) REFERENCES public.md_warehouse(id);

ALTER TABLE ONLY public.production_material_scrap_line
    ADD CONSTRAINT fk_production_material_scrap_line_target_warehouse FOREIGN KEY (target_warehouse_id) REFERENCES public.md_warehouse(id);

ALTER TABLE ONLY public.production_material_scrap
    ADD CONSTRAINT fk_production_material_scrap_source_issue FOREIGN KEY (source_issue_id) REFERENCES public.production_material_issue(id);

ALTER TABLE ONLY public.production_material_scrap
    ADD CONSTRAINT fk_production_material_scrap_workshop FOREIGN KEY (workshop_id) REFERENCES public.md_production_department(id);

ALTER TABLE ONLY public.sales_return
    ADD CONSTRAINT fk_sales_return_customer FOREIGN KEY (customer_id) REFERENCES public.md_customer(id);

ALTER TABLE ONLY public.sales_return_line
    ADD CONSTRAINT fk_sales_return_line_bill FOREIGN KEY (bill_id) REFERENCES public.sales_return(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.sales_return_line
    ADD CONSTRAINT fk_sales_return_line_product FOREIGN KEY (product_id) REFERENCES public.md_product(id);

ALTER TABLE ONLY public.sales_return_line
    ADD CONSTRAINT fk_sales_return_line_source FOREIGN KEY (source_out_line_id) REFERENCES public.sales_out_line(id);

ALTER TABLE ONLY public.sales_return_line
    ADD CONSTRAINT fk_sales_return_line_warehouse FOREIGN KEY (warehouse_id) REFERENCES public.md_warehouse(id);

ALTER TABLE ONLY public.inv_safety_stock_setting
    ADD CONSTRAINT inv_safety_stock_setting_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.md_product(id);

ALTER TABLE ONLY public.inv_safety_stock_setting
    ADD CONSTRAINT inv_safety_stock_setting_warehouse_id_fkey FOREIGN KEY (warehouse_id) REFERENCES public.md_warehouse(id);

ALTER TABLE ONLY public.inv_stock_balance
    ADD CONSTRAINT inv_stock_balance_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.md_product(id);

ALTER TABLE ONLY public.inv_stock_balance
    ADD CONSTRAINT inv_stock_balance_warehouse_id_fkey FOREIGN KEY (warehouse_id) REFERENCES public.md_warehouse(id);

ALTER TABLE ONLY public.inv_stock_opening
    ADD CONSTRAINT inv_stock_opening_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.md_product(id);

ALTER TABLE ONLY public.inv_stock_opening
    ADD CONSTRAINT inv_stock_opening_warehouse_id_fkey FOREIGN KEY (warehouse_id) REFERENCES public.md_warehouse(id);

ALTER TABLE ONLY public.inv_stock_txn
    ADD CONSTRAINT inv_stock_txn_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.md_product(id);

ALTER TABLE ONLY public.inv_stock_txn
    ADD CONSTRAINT inv_stock_txn_warehouse_id_fkey FOREIGN KEY (warehouse_id) REFERENCES public.md_warehouse(id);

ALTER TABLE ONLY public.md_product_partner_code
    ADD CONSTRAINT md_product_partner_code_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.md_customer(id);

ALTER TABLE ONLY public.md_product_partner_code
    ADD CONSTRAINT md_product_partner_code_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.md_product(id);

ALTER TABLE ONLY public.md_product_partner_code
    ADD CONSTRAINT md_product_partner_code_supplier_id_fkey FOREIGN KEY (supplier_id) REFERENCES public.md_supplier(id);

ALTER TABLE ONLY public.other_stock_in_line
    ADD CONSTRAINT other_stock_in_line_bill_id_fkey FOREIGN KEY (bill_id) REFERENCES public.other_stock_in(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.other_stock_in_line
    ADD CONSTRAINT other_stock_in_line_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.md_product(id);

ALTER TABLE ONLY public.other_stock_in_line
    ADD CONSTRAINT other_stock_in_line_warehouse_id_fkey FOREIGN KEY (warehouse_id) REFERENCES public.md_warehouse(id);

ALTER TABLE ONLY public.other_stock_out_line
    ADD CONSTRAINT other_stock_out_line_bill_id_fkey FOREIGN KEY (bill_id) REFERENCES public.other_stock_out(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.other_stock_out_line
    ADD CONSTRAINT other_stock_out_line_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.md_product(id);

ALTER TABLE ONLY public.other_stock_out_line
    ADD CONSTRAINT other_stock_out_line_warehouse_id_fkey FOREIGN KEY (warehouse_id) REFERENCES public.md_warehouse(id);

ALTER TABLE ONLY public.outsourcing_material_issue_line
    ADD CONSTRAINT outsourcing_material_issue_line_issue_id_fkey FOREIGN KEY (issue_id) REFERENCES public.outsourcing_material_issue(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.outsourcing_material_issue_line
    ADD CONSTRAINT outsourcing_material_issue_line_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.md_product(id);

ALTER TABLE ONLY public.outsourcing_material_issue_line
    ADD CONSTRAINT outsourcing_material_issue_line_source_component_id_fkey FOREIGN KEY (source_component_id) REFERENCES public.outsourcing_work_order_component(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.outsourcing_material_issue_line
    ADD CONSTRAINT outsourcing_material_issue_line_warehouse_id_fkey FOREIGN KEY (warehouse_id) REFERENCES public.md_warehouse(id);

ALTER TABLE ONLY public.outsourcing_material_issue
    ADD CONSTRAINT outsourcing_material_issue_source_work_order_id_fkey FOREIGN KEY (source_work_order_id) REFERENCES public.outsourcing_work_order(id);

ALTER TABLE ONLY public.outsourcing_material_issue
    ADD CONSTRAINT outsourcing_material_issue_supplier_id_fkey FOREIGN KEY (supplier_id) REFERENCES public.md_supplier(id);

ALTER TABLE ONLY public.outsourcing_material_return_line
    ADD CONSTRAINT outsourcing_material_return_line_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.outsourcing_material_return(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.outsourcing_material_return_line
    ADD CONSTRAINT outsourcing_material_return_line_material_id_fkey FOREIGN KEY (material_id) REFERENCES public.md_product(id);

ALTER TABLE ONLY public.outsourcing_material_return_line
    ADD CONSTRAINT outsourcing_material_return_line_warehouse_id_fkey FOREIGN KEY (warehouse_id) REFERENCES public.md_warehouse(id);

ALTER TABLE ONLY public.outsourcing_material_return
    ADD CONSTRAINT outsourcing_material_return_source_work_order_id_fkey FOREIGN KEY (source_work_order_id) REFERENCES public.outsourcing_work_order(id);

ALTER TABLE ONLY public.outsourcing_material_return
    ADD CONSTRAINT outsourcing_material_return_supplier_id_fkey FOREIGN KEY (supplier_id) REFERENCES public.md_supplier(id);

ALTER TABLE ONLY public.outsourcing_pool_scrap_line
    ADD CONSTRAINT outsourcing_pool_scrap_line_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.outsourcing_pool_scrap(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.outsourcing_pool_scrap_line
    ADD CONSTRAINT outsourcing_pool_scrap_line_material_id_fkey FOREIGN KEY (material_id) REFERENCES public.md_product(id);

ALTER TABLE ONLY public.outsourcing_pool_scrap
    ADD CONSTRAINT outsourcing_pool_scrap_supplier_id_fkey FOREIGN KEY (supplier_id) REFERENCES public.md_supplier(id);

ALTER TABLE ONLY public.outsourcing_receipt_consumption
    ADD CONSTRAINT outsourcing_receipt_consumption_material_id_fkey FOREIGN KEY (material_id) REFERENCES public.md_product(id);

ALTER TABLE ONLY public.outsourcing_receipt_consumption
    ADD CONSTRAINT outsourcing_receipt_consumption_receipt_id_fkey FOREIGN KEY (receipt_id) REFERENCES public.outsourcing_receipt(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.outsourcing_receipt_consumption
    ADD CONSTRAINT outsourcing_receipt_consumption_source_component_id_fkey FOREIGN KEY (source_component_id) REFERENCES public.outsourcing_work_order_component(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.outsourcing_receipt_consumption
    ADD CONSTRAINT outsourcing_receipt_consumption_warehouse_id_fkey FOREIGN KEY (warehouse_id) REFERENCES public.md_warehouse(id);

ALTER TABLE ONLY public.outsourcing_receipt_line
    ADD CONSTRAINT outsourcing_receipt_line_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.md_product(id);

ALTER TABLE ONLY public.outsourcing_receipt_line
    ADD CONSTRAINT outsourcing_receipt_line_receipt_id_fkey FOREIGN KEY (receipt_id) REFERENCES public.outsourcing_receipt(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.outsourcing_receipt_line
    ADD CONSTRAINT outsourcing_receipt_line_source_work_order_line_id_fkey FOREIGN KEY (source_work_order_line_id) REFERENCES public.outsourcing_work_order_line(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.outsourcing_receipt_line
    ADD CONSTRAINT outsourcing_receipt_line_warehouse_id_fkey FOREIGN KEY (warehouse_id) REFERENCES public.md_warehouse(id);

ALTER TABLE ONLY public.outsourcing_receipt
    ADD CONSTRAINT outsourcing_receipt_source_work_order_id_fkey FOREIGN KEY (source_work_order_id) REFERENCES public.outsourcing_work_order(id);

ALTER TABLE ONLY public.outsourcing_receipt
    ADD CONSTRAINT outsourcing_receipt_supplier_id_fkey FOREIGN KEY (supplier_id) REFERENCES public.md_supplier(id);

ALTER TABLE ONLY public.outsourcing_return_line
    ADD CONSTRAINT outsourcing_return_line_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.md_product(id);

ALTER TABLE ONLY public.outsourcing_return_line
    ADD CONSTRAINT outsourcing_return_line_return_id_fkey FOREIGN KEY (return_id) REFERENCES public.outsourcing_return(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.outsourcing_return_line
    ADD CONSTRAINT outsourcing_return_line_source_receipt_line_id_fkey FOREIGN KEY (source_receipt_line_id) REFERENCES public.outsourcing_receipt_line(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.outsourcing_return_line
    ADD CONSTRAINT outsourcing_return_line_warehouse_id_fkey FOREIGN KEY (warehouse_id) REFERENCES public.md_warehouse(id);

ALTER TABLE ONLY public.outsourcing_return
    ADD CONSTRAINT outsourcing_return_source_receipt_id_fkey FOREIGN KEY (source_receipt_id) REFERENCES public.outsourcing_receipt(id);

ALTER TABLE ONLY public.outsourcing_return
    ADD CONSTRAINT outsourcing_return_supplier_id_fkey FOREIGN KEY (supplier_id) REFERENCES public.md_supplier(id);

ALTER TABLE ONLY public.outsourcing_scrap_line
    ADD CONSTRAINT outsourcing_scrap_line_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.md_product(id);

ALTER TABLE ONLY public.outsourcing_scrap_line
    ADD CONSTRAINT outsourcing_scrap_line_scrap_id_fkey FOREIGN KEY (scrap_id) REFERENCES public.outsourcing_scrap(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.outsourcing_scrap_line
    ADD CONSTRAINT outsourcing_scrap_line_source_receipt_line_id_fkey FOREIGN KEY (source_receipt_line_id) REFERENCES public.outsourcing_receipt_line(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.outsourcing_scrap_line
    ADD CONSTRAINT outsourcing_scrap_line_warehouse_id_fkey FOREIGN KEY (warehouse_id) REFERENCES public.md_warehouse(id);

ALTER TABLE ONLY public.outsourcing_scrap
    ADD CONSTRAINT outsourcing_scrap_source_receipt_id_fkey FOREIGN KEY (source_receipt_id) REFERENCES public.outsourcing_receipt(id);

ALTER TABLE ONLY public.outsourcing_scrap
    ADD CONSTRAINT outsourcing_scrap_supplier_id_fkey FOREIGN KEY (supplier_id) REFERENCES public.md_supplier(id);

ALTER TABLE ONLY public.outsourcing_vendor_pool_balance
    ADD CONSTRAINT outsourcing_vendor_pool_balance_material_id_fkey FOREIGN KEY (material_id) REFERENCES public.md_product(id);

ALTER TABLE ONLY public.outsourcing_vendor_pool_balance
    ADD CONSTRAINT outsourcing_vendor_pool_balance_supplier_id_fkey FOREIGN KEY (supplier_id) REFERENCES public.md_supplier(id);

ALTER TABLE ONLY public.outsourcing_vendor_pool_txn
    ADD CONSTRAINT outsourcing_vendor_pool_txn_material_id_fkey FOREIGN KEY (material_id) REFERENCES public.md_product(id);

ALTER TABLE ONLY public.outsourcing_vendor_pool_txn
    ADD CONSTRAINT outsourcing_vendor_pool_txn_supplier_id_fkey FOREIGN KEY (supplier_id) REFERENCES public.md_supplier(id);

ALTER TABLE ONLY public.outsourcing_work_order_component
    ADD CONSTRAINT outsourcing_work_order_component_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.md_product(id);

ALTER TABLE ONLY public.outsourcing_work_order_component
    ADD CONSTRAINT outsourcing_work_order_component_source_bom_line_id_fkey FOREIGN KEY (source_bom_line_id) REFERENCES public.prod_bom_line(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.outsourcing_work_order_component
    ADD CONSTRAINT outsourcing_work_order_component_warehouse_id_fkey FOREIGN KEY (warehouse_id) REFERENCES public.md_warehouse(id);

ALTER TABLE ONLY public.outsourcing_work_order_component
    ADD CONSTRAINT outsourcing_work_order_component_work_order_id_fkey FOREIGN KEY (work_order_id) REFERENCES public.outsourcing_work_order(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.outsourcing_work_order_line
    ADD CONSTRAINT outsourcing_work_order_line_bom_id_fkey FOREIGN KEY (bom_id) REFERENCES public.prod_bom(id);

ALTER TABLE ONLY public.outsourcing_work_order_line
    ADD CONSTRAINT outsourcing_work_order_line_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.md_product(id);

ALTER TABLE ONLY public.outsourcing_work_order_line
    ADD CONSTRAINT outsourcing_work_order_line_warehouse_id_fkey FOREIGN KEY (warehouse_id) REFERENCES public.md_warehouse(id);

ALTER TABLE ONLY public.outsourcing_work_order_line
    ADD CONSTRAINT outsourcing_work_order_line_work_order_id_fkey FOREIGN KEY (work_order_id) REFERENCES public.outsourcing_work_order(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.outsourcing_work_order
    ADD CONSTRAINT outsourcing_work_order_source_completion_id_fkey FOREIGN KEY (source_completion_id) REFERENCES public.production_completion(id);

ALTER TABLE ONLY public.outsourcing_work_order
    ADD CONSTRAINT outsourcing_work_order_supplier_id_fkey FOREIGN KEY (supplier_id) REFERENCES public.md_supplier(id);

ALTER TABLE ONLY public.prod_bom_line
    ADD CONSTRAINT prod_bom_line_bom_id_fkey FOREIGN KEY (bom_id) REFERENCES public.prod_bom(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.prod_bom_line
    ADD CONSTRAINT prod_bom_line_child_bom_id_fkey FOREIGN KEY (child_bom_id) REFERENCES public.prod_bom(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.prod_bom_line
    ADD CONSTRAINT prod_bom_line_issue_warehouse_id_fkey FOREIGN KEY (issue_warehouse_id) REFERENCES public.md_warehouse(id);

ALTER TABLE ONLY public.prod_bom_line
    ADD CONSTRAINT prod_bom_line_material_id_fkey FOREIGN KEY (material_id) REFERENCES public.md_product(id);

ALTER TABLE ONLY public.prod_bom
    ADD CONSTRAINT prod_bom_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.md_product(id);

ALTER TABLE ONLY public.production_completion_line
    ADD CONSTRAINT production_completion_line_completion_id_fkey FOREIGN KEY (completion_id) REFERENCES public.production_completion(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.production_completion_line
    ADD CONSTRAINT production_completion_line_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.md_product(id);

ALTER TABLE ONLY public.production_completion_line
    ADD CONSTRAINT production_completion_line_warehouse_id_fkey FOREIGN KEY (warehouse_id) REFERENCES public.md_warehouse(id);

ALTER TABLE ONLY public.production_completion
    ADD CONSTRAINT production_completion_red_source_bill_id_fkey FOREIGN KEY (red_source_bill_id) REFERENCES public.production_completion(id);

ALTER TABLE ONLY public.production_completion
    ADD CONSTRAINT production_completion_source_issue_id_fkey FOREIGN KEY (source_issue_id) REFERENCES public.production_material_issue(id);

ALTER TABLE ONLY public.production_completion
    ADD CONSTRAINT production_completion_task_id_fkey FOREIGN KEY (task_id) REFERENCES public.production_task(id);

ALTER TABLE ONLY public.production_material_issue_line
    ADD CONSTRAINT production_material_issue_line_issue_id_fkey FOREIGN KEY (issue_id) REFERENCES public.production_material_issue(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.production_material_issue_line
    ADD CONSTRAINT production_material_issue_line_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.md_product(id);

ALTER TABLE ONLY public.production_material_issue_line
    ADD CONSTRAINT production_material_issue_line_warehouse_id_fkey FOREIGN KEY (warehouse_id) REFERENCES public.md_warehouse(id);

ALTER TABLE ONLY public.production_material_issue
    ADD CONSTRAINT production_material_issue_red_source_bill_id_fkey FOREIGN KEY (red_source_bill_id) REFERENCES public.production_material_issue(id);

ALTER TABLE ONLY public.production_material_issue
    ADD CONSTRAINT production_material_issue_task_id_fkey FOREIGN KEY (task_id) REFERENCES public.production_task(id);

ALTER TABLE ONLY public.production_material_return_line
    ADD CONSTRAINT production_material_return_line_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.md_product(id);

ALTER TABLE ONLY public.production_material_return_line
    ADD CONSTRAINT production_material_return_line_return_id_fkey FOREIGN KEY (return_id) REFERENCES public.production_material_return(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.production_material_return_line
    ADD CONSTRAINT production_material_return_line_warehouse_id_fkey FOREIGN KEY (warehouse_id) REFERENCES public.md_warehouse(id);

ALTER TABLE ONLY public.production_material_return
    ADD CONSTRAINT production_material_return_source_issue_id_fkey FOREIGN KEY (source_issue_id) REFERENCES public.production_material_issue(id);

ALTER TABLE ONLY public.production_plan
    ADD CONSTRAINT production_plan_bom_id_fkey FOREIGN KEY (bom_id) REFERENCES public.prod_bom(id);

ALTER TABLE ONLY public.production_plan_line
    ADD CONSTRAINT production_plan_line_bom_id_fkey FOREIGN KEY (bom_id) REFERENCES public.prod_bom(id);

ALTER TABLE ONLY public.production_plan_line
    ADD CONSTRAINT production_plan_line_plan_id_fkey FOREIGN KEY (plan_id) REFERENCES public.production_plan(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.production_plan_line
    ADD CONSTRAINT production_plan_line_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.md_product(id);

ALTER TABLE ONLY public.production_plan_line
    ADD CONSTRAINT production_plan_line_warehouse_id_fkey FOREIGN KEY (warehouse_id) REFERENCES public.md_warehouse(id);

ALTER TABLE ONLY public.production_plan
    ADD CONSTRAINT production_plan_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.md_product(id);

ALTER TABLE ONLY public.production_plan
    ADD CONSTRAINT production_plan_warehouse_id_fkey FOREIGN KEY (warehouse_id) REFERENCES public.md_warehouse(id);

ALTER TABLE ONLY public.production_task
    ADD CONSTRAINT production_task_bom_id_fkey FOREIGN KEY (bom_id) REFERENCES public.prod_bom(id);

ALTER TABLE ONLY public.production_task_material_snapshot
    ADD CONSTRAINT production_task_material_snapshot_issue_warehouse_id_fkey FOREIGN KEY (issue_warehouse_id) REFERENCES public.md_warehouse(id);

ALTER TABLE ONLY public.production_task_material_snapshot
    ADD CONSTRAINT production_task_material_snapshot_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.md_product(id);

ALTER TABLE ONLY public.production_task_material_snapshot
    ADD CONSTRAINT production_task_material_snapshot_source_bom_line_id_fkey FOREIGN KEY (source_bom_line_id) REFERENCES public.prod_bom_line(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.production_task_material_snapshot
    ADD CONSTRAINT production_task_material_snapshot_task_id_fkey FOREIGN KEY (task_id) REFERENCES public.production_task(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.production_task
    ADD CONSTRAINT production_task_parent_task_id_fkey FOREIGN KEY (parent_task_id) REFERENCES public.production_task(id);

ALTER TABLE ONLY public.production_task
    ADD CONSTRAINT production_task_plan_id_fkey FOREIGN KEY (plan_id) REFERENCES public.production_plan(id);

ALTER TABLE ONLY public.production_task
    ADD CONSTRAINT production_task_plan_line_id_fkey FOREIGN KEY (plan_line_id) REFERENCES public.production_plan_line(id);

ALTER TABLE ONLY public.production_task
    ADD CONSTRAINT production_task_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.md_product(id);

ALTER TABLE ONLY public.production_task
    ADD CONSTRAINT production_task_root_task_id_fkey FOREIGN KEY (root_task_id) REFERENCES public.production_task(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.production_task
    ADD CONSTRAINT production_task_source_bom_line_id_fkey FOREIGN KEY (source_bom_line_id) REFERENCES public.prod_bom_line(id);

ALTER TABLE ONLY public.production_task
    ADD CONSTRAINT production_task_warehouse_id_fkey FOREIGN KEY (warehouse_id) REFERENCES public.md_warehouse(id);

ALTER TABLE ONLY public.purchase_in_line
    ADD CONSTRAINT purchase_in_line_bill_id_fkey FOREIGN KEY (bill_id) REFERENCES public.purchase_in(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.purchase_in_line
    ADD CONSTRAINT purchase_in_line_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.md_product(id);

ALTER TABLE ONLY public.purchase_in_line
    ADD CONSTRAINT purchase_in_line_warehouse_id_fkey FOREIGN KEY (warehouse_id) REFERENCES public.md_warehouse(id);

ALTER TABLE ONLY public.purchase_in
    ADD CONSTRAINT purchase_in_red_source_bill_id_fkey FOREIGN KEY (red_source_bill_id) REFERENCES public.purchase_in(id);

ALTER TABLE ONLY public.purchase_in
    ADD CONSTRAINT purchase_in_source_order_id_fkey FOREIGN KEY (source_order_id) REFERENCES public.purchase_order(id);

ALTER TABLE ONLY public.purchase_in
    ADD CONSTRAINT purchase_in_supplier_id_fkey FOREIGN KEY (supplier_id) REFERENCES public.md_supplier(id);

ALTER TABLE ONLY public.purchase_order_line
    ADD CONSTRAINT purchase_order_line_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.purchase_order(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.purchase_order_line
    ADD CONSTRAINT purchase_order_line_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.md_product(id);

ALTER TABLE ONLY public.purchase_order_line
    ADD CONSTRAINT purchase_order_line_warehouse_id_fkey FOREIGN KEY (warehouse_id) REFERENCES public.md_warehouse(id);

ALTER TABLE ONLY public.purchase_order
    ADD CONSTRAINT purchase_order_supplier_id_fkey FOREIGN KEY (supplier_id) REFERENCES public.md_supplier(id);

ALTER TABLE ONLY public.purchase_plan_line
    ADD CONSTRAINT purchase_plan_line_plan_id_fkey FOREIGN KEY (plan_id) REFERENCES public.purchase_plan(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.purchase_plan_line
    ADD CONSTRAINT purchase_plan_line_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.md_product(id);

ALTER TABLE ONLY public.purchase_plan_line
    ADD CONSTRAINT purchase_plan_line_source_requisition_line_id_fkey FOREIGN KEY (source_requisition_line_id) REFERENCES public.purchase_requisition_line(id);

ALTER TABLE ONLY public.purchase_plan_line
    ADD CONSTRAINT purchase_plan_line_warehouse_id_fkey FOREIGN KEY (warehouse_id) REFERENCES public.md_warehouse(id);

ALTER TABLE ONLY public.purchase_plan
    ADD CONSTRAINT purchase_plan_source_requisition_id_fkey FOREIGN KEY (source_requisition_id) REFERENCES public.purchase_requisition(id);

ALTER TABLE ONLY public.purchase_plan
    ADD CONSTRAINT purchase_plan_supplier_id_fkey FOREIGN KEY (supplier_id) REFERENCES public.md_supplier(id);

ALTER TABLE ONLY public.purchase_requisition_line
    ADD CONSTRAINT purchase_requisition_line_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.md_product(id);

ALTER TABLE ONLY public.purchase_requisition_line
    ADD CONSTRAINT purchase_requisition_line_requisition_id_fkey FOREIGN KEY (requisition_id) REFERENCES public.purchase_requisition(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.purchase_requisition_line
    ADD CONSTRAINT purchase_requisition_line_source_bom_line_id_fkey FOREIGN KEY (source_bom_line_id) REFERENCES public.prod_bom_line(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.purchase_requisition_line
    ADD CONSTRAINT purchase_requisition_line_source_plan_id_fkey FOREIGN KEY (source_plan_id) REFERENCES public.production_plan(id);

ALTER TABLE ONLY public.purchase_requisition_line
    ADD CONSTRAINT purchase_requisition_line_source_plan_line_id_fkey FOREIGN KEY (source_plan_line_id) REFERENCES public.production_plan_line(id);

ALTER TABLE ONLY public.purchase_requisition_line
    ADD CONSTRAINT purchase_requisition_line_source_task_id_fkey FOREIGN KEY (source_task_id) REFERENCES public.production_task(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.purchase_requisition_line
    ADD CONSTRAINT purchase_requisition_line_supplier_id_fkey FOREIGN KEY (supplier_id) REFERENCES public.md_supplier(id);

ALTER TABLE ONLY public.purchase_requisition_line
    ADD CONSTRAINT purchase_requisition_line_warehouse_id_fkey FOREIGN KEY (warehouse_id) REFERENCES public.md_warehouse(id);

ALTER TABLE ONLY public.purchase_requisition
    ADD CONSTRAINT purchase_requisition_source_plan_id_fkey FOREIGN KEY (source_plan_id) REFERENCES public.production_plan(id);

ALTER TABLE ONLY public.purchase_requisition
    ADD CONSTRAINT purchase_requisition_supplier_id_fkey FOREIGN KEY (supplier_id) REFERENCES public.md_supplier(id);

ALTER TABLE ONLY public.purchase_return_line
    ADD CONSTRAINT purchase_return_line_bill_id_fkey FOREIGN KEY (bill_id) REFERENCES public.purchase_return(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.purchase_return_line
    ADD CONSTRAINT purchase_return_line_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.md_product(id);

ALTER TABLE ONLY public.purchase_return_line
    ADD CONSTRAINT purchase_return_line_warehouse_id_fkey FOREIGN KEY (warehouse_id) REFERENCES public.md_warehouse(id);

ALTER TABLE ONLY public.purchase_return
    ADD CONSTRAINT purchase_return_supplier_id_fkey FOREIGN KEY (supplier_id) REFERENCES public.md_supplier(id);

ALTER TABLE ONLY public.sales_order
    ADD CONSTRAINT sales_order_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.md_customer(id);

ALTER TABLE ONLY public.sales_order_line
    ADD CONSTRAINT sales_order_line_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.sales_order(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.sales_order_line
    ADD CONSTRAINT sales_order_line_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.md_product(id);

ALTER TABLE ONLY public.sales_order_line
    ADD CONSTRAINT sales_order_line_warehouse_id_fkey FOREIGN KEY (warehouse_id) REFERENCES public.md_warehouse(id);

ALTER TABLE ONLY public.sales_out
    ADD CONSTRAINT sales_out_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.md_customer(id);

ALTER TABLE ONLY public.sales_out_line
    ADD CONSTRAINT sales_out_line_bill_id_fkey FOREIGN KEY (bill_id) REFERENCES public.sales_out(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.sales_out_line
    ADD CONSTRAINT sales_out_line_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.md_product(id);

ALTER TABLE ONLY public.sales_out_line
    ADD CONSTRAINT sales_out_line_warehouse_id_fkey FOREIGN KEY (warehouse_id) REFERENCES public.md_warehouse(id);

ALTER TABLE ONLY public.sales_out
    ADD CONSTRAINT sales_out_red_source_bill_id_fkey FOREIGN KEY (red_source_bill_id) REFERENCES public.sales_out(id);

ALTER TABLE ONLY public.sales_out
    ADD CONSTRAINT sales_out_source_delivery_notice_id_fkey FOREIGN KEY (source_delivery_notice_id) REFERENCES public.delivery_notice(id);

ALTER TABLE ONLY public.sales_out
    ADD CONSTRAINT sales_out_source_order_id_fkey FOREIGN KEY (source_order_id) REFERENCES public.sales_order(id);

ALTER TABLE ONLY public.sales_quote
    ADD CONSTRAINT sales_quote_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.md_customer(id);

ALTER TABLE ONLY public.sales_quote_line
    ADD CONSTRAINT sales_quote_line_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.md_product(id);

ALTER TABLE ONLY public.sales_quote_line
    ADD CONSTRAINT sales_quote_line_quote_id_fkey FOREIGN KEY (quote_id) REFERENCES public.sales_quote(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.sales_quote_line
    ADD CONSTRAINT sales_quote_line_warehouse_id_fkey FOREIGN KEY (warehouse_id) REFERENCES public.md_warehouse(id);

ALTER TABLE ONLY public.stock_count_gain_line
    ADD CONSTRAINT stock_count_gain_line_bill_id_fkey FOREIGN KEY (bill_id) REFERENCES public.stock_count_gain(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.stock_count_gain_line
    ADD CONSTRAINT stock_count_gain_line_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.md_product(id);

ALTER TABLE ONLY public.stock_count_gain_line
    ADD CONSTRAINT stock_count_gain_line_source_bill_id_fkey FOREIGN KEY (source_bill_id) REFERENCES public.stock_count(id);

ALTER TABLE ONLY public.stock_count_gain_line
    ADD CONSTRAINT stock_count_gain_line_warehouse_id_fkey FOREIGN KEY (warehouse_id) REFERENCES public.md_warehouse(id);

ALTER TABLE ONLY public.stock_count_gain
    ADD CONSTRAINT stock_count_gain_source_bill_id_fkey FOREIGN KEY (source_bill_id) REFERENCES public.stock_count(id);

ALTER TABLE ONLY public.stock_count_line
    ADD CONSTRAINT stock_count_line_bill_id_fkey FOREIGN KEY (bill_id) REFERENCES public.stock_count(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.stock_count_line
    ADD CONSTRAINT stock_count_line_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.md_product(id);

ALTER TABLE ONLY public.stock_count_line
    ADD CONSTRAINT stock_count_line_warehouse_id_fkey FOREIGN KEY (warehouse_id) REFERENCES public.md_warehouse(id);

ALTER TABLE ONLY public.stock_count_loss_line
    ADD CONSTRAINT stock_count_loss_line_bill_id_fkey FOREIGN KEY (bill_id) REFERENCES public.stock_count_loss(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.stock_count_loss_line
    ADD CONSTRAINT stock_count_loss_line_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.md_product(id);

ALTER TABLE ONLY public.stock_count_loss_line
    ADD CONSTRAINT stock_count_loss_line_source_bill_id_fkey FOREIGN KEY (source_bill_id) REFERENCES public.stock_count(id);

ALTER TABLE ONLY public.stock_count_loss_line
    ADD CONSTRAINT stock_count_loss_line_warehouse_id_fkey FOREIGN KEY (warehouse_id) REFERENCES public.md_warehouse(id);

ALTER TABLE ONLY public.stock_count_loss
    ADD CONSTRAINT stock_count_loss_source_bill_id_fkey FOREIGN KEY (source_bill_id) REFERENCES public.stock_count(id);

ALTER TABLE ONLY public.stock_transfer_line
    ADD CONSTRAINT stock_transfer_line_bill_id_fkey FOREIGN KEY (bill_id) REFERENCES public.stock_transfer(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.stock_transfer_line
    ADD CONSTRAINT stock_transfer_line_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.md_product(id);

ALTER TABLE ONLY public.stock_transfer_line
    ADD CONSTRAINT stock_transfer_line_source_warehouse_id_fkey FOREIGN KEY (source_warehouse_id) REFERENCES public.md_warehouse(id);

ALTER TABLE ONLY public.stock_transfer_line
    ADD CONSTRAINT stock_transfer_line_target_warehouse_id_fkey FOREIGN KEY (target_warehouse_id) REFERENCES public.md_warehouse(id);

-- Initial data
INSERT INTO public.md_customer (id, code, name, contact, phone, region, enabled, created_at, updated_at, version, short_name, customer_level, tax_no, address, credit_limit, settlement_method, owner_name, remark, system_no, audit_status) VALUES ('351cfe82-8806-43db-a3ed-a3dc59163ec3', 'KH-001', '广州测试客户', '陈经理', '13800000001', '广东广州', true, now(), now(), 0, NULL, '普通客户', NULL, NULL, NULL, '月结', NULL, NULL, 200000001, 'AUDITED');
INSERT INTO public.md_customer (id, code, name, contact, phone, region, enabled, created_at, updated_at, version, short_name, customer_level, tax_no, address, credit_limit, settlement_method, owner_name, remark, system_no, audit_status) VALUES ('431a594b-79c5-40d3-bce2-7bbc45c05b41', 'KH-002', '佛山测试客户', '李主管', '13800000002', '广东佛山', true, now(), now(), 0, NULL, '普通客户', NULL, NULL, NULL, '月结', NULL, NULL, 200000002, 'AUDITED');
INSERT INTO public.md_customer (id, code, name, contact, phone, region, enabled, created_at, updated_at, version, short_name, customer_level, tax_no, address, credit_limit, settlement_method, owner_name, remark, system_no, audit_status) VALUES ('82e3b1aa-7d05-4cd7-89ca-a24f8c853db2', 'KH-009', '东莞备用客户', '周工', '13800000009', '广东东莞', false, now(), now(), 0, NULL, '普通客户', NULL, NULL, NULL, '月结', NULL, NULL, 200000003, 'AUDITED');
INSERT INTO public.md_product_category (id, code, name, parent_code, sort_no, remark, enabled, created_at, updated_at, version, audit_status) VALUES ('71a19b7e-07c0-4a47-a37e-da9aa9d356e6', 'CPZC', '成品总成', NULL, 10, NULL, true, now(), now(), 0, 'AUDITED');
INSERT INTO public.md_product_category (id, code, name, parent_code, sort_no, remark, enabled, created_at, updated_at, version, audit_status) VALUES ('0da89681-711e-4f00-a90d-5fe95549a36a', 'YCL', '原材料', NULL, 20, NULL, true, now(), now(), 0, 'AUDITED');
INSERT INTO public.md_product_category (id, code, name, parent_code, sort_no, remark, enabled, created_at, updated_at, version, audit_status) VALUES ('d9c16720-8b90-4e9e-8aa7-22c103eb86c4', 'ZZBCP', '自制半成品', NULL, 30, NULL, true, now(), now(), 0, 'AUDITED');
INSERT INTO public.md_product_category (id, code, name, parent_code, sort_no, remark, enabled, created_at, updated_at, version, audit_status) VALUES ('298fcf3f-3f8c-425f-837c-802d99754d83', 'WWBCP', '委外半成品', NULL, 40, NULL, true, now(), now(), 0, 'AUDITED');
INSERT INTO public.md_product_category (id, code, name, parent_code, sort_no, remark, enabled, created_at, updated_at, version, audit_status) VALUES ('432e80be-222b-4b87-bc31-0453d8ba4aae', 'CPCL', '冲压材料', NULL, 50, NULL, true, now(), now(), 0, 'AUDITED');
INSERT INTO public.md_product_category (id, code, name, parent_code, sort_no, remark, enabled, created_at, updated_at, version, audit_status) VALUES ('81c23021-a65b-44bc-9582-d27a326d8105', 'WLRQ', '物料容器', NULL, 60, NULL, true, now(), now(), 0, 'AUDITED');
INSERT INTO public.md_product_category (id, code, name, parent_code, sort_no, remark, enabled, created_at, updated_at, version, audit_status) VALUES ('67af57eb-93ed-498b-880e-d406ce06b929', 'ZJ', '支架', NULL, 70, NULL, true, now(), now(), 0, 'AUDITED');
INSERT INTO public.md_product_category (id, code, name, parent_code, sort_no, remark, enabled, created_at, updated_at, version, audit_status) VALUES ('fe595c41-89bb-4006-9366-bd8a3ad3b259', 'ZPGJ', '装配管件', NULL, 80, NULL, true, now(), now(), 0, 'AUDITED');
INSERT INTO public.md_product_category (id, code, name, parent_code, sort_no, remark, enabled, created_at, updated_at, version, audit_status) VALUES ('ec91ad09-d35d-48e5-ae34-e6e0344883c1', 'BB', '摆臂', NULL, 90, NULL, true, now(), now(), 0, 'AUDITED');
INSERT INTO public.md_product_category (id, code, name, parent_code, sort_no, remark, enabled, created_at, updated_at, version, audit_status) VALUES ('310f2e78-c12b-4dad-99f9-37b58370ba38', 'CT', '衬套', NULL, 100, NULL, true, now(), now(), 0, 'AUDITED');
INSERT INTO public.md_product_category (id, code, name, parent_code, sort_no, remark, enabled, created_at, updated_at, version, audit_status) VALUES ('851a0e91-f363-4f0d-8b6a-52acc5c976cd', 'QT', '球头', NULL, 110, NULL, true, now(), now(), 0, 'AUDITED');
INSERT INTO public.md_product_category (id, code, name, parent_code, sort_no, remark, enabled, created_at, updated_at, version, audit_status) VALUES ('36a5e6ed-c814-4072-8587-9dbd118e7d72', 'BZJ', '标准件', NULL, 120, NULL, true, now(), now(), 0, 'AUDITED');
INSERT INTO public.md_product_category (id, code, name, parent_code, sort_no, remark, enabled, created_at, updated_at, version, audit_status) VALUES ('d3dfcb3a-e3f9-4113-b5b1-d15b79381641', 'BZFL', '包装辅料', NULL, 130, NULL, true, now(), now(), 0, 'AUDITED');
INSERT INTO public.md_product_category (id, code, name, parent_code, sort_no, remark, enabled, created_at, updated_at, version, audit_status) VALUES ('adc555cd-885a-47cc-bd44-3c58133dfaee', 'FL', '辅料', NULL, 140, NULL, true, now(), now(), 0, 'AUDITED');
INSERT INTO public.md_product_category (id, code, name, parent_code, sort_no, remark, enabled, created_at, updated_at, version, audit_status) VALUES ('e7486bf3-9749-4494-8d1d-56eb2e93e082', 'CAT-0001', '零配件', NULL, 901, NULL, true, now(), now(), 0, 'AUDITED');
INSERT INTO public.md_production_department (id, system_no, code, name, manager, remark, enabled, audit_status, created_at, updated_at, version) VALUES ('30cd4c52-3f42-4d49-978f-9069288dad0a', 500000004, 'CY', '冲压车间', '本地管理员', '冲压件生产与完工交接', true, 'AUDITED', now(), now(), 0);
INSERT INTO public.md_production_department (id, system_no, code, name, manager, remark, enabled, audit_status, created_at, updated_at, version) VALUES ('876b7975-11d2-46f7-850e-d30dfd5c5f0e', 500000002, 'HJ', '焊接车间', '本地管理员', '焊接件生产与完工交接', true, 'AUDITED', now(), now(), 0);
INSERT INTO public.md_production_department (id, system_no, code, name, manager, remark, enabled, audit_status, created_at, updated_at, version) VALUES ('63f129e8-6610-4e41-b0e5-45673ba3562c', 500000006, 'JG', '金工车间', '本地管理员', '金加工生产与完工交接', true, 'AUDITED', now(), now(), 0);
INSERT INTO public.md_production_department (id, system_no, code, name, manager, remark, enabled, audit_status, created_at, updated_at, version) VALUES ('4663d81f-ccef-49a3-b624-f75c3216a730', 500000007, 'AZ', '安装车间', '本地管理员', '安装生产与完工交接', true, 'AUDITED', now(), now(), 0);
INSERT INTO public.md_production_department (id, system_no, code, name, manager, remark, enabled, audit_status, created_at, updated_at, version) VALUES ('53a25163-7b5f-4fe5-b4b5-3d68e8c29581', 500000008, 'BZ', '包装车间', '本地管理员', '包装生产与完工交接', true, 'AUDITED', now(), now(), 0);
INSERT INTO public.md_supplier (id, code, name, contact, phone, enabled, created_at, updated_at, version, short_name, supplier_level, tax_no, address, bank_account, settlement_method, owner_name, remark, system_no, audit_status) VALUES ('c34de12f-0cf3-494e-9bd9-4f547d4cc5d3', 'GYS-001', '广州钢材供应商', '王经理', '13900000001', true, now(), now(), 0, NULL, '普通供应商', NULL, NULL, NULL, '月结', NULL, NULL, 300000001, 'AUDITED');
INSERT INTO public.md_supplier (id, code, name, contact, phone, enabled, created_at, updated_at, version, short_name, supplier_level, tax_no, address, bank_account, settlement_method, owner_name, remark, system_no, audit_status) VALUES ('16f17ee5-be38-4ad3-97c7-2eb1152e1b03', 'GYS-002', '佛山电泳加工厂', '赵主管', '13900000002', true, now(), now(), 0, NULL, '普通供应商', NULL, NULL, NULL, '月结', NULL, NULL, 300000002, 'AUDITED');
INSERT INTO public.md_unit (id, code, name, decimal_places, sort_no, remark, enabled, created_at, updated_at, version, audit_status) VALUES ('40c0aaca-d8c4-4ec6-9168-e900630056c6', 'PCS', 'PCS', 0, 10, NULL, true, now(), now(), 0, 'AUDITED');
INSERT INTO public.md_unit (id, code, name, decimal_places, sort_no, remark, enabled, created_at, updated_at, version, audit_status) VALUES ('7b3e69bd-9e53-44cb-b3b0-f24804bdc6dc', '只', '只', 0, 20, NULL, true, now(), now(), 0, 'AUDITED');
INSERT INTO public.md_unit (id, code, name, decimal_places, sort_no, remark, enabled, created_at, updated_at, version, audit_status) VALUES ('4e83fb54-6e2e-4d1d-b11d-f6f5454ef92d', '件', '件', 0, 30, NULL, true, now(), now(), 0, 'AUDITED');
INSERT INTO public.md_unit (id, code, name, decimal_places, sort_no, remark, enabled, created_at, updated_at, version, audit_status) VALUES ('f2c7dcfc-cbbc-480e-b2fb-9339f79d11fc', '套', '套', 0, 40, NULL, true, now(), now(), 0, 'AUDITED');
INSERT INTO public.md_unit (id, code, name, decimal_places, sort_no, remark, enabled, created_at, updated_at, version, audit_status) VALUES ('b53bd4f7-c3d3-49d0-a744-f575d22f2bd6', '个', '个', 0, 50, NULL, true, now(), now(), 0, 'AUDITED');
INSERT INTO public.md_unit (id, code, name, decimal_places, sort_no, remark, enabled, created_at, updated_at, version, audit_status) VALUES ('a52d2783-264e-4ad8-8a62-98ece71403da', '条', '条', 2, 60, NULL, true, now(), now(), 0, 'AUDITED');
INSERT INTO public.md_unit (id, code, name, decimal_places, sort_no, remark, enabled, created_at, updated_at, version, audit_status) VALUES ('70791984-bb5a-4244-897b-373e9b598505', '箱', '箱', 0, 70, NULL, true, now(), now(), 0, 'AUDITED');
INSERT INTO public.md_unit (id, code, name, decimal_places, sort_no, remark, enabled, created_at, updated_at, version, audit_status) VALUES ('4f7b7247-a9c9-4d15-8de5-7c9a2b01c9f3', 'KGS', 'KGS', 3, 80, NULL, true, now(), now(), 0, 'AUDITED');
INSERT INTO public.md_unit (id, code, name, decimal_places, sort_no, remark, enabled, created_at, updated_at, version, audit_status) VALUES ('108b5584-3f14-4f5d-9fda-2884de967bda', 'kg', 'kg', 3, 90, NULL, true, now(), now(), 0, 'AUDITED');
INSERT INTO public.md_unit (id, code, name, decimal_places, sort_no, remark, enabled, created_at, updated_at, version, audit_status) VALUES ('67ce5163-38ab-4580-b7f9-722aadb14f0f', '米', '米', 2, 100, NULL, true, now(), now(), 0, 'AUDITED');
INSERT INTO public.md_warehouse (id, code, name, allow_negative_stock, enabled, created_at, created_by, updated_at, updated_by, version, warehouse_type, manager, phone, address, remark, system_no, audit_status) VALUES ('f57557d6-f827-4d43-8102-1e7207d316e2', 'CK-001', '冲压区材料仓', false, true, now(), NULL, now(), NULL, 0, '原料仓', '本地管理员', NULL, NULL, '默认仓库', 400000001, 'AUDITED');
INSERT INTO public.md_warehouse (id, code, name, allow_negative_stock, enabled, created_at, created_by, updated_at, updated_by, version, warehouse_type, manager, phone, address, remark, system_no, audit_status) VALUES ('33444d1a-ac79-47fc-b803-5ba4d9e523f4', 'CK-002', '冲压区片件仓', false, true, now(), NULL, now(), NULL, 0, '半成品仓', '本地管理员', NULL, NULL, '默认仓库', 400000002, 'AUDITED');
INSERT INTO public.md_warehouse (id, code, name, allow_negative_stock, enabled, created_at, created_by, updated_at, updated_by, version, warehouse_type, manager, phone, address, remark, system_no, audit_status) VALUES ('984224b1-6eec-4716-a2e2-798ff179e0d9', 'CK-003', '焊接区片件仓', false, true, now(), NULL, now(), NULL, 0, '半成品仓', '本地管理员', NULL, NULL, '默认仓库', 400000003, 'AUDITED');
INSERT INTO public.md_warehouse (id, code, name, allow_negative_stock, enabled, created_at, created_by, updated_at, updated_by, version, warehouse_type, manager, phone, address, remark, system_no, audit_status) VALUES ('5a0bc950-6260-4159-83f8-a5fdc5f7b4fc', 'CK-004', '焊接区配件仓', false, true, now(), NULL, now(), NULL, 0, '半成品仓', '本地管理员', NULL, NULL, '默认仓库', 400000007, 'AUDITED');
INSERT INTO public.md_warehouse (id, code, name, allow_negative_stock, enabled, created_at, created_by, updated_at, updated_by, version, warehouse_type, manager, phone, address, remark, system_no, audit_status) VALUES ('dbec6092-11c9-43a5-9204-c938ad175131', 'CK-005', '安装区成品仓', false, true, now(), NULL, now(), NULL, 0, '成品仓', '本地管理员', NULL, NULL, '默认仓库', 400000008, 'AUDITED');
INSERT INTO public.md_warehouse (id, code, name, allow_negative_stock, enabled, created_at, created_by, updated_at, updated_by, version, warehouse_type, manager, phone, address, remark, system_no, audit_status) VALUES ('93fe6f3e-3105-402b-8091-4dd3117cf4b0', 'CK-006', '安装区配件仓', false, true, now(), NULL, now(), NULL, 0, '半成品仓', '本地管理员', NULL, NULL, '默认仓库', 400000009, 'AUDITED');
INSERT INTO public.md_warehouse (id, code, name, allow_negative_stock, enabled, created_at, created_by, updated_at, updated_by, version, warehouse_type, manager, phone, address, remark, system_no, audit_status) VALUES ('b246bec2-f4a8-4a3b-9666-b9c80f2c6fb8', 'CK-007', '安装区辅材仓', false, true, now(), NULL, now(), NULL, 0, '普通仓', '本地管理员', NULL, NULL, '默认仓库', 400000010, 'AUDITED');
INSERT INTO public.md_warehouse (id, code, name, allow_negative_stock, enabled, created_at, created_by, updated_at, updated_by, version, warehouse_type, manager, phone, address, remark, system_no, audit_status) VALUES ('dab7476a-f8d8-4e8e-8026-b316432e5a37', 'CK-008', '安装区毛坯仓', false, true, now(), NULL, now(), NULL, 0, '原料仓', '本地管理员', NULL, NULL, '默认仓库', 400000018, 'AUDITED');
INSERT INTO public.md_product (id, code, name, spec, unit, enabled, created_at, created_by, updated_at, updated_by, version, category, default_sale_price, short_name, barcode, brand, product_type, tax_rate, cost_price, min_sale_price, remark, is_purchase, is_sale, is_inventory, is_produce, is_subcontract, default_warehouse_code, sale_unit, purchase_unit, bom_unit, default_supplier_code, issue_warehouse_code, issue_method, default_workshop, system_no, oe_no, position_name, surface_treatment, min_stock_qty, safety_stock_qty, max_stock_qty, purchase_price, max_purchase_price, subcontract_price, wholesale_price, retail_price, net_weight, gross_weight, audit_status, drawing_file_name, drawing_file_data, image_file_names, image_file_data, product_category_id, unit_id, default_warehouse_id, default_supplier_id, default_workshop_id) VALUES ('e4c6d19f-f7e7-405d-9ce8-e18721320d35', 'CP-001', '控制臂总成', '左前 / 黑色', '只', true, now(), NULL, now(), NULL, 0, '成品总成', 86.000000, NULL, NULL, NULL, '成品', 13.0000, NULL, NULL, NULL, false, false, true, false, false, NULL, NULL, NULL, NULL, NULL, NULL, '按单领料', NULL, 100000001, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 'AUDITED', NULL, NULL, NULL, NULL, '71a19b7e-07c0-4a47-a37e-da9aa9d356e6', '7b3e69bd-9e53-44cb-b3b0-f24804bdc6dc', NULL, NULL, NULL);
INSERT INTO public.md_product (id, code, name, spec, unit, enabled, created_at, created_by, updated_at, updated_by, version, category, default_sale_price, short_name, barcode, brand, product_type, tax_rate, cost_price, min_sale_price, remark, is_purchase, is_sale, is_inventory, is_produce, is_subcontract, default_warehouse_code, sale_unit, purchase_unit, bom_unit, default_supplier_code, issue_warehouse_code, issue_method, default_workshop, system_no, oe_no, position_name, surface_treatment, min_stock_qty, safety_stock_qty, max_stock_qty, purchase_price, max_purchase_price, subcontract_price, wholesale_price, retail_price, net_weight, gross_weight, audit_status, drawing_file_name, drawing_file_data, image_file_names, image_file_data, product_category_id, unit_id, default_warehouse_id, default_supplier_id, default_workshop_id) VALUES ('79bb1659-d716-43cb-a622-f79f11aefd0f', 'CP-118', '后摆臂总成', '右后 / 银色', '只', false, now(), NULL, now(), NULL, 0, '成品总成', NULL, NULL, NULL, NULL, '成品', 13.0000, NULL, NULL, NULL, false, false, true, false, false, NULL, NULL, NULL, NULL, NULL, NULL, '按单领料', NULL, 100000002, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 'AUDITED', NULL, NULL, NULL, NULL, '71a19b7e-07c0-4a47-a37e-da9aa9d356e6', '7b3e69bd-9e53-44cb-b3b0-f24804bdc6dc', NULL, NULL, NULL);
INSERT INTO public.md_product (id, code, name, spec, unit, enabled, created_at, created_by, updated_at, updated_by, version, category, default_sale_price, short_name, barcode, brand, product_type, tax_rate, cost_price, min_sale_price, remark, is_purchase, is_sale, is_inventory, is_produce, is_subcontract, default_warehouse_code, sale_unit, purchase_unit, bom_unit, default_supplier_code, issue_warehouse_code, issue_method, default_workshop, system_no, oe_no, position_name, surface_treatment, min_stock_qty, safety_stock_qty, max_stock_qty, purchase_price, max_purchase_price, subcontract_price, wholesale_price, retail_price, net_weight, gross_weight, audit_status, drawing_file_name, drawing_file_data, image_file_names, image_file_data, product_category_id, unit_id, default_warehouse_id, default_supplier_id, default_workshop_id) VALUES ('b7b73c55-fbac-401c-b369-8c76ea596ca3', 'PJ-014', '衬套', '65mm / 加强', '件', true, now(), NULL, now(), NULL, 0, '零配件', 12.000000, NULL, NULL, NULL, '成品', 13.0000, NULL, NULL, NULL, false, false, true, false, false, NULL, NULL, NULL, NULL, NULL, NULL, '按单领料', NULL, 100000003, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 'AUDITED', NULL, NULL, NULL, NULL, 'e7486bf3-9749-4494-8d1d-56eb2e93e082', '4e83fb54-6e2e-4d1d-b11d-f6f5454ef92d', NULL, NULL, NULL);
INSERT INTO public.document_number_sequence (document_type, prefix, last_number, updated_at, id, width, description, enabled, version) VALUES ('outsourcingMaterialReturn', 'WWTL', 0, now(), '4c6f8e16-9ae6-4b32-9b4c-54e453ab00b5', 6, '委外毛坯退料', true, 0);
INSERT INTO public.document_number_sequence (document_type, prefix, last_number, updated_at, id, width, description, enabled, version) VALUES ('outsourcingPoolScrap', 'WWHX', 0, now(), 'e1e1dd2e-8512-4d19-9378-b1fa4208ad4d', 6, '对账报废核销', true, 0);
INSERT INTO public.inv_safety_stock_setting (id, product_id, warehouse_id, safety_qty, max_qty, created_at, updated_at, version) VALUES ('29461dde-db4a-4b32-98ac-acc7464f249c', '79bb1659-d716-43cb-a622-f79f11aefd0f', 'f57557d6-f827-4d43-8102-1e7207d316e2', 20.0000, 200.0000, now(), now(), 0);
INSERT INTO public.inv_safety_stock_setting (id, product_id, warehouse_id, safety_qty, max_qty, created_at, updated_at, version) VALUES ('382c6052-c892-4e92-890c-c1b303c99436', 'e4c6d19f-f7e7-405d-9ce8-e18721320d35', 'f57557d6-f827-4d43-8102-1e7207d316e2', 100.0000, 1000.0000, now(), now(), 0);
INSERT INTO public.inv_stock_balance (id, product_id, warehouse_id, qty_on_hand, qty_available, qty_reserved, unit_cost, amount, created_at, updated_at, version) VALUES ('3a9838c2-becd-4669-af50-63724abf0352', 'e4c6d19f-f7e7-405d-9ce8-e18721320d35', 'f57557d6-f827-4d43-8102-1e7207d316e2', 1280.0000, 1120.0000, 160.0000, 86.000000, 110080.00, now(), now(), 0);
INSERT INTO public.inv_stock_balance (id, product_id, warehouse_id, qty_on_hand, qty_available, qty_reserved, unit_cost, amount, created_at, updated_at, version) VALUES ('9a63c6bf-f5be-46a3-9af2-974c5a3eef67', 'b7b73c55-fbac-401c-b369-8c76ea596ca3', '33444d1a-ac79-47fc-b803-5ba4d9e523f4', 320.0000, 280.0000, 40.0000, 3.200000, 1024.00, now(), now(), 0);
INSERT INTO public.inv_stock_balance (id, product_id, warehouse_id, qty_on_hand, qty_available, qty_reserved, unit_cost, amount, created_at, updated_at, version) VALUES ('6df64cd4-7b7d-4c7e-98ab-391f3db0ce52', '79bb1659-d716-43cb-a622-f79f11aefd0f', 'f57557d6-f827-4d43-8102-1e7207d316e2', 18.0000, 12.0000, 6.0000, 92.000000, 1656.00, now(), now(), 0);
INSERT INTO public.md_product_name (id, code, name, remark, enabled, audit_status, version, created_at, updated_at) VALUES ('c6bd57fb-0f90-4322-a254-e452d4e91077', '控制臂总成', '控制臂总成', NULL, true, 'AUDITED', 0, now(), now());
INSERT INTO public.md_product_name (id, code, name, remark, enabled, audit_status, version, created_at, updated_at) VALUES ('90ad6703-8de9-4694-be88-e5caa069ac47', '后摆臂总成', '后摆臂总成', NULL, true, 'AUDITED', 0, now(), now());
INSERT INTO public.md_product_name (id, code, name, remark, enabled, audit_status, version, created_at, updated_at) VALUES ('7546fbfe-1ca3-4f2c-997b-005cc3e93c91', '衬套', '衬套', NULL, true, 'AUDITED', 0, now(), now());
INSERT INTO public.sys_list_filter_preset (id, list_key, name, query, column_filters, shared, created_by, created_at, updated_at, is_default, read_only, role_code, user_name, created_by_name) VALUES ('40e8d726-a46a-4300-bc5d-6f1cef9fdf68', 'operation-log-list', '系统默认-红冲审计', '{"action": "RED_REVERSE", "dateTo": "", "module": "SALES", "status": "成功", "keyword": "", "dateFrom": "", "operator": "", "targetType": "sales_out"}', '{}', true, NULL, now(), now(), true, true, 'ADMIN', NULL, NULL);
INSERT INTO public.sys_print_template (id, document_type, template_code, template_name, company_name, header_note, footer_note, show_signature, show_seal, is_default, enabled, created_at, updated_at, role_code, paper_size, page_orientation, margin_top_mm, margin_right_mm, margin_bottom_mm, margin_left_mm, copy_count) VALUES ('85091ef3-63fc-48f7-b058-9a76e7929ad3', 'sales-order', 'STANDARD', '标准套打模板', '博莱德机械测试账套', '会计期间 2026-06 / 业务期间 2026-06', '本单据由 JDY 推理补完 ERP 生成，请按公司制度完成签字、盖章与归档。', true, true, true, true, now(), now(), NULL, 'A4', 'PORTRAIT', 12.00, 12.00, 12.00, 12.00, 1);
INSERT INTO public.sys_print_template (id, document_type, template_code, template_name, company_name, header_note, footer_note, show_signature, show_seal, is_default, enabled, created_at, updated_at, role_code, paper_size, page_orientation, margin_top_mm, margin_right_mm, margin_bottom_mm, margin_left_mm, copy_count) VALUES ('14bfe427-14db-481f-ac3e-45f69ef03ce5', 'purchase-order', 'STANDARD', '标准套打模板', '博莱德机械测试账套', '会计期间 2026-06 / 业务期间 2026-06', '本单据由 JDY 推理补完 ERP 生成，请按公司制度完成签字、盖章与归档。', true, true, true, true, now(), now(), NULL, 'A4', 'PORTRAIT', 12.00, 12.00, 12.00, 12.00, 1);
INSERT INTO public.sys_print_template (id, document_type, template_code, template_name, company_name, header_note, footer_note, show_signature, show_seal, is_default, enabled, created_at, updated_at, role_code, paper_size, page_orientation, margin_top_mm, margin_right_mm, margin_bottom_mm, margin_left_mm, copy_count) VALUES ('785a8889-5df1-4125-93bd-802c6b577c15', 'sales-out', 'STANDARD', '标准套打模板', '博莱德机械测试账套', '会计期间 2026-06 / 业务期间 2026-06', '本单据由 JDY 推理补完 ERP 生成，请按公司制度完成签字、盖章与归档。', true, true, true, true, now(), now(), NULL, 'A4', 'PORTRAIT', 12.00, 12.00, 12.00, 12.00, 1);
INSERT INTO public.sys_print_template (id, document_type, template_code, template_name, company_name, header_note, footer_note, show_signature, show_seal, is_default, enabled, created_at, updated_at, role_code, paper_size, page_orientation, margin_top_mm, margin_right_mm, margin_bottom_mm, margin_left_mm, copy_count) VALUES ('53ae84a9-2f33-4c8b-b394-1dca7f172de3', 'purchase-in', 'STANDARD', '标准套打模板', '博莱德机械测试账套', '会计期间 2026-06 / 业务期间 2026-06', '本单据由 JDY 推理补完 ERP 生成，请按公司制度完成签字、盖章与归档。', true, true, true, true, now(), now(), NULL, 'A4', 'PORTRAIT', 12.00, 12.00, 12.00, 12.00, 1);
INSERT INTO public.sys_print_template (id, document_type, template_code, template_name, company_name, header_note, footer_note, show_signature, show_seal, is_default, enabled, created_at, updated_at, role_code, paper_size, page_orientation, margin_top_mm, margin_right_mm, margin_bottom_mm, margin_left_mm, copy_count) VALUES ('77b9152c-4ce5-4c01-ba0f-dfb3268898ef', 'material-issue', 'STANDARD', '标准套打模板', '博莱德机械测试账套', '会计期间 2026-06 / 业务期间 2026-06', '本单据由 JDY 推理补完 ERP 生成，请按公司制度完成签字、盖章与归档。', true, true, true, true, now(), now(), NULL, 'A4', 'PORTRAIT', 12.00, 12.00, 12.00, 12.00, 1);
INSERT INTO public.sys_print_template (id, document_type, template_code, template_name, company_name, header_note, footer_note, show_signature, show_seal, is_default, enabled, created_at, updated_at, role_code, paper_size, page_orientation, margin_top_mm, margin_right_mm, margin_bottom_mm, margin_left_mm, copy_count) VALUES ('4b4cbab0-1997-4002-b51e-2735cc4ba9aa', 'product-in', 'STANDARD', '标准套打模板', '博莱德机械测试账套', '会计期间 2026-06 / 业务期间 2026-06', '本单据由 JDY 推理补完 ERP 生成，请按公司制度完成签字、盖章与归档。', true, true, true, true, now(), now(), NULL, 'A4', 'PORTRAIT', 12.00, 12.00, 12.00, 12.00, 1);
SELECT pg_catalog.setval('public.md_customer_system_no_seq', 200000003, true);
SELECT pg_catalog.setval('public.md_employee_system_no_seq', 600000001, false);
SELECT pg_catalog.setval('public.md_financial_account_system_no_seq', 700000001, false);
SELECT pg_catalog.setval('public.md_product_system_no_seq', 100000003, true);
SELECT pg_catalog.setval('public.md_production_department_system_no_seq', 500000013, true);
SELECT pg_catalog.setval('public.md_supplier_system_no_seq', 300000002, true);
SELECT pg_catalog.setval('public.md_warehouse_system_no_seq', 400000018, true);

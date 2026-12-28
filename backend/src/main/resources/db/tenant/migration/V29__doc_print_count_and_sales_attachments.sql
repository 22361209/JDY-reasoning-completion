CREATE TABLE document_print_event (
    document_type varchar(64) NOT NULL,
    document_id uuid NOT NULL,
    request_id uuid NOT NULL,
    request_digest varchar(128) NOT NULL,
    printed_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (document_type, document_id, request_id)
);

CREATE TABLE sales_order_attachment (
    id uuid PRIMARY KEY,
    order_id uuid NOT NULL REFERENCES sales_order(id) ON DELETE CASCADE,
    request_id uuid NOT NULL,
    UNIQUE (order_id, request_id),
    file_name varchar(255) NOT NULL,
    content_type varchar(120) NOT NULL,
    file_size bigint NOT NULL CHECK (file_size BETWEEN 1 AND 10485760),
    storage_key varchar(255) NOT NULL UNIQUE,
    sha256 char(64) NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
    uploaded_by uuid,
    uploaded_by_name varchar(100),
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (storage_key ~ ('^' || id::text || '[.](pdf|jpg|jpeg|png|webp|xls|xlsx|doc|docx)$'))
);
CREATE INDEX idx_sales_order_attachment_order ON sales_order_attachment(order_id,created_at);

-- Keep deleted request keys until the order itself is deleted.
CREATE TABLE sales_order_attachment_request (
    order_id uuid NOT NULL REFERENCES sales_order(id) ON DELETE CASCADE,
    request_id uuid NOT NULL,
    payload_sha256 char(64) NOT NULL CHECK (payload_sha256 ~ '^[a-f0-9]{64}$'),
    file_name varchar(255) NOT NULL,
    attachment_id uuid NOT NULL UNIQUE,
    status varchar(8) NOT NULL CHECK (status IN ('ACTIVE','DELETED')),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (order_id,request_id)
);

-- Existing accounts already have a runtime role. A fresh tenant receives grants during provisioning.
DO $$
DECLARE runtime text := current_database() || '_rt';
BEGIN
    IF EXISTS (SELECT FROM pg_roles WHERE rolname=runtime) THEN
        EXECUTE format('REVOKE ALL ON sales_order_attachment_request FROM %I',runtime);
        EXECUTE format('GRANT SELECT, INSERT, TRUNCATE, UPDATE(status) ON sales_order_attachment_request TO %I',runtime);
    END IF;
END $$;

-- Preserve the original maker separately from the editable salesperson / handler.
-- Install the default after adding the column, leaving historical rows untouched.
DO $$
DECLARE doc text;
BEGIN
    FOREACH doc IN ARRAY ARRAY[
        'sales_quote', 'sales_order', 'delivery_notice', 'sales_out',
        'sales_return', 'purchase_order', 'purchase_requisition', 'purchase_plan',
        'purchase_in', 'purchase_return', 'other_stock_in', 'other_stock_out',
        'stock_transfer', 'stock_count', 'stock_count_gain', 'stock_count_loss',
        'production_plan', 'production_task', 'production_material_issue', 'production_material_return',
        'production_completion', 'production_material_scrap', 'cash_transfer', 'outsourcing_work_order',
        'outsourcing_material_issue', 'outsourcing_receipt', 'outsourcing_return', 'outsourcing_scrap',
        'outsourcing_material_return', 'outsourcing_pool_scrap'
    ] LOOP
        EXECUTE format('ALTER TABLE %I ADD COLUMN document_maker text', doc);
        EXECUTE format('ALTER TABLE %I ALTER COLUMN document_maker SET DEFAULT nullif(current_setting(''erp.document_maker'',true),'''')', doc);
    END LOOP;
END $$;

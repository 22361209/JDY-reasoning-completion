DO $$
BEGIN
    IF EXISTS (SELECT source_plan_id FROM purchase_requisition
               WHERE status <> 'VOID' AND source_plan_id IS NOT NULL
               GROUP BY source_plan_id HAVING count(*) > 1) THEN
        RAISE EXCEPTION 'Duplicate active production requisitions in %', current_database();
    END IF;
END $$;

ALTER TABLE purchase_requisition
    ADD source_type varchar(24),
    ADD remark text,
    ADD voided_at timestamptz,
    ADD void_reason text;

UPDATE purchase_requisition r
SET source_type = CASE WHEN EXISTS (
    SELECT FROM production_plan p WHERE p.id = r.source_plan_id AND p.bill_no = r.source_plan_no
        AND btrim(p.bill_no) <> ''
) AND EXISTS (SELECT FROM purchase_requisition_line l WHERE l.requisition_id = r.id)
AND NOT EXISTS (
    SELECT FROM purchase_requisition_line l WHERE l.requisition_id = r.id
    AND (l.source_plan_id IS DISTINCT FROM r.source_plan_id
        OR l.source_plan_no IS DISTINCT FROM r.source_plan_no)
) THEN 'PRODUCTION_PLAN' ELSE 'LEGACY_UNKNOWN' END;

ALTER TABLE purchase_requisition
    ALTER source_type SET NOT NULL,
    ADD CONSTRAINT purchase_requisition_source CHECK (
        source_type = 'LEGACY_UNKNOWN'
        OR (source_type = 'MANUAL' AND source_plan_id IS NULL AND source_plan_no IS NULL)
        OR (source_type = 'PRODUCTION_PLAN' AND source_plan_id IS NOT NULL
            AND nullif(btrim(source_plan_no),'') IS NOT NULL));
CREATE UNIQUE INDEX purchase_requisition_active_plan ON purchase_requisition(source_plan_id)
    WHERE status <> 'VOID' AND source_plan_id IS NOT NULL;

ALTER TABLE purchase_requisition_line ADD need_date date, ADD line_remark varchar(200);

ALTER TABLE purchase_plan
    ADD retired_at timestamptz, ADD retired_by uuid, ADD retire_reason text,
    ADD CONSTRAINT purchase_plan_retirement CHECK (
        num_nonnulls(retired_at, retired_by, retire_reason) IN (0,3)
        AND (retire_reason IS NULL OR btrim(retire_reason) <> ''));

ALTER TABLE purchase_order_line
    ADD source_requisition_line_id uuid REFERENCES purchase_requisition_line(id) ON DELETE RESTRICT,
    ADD CONSTRAINT purchase_order_requisition_identity CHECK (source_requisition_line_id IS NULL OR (
        nullif(btrim(source_requisition_no),'') IS NOT NULL AND source_requisition_line_no IS NOT NULL
        AND source_requisition_line_no > 0 AND source_purchase_plan_id IS NULL
        AND source_purchase_plan_line_id IS NULL AND source_purchase_plan_no IS NULL
        AND source_purchase_plan_line_no IS NULL));
CREATE INDEX purchase_order_requisition_id ON purchase_order_line(source_requisition_line_id);
CREATE INDEX purchase_order_requisition_source ON purchase_order_line(source_requisition_no, source_requisition_line_no);
CREATE INDEX purchase_order_due ON purchase_order_line(plan_delivery_date, id);

DO $$
DECLARE
    t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['purchase_order','purchase_in','purchase_return'] LOOP
        EXECUTE format('ALTER TABLE %I ADD supplier_code_snapshot varchar(80), ADD supplier_name_snapshot varchar(200)', t);
    END LOOP;
    FOREACH t IN ARRAY ARRAY['purchase_requisition','purchase_requisition_line','purchase_order','purchase_in','purchase_return'] LOOP
        EXECUTE format('ALTER TABLE %I ADD supplier_snapshot_origin varchar(24) NOT NULL DEFAULT ''LEGACY_UNKNOWN''
            CHECK (supplier_snapshot_origin IN (''CAPTURED'',''INHERITED'',''LEGACY_UNKNOWN'',''NOT_APPLICABLE''))', t);
        EXECUTE format('UPDATE %I SET supplier_snapshot_origin = ''NOT_APPLICABLE''
            WHERE supplier_id IS NULL AND supplier_code_snapshot IS NULL AND supplier_name_snapshot IS NULL', t);
    END LOOP;
    FOREACH t IN ARRAY ARRAY['purchase_requisition_line','purchase_order_line','purchase_in_line','purchase_return_line'] LOOP
        EXECUTE format('ALTER TABLE %I ADD warehouse_code_snapshot varchar(80), ADD warehouse_name_snapshot varchar(200),
            ADD warehouse_snapshot_origin varchar(24) NOT NULL DEFAULT ''LEGACY_UNKNOWN''
            CHECK (warehouse_snapshot_origin IN (''CAPTURED'',''INHERITED'',''LEGACY_UNKNOWN'',''NOT_APPLICABLE''))', t);
        EXECUTE format('UPDATE %I SET warehouse_snapshot_origin = ''NOT_APPLICABLE'' WHERE warehouse_id IS NULL', t);
    END LOOP;
END $$;

CREATE FUNCTION public.purchase_txn_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    IF TG_OP <> 'INSERT' AND upper(split_part(btrim(OLD.source_bill_type), ':', 1)) IN ('PURCHASE_IN','PURCHASE_RETURN') THEN
        RAISE EXCEPTION 'Purchase stock history is immutable' USING ERRCODE = '23514';
    END IF;
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    IF upper(split_part(btrim(NEW.source_bill_type), ':', 1)) IN ('PURCHASE_IN','PURCHASE_RETURN')
       AND (TG_OP = 'UPDATE' OR NEW.unit_cost IS NOT NULL OR NEW.amount IS DISTINCT FROM 0) THEN
        RAISE EXCEPTION 'Only quantity-only purchase inserts are allowed' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.purchase_txn_guard() FROM PUBLIC;
CREATE TRIGGER purchase_txn_guard BEFORE INSERT OR UPDATE OR DELETE ON inv_stock_txn
    FOR EACH ROW EXECUTE FUNCTION public.purchase_txn_guard();

CREATE UNIQUE INDEX purchase_command_request ON sys_operation_log
    (account_set_id, operated_by, target_type, action_code, (after_state->>'requestId'))
    WHERE module_code = 'PURCHASE' AND success AND after_state->>'requestId' IS NOT NULL;

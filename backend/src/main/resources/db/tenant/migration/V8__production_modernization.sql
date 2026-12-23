-- Existing rows retain policy 1. Never infer historical names from live masters.
ALTER TABLE production_plan
    ADD version bigint NOT NULL DEFAULT 0 CHECK (version >= 0),
    ADD close_status text NOT NULL DEFAULT 'OPEN' CHECK (close_status IN ('OPEN','CLOSED')),
    ADD frozen_status text NOT NULL DEFAULT 'NORMAL' CHECK (frozen_status IN ('NORMAL','FROZEN')),
    ADD close_reason text, ADD frozen_reason text,
    ADD closed_by uuid, ADD closed_at timestamptz, ADD frozen_by uuid, ADD frozen_at timestamptz,
    ADD voided_at timestamptz, ADD void_reason text, ADD void_verified_username text, ADD void_verified_at timestamptz,
    ADD plan_mode text NOT NULL DEFAULT 'STANDARD' CHECK (plan_mode IN ('STANDARD','URGENT','TRIAL')),
    ADD plan_reason text, ADD bom_revision text;

ALTER TABLE production_plan_line
    ADD line_close_status text NOT NULL DEFAULT 'OPEN' CHECK (line_close_status IN ('OPEN','CLOSED')),
    ADD line_frozen_status text NOT NULL DEFAULT 'NORMAL' CHECK (line_frozen_status IN ('NORMAL','FROZEN')),
    ADD line_close_reason text, ADD line_frozen_reason text,
    ADD source_sales_order_id uuid REFERENCES sales_order(id) ON DELETE RESTRICT,
    ADD source_sales_order_no text,
    ADD source_sales_order_line_id uuid REFERENCES sales_order_line(id) ON DELETE RESTRICT,
    ADD CHECK (num_nonnulls(source_sales_order_id,source_sales_order_no,source_sales_order_line_id) = 0
        OR (num_nonnulls(source_sales_order_id,source_sales_order_no,source_sales_order_line_id) = 3
            AND btrim(source_sales_order_no) <> '')),
    ADD priority integer NOT NULL DEFAULT 0,
    ADD decouple_snapshot jsonb, ADD release_plan_snapshot jsonb, ADD bom_revision text,
    ADD UNIQUE (plan_id,id);
CREATE INDEX production_sales_line ON production_plan_line(source_sales_order_line_id);
CREATE INDEX production_delivery ON production_plan_line(plan_delivery_date,priority);

ALTER TABLE production_completion ADD mold_no text;
ALTER TABLE production_completion_line
    ADD scrap_qty numeric(18,4) NOT NULL DEFAULT 0 CHECK (scrap_qty >= 0),
    ADD scrap_reason text,
    ADD rework_pending_qty numeric(18,4) NOT NULL DEFAULT 0 CHECK (rework_pending_qty >= 0),
    ADD consumption_detail jsonb,
    ADD is_final_scrap_output boolean NOT NULL DEFAULT false,
    ADD CHECK (qty > 0 OR (qty = 0 AND scrap_qty > 0) OR (qty < 0 AND rework_pending_qty = 0 AND scrap_qty = 0 AND NOT is_final_scrap_output)),
    ADD CHECK (NOT is_final_scrap_output OR scrap_qty > 0),
    ADD UNIQUE (completion_id,id);

ALTER TABLE production_task
    ADD due_date date, ADD workshop_id uuid REFERENCES md_production_department(id),
    ADD policy_version integer NOT NULL DEFAULT 1 CHECK (policy_version >= 1),
    ADD bom_revision text,
    ADD source_scrap_completion_id uuid REFERENCES production_completion(id) ON DELETE RESTRICT,
    ADD source_scrap_completion_line_id uuid,
    ADD FOREIGN KEY (source_scrap_completion_id,source_scrap_completion_line_id)
        REFERENCES production_completion_line(completion_id,id) MATCH FULL ON DELETE RESTRICT,
    DROP CONSTRAINT ck_production_task_source_shape,
    ADD CONSTRAINT ck_production_task_source_shape CHECK (
        (source_kind = 'SCRAP_REPLENISH' AND source_scrap_completion_id IS NOT NULL
          AND parent_task_id IS NULL AND source_level = 0)
        OR (source_scrap_completion_id IS NULL AND (
            (source_kind = 'BOM_CHILD' AND parent_task_id IS NOT NULL AND source_bom_line_id IS NOT NULL AND source_level > 0)
            OR (source_kind IN ('MANUAL','PLAN_ROOT') AND parent_task_id IS NULL AND source_level = 0)))),
    ADD CONSTRAINT production_task_plan_pair FOREIGN KEY (plan_id,plan_line_id)
        REFERENCES production_plan_line(plan_id,id) ON DELETE RESTRICT NOT VALID,
    ADD CONSTRAINT production_task_plan_owner CHECK (plan_line_id IS NULL OR plan_id IS NOT NULL) NOT VALID;
DO $$
BEGIN
    IF EXISTS (SELECT FROM production_task t WHERE plan_line_id IS NOT NULL AND NOT EXISTS
        (SELECT FROM production_plan_line l WHERE (l.plan_id,l.id)=(t.plan_id,t.plan_line_id))) THEN
        RAISE WARNING 'Legacy production task links require review. New writes are constrained.';
    ELSE
        ALTER TABLE production_task VALIDATE CONSTRAINT production_task_plan_pair;
        ALTER TABLE production_task VALIDATE CONSTRAINT production_task_plan_owner;
    END IF;
END $$;
CREATE INDEX production_task_schedule ON production_task(workshop_id,status,due_date);
CREATE INDEX production_active_root ON production_task(plan_line_id) WHERE status <> 'VOID' AND parent_task_id IS NULL;
CREATE INDEX production_replenish ON production_task(source_scrap_completion_line_id);
CREATE INDEX production_request_task ON purchase_requisition_line(source_task_id);

DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['prod_bom_line','production_task_material_snapshot'] LOOP
        EXECUTE format($ddl$ALTER TABLE %I
            ADD issue_strategy text NOT NULL DEFAULT 'ISSUE' CHECK (issue_strategy IN ('ISSUE','BACKFLUSH','COMMON')),
            ADD qty_numerator numeric(38,0) CHECK (qty_numerator >= 0),
            ADD qty_denominator numeric(38,0) CHECK (qty_denominator > 0),
            ADD CHECK ((qty_numerator IS NULL) = (qty_denominator IS NULL)),
            ADD reconciled_qty numeric(18,4) NOT NULL DEFAULT 0 CHECK (reconciled_qty >= 0),
            ADD decouple_mode text$ddl$, t);
    END LOOP;
END $$;
ALTER TABLE production_task_material_snapshot ADD fixed_loss_qty numeric, ADD loss_rate numeric, ADD bom_revision text;

ALTER TABLE production_material_issue
    ADD issue_type text NOT NULL DEFAULT 'MANUAL' CHECK (issue_type IN ('MANUAL','BACKFLUSH','SUPPLEMENT')),
    ADD backflush_completion_id uuid REFERENCES production_completion(id) ON DELETE RESTRICT,
    ADD CHECK ((issue_type='BACKFLUSH') = (backflush_completion_id IS NOT NULL)),
    ADD supplement_reason text, ADD approved_supplement_limit numeric(18,4) CHECK (approved_supplement_limit >= 0);
CREATE UNIQUE INDEX production_backflush_once ON production_material_issue(backflush_completion_id)
    WHERE status <> 'VOID' AND issue_type='BACKFLUSH';
ALTER TABLE production_material_issue_line ADD heat_lot_no text;
ALTER TABLE production_material_scrap ADD remark text;

DO $$
DECLARE t text; field text; fields text[];
BEGIN
    FOR t,fields IN SELECT * FROM (VALUES
        ('production_plan',ARRAY['warehouse','department','operator','auditor','product','bom']),
        ('production_plan_line',ARRAY['warehouse','department','product','bom']),
        ('production_task',ARRAY['warehouse','workshop','department','operator','auditor','product','bom']),
        ('prod_bom_line',ARRAY['issue_warehouse']),
        ('production_task_material_snapshot',ARRAY['issue_warehouse','product','bom']),
        ('production_material_issue',ARRAY['workshop','operator','auditor']),
        ('production_material_return',ARRAY['workshop','operator','auditor']),
        ('production_material_scrap',ARRAY['workshop','operator','auditor']),
        ('production_completion',ARRAY['workshop','operator','auditor']),
        ('production_material_issue_line',ARRAY['warehouse','product']),
        ('production_material_return_line',ARRAY['warehouse','product']),
        ('production_material_scrap_line',ARRAY['source_warehouse','target_warehouse','product']),
        ('production_completion_line',ARRAY['warehouse','product'])
    ) AS snapshots(tbl,cols) LOOP
        FOREACH field IN ARRAY fields LOOP
            EXECUTE format($ddl$ALTER TABLE %I ADD COLUMN IF NOT EXISTS %I text,
                ADD COLUMN IF NOT EXISTS %I text,
                ADD %I text NOT NULL DEFAULT 'LEGACY_UNKNOWN'
                    CHECK (%I IN ('CAPTURED','INHERITED','LEGACY_UNKNOWN','NOT_APPLICABLE'))$ddl$,
                t,field||'_code_snapshot',field||'_name_snapshot',field||'_snapshot_origin',field||'_snapshot_origin');
        END LOOP;
    END LOOP;
END $$;

-- Only new origin metadata changes. Missing references are not lost historical names.
UPDATE prod_bom_line SET issue_warehouse_snapshot_origin='NOT_APPLICABLE' WHERE issue_warehouse_id IS NULL;
UPDATE production_task_material_snapshot SET issue_warehouse_snapshot_origin='NOT_APPLICABLE' WHERE issue_warehouse_id IS NULL;
UPDATE production_material_scrap_line SET target_warehouse_snapshot_origin='NOT_APPLICABLE' WHERE target_warehouse_id IS NULL;

-- Filling on explicit attribute updates would replace a mirrored historical NULL with today's value.
-- Preserve the original insert and product-change behavior on these production tables only.
DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['production_plan','production_task','production_task_material_snapshot',
                             'production_material_issue_line','production_completion_line'] LOOP
        EXECUTE format('CREATE OR REPLACE TRIGGER trg_fill_product_material_snapshot_attrs
            BEFORE INSERT OR UPDATE OF product_id ON %I FOR EACH ROW
            EXECUTE FUNCTION public.fill_product_material_snapshot_attrs()',t);
    END LOOP;
END $$;

CREATE UNIQUE INDEX production_command_request ON sys_operation_log
    (account_set_id,operated_by,target_type,action_code,(after_state->>'requestId'))
    WHERE module_code='PRODUCTION' AND success AND after_state->>'requestId' IS NOT NULL;

CREATE UNIQUE INDEX production_reverse_once ON inv_stock_txn(reversal_of_txn_id)
    WHERE reversal_of_txn_id IS NOT NULL AND upper(split_part(btrim(source_bill_type),':',1)) IN
        ('PRODUCTION_MATERIAL_ISSUE','PRODUCTION_MATERIAL_RETURN','PRODUCTION_MATERIAL_SCRAP','PRODUCTION_COMPLETION');

CREATE FUNCTION public.production_txn_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_catalog AS $$
DECLARE
    kinds constant text[] := ARRAY['PRODUCTION_MATERIAL_ISSUE','PRODUCTION_MATERIAL_RETURN',
                                   'PRODUCTION_MATERIAL_SCRAP','PRODUCTION_COMPLETION'];
    kind text := upper(split_part(btrim(NEW.source_bill_type),':',1));
    valid boolean;
    expected_forward_txn_type text;
BEGIN
    IF TG_OP <> 'INSERT' THEN
        IF upper(split_part(btrim(OLD.source_bill_type),':',1)) = ANY(kinds) OR kind = ANY(kinds) THEN
            RAISE EXCEPTION 'Immutable production posting' USING ERRCODE='23514';
        END IF;
        IF TG_OP='DELETE' THEN RETURN OLD; END IF;
        RETURN NEW;
    END IF;
    IF kind = ANY(kinds) THEN
        IF NEW.unit_cost IS NOT NULL OR NEW.amount IS DISTINCT FROM 0 OR NEW.qty_delta IN (0,'NaN'::numeric)
            OR NEW.trace_quality IS DISTINCT FROM 'EXACT' OR NEW.source_bill_line_id IS NULL
            OR NEW.posting_action IS NULL OR NEW.posting_action NOT IN ('AUDIT','REVERSE','RED_AUDIT','RED_REVERSE')
            OR (NEW.posting_action LIKE 'RED_%' AND kind IN ('PRODUCTION_MATERIAL_RETURN','PRODUCTION_MATERIAL_SCRAP'))
            OR (NEW.posting_action IN ('REVERSE','RED_REVERSE')) <> (NEW.reversal_of_txn_id IS NOT NULL) THEN
            RAISE EXCEPTION 'Invalid production posting' USING ERRCODE='23514';
        END IF;
        IF (NEW.qty_delta > 0) IS DISTINCT FROM
            ((kind <> 'PRODUCTION_MATERIAL_ISSUE') = (NEW.posting_action IN ('AUDIT','RED_REVERSE'))) THEN
            RAISE EXCEPTION 'Invalid production direction' USING ERRCODE='23514';
        END IF;
        IF NEW.reversal_of_txn_id IS NOT NULL THEN
            expected_forward_txn_type := regexp_replace(NEW.txn_type, '_REVERSE$', '');
            -- Only an unambiguous historical header may be reversed. Missing or ambiguous
            -- links require manual reconciliation or a separate red document.
            SELECT count(*) = 1 AND bool_or(orig.id = NEW.reversal_of_txn_id) INTO valid
            FROM public.inv_stock_txn orig
            WHERE (orig.source_bill_id,orig.source_bill_no,orig.source_bill_date,orig.product_id,orig.warehouse_id,orig.qty_delta)
                =(NEW.source_bill_id,NEW.source_bill_no,NEW.source_bill_date,NEW.product_id,NEW.warehouse_id,-NEW.qty_delta)
              AND orig.posting_action=CASE NEW.posting_action WHEN 'REVERSE' THEN 'AUDIT' ELSE 'RED_AUDIT' END
              AND orig.txn_type=expected_forward_txn_type AND orig.reversal_of_txn_id IS NULL
              AND (
                  (orig.trace_quality='EXACT' AND orig.id=NEW.reversal_of_txn_id
                   AND orig.source_bill_type=NEW.source_bill_type AND orig.source_bill_line_id=NEW.source_bill_line_id)
                  OR (orig.trace_quality='HEADER_ONLY' AND orig.source_bill_line_id IS NULL
                      AND orig.source_bill_type IN (expected_forward_txn_type || ':' || btrim(NEW.source_bill_no),
                          kind || CASE WHEN NEW.posting_action='RED_REVERSE' THEN '_RED' ELSE '' END || ':' || btrim(NEW.source_bill_no))
                      AND EXISTS (SELECT FROM public.inv_stock_txn target
                                  WHERE target.id=NEW.reversal_of_txn_id AND target.trace_quality='HEADER_ONLY')
                      AND NOT EXISTS (SELECT FROM public.inv_stock_txn rev WHERE rev.reversal_of_txn_id=orig.id))
              );
            IF NOT valid OR NEW.txn_type !~ '_REVERSE$' THEN
                RAISE EXCEPTION 'Invalid production reversal' USING ERRCODE='23514';
            END IF;
        END IF;
        SELECT EXISTS (
            SELECT FROM (
                SELECT issue_id AS head,id,product_id,warehouse_id,qty FROM production_material_issue_line
                    WHERE kind='PRODUCTION_MATERIAL_ISSUE'
                UNION ALL SELECT return_id,id,product_id,warehouse_id,qty FROM production_material_return_line
                    WHERE kind='PRODUCTION_MATERIAL_RETURN'
                UNION ALL SELECT scrap_id,id,product_id,target_warehouse_id,scrap_qty FROM production_material_scrap_line
                    WHERE kind='PRODUCTION_MATERIAL_SCRAP' AND is_stock_in
                UNION ALL SELECT completion_id,id,product_id,warehouse_id,qty FROM production_completion_line
                    WHERE kind='PRODUCTION_COMPLETION'
            ) l WHERE (qty < 0) = (NEW.posting_action IN ('RED_AUDIT','RED_REVERSE'))
                AND (head,id,product_id,warehouse_id,abs(qty)) =
                (NEW.source_bill_id,NEW.source_bill_line_id,NEW.product_id,NEW.warehouse_id,abs(NEW.qty_delta))
        ) INTO valid;
        IF NOT valid THEN RAISE EXCEPTION 'Invalid production source' USING ERRCODE='23514'; END IF;
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.production_txn_guard() FROM PUBLIC;
CREATE TRIGGER production_txn_guard BEFORE INSERT OR UPDATE OR DELETE ON inv_stock_txn
    FOR EACH ROW EXECUTE FUNCTION public.production_txn_guard();

-- Check the original parent before PostgreSQL can cascade or clear references.
CREATE FUNCTION public.production_history_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_catalog AS $$
BEGIN
    IF (TG_TABLE_NAME='production_task' AND (
        EXISTS (SELECT FROM purchase_requisition_line WHERE source_task_id=OLD.id)
        OR EXISTS (SELECT FROM production_task WHERE (parent_task_id=OLD.id OR root_task_id=OLD.id) AND id<>OLD.id)
        OR EXISTS (SELECT FROM production_task_material_snapshot WHERE task_id=OLD.id)
    )) OR (TG_TABLE_NAME='production_plan' AND EXISTS (
        SELECT FROM production_plan_line WHERE plan_id=OLD.id
    )) OR EXISTS (
        SELECT FROM inv_stock_txn WHERE source_bill_id=OLD.id OR source_bill_line_id=OLD.id
    ) OR (TG_TABLE_NAME='prod_bom_line' AND (
        EXISTS (SELECT FROM outsourcing_work_order_component WHERE source_bom_line_id=OLD.id)
        OR EXISTS (SELECT FROM purchase_requisition_line WHERE source_bom_line_id=OLD.id)
        OR EXISTS (SELECT FROM production_task_material_snapshot WHERE source_bom_line_id=OLD.id)
    )) OR (TG_TABLE_NAME='production_material_issue_line' AND (
        EXISTS (SELECT FROM production_material_return_line WHERE source_issue_line_id=OLD.id)
        OR EXISTS (SELECT FROM production_material_scrap_line WHERE source_issue_line_id=OLD.id)
    )) OR (TG_TABLE_NAME='production_material_issue' AND EXISTS (
        SELECT FROM production_material_scrap WHERE source_issue_id=OLD.id
    )) THEN
        RAISE EXCEPTION 'Production history referenced' USING ERRCODE='23503';
    END IF;
    RETURN OLD;
END $$;
REVOKE ALL ON FUNCTION public.production_history_guard() FROM PUBLIC;
DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['production_plan','production_task','prod_bom_line',
        'production_material_issue','production_material_issue_line','production_material_return',
        'production_material_return_line','production_material_scrap','production_material_scrap_line',
        'production_completion','production_completion_line'] LOOP
        EXECUTE format('CREATE TRIGGER production_history_guard BEFORE DELETE ON %I
            FOR EACH ROW EXECUTE FUNCTION public.production_history_guard()',t);
    END LOOP;
END $$;

-- Run as the migration owner in the caller's transaction. Never grant table TRUNCATE to runtime.
CREATE FUNCTION public.reset_opening_postings(account uuid, dbid uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    PERFORM 1 FROM public.tenant_runtime_state WHERE singleton_key AND account_set_id=account
        AND database_id=dbid AND NOT inventory_opening_locked AND first_formal_stock_at IS NULL FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Opening locked' USING ERRCODE='23514'; END IF;
    LOCK TABLE public.inv_stock_txn IN ACCESS EXCLUSIVE MODE;
    IF EXISTS (SELECT FROM public.inv_stock_txn WHERE trace_quality IS DISTINCT FROM 'TEST'
        AND (txn_type IS DISTINCT FROM 'OPENING_STOCK' OR source_bill_type IS DISTINCT FROM 'OPENING_STOCK')) THEN
        RAISE EXCEPTION 'Formal postings exist' USING ERRCODE='23514';
    END IF;
    TRUNCATE TABLE public.inv_stock_txn;
END $$;
REVOKE ALL ON FUNCTION public.reset_opening_postings(uuid,uuid) FROM PUBLIC;

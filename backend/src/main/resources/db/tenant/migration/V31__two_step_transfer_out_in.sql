-- Keep dispatch facts immutable across re-audit. A new audit creates new line identities.
CREATE TABLE inv_transfer_bill (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    kind text NOT NULL CHECK (kind IN ('OUT','IN')),
    bill_no text NOT NULL UNIQUE,
    bill_date date NOT NULL,
    dispatch_id uuid REFERENCES inv_transfer_dispatch,
    source_id uuid NOT NULL REFERENCES md_warehouse,
    target_id uuid NOT NULL REFERENCES md_warehouse,
    actor uuid NOT NULL, maker text NOT NULL, remark text NOT NULL DEFAULT '',
    status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','AUDITED','DELETED')),
    version bigint NOT NULL DEFAULT 0, revision bigint NOT NULL DEFAULT 0,
    editor uuid, lease uuid, expires_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CHECK (source_id <> target_id),
    CHECK ((kind='IN')=(dispatch_id IS NOT NULL))
);
CREATE INDEX transfer_receipts ON inv_transfer_bill(dispatch_id,status);
CREATE INDEX transfer_list ON inv_transfer_bill(kind,created_at DESC);

CREATE TABLE inv_transfer_item (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    bill_id uuid NOT NULL REFERENCES inv_transfer_bill,
    revision bigint NOT NULL, line_no integer NOT NULL,
    dispatch_line_id uuid REFERENCES inv_transfer_dispatch_line,
    product_id uuid NOT NULL REFERENCES md_product,
    code text NOT NULL, name text NOT NULL, spec text, unit text,
    qty numeric(18,4) NOT NULL CHECK (qty<'NaN'),
    confirm_shortage boolean NOT NULL DEFAULT false,
    CHECK ((qty>0 AND NOT confirm_shortage) OR
           (qty=0 AND confirm_shortage AND dispatch_line_id IS NOT NULL AND due IS NOT NULL AND due>0)),
    due numeric(18,4) CHECK (due>=qty AND due<'NaN'), remark text NOT NULL,
    UNIQUE(bill_id,revision,line_no), UNIQUE(bill_id,revision,dispatch_line_id)
);

-- Preserve the V19 one-shot variance records. New split receipts keep the remainder in transit.
DO $$
DECLARE rule_name name;
BEGIN
    SELECT conname INTO STRICT rule_name FROM pg_constraint
      WHERE conrelid='inv_transfer_dispatch_line'::regclass AND contype='c'
        AND pg_get_constraintdef(oid) LIKE '%RECEIVED_WITH_VARIANCE%';
    EXECUTE format('ALTER TABLE inv_transfer_dispatch_line DROP CONSTRAINT %I',rule_name);
END $$;
ALTER TABLE inv_transfer_dispatch_line
    DROP COLUMN in_transit,
    ADD COLUMN dispatch_amount numeric(18,2),
    ADD COLUMN remaining_amount numeric(18,2),
    ADD COLUMN dispatch_unknown_qty numeric(18,4) NOT NULL DEFAULT 0,
    ADD COLUMN remaining_unknown_qty numeric(18,4) NOT NULL DEFAULT 0,
    ADD CONSTRAINT transfer_unknown CHECK (dispatch_unknown_qty BETWEEN 0 AND qty
        AND remaining_unknown_qty BETWEEN 0 AND dispatch_unknown_qty),
    ADD COLUMN short_confirmed boolean NOT NULL DEFAULT false,
    ADD CONSTRAINT transfer_amount CHECK (
        (dispatch_amount IS NULL)=(remaining_amount IS NULL)
        AND remaining_amount BETWEEN 0 AND dispatch_amount),
    ADD COLUMN settled numeric(18,4) NOT NULL DEFAULT 0 CHECK (settled>=0 AND settled<'NaN');
ALTER TABLE inv_transfer_dispatch_line
    ADD COLUMN in_transit numeric(18,4) GENERATED ALWAYS AS
        (CASE WHEN state='DISPATCHED_IN_TRANSIT' THEN qty-received-settled ELSE 0 END) STORED,
    ADD CONSTRAINT transfer_progress CHECK (
        (state IN ('DRAFT','CANCELLED') AND received=0 AND settled=0)
        OR (state='DISPATCHED_IN_TRANSIT' AND received>=0 AND received+settled<qty)
        OR (state='RECEIVED' AND received=qty AND settled=0)
        OR (state='RECEIVED_WITH_VARIANCE' AND (received>0 OR short_confirmed) AND received<qty AND received+settled<=qty)
    );

-- Legacy ZT lines only recorded a price. Seed the open exposure once at upgrade.
UPDATE inv_transfer_dispatch_line l SET dispatch_amount=round(qty*unit_cost,2),
    remaining_amount=round(unit_cost*CASE WHEN state='RECEIVED_WITH_VARIANCE'
        THEN coalesce((SELECT variance_pending FROM inv_transfer_variance_case WHERE line_id=l.id),0)
        ELSE in_transit END,2)
WHERE unit_cost IS NOT NULL;
UPDATE inv_transfer_dispatch_line l SET dispatch_unknown_qty=qty,
    remaining_unknown_qty=CASE WHEN state='RECEIVED_WITH_VARIANCE'
        THEN coalesce((SELECT variance_pending FROM inv_transfer_variance_case WHERE line_id=l.id),0)
        ELSE in_transit END
WHERE unit_cost IS NULL AND state<>'DRAFT';
ALTER TABLE inv_transfer_variance_action
    ADD COLUMN loss_amount numeric(18,2),
    ADD COLUMN loss_known_amount numeric(18,2),
    ADD COLUMN loss_unknown_qty numeric(18,4);

-- Signed components are independent of the displayed amount, which stays NULL for a mixed movement.
ALTER TABLE inv_stock_txn
    ADD COLUMN transfer_reserved_at_receipt numeric(18,4),
    ADD COLUMN transfer_known_amount numeric(18,2),
    ADD COLUMN transfer_unknown_qty numeric(18,4),
    ADD COLUMN transfer_prior_amount numeric(18,2),
    ADD COLUMN transfer_prior_unknown_qty numeric(18,4),
    ADD COLUMN transfer_prior_unit numeric(18,6),
    ADD CONSTRAINT transfer_components CHECK (
        (transfer_known_amount IS NULL AND transfer_unknown_qty IS NULL)
        OR (transfer_known_amount IS NOT NULL AND transfer_unknown_qty IS NOT NULL
            AND transfer_unknown_qty BETWEEN least(qty_delta,0) AND greatest(qty_delta,0))
    );

-- Keep the known subtotal separate while unpriced stock makes the displayed average unknown.
ALTER TABLE inv_stock_balance
    ADD COLUMN mixed_known_unit numeric(18,6),
    ADD COLUMN mixed_known_amount numeric(18,2),
    ADD COLUMN mixed_unknown_qty numeric(18,4);

CREATE OR REPLACE FUNCTION public.reset_opening_postings(account uuid, dbid uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    PERFORM 1 FROM public.tenant_runtime_state WHERE singleton_key AND account_set_id=account
        AND database_id=dbid AND NOT inventory_opening_locked AND first_formal_stock_at IS NULL FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Opening locked' USING ERRCODE='23514'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended(current_database(),220));
    LOCK TABLE public.inv_stock_txn IN ACCESS EXCLUSIVE MODE;
    IF EXISTS (SELECT FROM public.inv_stock_txn WHERE trace_quality IS DISTINCT FROM 'TEST'
        AND (txn_type IS DISTINCT FROM 'OPENING_STOCK' OR source_bill_type IS DISTINCT FROM 'OPENING_STOCK')) THEN
        RAISE EXCEPTION 'Formal postings exist' USING ERRCODE='23514';
    END IF;
    IF EXISTS (SELECT FROM public.inv_transfer_dispatch_line WHERE state='DISPATCHED_IN_TRANSIT')
       OR EXISTS (SELECT FROM public.inv_transfer_variance_case WHERE closed_at IS NULL) THEN
        RAISE EXCEPTION 'Unsettled transfers exist' USING ERRCODE='23514';
    END IF;
    TRUNCATE TABLE public.inv_transfer_item, public.inv_transfer_bill, public.inv_transfer_journal, public.inv_transfer_scan_ticket,
        public.inv_transfer_variance_action, public.inv_transfer_variance_case,
        public.inv_transfer_dispatch_line, public.inv_transfer_dispatch,
        public.production_relay_station, public.production_relay_alert_edge;
    TRUNCATE TABLE public.inv_stock_txn;
    TRUNCATE TABLE public.collab_event, public.urgent_watch, public.collab_task;
END $$;

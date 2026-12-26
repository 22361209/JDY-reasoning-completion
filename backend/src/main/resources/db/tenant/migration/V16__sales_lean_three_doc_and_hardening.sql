-- Bind legacy lines only where document, party, product and warehouse agree.
ALTER TABLE sales_order_line
 ADD COLUMN line_closed boolean NOT NULL DEFAULT false,
 ADD COLUMN closed_short_qty numeric(18,4) NOT NULL DEFAULT 0 CHECK(closed_short_qty>=0),
 ADD COLUMN reship_qty numeric(18,4) NOT NULL DEFAULT 0 CHECK(reship_qty>=0);
ALTER TABLE delivery_notice_line
 ADD COLUMN source_order_id uuid,
 ADD COLUMN source_order_line_id uuid,
 ADD COLUMN picking_qty numeric(18,4) NOT NULL DEFAULT 0 CHECK(picking_qty>=0),
 ADD COLUMN packed_qty numeric(18,4) NOT NULL DEFAULT 0 CHECK(packed_qty>=0),
 ADD COLUMN released_qty numeric(18,4) NOT NULL DEFAULT 0 CHECK(released_qty>=0),
 ADD COLUMN manual_released_qty numeric(18,4) NOT NULL DEFAULT 0 CHECK(manual_released_qty BETWEEN 0 AND released_qty),
 ADD COLUMN carton_count integer NOT NULL DEFAULT 0 CHECK(carton_count>=0),
 ADD COLUMN shipping_mark text,
 ADD COLUMN short_close_mode text CHECK(short_close_mode = 'SHORT_RELEASE_TO_ORDER'),
 ADD COLUMN line_closed boolean NOT NULL DEFAULT false,
 ADD CONSTRAINT notice_pair CHECK((source_order_id IS NULL)=(source_order_line_id IS NULL)),
 ADD CONSTRAINT notice_stages CHECK(picking_qty+packed_qty+released_qty<=greatest(qty,0)
    AND (NOT line_closed OR picking_qty+packed_qty=0));
ALTER TABLE sales_out_line
 ADD COLUMN source_notice_id uuid,
 ADD COLUMN legacy_direct boolean NOT NULL DEFAULT false,
 ADD CONSTRAINT legacy_direct_no_notice CHECK(NOT legacy_direct OR
   (source_delivery_notice_no IS NULL AND source_delivery_line_no IS NULL AND source_notice_id IS NULL AND source_notice_line_id IS NULL)),
 ADD COLUMN source_notice_line_id uuid,
 ADD COLUMN urgent_direct_ship boolean NOT NULL DEFAULT false,
 ADD COLUMN urgent_direct_qty numeric(18,4) NOT NULL DEFAULT 0 CHECK(urgent_direct_qty BETWEEN 0 AND abs(qty)),
 ADD COLUMN released_picking numeric(18,4) NOT NULL DEFAULT 0 CHECK(released_picking>=0),
 ADD COLUMN released_packed numeric(18,4) NOT NULL DEFAULT 0 CHECK(released_packed>=0),
 ADD COLUMN short_resolution text CHECK(short_resolution IN ('SHORT_RELEASE_TO_ORDER','EXPORT_HOLD_CONTAINER')),
 ADD CONSTRAINT out_pair CHECK((source_notice_id IS NULL)=(source_notice_line_id IS NULL));
ALTER TABLE sales_return_line ADD COLUMN reship_required boolean NOT NULL DEFAULT false;

ALTER TABLE sales_order_line ADD UNIQUE(order_id,id);
ALTER TABLE delivery_notice_line ADD UNIQUE(bill_id,id),
 ADD FOREIGN KEY(source_order_id,source_order_line_id) REFERENCES sales_order_line(order_id,id) ON DELETE RESTRICT;
ALTER TABLE sales_out_line ADD FOREIGN KEY(source_notice_id,source_notice_line_id)
 REFERENCES delivery_notice_line(bill_id,id) ON DELETE RESTRICT;
CREATE INDEX notice_order ON delivery_notice_line(source_order_id) WHERE source_order_id IS NOT NULL;
CREATE INDEX notice_order_line ON delivery_notice_line(source_order_line_id);
CREATE INDEX notice_stock ON delivery_notice_line(product_id,warehouse_id) WHERE picking_qty+packed_qty>0;
CREATE INDEX out_notice_line ON sales_out_line(source_notice_line_id);
CREATE INDEX order_open_delivery ON sales_order_line(plan_delivery_date,order_id) WHERE NOT line_closed;
CREATE TABLE sales_packing_report(
 request_id uuid PRIMARY KEY, bill_id uuid NOT NULL, actor_id uuid NOT NULL,
 payload jsonb NOT NULL, result jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX packing_bill ON sales_packing_report(bill_id);

UPDATE delivery_notice_line d SET source_order_id=o.id,source_order_line_id=l.id
 FROM sales_order o JOIN sales_order_line l ON l.order_id=o.id,delivery_notice n
 WHERE n.id=d.bill_id AND o.bill_no=d.source_order_no AND l.line_no=d.source_line_no
 AND l.product_id=d.product_id AND (l.warehouse_id IS NULL OR l.warehouse_id=d.warehouse_id)
 AND o.customer_id=n.customer_id AND o.currency=n.currency
 AND o.status='AUDITED' AND n.status IN ('AUDITED','DRAFT');
UPDATE sales_out_line s SET source_notice_id=n.id,source_notice_line_id=d.id
 FROM delivery_notice n JOIN delivery_notice_line d ON d.bill_id=n.id,sales_out h
 WHERE h.id=s.bill_id AND n.bill_no=s.source_delivery_notice_no AND d.line_no=s.source_delivery_line_no
 AND d.product_id=s.product_id AND d.warehouse_id=s.warehouse_id AND n.customer_id=h.customer_id
 AND n.currency=h.currency AND n.status='AUDITED' AND h.status IN ('AUDITED','RED_REVERSED','DRAFT') AND d.source_order_line_id IS NOT NULL
 AND s.source_order_no=d.source_order_no AND s.source_line_no=d.source_line_no;
-- Preserve only posted, genuinely notice-free sales. A dangling number or
-- line is never a direct shipment. Red corrections inherit the blue identity.
UPDATE sales_out_line s SET legacy_direct=true FROM sales_out h
 WHERE s.bill_id=h.id AND h.status IN ('AUDITED','RED_REVERSED') AND h.red_source_bill_id IS NULL
 AND h.source_delivery_notice_id IS NULL AND s.source_delivery_notice_no IS NULL
 AND s.source_delivery_line_no IS NULL AND s.qty>0;
UPDATE sales_out_line r SET legacy_direct=true FROM sales_out h,sales_out_line b
 WHERE r.bill_id=h.id AND h.status IN ('AUDITED','RED_REVERSED','DRAFT') AND h.red_source_bill_id=b.bill_id
 AND r.source_delivery_notice_no IS NULL AND r.source_delivery_line_no IS NULL
 AND b.legacy_direct AND b.line_no=r.line_no AND b.product_id=r.product_id AND b.warehouse_id=r.warehouse_id
 AND b.qty=-r.qty AND (b.source_order_no,b.source_line_no) IS NOT DISTINCT FROM (r.source_order_no,r.source_line_no);

CREATE FUNCTION protect_legacy_direct() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
 IF TG_OP='INSERT' THEN
   IF NEW.legacy_direct THEN RAISE EXCEPTION 'Direct sales are historical only' USING ERRCODE='23514'; END IF;
   IF NEW.qty<0 AND NEW.source_delivery_notice_no IS NULL THEN
     NEW.legacy_direct:=EXISTS(SELECT FROM sales_out h JOIN sales_out_line b ON b.bill_id=h.red_source_bill_id
       WHERE h.id=NEW.bill_id AND b.legacy_direct AND b.line_no=NEW.line_no AND b.product_id=NEW.product_id
       AND b.warehouse_id=NEW.warehouse_id AND b.qty=-NEW.qty
       AND (b.source_order_no,b.source_line_no) IS NOT DISTINCT FROM (NEW.source_order_no,NEW.source_line_no));
   END IF;
 ELSIF NEW.legacy_direct<>OLD.legacy_direct OR (OLD.legacy_direct AND
   (NEW.id,NEW.bill_id,NEW.line_no,NEW.product_id,NEW.warehouse_id,NEW.qty,NEW.source_order_no,NEW.source_line_no)
   IS DISTINCT FROM
   (OLD.id,OLD.bill_id,OLD.line_no,OLD.product_id,OLD.warehouse_id,OLD.qty,OLD.source_order_no,OLD.source_line_no)) THEN
   RAISE EXCEPTION 'Immutable historical direct sale identity' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION protect_legacy_direct() FROM PUBLIC;
CREATE TRIGGER protect_legacy_direct BEFORE INSERT OR UPDATE ON sales_out_line FOR EACH ROW EXECUTE FUNCTION protect_legacy_direct();

UPDATE delivery_notice_line d SET picking_qty=d.qty-coalesce((
 SELECT sum(s.qty) FROM sales_out_line s JOIN sales_out h ON h.id=s.bill_id
 WHERE s.source_notice_line_id=d.id AND h.status IN ('AUDITED','RED_REVERSED')),0)
 FROM delivery_notice n WHERE n.id=d.bill_id AND n.status='AUDITED' AND d.source_order_line_id IS NOT NULL;
UPDATE sales_order_line l SET line_closed=true,closed_short_qty=greatest(qty-shipped_qty,0)
 FROM sales_order o WHERE l.order_id=o.id AND o.status='AUDITED'
 AND (l.line_close_status='CLOSED' OR o.close_status='CLOSED') AND l.qty>l.shipped_qty;
-- An unresolved active reservation must never be assigned to a different line.
DO $$ BEGIN
 IF EXISTS(SELECT FROM delivery_notice_line d JOIN delivery_notice n ON n.id=d.bill_id
   LEFT JOIN sales_order_line l ON l.id=d.source_order_line_id WHERE n.status IN ('AUDITED','DRAFT')
   AND (l.id IS NULL OR (d.picking_qty>0 AND (l.line_closed OR d.line_close_status='CLOSED' OR n.close_status='CLOSED'))))
 OR EXISTS(SELECT FROM sales_out_line s JOIN sales_out h ON h.id=s.bill_id
   WHERE h.status IN ('AUDITED','RED_REVERSED','DRAFT') AND s.source_notice_line_id IS NULL AND NOT s.legacy_direct)
 OR EXISTS(SELECT FROM inv_stock_balance b FULL JOIN
   (SELECT product_id,warehouse_id,sum(picking_qty) qty FROM delivery_notice_line GROUP BY 1,2) a
   USING(product_id,warehouse_id) WHERE coalesce(b.qty_reserved,0)<>coalesce(a.qty,0))
 THEN RAISE EXCEPTION 'Reconcile sales source and stock reservations before V16'; END IF;
END $$;

CREATE UNIQUE INDEX sales_reverse_once ON inv_stock_txn(reversal_of_txn_id)
 WHERE source_bill_type IN ('DELIVERY_NOTICE','SALES_OUT','SALES_RETURN') AND reversal_of_txn_id IS NOT NULL;
ALTER TABLE inv_stock_txn ADD COLUMN reservation_delta numeric(18,4);
CREATE FUNCTION sales_txn_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE
 kind text;
 fact record;
 valid boolean;
BEGIN
 IF TG_OP<>'INSERT' AND (upper(btrim(OLD.source_bill_type)) ~ '^(SALES_OUT|SALES_RETURN|DELIVERY_NOTICE)(:|_|$)'
    OR upper(btrim(OLD.txn_type)) ~ '^(SALES_OUT|SALES_RETURN|DELIVERY_NOTICE)(:|_|$)') THEN
   RAISE EXCEPTION 'Sales inventory history is immutable' USING ERRCODE='23514';
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 kind:=NEW.source_bill_type;
 IF upper(btrim(kind)) !~ '^(SALES_OUT|SALES_RETURN|DELIVERY_NOTICE)(:|_|$)'
 AND upper(btrim(NEW.txn_type)) !~ '^(SALES_OUT|SALES_RETURN|DELIVERY_NOTICE)(:|_|$)' THEN
   IF NEW.reversal_of_txn_id IS NOT NULL AND EXISTS(SELECT FROM inv_stock_txn WHERE id=NEW.reversal_of_txn_id
       AND (upper(btrim(source_bill_type)) ~ '^(SALES_OUT|SALES_RETURN|DELIVERY_NOTICE)(:|_|$)'
         OR upper(btrim(txn_type)) ~ '^(SALES_OUT|SALES_RETURN|DELIVERY_NOTICE)(:|_|$)')) THEN
     RAISE EXCEPTION 'Invalid sales reversal' USING ERRCODE='23514';
   END IF;
   RETURN NEW;
 END IF;
 IF TG_OP<>'INSERT' OR NEW.trace_quality IS DISTINCT FROM 'EXACT' OR NEW.amount IS DISTINCT FROM 0
    OR NEW.unit_cost IS NOT NULL OR NEW.qty_on_hand_after IS NULL THEN
   RAISE EXCEPTION 'Invalid sales stock fact' USING ERRCODE='23514';
 END IF;
 -- Resolve ownership from the line, never from an optional consolidated header.
 WITH notices AS NOT MATERIALIZED (
   SELECT d.*,n.bill_no,n.bill_date,n.customer_id,n.currency
   FROM delivery_notice_line d JOIN delivery_notice n ON n.id=d.bill_id
   JOIN sales_order_line l ON (l.order_id,l.id)=(d.source_order_id,d.source_order_line_id)
   JOIN sales_order o ON o.id=l.order_id
   WHERE (l.warehouse_id IS NULL OR l.warehouse_id=d.warehouse_id)
     AND (o.bill_no,l.line_no,l.product_id,o.customer_id,o.currency)=
         (d.source_order_no,d.source_line_no,d.product_id,n.customer_id,n.currency)
 ), shipped AS NOT MATERIALIZED (
   SELECT s.*,h.bill_no,h.bill_date,h.customer_id,h.currency
   FROM sales_out_line s JOIN sales_out h ON h.id=s.bill_id
   LEFT JOIN notices d ON (d.bill_id,d.id)=(s.source_notice_id,s.source_notice_line_id)
   WHERE s.legacy_direct OR
      (s.source_delivery_notice_no,s.source_delivery_line_no,s.source_order_no,s.source_line_no,
       s.product_id,s.warehouse_id,h.customer_id,h.currency)=
      (d.bill_no,d.line_no,d.source_order_no,d.source_line_no,d.product_id,d.warehouse_id,d.customer_id,d.currency)
 )
 SELECT * INTO fact FROM (
   SELECT bill_no,bill_date,product_id,warehouse_id,qty FROM notices
    WHERE kind='DELIVERY_NOTICE' AND bill_id=NEW.source_bill_id AND id=NEW.source_bill_line_id
   UNION ALL SELECT bill_no,bill_date,product_id,warehouse_id,qty FROM shipped
    WHERE kind='SALES_OUT' AND bill_id=NEW.source_bill_id AND id=NEW.source_bill_line_id
      AND (NOT legacy_direct OR NEW.posting_action IN ('REVERSE','RED_AUDIT','RED_REVERSE'))
   UNION ALL SELECT h.bill_no,h.bill_date,l.product_id,l.warehouse_id,l.qty FROM sales_return_line l JOIN sales_return h ON h.id=l.bill_id
    JOIN shipped s ON s.id=l.source_out_line_id AND (s.bill_no,s.line_no,s.product_id,s.warehouse_id,s.customer_id,s.currency)=
      (l.source_out_no,l.source_line_no,l.product_id,l.warehouse_id,h.customer_id,h.currency)
    WHERE kind='SALES_RETURN' AND h.id=NEW.source_bill_id AND l.id=NEW.source_bill_line_id
 ) src;
 valid:=FOUND AND (fact.bill_no,fact.bill_date,fact.product_id,fact.warehouse_id)=
    (NEW.source_bill_no,NEW.source_bill_date,NEW.product_id,NEW.warehouse_id)
 AND CASE kind
 WHEN 'DELIVERY_NOTICE' THEN NEW.qty_delta=0 AND (
   (NEW.txn_type,NEW.posting_action) IN (('DELIVERY_NOTICE_RESERVE','RESERVE'),('DELIVERY_NOTICE_RESERVE_REVERSE','RELEASE'))
   OR (NEW.txn_type='DELIVERY_NOTICE_ADJUST' AND NEW.posting_action='ADJUST'
       AND abs(NEW.reservation_delta)>0 AND abs(NEW.reservation_delta)<=fact.qty))
 WHEN 'SALES_OUT' THEN NEW.qty_delta=CASE WHEN NEW.posting_action IN ('AUDIT','RED_AUDIT') THEN -fact.qty ELSE fact.qty END
   AND CASE WHEN fact.qty>0 THEN (NEW.txn_type,NEW.posting_action) IN (('SALES_OUT','AUDIT'),('SALES_OUT_REVERSE','REVERSE'))
   ELSE (NEW.txn_type,NEW.posting_action) IN (('SALES_OUT_RED','RED_AUDIT'),('SALES_OUT_RED_REVERSE','RED_REVERSE')) END
 WHEN 'SALES_RETURN' THEN (NEW.txn_type,NEW.posting_action,NEW.qty_delta) IN
    (('SALES_RETURN','AUDIT',fact.qty),('SALES_RETURN_REVERSE','REVERSE',-fact.qty))
 ELSE false END;
 IF NEW.posting_action IN ('REVERSE','RED_REVERSE','RELEASE') THEN
   -- Mirror InventoryPostingService: prefer an unreversed exact line. Only
   -- the unique historical header candidate may stand in for a missing line.
   IF EXISTS(SELECT FROM inv_stock_txn t
       WHERE t.source_bill_type=kind AND t.source_bill_id=NEW.source_bill_id
         AND t.source_bill_line_id=NEW.source_bill_line_id AND t.trace_quality='EXACT'
         AND t.product_id=NEW.product_id AND t.warehouse_id=NEW.warehouse_id
         AND t.txn_type||'_REVERSE'=NEW.txn_type
         AND NOT EXISTS(SELECT FROM inv_stock_txn r WHERE r.reversal_of_txn_id=t.id)) THEN
     valid:=valid AND EXISTS(SELECT FROM inv_stock_txn t WHERE t.id=NEW.reversal_of_txn_id
       AND t.source_bill_type=kind AND t.source_bill_id=NEW.source_bill_id
       AND t.source_bill_line_id=NEW.source_bill_line_id AND t.trace_quality='EXACT'
       AND t.product_id=NEW.product_id AND t.warehouse_id=NEW.warehouse_id
       AND t.qty_delta=-NEW.qty_delta AND t.txn_type||'_REVERSE'=NEW.txn_type
       AND t.reversal_of_txn_id IS NULL);
   ELSE
     valid:=valid AND (SELECT count(*)=1 AND bool_and(t.id=NEW.reversal_of_txn_id)
       FROM inv_stock_txn t
       WHERE t.trace_quality='HEADER_ONLY' AND t.source_bill_line_id IS NULL
         AND t.source_bill_id=NEW.source_bill_id AND t.source_bill_no=NEW.source_bill_no
         AND t.source_bill_date=NEW.source_bill_date AND t.product_id=NEW.product_id
         AND t.warehouse_id=NEW.warehouse_id AND t.qty_delta=-NEW.qty_delta
         AND t.txn_type||'_REVERSE'=NEW.txn_type AND t.reversal_of_txn_id IS NULL
         AND t.posting_action=CASE NEW.posting_action WHEN 'RELEASE' THEN 'RESERVE'
             WHEN 'RED_REVERSE' THEN 'RED_AUDIT' ELSE 'AUDIT' END
         AND t.source_bill_type IN (t.txn_type||':'||t.source_bill_no,
             (CASE WHEN NEW.posting_action='RED_REVERSE' THEN kind||'_RED' ELSE kind END)||':'||t.source_bill_no)
         AND NOT EXISTS(SELECT FROM inv_stock_txn r WHERE r.reversal_of_txn_id=t.id)
         AND NOT EXISTS(SELECT FROM inv_stock_txn r WHERE r.trace_quality='HEADER_ONLY'
           AND r.source_bill_line_id IS NULL AND r.source_bill_id=t.source_bill_id
           AND r.source_bill_no=t.source_bill_no AND r.source_bill_date=t.source_bill_date
           AND r.product_id=t.product_id AND r.warehouse_id=t.warehouse_id AND r.qty_delta=NEW.qty_delta
           AND r.txn_type=NEW.txn_type AND r.posting_action=NEW.posting_action AND r.occurred_at>=t.occurred_at
           AND r.source_bill_type IN (NEW.txn_type||':'||t.source_bill_no,kind||'_REVERSE:'||t.source_bill_no)));
   END IF;
 ELSE
   valid:=valid AND NEW.reversal_of_txn_id IS NULL;
 END IF;
 IF valid IS NOT TRUE THEN
   RAISE EXCEPTION 'Invalid sales stock source or reversal' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION sales_txn_guard() FROM PUBLIC;
CREATE TRIGGER sales_txn_guard BEFORE INSERT OR UPDATE OR DELETE ON inv_stock_txn FOR EACH ROW EXECUTE FUNCTION sales_txn_guard();

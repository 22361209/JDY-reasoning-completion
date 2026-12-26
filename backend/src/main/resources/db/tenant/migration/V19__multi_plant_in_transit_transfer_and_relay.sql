-- Independent of one-step stock_transfer. Each dispatched line travels and terminates independently.
CREATE SEQUENCE inv_transfer_no;
CREATE TABLE inv_transfer_dispatch (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), bill_no text NOT NULL UNIQUE DEFAULT ('ZT-'||nextval('inv_transfer_no')),
 completion_id uuid, actor uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX transfer_downstream ON inv_transfer_dispatch(completion_id) WHERE completion_id IS NOT NULL;

CREATE TABLE inv_transfer_dispatch_line (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), dispatch_id uuid NOT NULL REFERENCES inv_transfer_dispatch,
 completion_line_id uuid, product_id uuid NOT NULL REFERENCES md_product,
 source_id uuid NOT NULL REFERENCES md_warehouse, target_id uuid NOT NULL REFERENCES md_warehouse,
 CHECK(source_id<>target_id), qty numeric(18,4) NOT NULL CHECK(qty>0 AND qty<'NaN'),
 unit_cost numeric(24,8), received numeric(18,4) NOT NULL DEFAULT 0,
 state text NOT NULL DEFAULT 'DRAFT', version bigint NOT NULL DEFAULT 0,
 in_transit numeric(18,4) GENERATED ALWAYS AS (CASE WHEN state='DISPATCHED_IN_TRANSIT' THEN qty ELSE 0 END) STORED,
 CHECK((state IN ('DRAFT','CANCELLED','DISPATCHED_IN_TRANSIT') AND received=0)
    OR (state='RECEIVED' AND received=qty)
    OR (state='RECEIVED_WITH_VARIANCE' AND received>0 AND received<qty))
);
CREATE INDEX transfer_manifest ON inv_transfer_dispatch_line(dispatch_id,id);
CREATE INDEX transfer_arrivals ON inv_transfer_dispatch_line(target_id,product_id) WHERE state='DISPATCHED_IN_TRANSIT';

CREATE TABLE inv_transfer_scan_ticket (
 line_id uuid PRIMARY KEY REFERENCES inv_transfer_dispatch_line, account_id uuid NOT NULL, target_id uuid NOT NULL,
 version bigint NOT NULL, ticket_token text NOT NULL UNIQUE CHECK(ticket_token ~ '^BLD-PT:1:[A-Za-z0-9_-]{43}$'),
 expires_at timestamptz NOT NULL, consumed_at timestamptz
);
CREATE TABLE inv_transfer_variance_case (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), line_id uuid NOT NULL UNIQUE REFERENCES inv_transfer_dispatch_line,
 shortage numeric(18,4) NOT NULL CHECK(shortage>0), variance_pending numeric(18,4) NOT NULL,
 lost numeric(18,4) NOT NULL DEFAULT 0, version bigint NOT NULL DEFAULT 0, closed_at timestamptz,
 CHECK(variance_pending>=0 AND lost>=0 AND variance_pending+lost<=shortage),
 CHECK((closed_at IS NOT NULL)=(variance_pending=0))
);
CREATE TABLE inv_transfer_variance_action (
 id uuid PRIMARY KEY, case_id uuid NOT NULL REFERENCES inv_transfer_variance_case,
 kind text NOT NULL CHECK(kind IN ('RETURN','SUPPLEMENT','LOSS')), qty numeric(18,4) NOT NULL CHECK(qty>0 AND qty<'NaN'),
 reason text, actor uuid NOT NULL, approved_at timestamptz NOT NULL DEFAULT now(),
 CHECK(kind<>'LOSS' OR coalesce(btrim(reason),'')<>'')
);
CREATE TABLE inv_transfer_journal (
 request_id uuid PRIMARY KEY, actor uuid NOT NULL, action text NOT NULL,
 subject uuid NOT NULL, payload jsonb NOT NULL, result jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);

-- A production task has one workshop. Each issue warehouse is a separate station.
CREATE TABLE production_relay_station (
 task_id uuid NOT NULL, warehouse_id uuid NOT NULL, threshold bigint CHECK(threshold>0),
 PRIMARY KEY(task_id,warehouse_id)
);
CREATE TABLE production_relay_alert_edge (
 task_id uuid NOT NULL, operation text NOT NULL, warehouse_id uuid NOT NULL,
 revision bigint NOT NULL, threshold bigint NOT NULL, event_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(task_id,operation,warehouse_id,revision,threshold,event_id)
);

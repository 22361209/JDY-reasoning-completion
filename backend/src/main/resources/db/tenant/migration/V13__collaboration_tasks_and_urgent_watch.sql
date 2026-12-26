CREATE TABLE urgent_watch (
 baseline_seq bigint NOT NULL DEFAULT 0,
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), plan_id uuid NOT NULL, plan_line_id uuid NOT NULL,
 watcher_user_id uuid NOT NULL, watcher_display_name text NOT NULL,
 active boolean NOT NULL DEFAULT true, suspended boolean NOT NULL DEFAULT false,
 watch_state text NOT NULL DEFAULT 'UNAVAILABLE' CHECK(watch_state IN ('SHORT','ARRIVED','READY','UNAVAILABLE')),
 epoch bigint NOT NULL DEFAULT 0 CHECK(epoch>=0), shared_material_warning boolean NOT NULL DEFAULT false,
 ended_reason text, version bigint NOT NULL DEFAULT 0 CHECK(version>=0),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(), updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE UNIQUE INDEX watch_active ON urgent_watch(plan_line_id,watcher_user_id) WHERE active;
CREATE TABLE collab_task (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), issuer_user_id uuid, issuer_display_name text,
 assignee_user_id uuid NOT NULL, assignee_display_name text NOT NULL,
 task_type text NOT NULL CHECK(task_type IN ('TODO','NOTICE')),
 intent text NOT NULL CHECK(intent IN ('HANDLE','ACK','AUDIT','ARRIVAL','READY')),
 CHECK(num_nonnulls(issuer_user_id,issuer_display_name) IN (0,2)),
 doc_type text CHECK(doc_type IN ('purchaseOrder','purchaseIn','outsourcingWorkOrder','outsourcingIn','productionPlan','productionTask','productIn','otherStockIn')), doc_id uuid, doc_no text, CHECK(num_nonnulls(doc_type,doc_id,doc_no) IN (0,3)),
 summary_code text NOT NULL, summary_params jsonb NOT NULL DEFAULT '{}',
 due_date date, remark text, status text NOT NULL DEFAULT 'OPEN' CHECK(status IN ('OPEN','DONE','CANCELLED')),
 read_at timestamptz, completed_at timestamptz, completion_reason text, watch_id uuid,
 source_version bigint, dedup_key text NOT NULL UNIQUE, version bigint NOT NULL DEFAULT 0 CHECK(version>=0),
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK((task_type='NOTICE')=(intent='ACK'))
);
CREATE INDEX task_inbox ON collab_task(assignee_user_id,status,due_date);
CREATE INDEX task_sent ON collab_task(issuer_user_id,created_at);
CREATE INDEX task_document ON collab_task(doc_type,doc_id,intent,status);
CREATE INDEX task_watch ON collab_task(watch_id,status);
CREATE TABLE collab_event (
 drop_seq bigint NOT NULL DEFAULT 0, seq bigint GENERATED ALWAYS AS IDENTITY, id uuid PRIMARY KEY DEFAULT gen_random_uuid(), kind text NOT NULL, source_type text NOT NULL,
 source_id uuid, source_version bigint, event_key text NOT NULL UNIQUE, affected_keys jsonb NOT NULL DEFAULT '{}',
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(), processed_at timestamptz, attempts int NOT NULL DEFAULT 0 CHECK(attempts>=0),
 next_retry_at timestamptz DEFAULT now(), error_code text, version bigint NOT NULL DEFAULT 0 CHECK(version>=0)
);
CREATE INDEX collab_transitions ON collab_event USING gin(affected_keys);
CREATE INDEX collab_pending ON collab_event(next_retry_at,seq) WHERE processed_at IS NULL;

-- Collect identities and stock thresholds only. A transaction (including nested batch commands) has one durable receipt.
CREATE FUNCTION collab_capture() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_catalog AS $$
DECLARE
 subject uuid := coalesce(NEW.id,OLD.id);
 k jsonb;
 doc text := TG_ARGV[0];
 actor_line uuid;
 product uuid;
 warehouse uuid;
 balance numeric;
 affected record;
 observed boolean;
 freezing boolean := false;
 terminal boolean := false;
 receipt text := nullif(current_setting('erp.collab_receipt',true),'');
BEGIN
 IF TG_TABLE_NAME='production_task' THEN
   actor_line:=coalesce(NEW.plan_line_id,OLD.plan_line_id);
   observed:=EXISTS(SELECT FROM urgent_watch WHERE active AND plan_line_id=actor_line);
   IF observed THEN
     terminal:=EXISTS(SELECT FROM production_plan_line l WHERE l.id=actor_line AND l.planned_qty<=
       (SELECT sum(t.qty) FROM production_task t WHERE t.plan_line_id=l.id AND t.source_kind='PLAN_ROOT' AND t.status<>'VOID'));
   END IF;
 ELSIF TG_TABLE_NAME='production_plan_line' THEN
   actor_line:=subject;
   freezing:=TG_OP='UPDATE' AND OLD.line_frozen_status='NORMAL' AND NEW.line_frozen_status='FROZEN';
   observed:=EXISTS(SELECT FROM urgent_watch WHERE active AND plan_line_id=subject);
   terminal:=TG_OP='DELETE' OR NEW.line_close_status='CLOSED';
 ELSIF TG_TABLE_NAME='production_plan' THEN
   observed:=EXISTS(SELECT FROM urgent_watch WHERE active AND plan_id=subject);
   freezing:=TG_OP='UPDATE' AND OLD.frozen_status='NORMAL' AND NEW.frozen_status='FROZEN';
   terminal:=TG_OP='DELETE' OR NEW.close_status='CLOSED' OR NEW.status<>'AUDITED';
 ELSIF TG_TABLE_NAME IN ('purchase_order','outsourcing_work_order','other_stock_in','production_completion') THEN
   observed:=false;
 ELSE
   -- Serialize only with first subscription, never with other stock writers.
   PERFORM pg_advisory_xact_lock_shared(hashtextextended(current_database(),221));
   observed:=EXISTS(SELECT FROM urgent_watch WHERE active AND NOT suspended);
 END IF;
 IF NOT observed AND (doc IS NULL OR NOT EXISTS (SELECT FROM collab_task WHERE doc_type=doc AND doc_id=subject
        AND (status='OPEN' OR completion_reason='AUTO_AUDIT'))) THEN RETURN NULL; END IF;
 k:='{}'::jsonb;
 -- Capture the exact subscription generation. A quick reopen must never revive a closed subscription.
 IF (terminal OR freezing) AND observed THEN
   k:=k||coalesce((SELECT jsonb_object_agg((CASE WHEN terminal THEN 'end/' ELSE 'freeze/' END)||id,true) FROM urgent_watch WHERE active AND
       (plan_line_id=actor_line OR (TG_TABLE_NAME='production_plan' AND plan_id=subject))),'{}'::jsonb);
 END IF;
 IF receipt IS NULL THEN receipt:=set_config('erp.collab_receipt',gen_random_uuid()::text,true); END IF;
 -- Preserve the low point for the affected material only. Other writes need no per-row payload.
 IF TG_TABLE_NAME='inv_stock_balance' THEN
   IF TG_OP='DELETE' OR (TG_OP='UPDATE' AND NEW.qty_available<OLD.qty_available) THEN
     product:=OLD.product_id; warehouse:=OLD.warehouse_id;
   END IF;
 ELSIF TG_TABLE_NAME='outsourcing_material_issue_line' AND TG_OP<>'DELETE' THEN
   IF (TG_OP='INSERT' OR NEW.qty>OLD.qty OR (NEW.product_id,NEW.warehouse_id,NEW.issue_id) IS DISTINCT FROM (OLD.product_id,OLD.warehouse_id,OLD.issue_id))
      AND EXISTS(SELECT FROM outsourcing_material_issue WHERE id=NEW.issue_id AND status='DRAFT' AND NOT pool_posted) THEN
     product:=NEW.product_id; warehouse:=NEW.warehouse_id;
   END IF;
 ELSIF TG_TABLE_NAME='outsourcing_receipt_consumption' AND TG_OP<>'DELETE' THEN
   IF (TG_OP='INSERT' OR NEW.actual_qty>OLD.actual_qty OR (NEW.material_id,NEW.warehouse_id,NEW.receipt_id) IS DISTINCT FROM (OLD.material_id,OLD.warehouse_id,OLD.receipt_id))
      AND EXISTS(SELECT FROM outsourcing_receipt WHERE id=NEW.receipt_id AND status='DRAFT' AND NOT consumption_posted AND supply_mode='BACKFLUSH_WAREHOUSE') THEN
     product:=NEW.material_id; warehouse:=NEW.warehouse_id;
   END IF;
 END IF;
 -- Returning a header to draft can reserve stock without touching a line.
 FOR affected IN
   SELECT product AS part, warehouse AS site WHERE product IS NOT NULL AND warehouse IS NOT NULL
   UNION
   SELECT l.product_id,l.warehouse_id FROM outsourcing_material_issue_line l
     JOIN outsourcing_material_issue h ON h.id=l.issue_id
     WHERE TG_TABLE_NAME='outsourcing_material_issue' AND h.id=subject AND h.status='DRAFT' AND NOT h.pool_posted
   UNION
   SELECT c.material_id,c.warehouse_id FROM outsourcing_receipt_consumption c
     JOIN outsourcing_receipt h ON h.id=c.receipt_id
     WHERE TG_TABLE_NAME='outsourcing_receipt' AND h.id=subject AND h.status='DRAFT'
       AND NOT h.consumption_posted AND h.supply_mode='BACKFLUSH_WAREHOUSE'
 LOOP
   product:=affected.part; warehouse:=affected.site;
   CONTINUE WHEN product IS NULL OR warehouse IS NULL;
   SELECT coalesce((SELECT qty_available FROM inv_stock_balance WHERE product_id=product AND warehouse_id=warehouse),0)
     -coalesce((SELECT sum(l.qty) FROM outsourcing_material_issue h JOIN outsourcing_material_issue_line l ON l.issue_id=h.id
       WHERE h.status='DRAFT' AND NOT h.pool_posted AND l.product_id=product AND l.warehouse_id=warehouse),0)
     -coalesce((SELECT sum(c.actual_qty) FROM outsourcing_receipt r JOIN outsourcing_receipt_consumption c ON c.receipt_id=r.id
       WHERE r.status='DRAFT' AND NOT r.consumption_posted AND r.supply_mode='BACKFLUSH_WAREHOUSE'
       AND c.material_id=product AND c.warehouse_id=warehouse),0) INTO balance;
   k:=k||jsonb_build_object('drop/'||product||'/'||warehouse,greatest(balance,0));
 END LOOP;
 IF doc IS NOT NULL AND TG_OP='DELETE' THEN
   k:=k||jsonb_build_object('status/'||doc||'/'||subject||'/DELETE',OLD.version+1);
 END IF;
 IF doc IS NOT NULL AND TG_OP='UPDATE' THEN
   IF NEW.status IS DISTINCT FROM OLD.status THEN
     k:=k||jsonb_build_object('transition/'||doc||'/'||subject,true);
     k:=k||jsonb_build_object('status/'||doc||'/'||subject||'/'||NEW.status||'/'||OLD.version,greatest(OLD.version::bigint+1,NEW.version));
   END IF;
 END IF;
 INSERT INTO collab_event(kind,source_type,source_id,event_key,affected_keys,drop_seq)
 VALUES('CHANGE',TG_TABLE_NAME,subject,receipt,k,
   CASE WHEN EXISTS(SELECT FROM jsonb_object_keys(k) key WHERE key LIKE 'drop/%')
        THEN nextval(pg_get_serial_sequence('collab_event','seq')) ELSE 0 END)
 ON CONFLICT(event_key) DO UPDATE SET drop_seq=greatest(collab_event.drop_seq,excluded.drop_seq),
   affected_keys=collab_event.affected_keys||
   coalesce((SELECT jsonb_object_agg(x.key,CASE WHEN x.key LIKE 'drop/%' AND collab_event.affected_keys ? x.key
       THEN to_jsonb(least((collab_event.affected_keys->>x.key)::numeric,x.value::numeric)) ELSE x.value END)
       FROM jsonb_each(excluded.affected_keys) x),'{}'::jsonb),version=collab_event.version+1;
 PERFORM set_config('erp.collaboration','pending',true);
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION collab_capture() FROM PUBLIC;
CREATE TRIGGER collab_change AFTER INSERT OR UPDATE OR DELETE ON inv_stock_balance FOR EACH ROW EXECUTE FUNCTION collab_capture();
CREATE TRIGGER collab_change AFTER INSERT OR UPDATE OR DELETE ON purchase_in_line FOR EACH ROW EXECUTE FUNCTION collab_capture();
CREATE TRIGGER collab_change AFTER INSERT OR UPDATE OR DELETE ON outsourcing_receipt_line FOR EACH ROW EXECUTE FUNCTION collab_capture();
CREATE TRIGGER collab_change AFTER INSERT OR UPDATE OR DELETE ON outsourcing_receipt_consumption FOR EACH ROW EXECUTE FUNCTION collab_capture();
CREATE TRIGGER collab_change AFTER INSERT OR UPDATE OR DELETE ON outsourcing_material_issue FOR EACH ROW EXECUTE FUNCTION collab_capture();
CREATE TRIGGER collab_change AFTER INSERT OR UPDATE OR DELETE ON outsourcing_material_issue_line FOR EACH ROW EXECUTE FUNCTION collab_capture();
CREATE TRIGGER collab_change AFTER INSERT OR UPDATE OR DELETE ON production_plan_line FOR EACH ROW EXECUTE FUNCTION collab_capture();
CREATE TRIGGER collab_change AFTER INSERT OR UPDATE OR DELETE ON production_task FOR EACH ROW EXECUTE FUNCTION collab_capture('productionTask');
CREATE TRIGGER collab_change AFTER UPDATE OR DELETE ON production_plan FOR EACH ROW EXECUTE FUNCTION collab_capture('productionPlan');
CREATE TRIGGER collab_change AFTER UPDATE OR DELETE ON purchase_order FOR EACH ROW EXECUTE FUNCTION collab_capture('purchaseOrder');
CREATE TRIGGER collab_change AFTER UPDATE OR DELETE ON purchase_in FOR EACH ROW EXECUTE FUNCTION collab_capture('purchaseIn');
CREATE TRIGGER collab_change AFTER UPDATE OR DELETE ON outsourcing_work_order FOR EACH ROW EXECUTE FUNCTION collab_capture('outsourcingWorkOrder');
CREATE TRIGGER collab_change AFTER UPDATE OR DELETE ON outsourcing_receipt FOR EACH ROW EXECUTE FUNCTION collab_capture('outsourcingIn');
CREATE TRIGGER collab_change AFTER UPDATE OR DELETE ON other_stock_in FOR EACH ROW EXECUTE FUNCTION collab_capture('otherStockIn');
CREATE TRIGGER collab_change AFTER UPDATE OR DELETE ON production_completion FOR EACH ROW EXECUTE FUNCTION collab_capture('productIn');
CREATE TRIGGER collab_change AFTER INSERT OR DELETE OR UPDATE OF product_id,enabled,audit_status,version_no,qty ON prod_bom FOR EACH ROW EXECUTE FUNCTION collab_capture();
CREATE TRIGGER collab_change AFTER INSERT OR DELETE OR UPDATE OF bom_id,material_id,issue_strategy,issue_warehouse_id,qty,unit_qty,material_qty,product_qty,qty_numerator,qty_denominator,fixed_loss_qty,loss_rate ON prod_bom_line FOR EACH ROW EXECUTE FUNCTION collab_capture();
CREATE TRIGGER collab_change AFTER INSERT OR DELETE OR UPDATE OF enabled,audit_status,default_warehouse_id ON md_product FOR EACH ROW EXECUTE FUNCTION collab_capture();
CREATE TRIGGER collab_change AFTER INSERT OR DELETE OR UPDATE OF enabled,audit_status,warehouse_type,manager ON md_warehouse FOR EACH ROW EXECUTE FUNCTION collab_capture();
CREATE TRIGGER collab_change AFTER INSERT OR DELETE OR UPDATE OF code,name,enabled,audit_status ON md_employee FOR EACH ROW EXECUTE FUNCTION collab_capture();

-- Retain the opening fence and existing grants. All purges roll back together.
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
    TRUNCATE TABLE public.inv_stock_txn;
    TRUNCATE TABLE public.collab_event, public.urgent_watch, public.collab_task;
END $$;

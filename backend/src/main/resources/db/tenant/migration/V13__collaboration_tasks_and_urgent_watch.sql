CREATE TABLE urgent_watch (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), plan_id uuid NOT NULL, plan_line_id uuid NOT NULL,
 watcher_user_id uuid NOT NULL, watcher_display_name text NOT NULL,
 active boolean NOT NULL DEFAULT true, suspended boolean NOT NULL DEFAULT false,
 watch_state text NOT NULL DEFAULT 'UNAVAILABLE' CHECK(watch_state IN ('SHORT','ARRIVED','READY','UNAVAILABLE')),
 epoch bigint NOT NULL DEFAULT 0 CHECK(epoch>=0), shared_material_warning boolean NOT NULL DEFAULT false,
 ended_reason text, version bigint NOT NULL DEFAULT 0,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX watch_active ON urgent_watch(plan_line_id,watcher_user_id) WHERE active;
CREATE TABLE collab_task (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), issuer_user_id uuid, issuer_display_name text,
 assignee_user_id uuid NOT NULL, assignee_display_name text NOT NULL,
 task_type text NOT NULL CHECK(task_type IN ('TODO','NOTICE')),
 intent text NOT NULL CHECK(intent IN ('HANDLE','ACK','AUDIT','ARRIVAL','READY')),
 doc_type text, doc_id uuid, doc_no text, CHECK(num_nonnulls(doc_type,doc_id,doc_no) IN (0,3)),
 summary_code text NOT NULL, summary_params jsonb NOT NULL DEFAULT '{}',
 due_date date, remark text, status text NOT NULL DEFAULT 'OPEN' CHECK(status IN ('OPEN','DONE','CANCELLED')),
 read_at timestamptz, completed_at timestamptz, completion_reason text, watch_id uuid,
 source_version bigint, dedup_key text NOT NULL UNIQUE, version bigint NOT NULL DEFAULT 0,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK((task_type='NOTICE')=(intent='ACK'))
);
CREATE INDEX task_inbox ON collab_task(assignee_user_id,status,due_date);
CREATE INDEX task_sent ON collab_task(issuer_user_id,created_at);
CREATE INDEX task_document ON collab_task(doc_type,doc_id,intent,status);
CREATE INDEX task_watch ON collab_task(watch_id,status);
CREATE TABLE collab_event (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), kind text NOT NULL, source_type text NOT NULL,
 source_id uuid, source_version bigint, event_key text NOT NULL UNIQUE, affected_keys jsonb NOT NULL DEFAULT '{}',
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(), processed_at timestamptz, attempts int NOT NULL DEFAULT 0,
 next_retry_at timestamptz DEFAULT now(), error_code text, version bigint NOT NULL DEFAULT 0
);
CREATE INDEX collab_pending ON collab_event(next_retry_at,created_at) WHERE processed_at IS NULL;

-- Collect only identities. A transaction (including nested batch commands) has one durable receipt.
CREATE FUNCTION collab_capture() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
 subject uuid := coalesce(NEW.id,OLD.id);
 k jsonb;
 doc text := TG_ARGV[0];
 actor_line uuid;
 observed boolean;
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
   observed:=EXISTS(SELECT FROM urgent_watch WHERE active AND plan_line_id=subject);
   terminal:=TG_OP='DELETE' OR NEW.line_close_status='CLOSED';
 ELSIF TG_TABLE_NAME='production_plan' THEN
   observed:=EXISTS(SELECT FROM urgent_watch WHERE active AND plan_id=subject);
   terminal:=TG_OP='DELETE' OR NEW.close_status='CLOSED' OR NEW.status<>'AUDITED';
 ELSIF TG_TABLE_NAME IN ('purchase_order','outsourcing_work_order','other_stock_in','production_completion') THEN
   observed:=false;
 ELSE
   observed:=EXISTS(SELECT FROM urgent_watch WHERE active AND NOT suspended);
 END IF;
 IF NOT observed AND (doc IS NULL OR NOT EXISTS (SELECT FROM collab_task WHERE doc_type=doc AND doc_id=subject
        AND intent='AUDIT' AND status<>'CANCELLED')) THEN RETURN NULL; END IF;
 k:=jsonb_build_object(TG_TABLE_NAME||'/'||subject,true);
 -- Capture the exact subscription generation. A quick reopen must never revive a closed subscription.
 IF terminal AND observed THEN
   k:=k||coalesce((SELECT jsonb_object_agg('end/'||id,true) FROM urgent_watch WHERE active AND
       (plan_line_id=actor_line OR (TG_TABLE_NAME='production_plan' AND plan_id=subject))),'{}'::jsonb);
 END IF;
 IF receipt IS NULL THEN receipt:=set_config('erp.collab_receipt',gen_random_uuid()::text,true); END IF;
 IF TG_TABLE_NAME IN ('purchase_in_line','outsourcing_receipt_line','inv_stock_balance') THEN
   IF TG_OP <> 'INSERT' THEN k:=k||jsonb_build_object('material/'||OLD.product_id||'/'||coalesce(OLD.warehouse_id::text,''),true); END IF;
   IF TG_OP <> 'DELETE' THEN k:=k||jsonb_build_object('material/'||NEW.product_id||'/'||coalesce(NEW.warehouse_id::text,''),true); END IF;
 END IF;
 IF doc IS NOT NULL AND TG_OP='UPDATE' THEN
   IF NEW.status IS DISTINCT FROM OLD.status THEN
     k:=k||jsonb_build_object('status/'||doc||'/'||subject||'/'||NEW.status,greatest(OLD.version::bigint+1,NEW.version));
   END IF;
 END IF;
 INSERT INTO collab_event(kind,source_type,source_id,event_key,affected_keys)
 VALUES('CHANGE',TG_TABLE_NAME,subject,receipt,k)
 ON CONFLICT(event_key) DO UPDATE SET affected_keys=collab_event.affected_keys||excluded.affected_keys,version=collab_event.version+1;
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

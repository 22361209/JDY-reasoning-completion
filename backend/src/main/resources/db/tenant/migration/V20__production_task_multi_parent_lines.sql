-- A document owns one or more execution identities. Keep each product, BOM,
-- quantity, warehouse and lifecycle in production_task as the single source
-- of truth for posting, including historical documents and plan releases.
CREATE TABLE production_task_parent_line (
    id uuid PRIMARY KEY REFERENCES production_task(id) ON DELETE CASCADE,
    task_id uuid NOT NULL REFERENCES production_task(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED,
    line_no integer NOT NULL CHECK (line_no BETWEEN 1 AND 100),
    planned_start date,
    closed boolean NOT NULL DEFAULT false,
    frozen boolean NOT NULL DEFAULT false,
    managed boolean NOT NULL DEFAULT false,
    UNIQUE (task_id, line_no),
    CHECK ((line_no=1) = (id=task_id)),
    CHECK (managed OR line_no=1)
);
INSERT INTO production_task_parent_line(id,task_id,line_no)
SELECT id,id,1 FROM production_task;

-- The self link disappears through the id cascade. Reject a live group immediately,
-- independent of PostgreSQL's ordering of the two referential actions.
CREATE FUNCTION public.guard_task_header_delete() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
    IF EXISTS (SELECT FROM public.production_task_parent_line WHERE task_id=OLD.id AND id<>OLD.id) THEN
        RAISE EXCEPTION 'cannot delete production task with siblings' USING ERRCODE='23503';
    END IF;
    RETURN OLD;
END $$;
REVOKE ALL ON FUNCTION public.guard_task_header_delete() FROM PUBLIC;
CREATE TRIGGER guard_task_header_delete BEFORE DELETE ON production_task
    FOR EACH ROW EXECUTE FUNCTION public.guard_task_header_delete();

-- Serialize adoption with header changes. A child cannot itself own a chain.
CREATE FUNCTION public.check_task_parent() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
    IF NEW.line_no > 1 THEN
        PERFORM 1 FROM public.production_task_parent_line
          WHERE id=NEW.task_id AND task_id=id AND line_no=1 AND managed FOR UPDATE;
        IF NOT FOUND THEN RAISE EXCEPTION 'invalid production parent header' USING ERRCODE='23514'; END IF;
    END IF;
    IF TG_OP='UPDATE' AND (NEW.line_no<>1 OR NOT NEW.managed OR NEW.id<>OLD.id)
       AND EXISTS(SELECT FROM public.production_task_parent_line WHERE task_id=OLD.id AND id<>OLD.id) THEN
        RAISE EXCEPTION 'cannot demote production parent header' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.check_task_parent() FROM PUBLIC;
CREATE TRIGGER check_task_parent BEFORE INSERT OR UPDATE ON production_task_parent_line
    FOR EACH ROW EXECUTE FUNCTION public.check_task_parent();

CREATE FUNCTION public.task_parent_identity() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
    IF TG_OP='INSERT' THEN
        INSERT INTO production_task_parent_line(id,task_id,line_no) VALUES(NEW.id,NEW.id,1);
    ELSIF NEW.version<>OLD.version THEN
        -- A posting against any sibling invalidates the document CAS.
        UPDATE production_task h SET version=h.version+1, updated_at=now()
        FROM production_task_parent_line l
        WHERE l.id=NEW.id AND l.task_id<>l.id AND h.id=l.task_id;
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.task_parent_identity() FROM PUBLIC;
CREATE TRIGGER task_parent_identity AFTER INSERT OR UPDATE OF version ON production_task
    FOR EACH ROW EXECUTE FUNCTION public.task_parent_identity();

-- An execution maps to exactly one parent. The generated key cannot be forged
-- independently of the historical (task_id,line_no) material key.
ALTER TABLE production_task_material_snapshot
    ADD parent_line_id uuid GENERATED ALWAYS AS (task_id) STORED
        REFERENCES production_task_parent_line(id);
CREATE INDEX production_material_parent_product ON production_task_material_snapshot(parent_line_id,product_id);

CREATE VIEW production_task_parent_balance AS
SELECT l.task_id,l.id,l.line_no,l.planned_start,l.managed,l.closed,l.frozen,t.due_date,t.product_id,t.bom_id,
       t.bom_version_no,t.qty AS planned_qty,t.completed_qty,t.status,t.warehouse_id,
       t.product_line_remark_snapshot AS remark,t.issued_qty AS net_issued_qty,
       coalesce((SELECT sum(c.scrap_qty) FROM production_completion h
                 JOIN production_completion_line c ON c.completion_id=h.id
                 WHERE h.task_id=l.id AND h.status='AUDITED' AND c.is_final_scrap_output),0) AS scrap_qty
FROM production_task_parent_line l JOIN production_task t ON t.id=l.id;

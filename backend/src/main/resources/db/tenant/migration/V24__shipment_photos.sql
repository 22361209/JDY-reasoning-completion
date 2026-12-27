-- Independent shipment inspection. Source identifiers are snapshots, never lifecycle dependencies.
CREATE INDEX shipment_photo_sales_out_customer ON sales_out(customer_id)
    WHERE status='AUDITED' AND red_source_bill_id IS NULL;

CREATE TABLE shipment_photo_task (
    id uuid PRIMARY KEY,
    bill_no varchar(80) UNIQUE NOT NULL,
    customer_id uuid NOT NULL,
    source_id uuid,
    is_new_customer boolean NOT NULL,
    specification jsonb NOT NULL,
    status text NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','BLOCKED','RELEASED')),
    version bigint NOT NULL DEFAULT 1 CHECK(version>0),
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX shipment_photo_listing ON shipment_photo_task(created_at DESC,id);
CREATE INDEX shipment_photo_source ON shipment_photo_task(source_id);
CREATE INDEX shipment_photo_customer ON shipment_photo_task(customer_id,created_at DESC,id);

CREATE TABLE shipment_photo_slot (
    task_id uuid NOT NULL REFERENCES shipment_photo_task(id),
    ordinal integer NOT NULL CHECK(ordinal BETWEEN 1 AND 2000),
    enabled boolean NOT NULL DEFAULT true,
    revision integer NOT NULL DEFAULT 0 CHECK(revision>=0),
    status text NOT NULL DEFAULT 'MISSING' CHECK(status IN ('MISSING','PENDING_REVIEW','REJECTED','APPROVED')),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY(task_id,ordinal),
    CHECK((revision=0)=(status='MISSING'))
);

CREATE TABLE shipment_photo_file (
    task_id uuid NOT NULL,
    ordinal integer NOT NULL,
    revision integer NOT NULL CHECK(revision>0),
    file_id uuid UNIQUE NOT NULL,
    mime text NOT NULL CHECK(mime IN ('image/jpeg','image/png','image/webp')),
    bytes integer NOT NULL CHECK(bytes BETWEEN 1 AND 400000),
    sha256 text NOT NULL CHECK(sha256 ~ '^[a-f0-9]{64}$'),
    photographer text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY(task_id,ordinal,revision),
    FOREIGN KEY(task_id,ordinal) REFERENCES shipment_photo_slot(task_id,ordinal)
);

-- Each accepted command is also its immutable audit and idempotency receipt.
CREATE TABLE shipment_photo_receipt (
    request_id uuid PRIMARY KEY,
    task_id uuid NOT NULL REFERENCES shipment_photo_task(id),
    version bigint NOT NULL CHECK(version>0),
    ordinal integer,
    revision integer,
    action text NOT NULL CHECK(action IN ('CREATE','UPLOAD','APPROVE','REJECT','DISABLE','ENABLE','RELEASE')),
    stage text NOT NULL,
    actor uuid NOT NULL,
    operator_name text NOT NULL,
    reason text NOT NULL,
    fingerprint text NOT NULL CHECK(fingerprint ~ '^[a-f0-9]{64}$'),
    result jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE(task_id,version),
    FOREIGN KEY(task_id,ordinal) REFERENCES shipment_photo_slot(task_id,ordinal),
    CHECK(action NOT IN ('DISABLE','REJECT') OR length(btrim(reason))>0)
);
CREATE INDEX shipment_photo_history ON shipment_photo_receipt(task_id,ordinal,revision,version DESC);

CREATE FUNCTION shipment_photo_guard() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, public AS $$
BEGIN
    IF NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'immutable creation time';
    END IF;
    IF TG_TABLE_NAME='shipment_photo_task' THEN
        IF OLD.status='RELEASED' OR NEW.version<>OLD.version+1 OR
           (to_jsonb(NEW)-'status'-'version') IS DISTINCT FROM (to_jsonb(OLD)-'status'-'version') THEN
            RAISE EXCEPTION 'invalid shipment transition';
        END IF;
        IF NEW.status='RELEASED' AND (
            NOT EXISTS(SELECT FROM shipment_photo_slot WHERE task_id=NEW.id AND enabled) OR
            EXISTS(SELECT FROM shipment_photo_slot s LEFT JOIN shipment_photo_file f USING(task_id,ordinal,revision)
                   WHERE s.task_id=NEW.id AND s.enabled AND (s.status<>'APPROVED' OR f.file_id IS NULL))
        ) THEN RAISE EXCEPTION 'incomplete shipment'; END IF;
    ELSE
        IF (NEW.task_id,NEW.ordinal) IS DISTINCT FROM (OLD.task_id,OLD.ordinal)
           OR NEW.revision < OLD.revision THEN
            RAISE EXCEPTION 'invalid shipment slot revision or identity';
        END IF;
        PERFORM 1 FROM shipment_photo_task WHERE id=OLD.task_id
            AND status<>'RELEASED' AND (NOT is_new_customer OR NEW.enabled) FOR SHARE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'protected shipment slot';
        END IF;
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION shipment_photo_guard() FROM PUBLIC;
CREATE TRIGGER shipment_photo_guard BEFORE UPDATE ON shipment_photo_task FOR EACH ROW EXECUTE FUNCTION shipment_photo_guard();
CREATE TRIGGER shipment_photo_guard BEFORE UPDATE ON shipment_photo_slot FOR EACH ROW EXECUTE FUNCTION shipment_photo_guard();

CREATE FUNCTION shipment_photo_insert_guard() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, public AS $$
DECLARE
    parent shipment_photo_task%ROWTYPE;
BEGIN
    SELECT * INTO STRICT parent FROM shipment_photo_task WHERE id=NEW.task_id FOR SHARE;
    IF TG_TABLE_NAME='shipment_photo_receipt' THEN
        IF NEW.version<>parent.version OR (parent.status='RELEASED')<>(NEW.action='RELEASE') THEN
            RAISE EXCEPTION 'invalid shipment receipt';
        END IF;
    ELSIF parent.status='RELEASED' THEN
        RAISE EXCEPTION 'released shipment is immutable';
    ELSIF TG_TABLE_NAME='shipment_photo_slot' THEN
        IF parent.version>1 OR (parent.is_new_customer AND NOT NEW.enabled) THEN
            RAISE EXCEPTION 'protected shipment slot';
        END IF;
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION shipment_photo_insert_guard() FROM PUBLIC;
CREATE TRIGGER shipment_photo_insert_guard BEFORE INSERT ON shipment_photo_slot FOR EACH ROW EXECUTE FUNCTION shipment_photo_insert_guard();
CREATE TRIGGER shipment_photo_insert_guard BEFORE INSERT ON shipment_photo_file FOR EACH ROW EXECUTE FUNCTION shipment_photo_insert_guard();
CREATE TRIGGER shipment_photo_insert_guard BEFORE INSERT ON shipment_photo_receipt FOR EACH ROW EXECUTE FUNCTION shipment_photo_insert_guard();
REVOKE ALL ON shipment_photo_task,shipment_photo_slot,shipment_photo_file,shipment_photo_receipt FROM PUBLIC;

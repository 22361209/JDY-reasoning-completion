-- No reverse dependencies on sales tables. Source identities are captured as evidence.
CREATE TABLE sales_export_consignee (
 id uuid PRIMARY KEY, customer_id uuid NOT NULL, code varchar(60) NOT NULL,
 details jsonb NOT NULL, version bigint NOT NULL CHECK(version>0), UNIQUE(customer_id,code)
);
CREATE TABLE sales_export_terms (
 order_id uuid PRIMARY KEY, owner_code text NOT NULL CHECK(owner_code IN ('AGENT','SELF_USD')),
 bank jsonb NOT NULL, actor uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE sales_export_doc (
 id uuid PRIMARY KEY, bill_no varchar(50) UNIQUE NOT NULL,
 consignee_id uuid NOT NULL REFERENCES sales_export_consignee(id),
 owner_code text NOT NULL CHECK(owner_code IN ('AGENT','SELF_USD')),
 bank jsonb NOT NULL, status text NOT NULL CHECK(status IN ('DRAFT','LOCKED')),
 version bigint NOT NULL CHECK(version>0), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX export_doc_created ON sales_export_doc(created_at DESC, id);
CREATE INDEX export_doc_status ON sales_export_doc(status,created_at DESC);
CREATE INDEX export_doc_consignee ON sales_export_doc(consignee_id,created_at DESC);
CREATE FUNCTION guard_export_doc() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
 IF OLD.status='LOCKED' OR NEW.version<>OLD.version+1 OR NEW.created_at IS DISTINCT FROM OLD.created_at OR
   (NEW.id,NEW.bill_no,NEW.consignee_id,NEW.owner_code,NEW.bank) IS DISTINCT FROM
   (OLD.id,OLD.bill_no,OLD.consignee_id,OLD.owner_code,OLD.bank)
 THEN RAISE EXCEPTION 'Locked export identity' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION guard_export_doc() FROM PUBLIC;
CREATE TRIGGER export_doc_guard BEFORE UPDATE ON sales_export_doc FOR EACH ROW EXECUTE FUNCTION guard_export_doc();
CREATE TABLE sales_export_receipt (
 request_id uuid PRIMARY KEY, actor uuid NOT NULL, action text NOT NULL, payload jsonb NOT NULL,
 result jsonb NOT NULL, doc_id uuid REFERENCES sales_export_doc(id), version bigint NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(doc_id,version)
);
CREATE TABLE sales_export_doc_line (
 doc_id uuid NOT NULL, version bigint NOT NULL, line_no integer NOT NULL CHECK(line_no>0),
 source_line_id uuid NOT NULL, qty integer NOT NULL CHECK(qty>0),
 PRIMARY KEY(doc_id,version,line_no), UNIQUE(doc_id,version,source_line_id),
 FOREIGN KEY(doc_id,version) REFERENCES sales_export_receipt(doc_id,version) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX export_doc_source ON sales_export_doc_line(source_line_id,doc_id,version);

CREATE FUNCTION guard_export_doc_line() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
 IF EXISTS(SELECT FROM sales_export_receipt WHERE doc_id=NEW.doc_id AND version=NEW.version)
 THEN RAISE EXCEPTION 'Sealed export version' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION guard_export_doc_line() FROM PUBLIC;
CREATE TRIGGER export_doc_line_guard BEFORE INSERT ON sales_export_doc_line
 FOR EACH ROW EXECUTE FUNCTION guard_export_doc_line();

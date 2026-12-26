CREATE TABLE quality_drawing (
 id uuid PRIMARY KEY, product_id uuid NOT NULL REFERENCES md_product(id),
 version int NOT NULL CHECK(version>0), UNIQUE(product_id,version),
 status text NOT NULL DEFAULT 'DRAFT' CHECK(status IN ('DRAFT','RENDERING','PUBLISHED','FAILED')),
 UNIQUE(id,product_id)
);
-- The highest published version is the current pointer. Failed attempts cannot displace it.
CREATE TABLE quality_spec (
 id uuid PRIMARY KEY, product_id uuid NOT NULL, drawing_id uuid NOT NULL,
 FOREIGN KEY(drawing_id,product_id) REFERENCES quality_drawing(id,product_id),
 stage text NOT NULL CHECK(stage IN ('DAILY','IQC','FQC','OQC')),
 version int NOT NULL CHECK(version>0), UNIQUE(product_id,stage,version),
 definition jsonb NOT NULL, status text NOT NULL DEFAULT 'PUBLISHED' CHECK(status='PUBLISHED')
);
CREATE TABLE quality_inspection (
 id uuid PRIMARY KEY, spec_id uuid NOT NULL REFERENCES quality_spec(id), snapshot jsonb NOT NULL,
 revision bigint NOT NULL DEFAULT 0, status text NOT NULL DEFAULT 'DRAFT'
 CHECK(status IN ('DRAFT','SUBMITTED','PASSED','FAILED'))
);
CREATE INDEX quality_inspection_spec ON quality_inspection(spec_id);
CREATE INDEX quality_inspection_history ON quality_inspection ((snapshot->>'openedAt') DESC NULLS LAST, id);
CREATE TABLE quality_file (
 id uuid PRIMARY KEY, version int NOT NULL CHECK(version>0),
 drawing_id uuid REFERENCES quality_drawing(id), inspection_id uuid REFERENCES quality_inspection(id),
 kind text NOT NULL CHECK(kind IN ('ORIGINAL','PAGE','PHOTO')), ordinal int NOT NULL,
 mime text NOT NULL CHECK(mime IN ('application/pdf','image/jpeg','image/png')),
 bytes int NOT NULL CHECK(bytes BETWEEN 1 AND 10485760), sha256 text NOT NULL CHECK(length(sha256)=64),
 width int, height int, UNIQUE(drawing_id,ordinal), UNIQUE(inspection_id,ordinal),
 CHECK(num_nonnulls(drawing_id,inspection_id)=1 AND
 ((kind='PHOTO' AND inspection_id IS NOT NULL AND ordinal BETWEEN 1 AND 6 AND mime='image/jpeg' AND bytes<=400000)
 OR (drawing_id IS NOT NULL AND ((kind='ORIGINAL' AND ordinal=0) OR (kind='PAGE' AND ordinal BETWEEN 1 AND 10 AND bytes<=8388608)))))
);
CREATE TABLE quality_measurement (
 inspection_id uuid REFERENCES quality_inspection(id), item_id text, sample_no int CHECK(sample_no BETWEEN 1 AND 10),
 round_no int CHECK(round_no BETWEEN 0 AND 3), reading text NOT NULL, passed boolean NOT NULL,
 PRIMARY KEY(inspection_id,item_id,sample_no,round_no)
);
CREATE TABLE quality_receipt (
 actor uuid, request_id uuid, payload jsonb NOT NULL, result jsonb NOT NULL, PRIMARY KEY(actor,request_id)
);
CREATE FUNCTION quality_transition() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_TABLE_NAME='quality_drawing' THEN
   IF (OLD.status='DRAFT' AND NEW.status='RENDERING') OR
      (OLD.status='RENDERING' AND NEW.status IN ('PUBLISHED','FAILED')) THEN RETURN NEW; END IF;
 ELSIF OLD.status='DRAFT' AND NEW.status IN ('DRAFT','SUBMITTED') AND NEW.revision=OLD.revision+1
    OR OLD.status='SUBMITTED' AND NEW.status IN ('PASSED','FAILED') AND NEW.revision=OLD.revision+1 THEN RETURN NEW;
 END IF;
 RAISE EXCEPTION 'Invalid quality transition';
END $$;
CREATE TRIGGER quality_transition BEFORE UPDATE ON quality_drawing FOR EACH ROW EXECUTE FUNCTION quality_transition();
CREATE TRIGGER quality_transition BEFORE UPDATE ON quality_inspection FOR EACH ROW EXECUTE FUNCTION quality_transition();

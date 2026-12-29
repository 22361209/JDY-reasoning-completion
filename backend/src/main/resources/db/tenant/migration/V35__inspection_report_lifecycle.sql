-- Preserve the original scope and all prior measurement/photo editions.
ALTER TABLE quality_inspection
  DROP CONSTRAINT quality_inspection_status_check,
  ADD CONSTRAINT quality_inspection_status_check CHECK (status IN ('DRAFT','SUBMITTED','PASSED','FAILED','VOIDED')),
  ADD COLUMN report_no bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  ADD COLUMN report jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(report)='object');
ALTER TABLE quality_measurement
  ADD COLUMN edition bigint NOT NULL DEFAULT 0 CHECK (edition>=0),
  DROP CONSTRAINT quality_measurement_pkey,
  ADD PRIMARY KEY (inspection_id,edition,item_id,sample_no,round_no);
ALTER TABLE quality_file
  DROP CONSTRAINT quality_file_inspection_id_ordinal_key,
  ADD UNIQUE (inspection_id,version,ordinal);

CREATE OR REPLACE FUNCTION quality_transition() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_TABLE_NAME='quality_drawing' THEN
   IF (OLD.status='DRAFT' AND NEW.status='RENDERING') OR
      (OLD.status='RENDERING' AND NEW.status IN ('PUBLISHED','FAILED')) THEN RETURN NEW; END IF;
 ELSIF NEW.revision=OLD.revision+1 AND (
    (OLD.status='DRAFT' AND NEW.status IN ('DRAFT','SUBMITTED','VOIDED')) OR
    (OLD.status='SUBMITTED' AND NEW.status IN ('PASSED','FAILED')) OR
    (OLD.status IN ('PASSED','FAILED') AND NEW.status IN ('DRAFT','VOIDED'))
 ) THEN RETURN NEW;
 END IF;
 RAISE EXCEPTION 'Invalid quality transition';
END $$;

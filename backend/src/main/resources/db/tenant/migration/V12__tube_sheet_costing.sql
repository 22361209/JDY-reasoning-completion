CREATE TABLE md_cost_grade (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), code varchar(64) UNIQUE NOT NULL CHECK(btrim(code)<>''),
 name varchar(120) NOT NULL CHECK(btrim(name)<>''), density numeric(12,6) NOT NULL CHECK(density>0 AND density<100),
 base_kg numeric(20,9) CHECK(base_kg>=0 AND base_kg<1e11),
 enabled boolean NOT NULL DEFAULT true, version bigint NOT NULL DEFAULT 0 CHECK(version>=0),
 updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid NOT NULL
);
CREATE TABLE md_cost_rule (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), grade_id uuid NOT NULL REFERENCES md_cost_grade(id),
 shape text NOT NULL CHECK(shape IN ('ROUND_TUBE','RECT_TUBE','SHEET_STAMPING')),
 state_code varchar(64) NOT NULL CHECK(btrim(state_code)<>''), axis text NOT NULL CHECK(axis IN ('STATE','OD','WALL_THICKNESS','SHEET_THICKNESS')),
 lo numeric(16,6), hi numeric(16,6), extra_kg numeric(20,9) NOT NULL CHECK(extra_kg>=0 AND extra_kg<1e11),
 enabled boolean NOT NULL DEFAULT true, version bigint NOT NULL DEFAULT 0 CHECK(version>=0),
 updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid NOT NULL,
 CHECK((axis='STATE' AND lo IS NULL AND hi IS NULL) OR
       (axis<>'STATE' AND lo IS NOT NULL AND lo>=0 AND lo<1e10 AND (hi IS NULL OR hi>lo AND hi<1e10))),
 CHECK(axis='STATE' OR axis='OD' AND shape='ROUND_TUBE' OR
       axis='WALL_THICKNESS' AND shape<>'SHEET_STAMPING' OR
       axis='SHEET_THICKNESS' AND shape='SHEET_STAMPING')
);
CREATE UNIQUE INDEX cost_active_state ON md_cost_rule(grade_id,shape,state_code) WHERE enabled AND axis='STATE';
CREATE INDEX cost_band ON md_cost_rule(grade_id,shape,state_code,axis,lo) WHERE enabled;
CREATE TABLE md_cost_card (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), product_id uuid UNIQUE NOT NULL REFERENCES md_product(id) ON DELETE RESTRICT,
 grade_id uuid REFERENCES md_cost_grade(id), shape text NOT NULL CHECK(shape IN ('ROUND_TUBE','RECT_TUBE','SHEET_STAMPING','MANUAL_FALLBACK')),
 state_code varchar(64) CHECK(state_code IS NULL OR btrim(state_code)<>''), sheet_mode text CHECK(sheet_mode IN ('A','B')),
 od numeric(16,6), width_mm numeric(16,6), height_mm numeric(16,6), t numeric(16,6), length_mm numeric(16,6),
 pitch_mm numeric(16,6), pieces integer CHECK(pieces>0), inner_mm numeric(16,6),
 od_plus numeric(16,6) NOT NULL DEFAULT 0, od_minus numeric(16,6) NOT NULL DEFAULT 0,
 t_plus numeric(16,6) NOT NULL DEFAULT 0, t_minus numeric(16,6) NOT NULL DEFAULT 0,
 width_plus numeric(16,6) NOT NULL DEFAULT 0, width_minus numeric(16,6) NOT NULL DEFAULT 0,
 height_plus numeric(16,6) NOT NULL DEFAULT 0, height_minus numeric(16,6) NOT NULL DEFAULT 0,
 length_plus numeric(16,6) NOT NULL DEFAULT 0, length_minus numeric(16,6) NOT NULL DEFAULT 0,
 inner_plus numeric(16,6) NOT NULL DEFAULT 0, inner_minus numeric(16,6) NOT NULL DEFAULT 0,
 kerf_mm numeric(16,6) NOT NULL DEFAULT 0 CHECK(kerf_mm>=0),
 loss_pct numeric(9,6) NOT NULL DEFAULT 0 CHECK(loss_pct>=0 AND loss_pct<=50),
 net_kg numeric(18,9) CHECK(net_kg>0), locked_kg numeric(18,9) CHECK(locked_kg>0),
 locked_price_kg numeric(20,9) CHECK(locked_price_kg>=0), scrap_price_kg numeric(20,9) NOT NULL DEFAULT 0 CHECK(scrap_price_kg>=0),
 basis text NOT NULL CHECK(basis IN ('NOMINAL','UPPER')), target_tax numeric(9,4) NOT NULL CHECK(target_tax BETWEEN 0 AND 100),
 version bigint NOT NULL DEFAULT 0 CHECK(version>=0), updated_by uuid NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK((shape='SHEET_STAMPING')=(sheet_mode IS NOT NULL)),
 CHECK(shape='MANUAL_FALLBACK' OR grade_id IS NOT NULL),
 CHECK(least(od_plus,od_minus,t_plus,t_minus,width_plus,width_minus,height_plus,height_minus,
             length_plus,length_minus,inner_plus,inner_minus)>=0),
 CHECK(greatest(od,inner_mm,t,width_mm,height_mm,length_mm,pitch_mm,kerf_mm,od_plus,od_minus,t_plus,t_minus,
       width_plus,width_minus,height_plus,height_minus,length_plus,length_minus,inner_plus,inner_minus)<1e10),
 CHECK(greatest(locked_kg,net_kg,0)<1e9 AND greatest(locked_price_kg,scrap_price_kg)<1e11),
 CHECK(od IS NOT NULL OR od_plus+od_minus=0),
 CHECK(inner_mm IS NOT NULL OR inner_plus+inner_minus=0),
 CHECK(t IS NOT NULL OR t_plus+t_minus=0),
 CHECK(width_mm IS NOT NULL OR width_plus+width_minus=0),
 CHECK(height_mm IS NOT NULL OR height_plus+height_minus=0),
 CHECK(length_mm IS NOT NULL OR length_plus+length_minus=0),
 CHECK(t>t_minus AND width_mm>width_minus AND height_mm>height_minus AND length_mm>length_minus AND pitch_mm>0),
 CHECK(locked_kg IS NULL OR net_kg IS NULL OR locked_kg>=net_kg),
 CHECK(shape IN ('SHEET_STAMPING','MANUAL_FALLBACK') OR net_kg IS NULL),
 CHECK(CASE shape
   WHEN 'ROUND_TUBE' THEN od IS NOT NULL AND length_mm IS NOT NULL AND
     num_nonnulls(t,inner_mm)=1 AND num_nonnulls(width_mm,height_mm,pieces,pitch_mm)=0 AND
     CASE WHEN t IS NULL THEN inner_mm>inner_minus AND inner_mm+inner_plus<od-od_minus
          AND od+od_plus-inner_mm+inner_minus<od-od_minus ELSE 2*(t+t_plus)<od-od_minus END
   WHEN 'RECT_TUBE' THEN num_nonnulls(width_mm,height_mm,t,length_mm)=4 AND num_nonnulls(od,inner_mm,pieces,pitch_mm)=0
     AND 2*(t+t_plus)<least(width_mm-width_minus,height_mm-height_minus)
   WHEN 'SHEET_STAMPING' THEN num_nonnulls(t,width_mm,pieces)=3 AND num_nonnulls(od,inner_mm,height_mm)=0
     AND kerf_mm+width_plus+width_minus+length_plus+length_minus+t_minus=0 AND
     ((sheet_mode='A' AND length_mm IS NOT NULL AND pitch_mm IS NULL AND loss_pct=0)
       OR (sheet_mode='B' AND pitch_mm IS NOT NULL AND length_mm IS NULL))
   ELSE locked_kg IS NOT NULL AND num_nonnulls(od,inner_mm,width_mm,height_mm,t,length_mm,pieces,pitch_mm)=0
     AND loss_pct+kerf_mm=0 END)
);
CREATE INDEX cost_impact ON md_cost_card(grade_id,shape,state_code);
CREATE TABLE md_cost_operation (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), card_id uuid NOT NULL REFERENCES md_cost_card(id),
 line_no integer NOT NULL CHECK(line_no>0), name varchar(120) NOT NULL CHECK(btrim(name)<>''),
 mode text NOT NULL CHECK(mode IN ('PIECE','KG')), rate numeric(18,6) NOT NULL CHECK(rate>=0 AND rate<1e12),
 UNIQUE(card_id,line_no)
);
CREATE TABLE md_cost_revision (
 id uuid PRIMARY KEY, version bigint NOT NULL DEFAULT 0 CHECK(version>=0), CHECK(id='00000000-0000-0000-0000-000000000001')
);
INSERT INTO md_cost_revision(id) VALUES ('00000000-0000-0000-0000-000000000001');
CREATE TABLE md_cost_audit (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), request_id uuid NOT NULL UNIQUE, revision bigint NOT NULL UNIQUE CHECK(revision>0),
 action text NOT NULL CHECK(action IN ('GRADE','GEOMETRY','PRICING','CARD','MARKET')), payload jsonb NOT NULL, subject_id uuid NOT NULL, before_data jsonb, after_data jsonb NOT NULL,
 impact jsonb NOT NULL, reason text NOT NULL CHECK(btrim(reason)<>''),
 operator_id uuid NOT NULL, operator_name text NOT NULL CHECK(btrim(operator_name)<>''), operated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX cost_history ON md_cost_audit(subject_id,operated_at DESC);
CREATE FUNCTION cost_no_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Cost audit is immutable'; END $$;
CREATE TRIGGER cost_audit_append_only BEFORE UPDATE OR DELETE ON md_cost_audit
 FOR EACH ROW EXECUTE FUNCTION cost_no_change();
CREATE TRIGGER cost_audit_no_truncate BEFORE TRUNCATE ON md_cost_audit
 FOR EACH STATEMENT EXECUTE FUNCTION cost_no_change();
REVOKE ALL ON FUNCTION cost_no_change() FROM PUBLIC;

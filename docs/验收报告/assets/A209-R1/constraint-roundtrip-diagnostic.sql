BEGIN;
CREATE TEMP TABLE a209r1_status_source (status VARCHAR(40) NOT NULL DEFAULT 'DRAFT',CONSTRAINT ck_material_return_status CHECK (status IN ('DRAFT','AUDITED','VOID'))) ON COMMIT DROP;
CREATE TEMP TABLE a209r1_status_target (LIKE a209r1_status_source INCLUDING DEFAULTS INCLUDING GENERATED INCLUDING IDENTITY) ON COMMIT DROP;
DO $diagnostic$ DECLARE source_definition TEXT; BEGIN
SELECT pg_get_constraintdef(oid,TRUE) INTO STRICT source_definition FROM pg_constraint WHERE conrelid='pg_temp.a209r1_status_source'::regclass AND conname='ck_material_return_status' AND contype='c';
EXECUTE format('ALTER TABLE pg_temp.a209r1_status_target ADD CONSTRAINT %I %s','ck_material_return_status',source_definition);
END $diagnostic$;
SELECT jsonb_build_object('phase','deparse_then_reparse','source',pg_get_constraintdef(s.oid,TRUE),'target',pg_get_constraintdef(t.oid,TRUE),'equal',pg_get_constraintdef(s.oid,TRUE)=pg_get_constraintdef(t.oid,TRUE))::text FROM pg_constraint s JOIN pg_constraint t ON t.conname=s.conname AND t.contype=s.contype WHERE s.conrelid='pg_temp.a209r1_status_source'::regclass AND t.conrelid='pg_temp.a209r1_status_target'::regclass;
ALTER TABLE pg_temp.a209r1_status_target DROP CONSTRAINT ck_material_return_status,ADD CONSTRAINT ck_material_return_status CHECK (status IN ('DRAFT','AUDITED','VOID'));
SELECT jsonb_build_object('phase','original_sql_rebuilt','source',pg_get_constraintdef(s.oid,TRUE),'target',pg_get_constraintdef(t.oid,TRUE),'equal',pg_get_constraintdef(s.oid,TRUE)=pg_get_constraintdef(t.oid,TRUE))::text FROM pg_constraint s JOIN pg_constraint t ON t.conname=s.conname AND t.contype=s.contype WHERE s.conrelid='pg_temp.a209r1_status_source'::regclass AND t.conrelid='pg_temp.a209r1_status_target'::regclass;
ROLLBACK;
SELECT jsonb_build_object('phase','rollback','sourceAbsent',to_regclass('pg_temp.a209r1_status_source') IS NULL,'targetAbsent',to_regclass('pg_temp.a209r1_status_target') IS NULL)::text;

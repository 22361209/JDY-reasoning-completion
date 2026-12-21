DO $$
DECLARE
    tenant text;
    original text := pg_get_functiondef('public.jdy_sync_tenant_schema_v98(text,boolean)'::regprocedure);
    evolved text;
    old_path text := current_setting('search_path');
BEGIN
    evolved := replace(original,'check_count <> 140','check_count <> 147');
    evolved := replace(evolved,'expected=99/95/219/140','expected=99/95/219/147');
    evolved := replace(evolved,'RETURN managed_count;', $indexes$
        EXECUTE format('CREATE UNIQUE INDEX IF NOT EXISTS outsourcing_material_issue_source_work_order_id_client_requ_idx ON %I.outsourcing_material_issue(source_work_order_id,client_request_id) WHERE client_request_id IS NOT NULL',tenant_schema);
        EXECUTE format('CREATE UNIQUE INDEX IF NOT EXISTS outsourcing_receipt_source_work_order_id_client_request_id_idx ON %I.outsourcing_receipt(source_work_order_id,client_request_id) WHERE client_request_id IS NOT NULL',tenant_schema);
        RETURN managed_count;
$indexes$);
    IF position('check_count <> 147' in evolved)=0 OR position('outsourcing_material_issue_source_work_order_id_client_requ_idx' in evolved)=0 THEN
        RAISE EXCEPTION 'V133 unexpected synchronizer';
    END IF;
    EXECUTE evolved;

    FOR tenant IN SELECT 'public' UNION SELECT DISTINCT btrim(schema_name) FROM public.sys_account_set
        WHERE nullif(btrim(schema_name),'') IS NOT NULL AND lower(btrim(schema_name))<>'public'
    LOOP
        IF tenant !~ '^[a-z][a-z0-9_]{0,62}$' OR EXISTS (
            SELECT 1 FROM public.sys_account_set_backup WHERE btrim(backup_schema_name)=tenant
        ) THEN RAISE EXCEPTION 'V133 unsafe schema'; END IF;
        PERFORM set_config('search_path',quote_ident(tenant),true);
        ALTER TABLE outsourcing_vendor_pool_balance
            ADD COLUMN total_opening_qty numeric(18,4) NOT NULL DEFAULT 0 CHECK(total_opening_qty >= 0),
            ADD CHECK(total_issued_qty >= 0), ADD CHECK(total_returned_qty >= 0),
            ADD CHECK(total_consumed_qty >= 0), ADD CHECK(total_scrap_qty >= 0),
            ADD CHECK(qty_balance = total_opening_qty + total_issued_qty - total_returned_qty - total_consumed_qty - total_scrap_qty);
        ALTER TABLE outsourcing_vendor_pool_txn
            DROP CONSTRAINT outsourcing_vendor_pool_txn_txn_type_check,
            ADD CHECK(txn_type IN ('OPENING_INIT','ISSUE','ISSUE_REVERSE','MATERIAL_RETURN','MATERIAL_RETURN_REVERSE',
                'RECEIPT_CONSUME','RECEIPT_CONSUME_REVERSE','POOL_SCRAP','POOL_SCRAP_REVERSE')),
            ADD CHECK(balance_after >= 0);
        ALTER TABLE outsourcing_receipt_consumption
            DROP CONSTRAINT outsourcing_receipt_consumption_actual_qty_check,
            ADD CHECK(actual_qty >= 0 AND theoretical_qty >= 0 AND (actual_qty > 0 OR theoretical_qty = 0)),
            ADD COLUMN required_snapshot numeric(18,4),
            ADD COLUMN manual_actual boolean NOT NULL DEFAULT false;
        UPDATE outsourcing_receipt_consumption SET manual_actual=true WHERE actual_qty<>theoretical_qty;
        ALTER TABLE outsourcing_work_order ADD COLUMN legacy_wip_reconciled boolean NOT NULL DEFAULT false;
        ALTER TABLE outsourcing_material_issue ADD COLUMN client_request_id varchar(64);
        -- Snapshot identity only: do not bind old receipts to a live editable BOM.
        ALTER TABLE outsourcing_receipt ADD COLUMN client_request_id varchar(64),
            ADD COLUMN source_bom_id uuid,
            ADD COLUMN posted_line_numbers jsonb NOT NULL DEFAULT '{}'::jsonb;
        ALTER TABLE outsourcing_material_return ADD COLUMN posted_line_numbers jsonb NOT NULL DEFAULT '{}'::jsonb;
        CREATE UNIQUE INDEX outsourcing_material_issue_source_work_order_id_client_requ_idx ON outsourcing_material_issue(source_work_order_id,client_request_id) WHERE client_request_id IS NOT NULL;
        CREATE UNIQUE INDEX outsourcing_receipt_source_work_order_id_client_request_id_idx ON outsourcing_receipt(source_work_order_id,client_request_id) WHERE client_request_id IS NOT NULL;
    END LOOP;
    PERFORM set_config('search_path',old_path,true);
END $$;

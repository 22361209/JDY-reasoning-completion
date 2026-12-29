-- erp_maintenance inside target DB, after successful Flyway migration.
\set ON_ERROR_STOP on
\ir identity.sql
BEGIN;
SELECT 1 / (current_database() = :'db')::int;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO :"runtime";
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO :"runtime";
REVOKE ALL ON TABLE public.flyway_schema_history FROM :"runtime";
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO :"runtime";
ALTER DEFAULT PRIVILEGES FOR ROLE erp_maintenance IN SCHEMA public
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO :"runtime";
ALTER DEFAULT PRIVILEGES FOR ROLE erp_maintenance IN SCHEMA public
    GRANT USAGE, SELECT ON SEQUENCES TO :"runtime";
-- Only the explicit reset set. No audit, identity, master data or numbering tables.
SELECT :'db' <> 'erp_platform' AS tenant
\gset
\if :tenant
REVOKE DELETE ON production_task_parent_line FROM :"runtime";
GRANT TRUNCATE ON production_task_parent_line TO :"runtime";
GRANT SELECT ON production_task_parent_balance TO :"runtime";
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON production_task_parent_balance FROM :"runtime";
REVOKE ALL ON prod_routing, prod_routing_step, prod_product_routing FROM :"runtime";
GRANT SELECT, INSERT, DELETE ON prod_routing, prod_routing_step, prod_product_routing TO :"runtime";
GRANT UPDATE(code,name,is_template,status,version,remark,updated_at,updated_by) ON prod_routing TO :"runtime";
REVOKE ALL ON inv_transfer_bill, inv_transfer_item FROM :"runtime";
GRANT SELECT, INSERT ON inv_transfer_bill, inv_transfer_item TO :"runtime";
GRANT UPDATE(bill_date,source_id,target_id,remark,status,version,revision,editor,lease,expires_at) ON inv_transfer_bill TO :"runtime";
GRANT USAGE, SELECT ON SEQUENCE inv_transfer_no TO :"runtime";
GRANT SELECT, INSERT, UPDATE ON inv_transfer_dispatch_line, inv_transfer_scan_ticket, inv_transfer_variance_case, production_relay_station TO :"runtime";
GRANT SELECT, INSERT ON inv_transfer_dispatch, inv_transfer_variance_action, inv_transfer_journal, production_relay_alert_edge TO :"runtime";
REVOKE DELETE, TRUNCATE, REFERENCES, TRIGGER ON inv_transfer_dispatch_line, inv_transfer_scan_ticket, inv_transfer_variance_case, production_relay_station FROM :"runtime";
REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON inv_transfer_dispatch, inv_transfer_variance_action, inv_transfer_journal, production_relay_alert_edge FROM :"runtime";
REVOKE ALL ON sys_user_workbench_pref FROM :"runtime";
GRANT SELECT, INSERT, TRUNCATE, UPDATE(pinned_entries,visible_sections,updated_at,version) ON sys_user_workbench_pref TO :"runtime";
REVOKE ALL ON sys_user_workbench_pref_request FROM :"runtime";
GRANT SELECT, INSERT, TRUNCATE ON sys_user_workbench_pref_request TO :"runtime";
GRANT SELECT, UPDATE ON sys_business_params TO :"runtime";
REVOKE INSERT, DELETE, TRUNCATE, REFERENCES, TRIGGER ON sys_business_params FROM :"runtime";
GRANT EXECUTE ON FUNCTION public.reset_opening_postings(uuid,uuid) TO :"runtime";
GRANT TRUNCATE ON sys_print_template_revision, sys_print_template TO :"runtime";
GRANT SELECT, INSERT, TRUNCATE ON document_print_event TO :"runtime";
REVOKE UPDATE, DELETE, REFERENCES, TRIGGER ON document_print_event FROM :"runtime";
REVOKE ALL ON sales_order_attachment_request FROM :"runtime";
GRANT SELECT, INSERT, TRUNCATE, UPDATE(status) ON sales_order_attachment_request TO :"runtime";
GRANT SELECT, INSERT, DELETE, TRUNCATE ON sales_order_attachment TO :"runtime";
REVOKE UPDATE, REFERENCES, TRIGGER ON sales_order_attachment FROM :"runtime";
GRANT SELECT, INSERT, DELETE ON md_product_name_category TO :"runtime";
REVOKE UPDATE, TRUNCATE, REFERENCES, TRIGGER ON md_product_name_category FROM :"runtime";
GRANT SELECT, INSERT ON shipment_photo_task, shipment_photo_slot, shipment_photo_file, shipment_photo_receipt TO :"runtime";
REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON shipment_photo_task, shipment_photo_slot, shipment_photo_file, shipment_photo_receipt FROM :"runtime";
GRANT UPDATE(version,status) ON shipment_photo_task TO :"runtime";
GRANT UPDATE(enabled,revision,status) ON shipment_photo_slot TO :"runtime";
GRANT SELECT, INSERT ON sales_export_consignee, sales_export_terms, sales_export_doc, sales_export_receipt, sales_export_doc_line TO :"runtime";
REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON sales_export_consignee, sales_export_terms, sales_export_doc, sales_export_receipt, sales_export_doc_line FROM :"runtime";
GRANT UPDATE(version,details) ON sales_export_consignee TO :"runtime";
GRANT UPDATE(version,status) ON sales_export_doc TO :"runtime";
GRANT SELECT, INSERT ON sales_kit, sales_kit_revision, sales_kit_part, sales_kit_offer, sales_kit_receipt, sales_kit_dispatch, sales_kit_dispatch_line TO :"runtime";
REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON sales_kit, sales_kit_revision, sales_kit_part, sales_kit_offer, sales_kit_receipt, sales_kit_dispatch, sales_kit_dispatch_line FROM :"runtime";
GRANT UPDATE(version,revision) ON sales_kit TO :"runtime";
GRANT SELECT, INSERT ON welding_sop, welding_sop_revision, welding_sop_version, welding_sop_step, welding_sop_file TO :"runtime";
REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON welding_sop, welding_sop_revision, welding_sop_version, welding_sop_step, welding_sop_file FROM :"runtime";
GRANT UPDATE(revision) ON welding_sop TO :"runtime";
GRANT UPDATE(revision,status) ON welding_sop_version TO :"runtime";
GRANT SELECT, INSERT ON quality_drawing, quality_spec, quality_inspection, quality_file, quality_measurement, quality_receipt, sales_packing_report TO :"runtime";
REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON quality_drawing, quality_spec, quality_inspection, quality_file, quality_measurement, quality_receipt, sales_packing_report FROM :"runtime";
GRANT UPDATE(status) ON quality_drawing TO :"runtime";
GRANT UPDATE(status,revision,report) ON quality_inspection TO :"runtime";
GRANT SELECT, INSERT ON catalog_write_receipt TO :"runtime";
REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON catalog_write_receipt FROM :"runtime";
GRANT SELECT, INSERT, UPDATE ON export_template TO :"runtime";
REVOKE DELETE, TRUNCATE, REFERENCES, TRIGGER ON export_template FROM :"runtime";
GRANT SELECT, INSERT, UPDATE ON sales_catalog_profile, sales_prospect TO :"runtime";
REVOKE DELETE, TRUNCATE, REFERENCES, TRIGGER ON sales_catalog_profile, sales_prospect FROM :"runtime";
GRANT SELECT, INSERT ON sales_inquiry_record TO :"runtime";
REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON sales_inquiry_record FROM :"runtime";
GRANT UPDATE(customer_type,customer_id,prospect_id) ON sales_inquiry_record TO :"runtime";
GRANT SELECT, INSERT, UPDATE ON collab_task, urgent_watch, collab_event TO :"runtime";
REVOKE DELETE, TRUNCATE, REFERENCES, TRIGGER ON collab_task, urgent_watch, collab_event FROM :"runtime";
GRANT SELECT, INSERT, UPDATE ON md_cost_grade, md_cost_rule, md_cost_card TO :"runtime";
GRANT SELECT, INSERT, UPDATE, DELETE ON md_cost_operation TO :"runtime";
GRANT SELECT, UPDATE ON md_cost_revision TO :"runtime";
GRANT SELECT, INSERT ON md_cost_audit TO :"runtime";
REVOKE DELETE ON md_cost_grade, md_cost_rule, md_cost_card FROM :"runtime";
REVOKE INSERT, DELETE ON md_cost_revision FROM :"runtime";
REVOKE UPDATE, DELETE ON md_cost_audit FROM :"runtime";
REVOKE TRUNCATE, REFERENCES, TRIGGER ON md_cost_grade, md_cost_rule, md_cost_card, md_cost_operation, md_cost_revision, md_cost_audit FROM :"runtime";
REVOKE DELETE ON sys_print_template_revision FROM :"runtime";
GRANT TRUNCATE ON TABLE
    doc_edit_lock, sys_list_filter_preset, md_import_batch,
    inv_stock_balance, inv_stock_opening,
    cash_transfer_fact, cash_transfer, sales_return_line,
    sales_return, sales_quote_line, sales_quote,
    sales_order_line, sales_order, delivery_notice_line,
    delivery_notice, sales_out_line, sales_out,
    purchase_plan_line, purchase_plan, purchase_requisition_line,
    purchase_requisition, purchase_order_line, purchase_order,
    purchase_in_line, purchase_in, purchase_return_line,
    purchase_return, outsourcing_pool_scrap_line, outsourcing_pool_scrap,
    outsourcing_material_return_line, outsourcing_material_return, outsourcing_receipt_consumption,
    outsourcing_vendor_pool_txn, outsourcing_vendor_pool_balance, outsourcing_work_order_component,
    outsourcing_work_order_line, outsourcing_work_order, outsourcing_material_issue_line,
    outsourcing_material_issue, outsourcing_receipt_line, outsourcing_receipt,
    outsourcing_return_line, outsourcing_return, outsourcing_scrap_line,
    outsourcing_scrap, production_plan_line, production_plan,
    production_task, production_task_material_snapshot, production_material_return_line,
    production_material_return, production_material_scrap_line, production_material_scrap,
    production_material_issue_line, production_material_issue, production_completion_line,
    production_completion, other_stock_in_line, other_stock_in,
    other_stock_out_line, other_stock_out, stock_transfer_line,
    stock_transfer, stock_count_line, stock_count,
    stock_count_gain_line, stock_count_gain, stock_count_loss_line,
    stock_count_loss
    TO :"runtime";
\else
REVOKE DELETE, UPDATE, TRUNCATE ON public.retired_route FROM :"runtime";
REVOKE UPDATE, TRUNCATE, REFERENCES, TRIGGER ON public.employee_creation_pending FROM  :"runtime";
REVOKE ALL ON public.sys_username_reservation FROM :"runtime";
\endif
GRANT CONNECT ON DATABASE :"db" TO :"runtime";
COMMIT;

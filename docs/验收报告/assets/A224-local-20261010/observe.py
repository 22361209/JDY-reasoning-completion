"""Read only current-run owned database; emit no identity credentials."""
import json,sys
from pathlib import Path
sys.dont_write_bytecode=True
import runtime as rt
r=rt.load()
aid=rt.lit(r['accountSetId'])+'::uuid'
tables=['purchase_order','purchase_in','purchase_return','sales_order','delivery_notice','sales_out','sales_return','stock_count','stock_count_gain','stock_count_loss','production_plan','production_task','production_material_issue','production_completion','production_material_return','ar_receivable','ap_payable']
counts=','.join(rt.lit(t)+',(SELECT count(*) FROM public.'+t+')' for t in tables)
sql="SELECT json_build_object('account', (SELECT json_build_object('id',id,'code',code,'schemaName',schema_name,'locked',inventory_opening_locked,'lockReason',inventory_opening_lock_reason) FROM public.sys_account_set WHERE id="+aid+"),'counts',json_build_object("+counts+"),'balances',COALESCE((SELECT json_agg(x ORDER BY x.code,x.warehouse) FROM (SELECT b.id,b.product_id AS \"productId\",b.warehouse_id AS \"warehouseId\",p.code,w.code AS warehouse,b.qty_on_hand AS \"onHand\",b.qty_available AS available,b.qty_reserved AS reserved,b.version FROM public.inv_stock_balance b JOIN public.md_product p ON p.id=b.product_id JOIN public.md_warehouse w ON w.id=b.warehouse_id WHERE b.account_set_id="+aid+")x),'[]'::json),'transactions',COALESCE((SELECT json_agg(x ORDER BY x.occurred_at,x.id) FROM (SELECT t.id,p.code,t.txn_type,t.qty_delta,t.qty_on_hand_after,t.source_bill_id,t.source_bill_line_id,t.source_bill_no,t.source_bill_type,t.trace_quality,t.posting_action,t.occurred_at FROM public.inv_stock_txn t JOIN public.md_product p ON p.id=t.product_id WHERE t.account_set_id="+aid+")x),'[]'::json));"
print(rt.sql(r,sql))

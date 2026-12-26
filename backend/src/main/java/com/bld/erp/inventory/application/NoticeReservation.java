package com.bld.erp.inventory.application;

import java.math.BigDecimal;
import java.util.UUID;
import com.bld.erp.system.tenant.TenantJdbc;
import static com.bld.erp.shared.application.PurchaseWriteCoordinator.conflict;

/** A partial release (or its restoration) is a zero-movement adjustment, not a reversal of the original approval. */
public final class NoticeReservation {
    private NoticeReservation() {}

    public static void adjust(TenantJdbc db, UUID line, BigDecimal change) {
        if (change.signum()==0) return;
        int written=db.update("""
            WITH source AS (
              SELECT d.*,n.bill_no,n.bill_date FROM delivery_notice_line d JOIN delivery_notice n ON n.id=d.bill_id
              WHERE d.id=? AND n.status='AUDITED' FOR UPDATE OF d
            ), locked AS (
              SELECT b.id,b.version FROM inv_stock_balance b JOIN source s USING(product_id,warehouse_id)
              FOR UPDATE OF b
            ), changed AS (
              UPDATE inv_stock_balance b SET qty_reserved=b.qty_reserved+?,qty_available=b.qty_available-?,
                 version=b.version+1,updated_at=now()
              FROM locked l WHERE b.id=l.id AND b.version=l.version AND b.qty_reserved+?>=0
                 AND b.qty_available>=? AND b.qty_on_hand=b.qty_available+b.qty_reserved
              RETURNING b.qty_on_hand
            )
            INSERT INTO inv_stock_txn(txn_type,product_id,warehouse_id,qty_delta,source_bill_type,source_bill_id,
              source_bill_line_id,source_bill_no,source_bill_date,posting_action,qty_on_hand_after,trace_quality,
              amount,reservation_delta)
            SELECT 'DELIVERY_NOTICE_ADJUST',product_id,warehouse_id,0,'DELIVERY_NOTICE',bill_id,id,bill_no,
              bill_date,'ADJUST',qty_on_hand,'EXACT',0,? FROM source CROSS JOIN changed
            """,line,change,change,change,change,change);
        if (written!=1) throw conflict("通知行预占调整失败，请核对仓库和可用量");
    }
}

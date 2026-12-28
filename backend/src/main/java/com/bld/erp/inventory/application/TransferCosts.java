package com.bld.erp.inventory.application;

import com.bld.erp.system.tenant.TenantJdbc;
import java.math.BigDecimal;
import java.util.UUID;
import static java.math.BigDecimal.ZERO;
import static java.math.RoundingMode.HALF_UP;

/** Caller holds the dispatch line and balance locks. Only monetary totals are additive. */
public final class TransferCosts {
    private TransferCosts() {}

    public static BigDecimal share(BigDecimal total,BigDecimal remaining,BigDecimal qty,BigDecimal part,boolean last) {
        if(total==null || last) return remaining;
        return total.multiply(part).divide(qty,2,HALF_UP).min(remaining);
    }

    public static BigDecimal consume(TenantJdbc db,UUID line,BigDecimal qty,boolean last) {
        var amount=db.queryForObject("""
            SELECT dispatch_amount,remaining_amount,qty FROM inv_transfer_dispatch_line WHERE id=?
            """,(r,n)->share(r.getBigDecimal(1),r.getBigDecimal(2),r.getBigDecimal(3),qty,last),line);
        db.update("UPDATE inv_transfer_dispatch_line SET remaining_amount=remaining_amount-? WHERE id=?",amount,line);
        return amount;
    }

    record Movement(BigDecimal unit,BigDecimal amount) {}

    static Movement post(TenantJdbc db,InventoryPostingCommand command,String product,String warehouse,
                         BigDecimal delta,BigDecimal after,UUID reversal) {
        UUID line=switch(command.txnType()) {
            case "TRANSFER_RECEIVE","TRANSFER_RECEIVE_REVERSE" -> db.queryForObject("""
                SELECT i.dispatch_line_id FROM inv_transfer_item i JOIN inv_transfer_bill b ON b.id=i.bill_id
                WHERE i.id=? AND b.id=? AND b.kind='IN'
                """,UUID.class,command.sourceBillLineId(),command.sourceBillId());
            case "TRANSFER_RETURN","TRANSFER_SUPPLEMENT" -> db.queryForObject("""
                SELECT v.line_id FROM inv_transfer_variance_action a
                JOIN inv_transfer_variance_case v ON v.id=a.case_id WHERE a.id=?
                """,UUID.class,command.sourceBillLineId());
            default -> command.sourceBillLineId();
        };
        var flight=db.queryForMap("""
            SELECT l.unit_cost,l.dispatch_amount,l.in_transit=0 AS complete,CASE WHEN l.state='RECEIVED_WITH_VARIANCE'
                THEN coalesce(v.variance_pending,0)=0 ELSE l.in_transit=0 END AS last_part
            FROM inv_transfer_dispatch_line l LEFT JOIN inv_transfer_variance_case v ON v.line_id=l.id
            WHERE l.id=? AND l.dispatch_id=coalesce((SELECT dispatch_id FROM inv_transfer_bill WHERE id=?),?)
              AND l.product_id=?::uuid
            """,line,command.sourceBillId(),command.sourceBillId(),product);
        var balance=db.queryForMap("""
            SELECT unit_cost,amount,mixed_known_amount,mixed_unknown_qty,mixed_known_unit FROM inv_stock_balance
            WHERE product_id=?::uuid AND warehouse_id=?::uuid
            """,product,warehouse);
        var before=after.subtract(delta);
        var unit=(BigDecimal)balance.get("unit_cost");
        var total=(BigDecimal)balance.get("amount");
        if(unit==null) total=null;
        else if(total==null) total=before.multiply(unit).setScale(2,HALF_UP);
        BigDecimal amount;
        if("TRANSFER_DISPATCH".equals(command.txnType())) {
            var sent=share(total,total,before,delta.abs(),after.signum()==0);
            db.update("UPDATE inv_transfer_dispatch_line SET dispatch_amount=?,remaining_amount=? WHERE id=?",sent,sent,line);
            amount=sent==null?null:sent.negate();
        } else if("TRANSFER_DISPATCH_REVERSE".equals(command.txnType())) {
            // V19 dispatch transactions used a zero placeholder. Use the migrated line total.
            amount=(BigDecimal)flight.get("dispatch_amount");
            db.update("UPDATE inv_transfer_dispatch_line SET remaining_amount=dispatch_amount-dispatch_amount WHERE id=?",line);
        } else if("TRANSFER_RECEIVE_REVERSE".equals(command.txnType())) {
            amount=db.queryForObject("SELECT -amount FROM inv_stock_txn WHERE id=?",BigDecimal.class,reversal);
            db.update("UPDATE inv_transfer_dispatch_line SET remaining_amount=remaining_amount-? WHERE id=?",amount,line);
        } else {
            var last="TRANSFER_RECEIVE".equals(command.txnType())?"complete":"last_part";
            amount=consume(db,line,delta,Boolean.TRUE.equals(flight.get(last)));
        }

        // An unknown receipt hides the average, but must not destroy the priced stock underneath it.
        var unknown=(BigDecimal)balance.get("mixed_unknown_qty");
        if(unknown==null) unknown=unit==null?before:ZERO;
        var known=(BigDecimal)balance.get("mixed_known_amount");
        if(known==null) known=unit==null?ZERO:total;
        var oldUnit=unit==null?(BigDecimal)balance.get("mixed_known_unit"):unit;
        // A dispatch from an unpriced mix cannot identify which units it removed.
        var result=amount==null && "TRANSFER_DISPATCH".equals(command.txnType())
            ?new Value(ZERO,after,null):new Value(known,unknown,oldUnit).move(after,delta,amount);
        boolean priced=after.signum()>0 && result.unknown.signum()==0;
        boolean mixed=result.unknown.signum()>0;
        db.update("""
            UPDATE inv_stock_balance SET unit_cost=?,amount=?,mixed_known_amount=?,mixed_unknown_qty=?,mixed_known_unit=?
            WHERE product_id=?::uuid AND warehouse_id=?::uuid
            """,priced?result.unit:null,priced?result.known:null,
            mixed?result.known:null,mixed?result.unknown:null,mixed?result.unit:null,product,warehouse);
        return new Movement((BigDecimal)flight.get("unit_cost"),amount);
    }

    /** Retain the prior price as well as its exact subtotal across an unpriced receipt. */
    public record Value(BigDecimal known,BigDecimal unknown,BigDecimal unit) {
        public Value move(BigDecimal after,BigDecimal delta,BigDecimal amount) {
            if(after.signum()==0) return new Value(ZERO,ZERO,null);
            if(amount==null) {
                var unpriced=unknown.add(delta);
                if(unpriced.signum()<0) return new Value(ZERO,after,null);
                return new Value(known,unpriced,unit);
            }
            var subtotal=known.add(amount);
            if(unknown.compareTo(after)>0 || subtotal.signum()<0) return new Value(ZERO,after,null);
            var priced=after.subtract(unknown);
            return new Value(subtotal,unknown,priced.signum()==0?null:subtotal.divide(priced,6,HALF_UP));
        }
    }
}

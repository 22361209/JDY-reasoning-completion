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

    /** Signed ledger components. Mixed quantities have no reportable total price. */
    public record Parts(BigDecimal known,BigDecimal unknown) {
        public Parts reverse() { return new Parts(known.negate(),unknown.negate()); }
        public BigDecimal amount() { return unknown.signum()==0?known:null; }
    }

    // Always issue unpriced units first, both from stock and from the remaining transit lot.
    static Parts take(BigDecimal total,BigDecimal remaining,BigDecimal pricedQty,
                      BigDecimal unknown,BigDecimal qty,boolean last) {
        var unpriced=qty.min(unknown);
        var priced=qty.subtract(unpriced);
        var cost=priced.signum()==0?ZERO:share(total,remaining,pricedQty,priced,last);
        return new Parts(cost,unpriced);
    }

    public static Parts consume(TenantJdbc db,UUID line,BigDecimal qty,boolean last) {
        var part=db.queryForObject("""
            SELECT dispatch_amount,remaining_amount,qty-dispatch_unknown_qty,remaining_unknown_qty
            FROM inv_transfer_dispatch_line WHERE id=?
            """,(r,n)->take(r.getBigDecimal(1),r.getBigDecimal(2),r.getBigDecimal(3),r.getBigDecimal(4),qty,last),line);
        deduct(db,line,part);
        return part;
    }

    private static void deduct(TenantJdbc db,UUID line,Parts part) {
        db.update("""
            UPDATE inv_transfer_dispatch_line SET remaining_amount=remaining_amount-?,
                remaining_unknown_qty=remaining_unknown_qty-? WHERE id=?
            """,part.known,part.unknown,line);
    }

    record Movement(BigDecimal unit,Parts parts,Value prior) {}
    private record Original(Parts parts,Value prior,BigDecimal qtyBefore) {}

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
            SELECT l.unit_cost,l.dispatch_amount,l.dispatch_unknown_qty,l.in_transit=0 AS complete,CASE WHEN l.state='RECEIVED_WITH_VARIANCE'
                THEN coalesce(v.variance_pending,0)=0 ELSE l.in_transit=0 END AS last_part
            FROM inv_transfer_dispatch_line l LEFT JOIN inv_transfer_variance_case v ON v.line_id=l.id
            WHERE l.id=? AND l.dispatch_id=coalesce((SELECT dispatch_id FROM inv_transfer_bill WHERE id=?),?)
              AND l.product_id=?::uuid
            """,line,command.sourceBillId(),command.sourceBillId(),product);
        var before=after.subtract(delta);
        var prior=readValue(db,product,warehouse,before);
        Parts parts;
        Original original=null;
        if("TRANSFER_DISPATCH".equals(command.txnType())) {
            var sent=prior.issue(before,delta.abs());
            var subtotal=sent.unknown.compareTo(delta.abs())==0?null:sent.known;
            db.update("""
                UPDATE inv_transfer_dispatch_line SET dispatch_amount=?,remaining_amount=?,
                    dispatch_unknown_qty=?,remaining_unknown_qty=? WHERE id=?
                """,subtotal,subtotal,sent.unknown,sent.unknown,line);
            parts=sent.reverse();
        } else if(reversal!=null) {
            original=original(db,reversal);
            if(original.parts.unknown==null) {
                // Only a legacy ZT dispatch can predate component tracking.
                if(!"TRANSFER_DISPATCH_REVERSE".equals(command.txnType())) throw inconsistent();
                var amount=(BigDecimal)flight.get("dispatch_amount");
                parts=new Parts(amount==null?ZERO:amount,(BigDecimal)flight.get("dispatch_unknown_qty"));
                original=null;
            } else parts=original.parts.reverse();
            deduct(db,line,parts);
        } else {
            var last="TRANSFER_RECEIVE".equals(command.txnType())?"complete":"last_part";
            parts=consume(db,line,delta,Boolean.TRUE.equals(flight.get(last)));
        }

        var result=apply(prior,after,delta,parts,original);
        writeValue(db,product,warehouse,after,result);
        var carried=(BigDecimal)flight.get("unit_cost");
        if(carried==null && parts.unknown.signum()==0) carried=parts.known.divide(delta,6,HALF_UP);
        return new Movement(carried,parts,prior);
    }

    private static Original original(TenantJdbc db,UUID reversal) {
        return db.queryForObject("""
                SELECT transfer_known_amount,transfer_unknown_qty,transfer_prior_amount,transfer_prior_unknown_qty,
                    transfer_prior_unit,qty_on_hand_after-qty_delta FROM inv_stock_txn WHERE id=?
                """,(r,n)->new Original(new Parts(r.getBigDecimal(1),r.getBigDecimal(2)),
                    new Value(r.getBigDecimal(3),r.getBigDecimal(4),r.getBigDecimal(5)),r.getBigDecimal(6)),reversal);
    }

    private static Value apply(Value prior,BigDecimal after,BigDecimal delta,Parts parts,Original original) {
        var result=prior.apply(after,delta,parts);
        // Preserve sub-cent unit precision only if the original balance is again intact.
        if(original!=null && after.compareTo(original.qtyBefore)==0
            && result.known.compareTo(original.prior.known)==0 && result.unknown.compareTo(original.prior.unknown)==0)
            result=original.prior;
        return result;
    }

    // The quantity update already holds the balance row lock. Reversing an issue restores
    // its signed components, even when the issue exhausted the entire mixed balance.
    static Movement postQuantity(TenantJdbc db,String product,String warehouse,BigDecimal delta,
                                 BigDecimal after,UUID reversal) {
        var before=after.subtract(delta);
        var prior=readValue(db,product,warehouse,before);
        var original=delta.signum()>0 && reversal!=null?original(db,reversal):null;
        Parts parts;
        Value result;
        if(delta.signum()<0 && after.signum()>0 && prior.unknown.signum()==0) {
            // Preserve the moving unit price and journal the actual cent difference.
            result=new Value(after.multiply(prior.unit).setScale(2,HALF_UP),ZERO,prior.unit);
            parts=new Parts(result.known.subtract(prior.known),ZERO);
        } else {
            if(delta.signum()<0) parts=prior.issue(before,delta.abs()).reverse();
            else if(original!=null && original.parts.unknown!=null) parts=original.parts.reverse();
            else {
                // Ordinary receipts and pre-V31 issues carry no historical cost breakdown.
                original=null;
                parts=new Parts(ZERO,delta);
            }
            result=apply(prior,after,delta,parts,original);
        }
        writeValue(db,product,warehouse,after,result);
        return new Movement(null,parts,prior);
    }

    private static Value readValue(TenantJdbc db,String product,String warehouse,BigDecimal before) {
        var balance=db.queryForMap("""
            SELECT unit_cost,amount,mixed_known_amount,mixed_unknown_qty,mixed_known_unit FROM inv_stock_balance
            WHERE product_id=?::uuid AND warehouse_id=?::uuid
            """,product,warehouse);
        var unit=(BigDecimal)balance.get("unit_cost");
        var total=(BigDecimal)balance.get("amount");
        if(unit==null) total=null;
        else if(total==null) total=before.multiply(unit).setScale(2,HALF_UP);
        var unknown=(BigDecimal)balance.get("mixed_unknown_qty");
        if(unknown==null) unknown=unit==null?before:ZERO;
        var known=(BigDecimal)balance.get("mixed_known_amount");
        if(known==null) known=unit==null?ZERO:total;
        return new Value(known,unknown,unit==null?(BigDecimal)balance.get("mixed_known_unit"):unit);
    }

    private static void writeValue(TenantJdbc db,String product,String warehouse,BigDecimal after,Value result) {
        boolean priced=after.signum()>0 && result.unknown.signum()==0;
        boolean mixed=result.unknown.signum()>0;
        db.update("""
            UPDATE inv_stock_balance SET unit_cost=?,amount=?,mixed_known_amount=?,mixed_unknown_qty=?,mixed_known_unit=?
            WHERE product_id=?::uuid AND warehouse_id=?::uuid
            """,priced?result.unit:null,priced?result.known:null,
            mixed?result.known:null,mixed?result.unknown:null,mixed?result.unit:null,product,warehouse);
    }

    private static org.springframework.web.server.ResponseStatusException inconsistent() {
        return new org.springframework.web.server.ResponseStatusException(
            org.springframework.http.HttpStatus.CONFLICT,"调拨成本分量与库存不符，请核对后续流水");
    }

    /** Retain the prior price as well as its exact subtotal across an unpriced receipt. */
    public record Value(BigDecimal known,BigDecimal unknown,BigDecimal unit) {
        public Parts issue(BigDecimal before,BigDecimal qty) {
            return take(known,known,before.subtract(unknown),unknown,qty,before.compareTo(qty)==0);
        }

        public Value apply(BigDecimal after,BigDecimal delta,Parts part) {
            var unpriced=unknown.add(part.unknown);
            var subtotal=known.add(part.known);
            var priced=after.subtract(unpriced);
            if(unpriced.signum()<0 || priced.signum()<0 || subtotal.signum()<0
                || priced.signum()==0 && subtotal.signum()!=0) throw inconsistent();
            var price=priced.signum()==0?null:delta.compareTo(part.unknown)==0?unit:subtotal.divide(priced,6,HALF_UP);
            return new Value(subtotal,unpriced,price);
        }
    }
}

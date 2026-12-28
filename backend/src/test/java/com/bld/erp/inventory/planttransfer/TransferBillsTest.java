package com.bld.erp.inventory.planttransfer;

import com.bld.erp.inventory.application.TransferCosts;
import com.bld.erp.inventory.application.TransferCosts.Parts;
import static java.math.BigDecimal.ONE;
import static java.math.BigDecimal.ZERO;
import java.math.BigDecimal;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;
import static com.bld.erp.inventory.planttransfer.TransferBills.*;
import static org.junit.jupiter.api.Assertions.*;

class TransferBillsTest {
    @Test void outboundUsesSeparateActions() {
        assertEquals(CREATE,permission(Kind.OUT,Action.LOCK));
        assertEquals(CREATE,permission(Kind.OUT,Action.SAVE));
        assertEquals(DELETE,permission(Kind.OUT,Action.DELETE_DRAFT));
        assertEquals(TransitService.SEND,permission(Kind.OUT,Action.AUDIT));
        assertEquals(REVERSE,permission(Kind.OUT,Action.REVERSE_AUDIT));
        assertEquals(READ,permission(Kind.OUT,Action.PRINT));
    }

    @Test void partialAndExactReceiptsAreAllowedButOverReceiptConflicts() {
        var due=new BigDecimal("99999999999999.9998");
        checkRemaining(new BigDecimal("0.0001"),due);
        checkRemaining(due,due);
        assertEquals(409,assertThrows(ResponseStatusException.class,
            ()->checkRemaining(new BigDecimal("99999999999999.9999"),due)).getStatusCode().value());
        assertEquals(400,assertThrows(ResponseStatusException.class,
            ()->checkRemaining(BigDecimal.ZERO,due)).getStatusCode().value());
    }

    @Test void zeroReceiptRequiresExplicitShortageAndOutstandingQuantity() {
        checkRemaining(BigDecimal.ZERO,BigDecimal.ONE,true);
        assertThrows(ResponseStatusException.class,()->checkRemaining(BigDecimal.ONE,BigDecimal.ONE,true));
        assertThrows(ResponseStatusException.class,()->checkRemaining(BigDecimal.ZERO,BigDecimal.ZERO,true));
    }

    @Test void lastBatchCarriesTheCentAndReversalReturnsThatExactAmount() {
        var total=new BigDecimal("1.00");
        var qty=new BigDecimal("3");
        var part=TransferCosts.share(total,total,qty,BigDecimal.ONE,false);
        var remaining=total.subtract(part).subtract(part);
        var last=TransferCosts.share(total,remaining,qty,BigDecimal.ONE,true);
        assertEquals(new BigDecimal("0.34"),last);
        var balance=new TransferCosts.Value(total,BigDecimal.ZERO,new BigDecimal("0.333333"));
        assertEquals(new BigDecimal("0.66"),balance.apply(new BigDecimal("2"),ONE.negate(),new Parts(last.negate(),ZERO)).known());
        assertNull(TransferCosts.share(null,null,qty,BigDecimal.ONE,true));
    }

    @Test void mixedCostRestoresTheOriginalValueWhenUnpricedReceiptIsReversed() {
        var original=new TransferCosts.Value(new BigDecimal("0.33"),BigDecimal.ZERO,new BigDecimal("0.333333"));
        var receipt=new Parts(ZERO,ONE);
        var mixed=original.apply(new BigDecimal("2"),ONE,receipt);
        assertEquals(BigDecimal.ONE,mixed.unknown());
        assertEquals(original,mixed.apply(ONE,ONE.negate(),receipt.reverse()));
        var extra=mixed.apply(new BigDecimal("3"),ONE,new Parts(new BigDecimal("1.01"),ZERO));
        assertEquals(new BigDecimal("1.34"),extra.apply(new BigDecimal("2"),ONE.negate(),receipt.reverse()).known());

        // B has one priced unit. A sends an unpriced unit, then B dispatches to C.
        var b=new TransferCosts.Value(new BigDecimal("1.00"),ZERO,new BigDecimal("1.000000"));
        var qty=ONE.add(ONE);
        var received=b.apply(qty,ONE,receipt);
        var dispatch=received.issue(qty,ONE).reverse();
        qty=qty.subtract(ONE);
        var issued=received.apply(qty,ONE.negate(),dispatch);
        assertEquals(b,issued);
        qty=qty.add(ONE);
        var restored=issued.apply(qty,ONE,dispatch.reverse());
        assertEquals(received,restored);
        qty=qty.subtract(ONE);
        var finalBalance=restored.apply(qty,ONE.negate(),receipt.reverse());
        assertEquals(ONE,qty);
        assertEquals(new BigDecimal("1.00"),finalBalance.known());
        assertEquals(ZERO,finalBalance.unknown());
        assertEquals(b,finalBalance);

        // A full mixed dispatch must carry both components even though its displayed amount is unknown.
        var both=received.issue(new BigDecimal("2"),new BigDecimal("2"));
        assertNull(both.amount());
        assertEquals(new BigDecimal("1.00"),both.known());
        assertEquals(ONE,both.unknown());
        var empty=received.apply(ZERO,new BigDecimal("-2"),both.reverse());
        assertEquals(received,empty.apply(new BigDecimal("2"),new BigDecimal("2"),both));
    }

    @Test void inboundAlwaysRequiresTheReceivingGrant() {
        for(var action:Action.values()) assertEquals(TransitService.RECEIVE,permission(Kind.IN,action));
    }
}

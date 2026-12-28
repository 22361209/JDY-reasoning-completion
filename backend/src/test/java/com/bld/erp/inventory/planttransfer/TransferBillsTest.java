package com.bld.erp.inventory.planttransfer;

import com.bld.erp.inventory.application.TransferCosts;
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
        assertEquals(new BigDecimal("0.66"),balance.move(new BigDecimal("2"),BigDecimal.ONE.negate(),last.negate()).known());
        assertNull(TransferCosts.share(null,null,qty,BigDecimal.ONE,true));
    }

    @Test void mixedCostRestoresTheOriginalValueWhenUnpricedReceiptIsReversed() {
        var original=new TransferCosts.Value(new BigDecimal("0.33"),BigDecimal.ZERO,new BigDecimal("0.333333"));
        var mixed=original.move(new BigDecimal("2"),BigDecimal.ONE,null);
        assertEquals(BigDecimal.ONE,mixed.unknown());
        assertEquals(original,mixed.move(BigDecimal.ONE,BigDecimal.ONE.negate(),null));
        var extra=mixed.move(new BigDecimal("3"),BigDecimal.ONE,new BigDecimal("1.01"));
        assertEquals(new BigDecimal("1.34"),extra.move(new BigDecimal("2"),BigDecimal.ONE.negate(),null).known());
    }

    @Test void inboundAlwaysRequiresTheReceivingGrant() {
        for(var action:Action.values()) assertEquals(TransitService.RECEIVE,permission(Kind.IN,action));
    }
}

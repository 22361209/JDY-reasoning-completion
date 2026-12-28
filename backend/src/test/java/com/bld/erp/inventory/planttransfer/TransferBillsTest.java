package com.bld.erp.inventory.planttransfer;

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

    @Test void inboundAlwaysRequiresTheReceivingGrant() {
        for(var action:Action.values()) assertEquals(TransitService.RECEIVE,permission(Kind.IN,action));
    }
}

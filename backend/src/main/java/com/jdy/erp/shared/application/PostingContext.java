package com.jdy.erp.shared.application;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.UUID;

import com.jdy.erp.inventory.application.InventoryPostingCommand;
import com.jdy.erp.inventory.application.InventoryPostingCommand.PostingAction;
import com.jdy.erp.inventory.application.InventoryPostingCommand.TraceQuality;

public record PostingContext(
    String channel,
    String productCode,
    String warehouseCode,
    BigDecimal qtyDelta,
    String txnType,
    String sourceBillType,
    String sourceBillNo,
    LocalDate billDate,
    UUID sourceBillId,
    UUID sourceBillLineId,
    PostingAction postingAction,
    TraceQuality traceQuality,
    Long expectedVersion
) {
    public static PostingContext inventory(InventoryPostingCommand command) {
        return new PostingContext(
            InventoryPostingHook.CHANNEL,
            command.productCode(),
            command.warehouseCode(),
            command.quantity(),
            command.txnType(),
            command.sourceBillType(),
            command.sourceBillNo(),
            command.sourceBillDate(),
            command.sourceBillId(),
            command.sourceBillLineId(),
            command.postingAction(),
            command.traceQuality(),
            command.expectedVersion()
        );
    }
}

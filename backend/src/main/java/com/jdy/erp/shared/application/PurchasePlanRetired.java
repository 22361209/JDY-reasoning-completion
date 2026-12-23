package com.jdy.erp.shared.application;

public final class PurchasePlanRetired extends org.springframework.web.server.ResponseStatusException {
    public PurchasePlanRetired() {
        super(org.springframework.http.HttpStatus.GONE, "采购已精简为四环，请从已审请购生成订单");
    }
}

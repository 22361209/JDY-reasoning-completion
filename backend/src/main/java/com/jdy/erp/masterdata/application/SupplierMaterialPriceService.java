package com.jdy.erp.masterdata.application;

import com.jdy.erp.shared.application.DocumentFxCalculator.Currency;

import com.jdy.erp.shared.application.OperationLogService;
import com.jdy.erp.system.security.*;
import com.jdy.erp.system.tenant.*;
import java.util.*;
import org.springframework.stereotype.Service;

@Service
public class SupplierMaterialPriceService extends PartnerMappingRepository {
    public SupplierMaterialPriceService(TenantJdbc db,CurrentPermissionService permissions,CurrentSessionService session,OperationLogService log) {
        super(db,permissions,session,log,"SUPPLIER");
    }

    public record Create(UUID partnerId,UUID productId,String partnerProductCode,String partnerProductName,
                         String remark,Boolean isDefault,Map<Currency,PartnerPriceWriter.Price> prices) {
        @com.fasterxml.jackson.annotation.JsonAnySetter
        public void reject(String field,Object value) { throw new IllegalArgumentException(field); }
    }

    public record Patch(String partnerProductName,String remark,Boolean enabled,Boolean isDefault,Long expectedVersion) {
        @com.fasterxml.jackson.annotation.JsonAnySetter
        public void reject(String field,Object value) { throw new IllegalArgumentException(field); }
    }

    @TenantTransactional
    public UUID create(Create c) {
        return save(null,c.partnerId(),c.productId(),c.partnerProductCode(),c.partnerProductName(),c.remark(),
            true,c.isDefault(),null,c.prices());
    }

    @TenantTransactional
    public UUID patch(UUID id,Patch p) {
        return save(id,null,null,null,p.partnerProductName(),p.remark(),p.enabled(),p.isDefault(),p.expectedVersion(),null);
    }
}

package com.jdy.erp.system.tenant;

import java.lang.annotation.*;
import org.springframework.core.annotation.AliasFor;
import org.springframework.transaction.annotation.*;

@Target({ElementType.TYPE, ElementType.METHOD})
@Retention(RetentionPolicy.RUNTIME)
@Transactional(transactionManager = "tenantTransactionManager")
public @interface TenantTransactional {
    @AliasFor(annotation = Transactional.class)
    boolean readOnly() default false;

    @AliasFor(annotation = Transactional.class)
    Propagation propagation() default Propagation.REQUIRED;

    @AliasFor(annotation = Transactional.class)
    Isolation isolation() default Isolation.DEFAULT;
}

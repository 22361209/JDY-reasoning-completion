package com.bld.erp.shipmentphoto;

import java.io.IOException;

/** Private immutable objects. Implementations must enforce scope even for reads. */
public interface PhotoStoragePort {
    record Scope(String tenantId, String shipmentId) {}
    record ObjectKey(Scope scope, String sha256) {}

    void putIfAbsent(ObjectKey key, byte[] original) throws IOException;
    byte[] read(ObjectKey key) throws IOException;
}

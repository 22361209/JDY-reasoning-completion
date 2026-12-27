package com.bld.erp.shipmentphoto;

import com.bld.erp.quality.PrivatePhotoStore;
import com.bld.erp.quality.PrivatePhotoStore.Stored;
import java.io.*;
import java.util.*;
import org.springframework.web.server.ResponseStatusException;

/** Per-request binding. No file IDs or paths cross the HTTP boundary. */
final class ShipmentMedia implements PhotoStoragePort {
    private final PrivatePhotoStore store;
    private final Map<ObjectKey,Stored> files=new HashMap<>();
    private final PrivatePhotoStore.Prepared prepared;

    ShipmentMedia(PrivatePhotoStore store, PrivatePhotoStore.Prepared prepared) {
        this.store=store;
        this.prepared=prepared;
    }

    static PrivatePhotoStore.Prepared prepare(PrivatePhotoStore store, PrivatePhotoStore.Upload upload) {
        if (upload==null || !("image/jpeg".equals(upload.mime()) || "image/png".equals(upload.mime())))
            throw ShipmentService.bad("请使用 JPEG 或 PNG 货照");
        try {
            return store.prepare(upload);
        } catch (UncheckedIOException | IllegalStateException e) { throw PrivatePhotoStore.unavailable(); }
        catch (ResponseStatusException e) {
            if (e.getStatusCode().is5xxServerError()) throw PrivatePhotoStore.unavailable();
            throw e;
        }
    }

    void bind(ObjectKey key,Stored file) { files.put(key,file); }
    Stored file(ObjectKey key) { return files.get(key); }

    public void putIfAbsent(ObjectKey key,byte[] bytes) {
        if (files.containsKey(key)) return;
        if (prepared==null || !PhotoFile.digest(bytes).equals(key.sha256())) throw PrivatePhotoStore.unavailable();
        try {
            Stored stored=prepared.publish();
            if (!stored.sha256().equals(key.sha256()) || stored.bytes()!=bytes.length) throw PrivatePhotoStore.unavailable();
            bind(key,stored);
        } catch (UncheckedIOException | IllegalStateException e) { throw PrivatePhotoStore.unavailable(); }
    }

    public byte[] read(ObjectKey key) {
        Stored file=files.get(key);
        if (file==null) throw PrivatePhotoStore.unavailable();
        try { return store.read(file); }
        catch (UncheckedIOException | IllegalStateException e) { throw PrivatePhotoStore.unavailable(); }
    }
}

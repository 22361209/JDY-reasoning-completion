package com.bld.erp.production.application;

import com.bld.erp.quality.PrivatePhotoStore;
import com.bld.erp.production.application.WeldingSopService.*;
import com.fasterxml.jackson.databind.*;
import java.security.*;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/** Decode outside the transaction. The transaction owns only the final atomic file moves. */
@Service
public class WeldingSopCommands {
    private static final ObjectMapper JSON=new ObjectMapper()
        .enable(DeserializationFeature.FAIL_ON_NULL_FOR_PRIMITIVES)
        .enable(DeserializationFeature.FAIL_ON_NUMBERS_FOR_ENUMS)
        .disable(DeserializationFeature.ACCEPT_FLOAT_AS_INT);
    private final PrivatePhotoStore photos;
    private final WeldingSopService service;

    public WeldingSopCommands(PrivatePhotoStore photos,WeldingSopService service) {
        this.photos=photos;
        this.service=service;
    }

    public Receipt submit(UUID product,UUID actor,JsonNode body,boolean publish) {
        var pending=new HashMap<UUID,PrivatePhotoStore.Prepared>();
        try {
            var cmd=JSON.treeToValue(body,Command.class);
            if (cmd==null || cmd.requestId()==null || cmd.expectedVersion()==null || cmd.expectedVersion()<0
                || cmd.version()==null || cmd.document()==null || cmd.uploads()==null || cmd.uploads().size()>6
                || body.path("document").toString().length()>100000 || cmd.document().content().steps().size()>100
                || !body.path("expectedVersion").isIntegralNumber() || !body.path("version").isIntegralNumber())
                throw new IllegalArgumentException();
            var hash=MessageDigest.getInstance("SHA-256").digest(JSON.writeValueAsBytes(List.of(product,publish,body)));
            var fingerprint=HexFormat.of().formatHex(hash);
            var prior=service.preflight(product,actor,cmd,publish,fingerprint);
            if (prior.isPresent()) return prior.get();
            cmd.uploads().forEach((key,file)->pending.put(key,photos.prepare(file)));
            return service.write(product,actor,cmd,publish,fingerprint,pending);
        } catch (java.io.UncheckedIOException unavailable) {
            throw PrivatePhotoStore.unavailable();
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        } catch (java.io.IOException | IllegalArgumentException invalid) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"请核对 SOP 参数与照片");
        } catch (org.springframework.dao.DuplicateKeyException conflict) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,"版本或照片冲突，请重新核对");
        } finally {
            for (var image:pending.values()) {
                try { image.close(); }
                catch (RuntimeException cleanup) {
                    System.getLogger(getClass().getName()).log(System.Logger.Level.WARNING,"SOP 临时图片清理失败");
                }
            }
        }
    }
}

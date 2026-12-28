package com.bld.erp.shared.application;

import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

public record DocumentRevision(UUID documentId, String expectedVersion) {
    public long version() {
        try {
            if (documentId == null || expectedVersion == null || !expectedVersion.matches("0|[1-9][0-9]{0,18}"))
                throw new NumberFormatException();
            return Long.parseLong(expectedVersion);
        } catch (NumberFormatException invalid) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "请提供单据身份和有效版本");
        }
    }

    public void check(Map<String, Object> locked) {
        if (version() != Long.parseLong(locked.get("version").toString())
            || !documentId.toString().equals(locked.get("id").toString()))
            throw new ResponseStatusException(HttpStatus.CONFLICT, "单据身份或版本已变化，请重新加载");
    }
}

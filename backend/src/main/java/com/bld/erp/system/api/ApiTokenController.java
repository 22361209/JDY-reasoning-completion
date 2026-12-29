package com.bld.erp.system.api;

import com.bld.erp.system.application.ApiTokens;
import com.bld.erp.system.security.*;
import java.util.*;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/system/api-tokens")
public class ApiTokenController {
    private final ApiTokens tokens;
    public ApiTokenController(ApiTokens tokens) { this.tokens=tokens; }

    @GetMapping
    @RequirePermission(read=RequirePermission.Read.API_TOKENS)
    public Map<String,Object> list() { return tokens.list(); }

    @PostMapping
    @WriteAccess(WriteAccess.Policy.ISSUE_TOKEN)
    public ResponseEntity<ApiTokens.Issued> create(@RequestBody ApiTokens.Create request) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(tokens.create(request));
    }

    @PostMapping("/revoke")
    @WriteAccess(WriteAccess.Policy.REVOKE_TOKEN)
    public void revoke(@RequestBody ApiTokens.Revoke request) { tokens.revoke(request); }
}

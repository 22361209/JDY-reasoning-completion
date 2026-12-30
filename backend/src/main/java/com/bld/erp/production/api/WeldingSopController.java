package com.bld.erp.production.api;

import com.bld.erp.shared.application.SearchTerms;
import org.springframework.util.MultiValueMap;
import com.bld.erp.production.application.*;
import com.bld.erp.quality.PrivatePhotoStore;
import com.bld.erp.system.security.*;
import com.fasterxml.jackson.databind.JsonNode;
import java.util.*;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/production/welding-sops")
public class WeldingSopController {
    private final WeldingSopService service;
    private final WeldingSopCommands commands;
    private final PrivatePhotoStore photos;
    private final CurrentSessionService session;

    public WeldingSopController(WeldingSopService service,WeldingSopCommands commands,
                                PrivatePhotoStore photos,CurrentSessionService session) {
        this.service=service;
        this.commands=commands;
        this.photos=photos;
        this.session=session;
    }

    @GetMapping
    @RequirePermission("production.welding_sop.view")
    public Object list(@RequestParam(defaultValue="") String q, @RequestParam MultiValueMap<String,String> params) {
        return service.list(SearchTerms.whole(params.get("terms"), q),false,false);
    }

    @GetMapping("/editor")
    @RequirePermission("production.welding_sop.manage")
    public Object drafts(@RequestParam(defaultValue="") String q, @RequestParam MultiValueMap<String,String> params,@RequestParam(defaultValue="false") boolean candidates) {
        return service.list(SearchTerms.whole(params.get("terms"), q),true,candidates);
    }

    @GetMapping("/current")
    @RequirePermission("production.welding_sop.view")
    public Object byCode(@RequestParam String productCode) { return service.current(productCode); }

    @GetMapping("/{product}")
    @RequirePermission("production.welding_sop.view")
    public Object current(@PathVariable UUID product) { return service.detail(product,false); }

    @GetMapping("/editor/{product}")
    @RequirePermission("production.welding_sop.manage")
    public Object edit(@PathVariable UUID product) { return service.detail(product,true); }

    @GetMapping("/{product}/photos/{id}")
    @RequirePermission("production.welding_sop.view")
    public ResponseEntity<byte[]> photo(@PathVariable UUID product,@PathVariable UUID id,@RequestParam long revision) {
        return image(product,id,revision,false);
    }

    @GetMapping("/editor/{product}/photos/{id}")
    @RequirePermission("production.welding_sop.manage")
    public ResponseEntity<byte[]> draftPhoto(@PathVariable UUID product,@PathVariable UUID id,@RequestParam long revision) {
        return image(product,id,revision,true);
    }

    private ResponseEntity<byte[]> image(UUID product,UUID id,long revision,boolean editing) {
        var file=service.photo(product,id,revision,editing);
        try {
            return ResponseEntity.ok().header(HttpHeaders.CACHE_CONTROL,"private, no-store")
                .header(HttpHeaders.CONTENT_DISPOSITION,"inline").header("X-Content-Type-Options","nosniff")
                .contentType(MediaType.parseMediaType(file.mime())).body(photos.read(file));
        } catch (java.io.UncheckedIOException unavailable) {
            throw PrivatePhotoStore.unavailable();
        }
    }

    @PostMapping("/{product}/discard")
    @RequirePermission("production.welding_sop.manage")
    public Object discard(@PathVariable UUID product,@RequestBody Discard request) {
        return service.discard(product,request.expectedVersion());
    }

    public record Discard(long expectedVersion) {}

    @PostMapping("/{product}/save")
    @RequirePermission("production.welding_sop.manage")
    public Object save(@PathVariable UUID product,@RequestBody JsonNode body) {
        return commands.submit(product,UUID.fromString(session.currentUserId()),body,false);
    }

    @PostMapping("/{product}/publish")
    @RequirePermission({"production.welding_sop.manage","production.welding_sop.publish"})
    public Object publish(@PathVariable UUID product,@RequestBody JsonNode body) {
        return commands.submit(product,UUID.fromString(session.currentUserId()),body,true);
    }
}

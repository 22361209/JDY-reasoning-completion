package com.bld.erp.sales.api;

import com.bld.erp.sales.application.SalesOrderAttachments;
import com.bld.erp.shared.application.DocumentAction;
import com.bld.erp.system.security.RequireDocumentPermission;
import java.nio.charset.StandardCharsets;
import java.util.*;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.util.UriUtils;

@RestController
@RequestMapping("/api/sales/orders/{id}/attachments")
public class SalesOrderAttachmentController {
    private final SalesOrderAttachments files;
    public SalesOrderAttachmentController(SalesOrderAttachments files) { this.files=files; }

    @GetMapping
    @RequireDocumentPermission(type="salesOrder",action=DocumentAction.READ)
    public List<Map<String,Object>> list(@PathVariable String id) { return files.list(id); }

    @PostMapping
    @RequireDocumentPermission(type="salesOrder",action=DocumentAction.CREATE)
    public List<Map<String,Object>> upload(@PathVariable String id,@RequestParam UUID orderId,
            @RequestParam long expectedVersion,@RequestParam UUID requestId,@RequestParam MultipartFile file) throws java.io.IOException {
        return files.upload(id,orderId,expectedVersion,requestId,file.getOriginalFilename(),file.getBytes());
    }

    @DeleteMapping("/{attId}")
    @RequireDocumentPermission(type="salesOrder",action=DocumentAction.CREATE)
    public List<Map<String,Object>> delete(@PathVariable String id,@PathVariable UUID attId,
            @RequestParam UUID orderId,@RequestParam long expectedVersion) {
        return files.delete(id,orderId,expectedVersion,attId);
    }

    @GetMapping("/{attId}")
    @RequireDocumentPermission(type="salesOrder",action=DocumentAction.READ)
    public ResponseEntity<byte[]> download(@PathVariable String id,@PathVariable UUID attId,
            @RequestParam(defaultValue="0") String inline) {
        var file=files.download(id,attId);
        boolean show="1".equals(inline) && Set.of("application/pdf","image/jpeg","image/png","image/webp").contains(file.type());
        String name=UriUtils.encode(file.name().replaceAll("[\\r\\n\"]",""),StandardCharsets.UTF_8);
        return ResponseEntity.ok().contentType(MediaType.parseMediaType(file.type()))
            .header("X-Content-Type-Options","nosniff")
            .header("Content-Security-Policy","default-src 'none'; sandbox; frame-ancestors 'self'")
            .header(HttpHeaders.CACHE_CONTROL,"private, no-store")
            .header(HttpHeaders.CONTENT_DISPOSITION,(show?"inline":"attachment")+"; filename*=UTF-8''"+name)
            .body(file.data());
    }
}

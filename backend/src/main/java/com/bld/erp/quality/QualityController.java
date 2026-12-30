package com.bld.erp.quality;

import com.bld.erp.shared.application.SearchTerms;
import org.springframework.util.MultiValueMap;
import com.bld.erp.system.security.*;
import com.bld.erp.system.tenant.*;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.io.*;
import java.nio.file.*;
import java.util.*;
import org.springframework.web.bind.annotation.*;
import static com.bld.erp.quality.QualityService.*;

@RestController
@RequestMapping("/api/quality")
public class QualityController {
    private final QualityService quality;
    private final CurrentSessionService session;
    private final TenantJdbc db;
    private final CurrentPermissionService permissions;

    QualityController(QualityService quality,CurrentSessionService session,TenantJdbc db,CurrentPermissionService permissions) {
        this.quality=quality; this.session=session; this.db=db; this.permissions=permissions;
    }
    // Resolve platform permissions before entering any tenant transaction.
    private UUID draftOwner() {
        return permissions.hasPermission("quality.inspection.view")?null:UUID.fromString(session.currentUserId());
    }
    private DeletionAccess deletionAccess() {
        return new DeletionAccess(UUID.fromString(session.currentUserId()),
            permissions.hasPermission("quality.inspection.record"),
            "ADMIN".equals(permissions.currentRoleCode()) || permissions.platformAdmin());
    }
    private ObjectNode command(String action,UUID owner,ObjectNode body) {
        var access=Set.of("drawing","spec").contains(action)?null:deletionAccess();
        if(Set.of("unaudit","void").contains(action) && (!access.record() || !access.admin() || !permissions.hasPermission("quality.inspection.view")))
            throw new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.FORBIDDEN,"仅具备检验查看及录入权限的管理员可以反审或作废检验报告");
        var actor=access==null ? UUID.fromString(session.currentUserId()) : access.actor();
        ObjectNode result;
        try {
            result=quality.write(action,owner,body,actor,
                access==null?null:draftOwner(),access==null?null:session.currentDisplayName());
        } catch(UncheckedIOException e) {
            throw PrivatePhotoStore.unavailable();
        } catch(PrivateImages.InvalidMedia invalid) { throw bad(); }
        if("FAILED".equals(result.path("status").asText()) && action.equals("drawing")) throw bad();
        if(access!=null && result.has("snapshot")) return access.describe(result);
        return result;
    }
    @PostMapping("/drawings") @RequirePermission("quality.drawing.manage")
    public ObjectNode publish(@RequestBody ObjectNode body) { return command("drawing",null,body); }

    @PostMapping("/specs") @RequirePermission("quality.spec.manage")
    public ObjectNode spec(@RequestBody ObjectNode body) { return command("spec",null,body); }

    @PostMapping("/inspections") @RequirePermission("quality.inspection.record")
    public ObjectNode open(@RequestBody ObjectNode body) {
        check(!body.hasNonNull("intent") || body.path("intent").isTextual());
        String action=body.path("intent").asText("open");
        check(Set.of("open","save","submit").contains(action));
        return command(action,null,body);
    }

    @PostMapping("/inspections/{id}/{action}") @RequirePermission("quality.inspection.record")
    public ObjectNode record(@PathVariable UUID id,@PathVariable String action,@RequestBody ObjectNode body) {
        check(Set.of("measure","photo","save","submit","unaudit","void").contains(action));
        return command(action,id,body);
    }

    @PostMapping("/inspections/{id}/discard") @RequirePermission("quality.inspection.record")
    public Map<String,Boolean> discard(@PathVariable UUID id,@RequestBody ObjectNode body) {
        return quality.discard(id,body,deletionAccess());
    }

    @GetMapping("/inspections/{id}") @RequirePermission(value={"quality.inspection.view","quality.inspection.record"},anyOf=true)
    public ObjectNode inspection(@PathVariable UUID id) { return deletionAccess().describe(quality.inspection(id,draftOwner())); }

    @GetMapping("/drawings/{id}") @RequirePermission("quality.drawing.view")
    public ObjectNode drawing(@PathVariable UUID id) { return quality.drawing(id); }

    @GetMapping("/products")
    @RequirePermission(value={"quality.inspection.view","quality.inspection.record","quality.spec.manage","quality.drawing.view","quality.drawing.manage"},anyOf=true)
    public List<Map<String,Object>> products(@RequestParam(defaultValue="") String q, @RequestParam MultiValueMap<String,String> params) {
        return quality.products(SearchTerms.whole(params.get("terms"), q));
    }

    @GetMapping("/products/{id}/archive")
    @RequirePermission(value={"quality.drawing.view","quality.spec.manage"},anyOf=true)
    public List<ObjectNode> archive(@PathVariable UUID id) { return quality.archive(id); }

    @GetMapping("/inspections") @RequirePermission(value={"quality.inspection.view","quality.inspection.record"},anyOf=true)
    public List<Map<String,Object>> history(@RequestParam(required=false) UUID product,
                                             @RequestParam(defaultValue="0") int page,
                                             @RequestParam(defaultValue="") String q, @RequestParam MultiValueMap<String,String> params,
                                             @RequestParam(defaultValue="") String status) {
        return quality.history(product,page,draftOwner(),deletionAccess(),SearchTerms.whole(params.get("terms"), q),status);
    }

    @GetMapping("/products/{id}")
    @RequirePermission(value={"quality.inspection.view","quality.inspection.record","quality.spec.manage","quality.drawing.view","quality.drawing.manage"},anyOf=true)
    public ObjectNode versions(@PathVariable UUID id) {
        return quality.versions(id);
    }

    @GetMapping("/drawings/{owner}/files/{id}") @RequirePermission("quality.drawing.view")
    public void file(@PathVariable UUID owner,@PathVariable UUID id,jakarta.servlet.http.HttpServletResponse response) throws IOException {
        stream(owner,id,false,response);
    }
    @GetMapping("/inspections/{owner}/photos/{id}") @RequirePermission("quality.inspection.view")
    public void photo(@PathVariable UUID owner,@PathVariable UUID id,jakarta.servlet.http.HttpServletResponse response) throws IOException {
        stream(owner,id,true,response);
    }
    private void stream(UUID owner,UUID id,boolean photo,jakarta.servlet.http.HttpServletResponse response) throws IOException {
        var t=TenantContext.requireTenant();
        var files=db.queryForList("""
            SELECT f.* FROM quality_file f CROSS JOIN tenant_runtime_state r
            WHERE r.account_set_id=?::uuid AND r.database_id=?::uuid AND f.id=? AND
              ((? AND inspection_id=? AND EXISTS (SELECT FROM quality_inspection h WHERE h.id=f.inspection_id
                    AND (h.report->'photos' IS NULL OR h.report->'photos' @> jsonb_build_array(f.id::text))) AND NOT EXISTS(SELECT FROM quality_receipt
                    WHERE payload->>'discardedDraft'=f.inspection_id::text)) OR (NOT ? AND drawing_id=? AND EXISTS
                (SELECT FROM quality_drawing WHERE id=f.drawing_id AND status='PUBLISHED')))
            """,t.accountSetId(),t.databaseId(),id,photo,owner,photo,owner);
        found(!files.isEmpty());
        var f=files.getFirst();
        Path path=PrivateImages.file(id,(int)f.get("version"),false);
        found(Files.isRegularFile(path,LinkOption.NOFOLLOW_LINKS) && Files.size(path)==(int)f.get("bytes"));
        try(var input=Files.newInputStream(path,LinkOption.NOFOLLOW_LINKS)) {
            response.setHeader("Cache-Control","no-store");
            response.setHeader("X-Content-Type-Options","nosniff");
            response.setHeader("Content-Disposition","ORIGINAL".equals(f.get("kind"))?"attachment":"inline");
            response.setContentType((String)f.get("mime"));
            response.setContentLength((int)f.get("bytes"));
            input.transferTo(response.getOutputStream());
        }
    }
}

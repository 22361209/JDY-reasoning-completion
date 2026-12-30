package com.bld.erp.shipmentphoto;

import com.bld.erp.shared.application.SearchTerms;
import org.springframework.util.MultiValueMap;
import com.bld.erp.quality.PrivatePhotoStore;
import com.bld.erp.system.security.CurrentSessionService;
import com.bld.erp.system.security.RequirePermission;
import jakarta.servlet.http.HttpServletResponse;
import java.io.*;
import java.util.*;
import java.util.concurrent.Semaphore;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;
import static com.bld.erp.shipmentphoto.ShipmentService.*;

@RestController
@RequestMapping("/api/sales/shipment-photos")
public class ShipmentPhotoController {
    private final ShipmentService tasks;
    private final CurrentSessionService session;
    private final PrivatePhotoStore store;
    private final Semaphore exports=new Semaphore(2);
    private static final String VIEW="sales.shipment_photo.view", REVIEW="sales.shipment_photo.review",
        CAPTURE="sales.shipment_photo.capture", EXPORT="sales.shipment_photo.export";

    public ShipmentPhotoController(ShipmentService tasks,CurrentSessionService session,PrivatePhotoStore store) {
        this.tasks=tasks;
        this.session=session;
        this.store=store;
    }

    private Actor actor() { return new Actor(UUID.fromString(session.currentUserId()),session.currentDisplayName()); }

    @GetMapping
    @RequirePermission(value={VIEW,CAPTURE},anyOf=true)
    public Object list(@RequestParam(defaultValue="") String q, @RequestParam MultiValueMap<String,String> params) { return tasks.list(SearchTerms.whole(params.get("terms"), q)); }

    @GetMapping("/options")
    @RequirePermission({VIEW,REVIEW})
    public Object options(@RequestParam(defaultValue="") String q, @RequestParam MultiValueMap<String,String> params) { return tasks.options(SearchTerms.whole(params.get("terms"), q)); }

    @GetMapping("/{id}")
    @RequirePermission(value={VIEW,CAPTURE},anyOf=true)
    public Object detail(@PathVariable UUID id) { return tasks.detail(id); }

    @GetMapping("/{id}/gate")
    @RequirePermission(VIEW)
    public Object gate(@PathVariable UUID id) { return tasks.gate(id); }

    @PostMapping
    @RequirePermission({VIEW,REVIEW})
    public Object create(@RequestBody Command command) { return tasks.execute(actor(),null,Action.CREATE,command,null); }

    @PostMapping("/{id}/upload")
    @RequirePermission(CAPTURE)
    public Object upload(@PathVariable UUID id,@RequestBody Command command) {
        Actor user=actor();
        var prior=tasks.preflightUpload(user,id,command);
        if (prior.isPresent()) return prior.get();
        var prepared=ShipmentMedia.prepare(store,command.upload());
        try {
            return tasks.execute(user,id,Action.UPLOAD,command,prepared);
        } catch (UncheckedIOException failure) { throw PrivatePhotoStore.unavailable(); }
        finally {
            try { prepared.close(); }
            catch (RuntimeException cleanup) {
                System.getLogger(getClass().getName()).log(System.Logger.Level.WARNING,"货照临时图片清理失败");
            }
        }
    }

    @PostMapping("/{id}/{action}")
    @RequirePermission({VIEW,REVIEW})
    public Object review(@PathVariable UUID id,@PathVariable Action action,@RequestBody Command command) {
        if (action==Action.CREATE || action==Action.UPLOAD) throw bad("操作无效");
        return tasks.execute(actor(),id,action,command,null);
    }

    private static void headers(HttpServletResponse response,String mime,int length) {
        response.setContentType(mime);
        response.setHeader("Cache-Control","private, no-store");
        response.setHeader("X-Content-Type-Options","nosniff");
        response.setContentLength(length);
    }

    @GetMapping("/{id}/photos/{ordinal}/{revision}")
    @RequirePermission({VIEW,REVIEW})
    public void image(@PathVariable UUID id,@PathVariable int ordinal,@PathVariable int revision,
                      HttpServletResponse response) throws IOException {
        var file=tasks.image(id,ordinal,revision);
        byte[] bytes;
        try { bytes=store.read(file); }
        catch (UncheckedIOException | IllegalStateException e) { throw PrivatePhotoStore.unavailable(); }
        headers(response,file.mime(),bytes.length);
        response.setHeader("Content-Disposition","inline");
        response.getOutputStream().write(bytes);
    }

    @GetMapping("/{id}/export/{format}")
    @RequirePermission({VIEW,EXPORT})
    public void download(@PathVariable UUID id,@PathVariable PhotoExportPort.Format format,
                         @RequestParam long version,HttpServletResponse response) throws IOException {
        if (!exports.tryAcquire()) throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS,"导出繁忙，请稍后重试");
        try {
            var bundle=tasks.export(id,version);
            byte[] bytes;
            try { bytes=new PhotoExporter(bundle.media()).export(bundle.snapshot(),format); }
            catch (IOException failure) { throw PrivatePhotoStore.unavailable(); }
            catch (IllegalStateException limit) { throw conflict("导出过大，请分批处理"); }
            String name="shipment-"+id.toString().substring(0,8)+"."+format.name().toLowerCase(Locale.ROOT);
            headers(response,format==PhotoExportPort.Format.ZIP?"application/zip":"application/pdf",bytes.length);
            response.setHeader("Content-Disposition","attachment; filename=\""+name+"\"; filename*=UTF-8''"+name);
            response.getOutputStream().write(bytes);
        } finally { exports.release(); }
    }
}

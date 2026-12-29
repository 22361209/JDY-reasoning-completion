package com.bld.erp.collaboration;

import com.bld.erp.system.security.RequirePermission;
import com.bld.erp.system.security.WriteAccess;
import java.util.*;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;
import static com.bld.erp.collaboration.CollaborationAccess.Document;
import static com.bld.erp.system.security.WriteAccess.Policy.*;

@RestController
@RequestMapping("/api")
public class CollaborationController {
    private final CollaborationAccess access;
    private final TaskService tasks;
    private final WatchService watches;
    private final EventPump pump;
    private final RefreshSignals signals;
    CollaborationController(CollaborationAccess access,TaskService tasks,WatchService watches,EventPump pump,RefreshSignals signals) {
        this.access=access;this.tasks=tasks;this.watches=watches;this.pump=pump;this.signals=signals;
    }
    @RequirePermission(read = RequirePermission.Read.COLLABORATION)
    @GetMapping("/collaboration/recipients")
    public Object recipients(@RequestParam(defaultValue="") String q,@RequestParam(defaultValue="1") int page,
            @RequestParam(defaultValue="30") int size,@RequestParam(required=false) Document docType,
            @RequestParam(required=false) String intent,@RequestParam(required=false) UUID departmentId,
            @RequestParam(required=false) UUID roleId,@RequestParam(required=false) String roleCode) {
        return tasks.recipients(access.scope(),q,page,size,docType,intent,departmentId,roleId,roleCode);
    }
    @RequirePermission(read = RequirePermission.Read.COLLABORATION)
    @GetMapping("/collaboration/tasks")
    public Object tasks(@RequestParam(defaultValue="inbox") String box,@RequestParam(required=false) String section,@RequestParam(required=false) String status,
            @RequestParam(required=false) Document docType,@RequestParam(required=false) UUID docId,
            @RequestParam(defaultValue="1") int page,@RequestParam(defaultValue="30") int size) {
        return tasks.list(access.scope(),box,section,status,docType,docId,page,size);
    }
    @RequirePermission(read = RequirePermission.Read.COLLABORATION)
    @GetMapping("/collaboration/tasks/summary")
    public Object summary() { return tasks.summary(access.scope()); }
    @RequirePermission(read = RequirePermission.Read.COLLABORATION)
    @GetMapping("/collaboration/tasks/{id}")
    public Object detail(@PathVariable UUID id) { return tasks.detail(access.scope(),id); }
    @PostMapping("/collaboration/tasks") @WriteAccess(CREATE_TASK)
    public Object create(@RequestBody TaskService.Create body) { return Map.of("ids",tasks.create(access.scope(),body)); }
    @PostMapping("/collaboration/tasks/{id}/read") @WriteAccess(READ_TASK)
    public Object read(@PathVariable UUID id,@RequestBody TaskService.Change body) { return tasks.change(access.scope(),id,body,"READ"); }
    @PostMapping("/collaboration/tasks/{id}/complete") @WriteAccess(COMPLETE_TASK)
    public Object complete(@PathVariable UUID id,@RequestBody TaskService.Change body) { return tasks.change(access.scope(),id,body,"COMPLETE"); }
    @PostMapping("/collaboration/tasks/{id}/cancel") @WriteAccess(CANCEL_TASK)
    public Object cancel(@PathVariable UUID id,@RequestBody TaskService.Change body) { return tasks.change(access.scope(),id,body,"CANCEL"); }
    // A dropped SSE socket cannot accept a JSON error response.
    @ExceptionHandler(org.springframework.web.context.request.async.AsyncRequestNotUsableException.class)
    public void disconnected() {}

    @RequirePermission(read = RequirePermission.Read.COLLABORATION)
    @GetMapping(value="/collaboration/stream",produces="text/event-stream")
    public SseEmitter stream(jakarta.servlet.http.HttpServletRequest request) {
        var token=request.getSession(false).getAttribute(com.bld.erp.system.security.CurrentSessionService.SESSION_TOKEN);
        var user=access.scope().me().id();
        return signals.open(user,token.toString(),()->{
            if(!user.equals(access.scope().me().id())) throw CollaborationAccess.missing();
        });
    }
    @PostMapping("/collaboration/events/replay") @RequirePermission("system.account_set.manage")
    public Object replay() { access.scope(); return pump.replay(); }
    @PutMapping("/production/plans/{id}/lines/{lineId}/watch") @WriteAccess(WATCH_PLAN)
    public Object toggle(@PathVariable UUID id,@PathVariable UUID lineId,@RequestBody WatchService.Toggle body) {
        return watches.toggle(access.scope(),id,lineId,body);
    }
    @GetMapping("/collaboration/plan-lines") @RequirePermission("production.task.read")
    public Object sources(@RequestParam(required=false) UUID planId,@RequestParam(required=false) String groupId) {
        return watches.sources(access.scope(),planId,groupId);
    }
    @PostMapping("/collaboration/priority") @WriteAccess(URGENT_PRIORITY)
    public Object priority(@RequestBody WatchService.Priority body) { return watches.priority(access.scope(),body); }
}

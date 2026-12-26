package com.bld.erp.production.api;

import com.bld.erp.production.application.RelayKanban;
import com.bld.erp.system.security.*;
import java.util.UUID;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/production/relay-kanban")
public class RelayKanbanController {
    private final RelayKanban relay;
    private final CurrentSessionService session;

    public RelayKanbanController(RelayKanban relay,CurrentSessionService session) {
        this.relay=relay; this.session=session;
    }

    @GetMapping
    @RequirePermission("production.relayKanban.read")
    public Object list(@RequestParam(required=false) String taskNo,@RequestParam(required=false) UUID warehouseId) {
        return relay.stations(taskNo,null,warehouseId);
    }

    public record Threshold(UUID taskId,UUID warehouseId,long expectedVersion,Long threshold) {}
    @PostMapping("/threshold")
    @RequirePermission({"production.task.audit","production.relayKanban.read"})
    public void threshold(@RequestBody Threshold input) {
        session.prepareTransfer("production.task.audit","production.relayKanban.read");
        relay.threshold(input.taskId,input.warehouseId,input.expectedVersion,input.threshold);
    }
}

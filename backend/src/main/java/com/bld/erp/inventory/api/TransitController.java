package com.bld.erp.inventory.api;

import com.bld.erp.inventory.planttransfer.TransitService;
import com.bld.erp.inventory.planttransfer.TransitService.*;
import com.bld.erp.system.security.*;
import java.util.UUID;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;
import static com.bld.erp.inventory.planttransfer.TransitService.*;
import static org.springframework.http.HttpStatus.*;

@RestController
@RequestMapping("/api/inventory/in-transit")
public class TransitController {
    private final TransitService transfers;
    private final CurrentSessionService session;

    public TransitController(TransitService transfers,CurrentSessionService session) {
        this.transfers=transfers; this.session=session;
    }

    @GetMapping("/dispatches")
    @RequirePermission(SEND)
    public Object dispatches(@RequestParam(defaultValue="") String billNo) {
        session.prepareTransfer(SEND);
        return transfers.dispatches(billNo);
    }

    @GetMapping("/options")
    @RequirePermission(SEND)
    public Object options(@RequestParam(defaultValue="") String keyword) {
        session.prepareTransfer(SEND);
        return transfers.options(keyword);
    }

    @PostMapping("/draft")
    @RequirePermission(SEND)
    public Object draft(@RequestBody Draft input) {
        session.prepareTransfer(SEND);
        return transfers.draft(input);
    }

    @PostMapping("/{id}/dispatch")
    @RequirePermission(SEND)
    public Object dispatch(@PathVariable UUID id,@RequestBody Send input) {
        session.prepareTransfer(SEND);
        return transfers.dispatch(id,input);
    }

    @PostMapping({"/{id}/reissue-ticket","/{id}/reissue"})
    @RequirePermission(SEND)
    public Object reissue(@PathVariable UUID id,@RequestBody Send input) {
        session.prepareTransfer(SEND);
        return transfers.reissue(id,input);
    }

    @PostMapping("/{id}/void")
    @RequirePermission(SEND)
    public Object voidDraft(@PathVariable UUID id,@RequestBody Send input) {
        session.prepareTransfer(SEND);
        return transfers.voidDraft(id,input);
    }

    @GetMapping("/{id}/manifest")
    @RequirePermission(SEND)
    public Object manifest(@PathVariable UUID id) {
        session.prepareTransfer(SEND);
        return transfers.manifest(id);
    }

    @GetMapping("/variances")
    @RequirePermission(MANAGE)
    public Object variances() {
        session.prepareTransfer(MANAGE);
        return transfers.variances();
    }

    @GetMapping("/pending")
    @RequirePermission(RECEIVE)
    public Object pending() {
        session.prepareTransfer(RECEIVE);
        return transfers.pending(null);
    }

    public record Ticket(String ticket) {}
    @PostMapping("/tickets/verify")
    @RequirePermission(RECEIVE)
    public Object verify(@RequestBody Ticket ticket) {
        session.prepareTransfer(RECEIVE);
        if(ticket.ticket()==null) throw new ResponseStatusException(BAD_REQUEST,"缺少票据");
        var matches=transfers.pending(ticket.ticket());
        if(matches.size()!=1) throw new ResponseStatusException(CONFLICT,"票据失效或不属于当前仓管");
        return matches.getFirst();
    }

    @GetMapping("/receipts/{requestId}")
    @RequirePermission(RECEIVE)
    public Object receipt(@PathVariable UUID requestId) {
        session.prepareTransfer(RECEIVE);
        return transfers.receipt(requestId);
    }

    @PostMapping("/{id}/receive")
    @RequirePermission(RECEIVE)
    public Object receive(@PathVariable UUID id,@RequestBody Receipt input) {
        session.prepareTransfer(RECEIVE);
        return transfers.receive(id,input);
    }

    @PostMapping("/{id}/cancel")
    @RequirePermission(SEND)
    public Object cancel(@PathVariable UUID id,@RequestBody Cancel input) {
        session.prepareTransfer(SEND);
        return transfers.cancel(id,input);
    }

    @PostMapping("/variances/{id}/resolve")
    @RequirePermission(MANAGE)
    public Object resolve(@PathVariable UUID id,@RequestBody Resolution input) {
        session.prepareTransfer(MANAGE);
        return transfers.resolve(id,input);
    }
}

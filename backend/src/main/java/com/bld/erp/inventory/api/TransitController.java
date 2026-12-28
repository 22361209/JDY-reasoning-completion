package com.bld.erp.inventory.api;

import com.bld.erp.inventory.planttransfer.TransitService;
import com.bld.erp.inventory.planttransfer.TransferBills;
import com.bld.erp.inventory.planttransfer.TransitService.*;
import com.bld.erp.system.security.*;
import java.util.UUID;
import org.springframework.web.bind.annotation.*;
import static com.bld.erp.inventory.planttransfer.TransitService.*;

@RestController
@RequestMapping("/api/inventory/in-transit")
public class TransitController {
    private final TransitService transfers;
    private final CurrentSessionService session;

    public TransitController(TransitService transfers,CurrentSessionService session) {
        this.transfers=transfers; this.session=session;
    }

    @GetMapping("/bills/{kind}")
    @RequirePermission(value={TransferBills.READ,RECEIVE},anyOf=true)
    public Object bills(@PathVariable TransferBills.Kind kind,@RequestParam(required=false) UUID id,
                        @RequestParam(defaultValue="") String keyword) {
        session.prepareTransfer(kind==TransferBills.Kind.IN?RECEIVE:TransferBills.READ);
        return transfers.documents(kind,id,keyword);
    }

    @GetMapping("/defaults/{kind}")
    @RequirePermission(value={TransferBills.READ,RECEIVE},anyOf=true)
    public Object defaults(@PathVariable TransferBills.Kind kind) {
        session.prepareTransfer(kind==TransferBills.Kind.IN?RECEIVE:TransferBills.READ);
        return transfers.defaults(kind);
    }

    @PostMapping("/bills/{kind}/{action}")
    @RequirePermission(value={TransferBills.CREATE,TransferBills.READ,TransferBills.DELETE,TransferBills.REVERSE,SEND,RECEIVE},anyOf=true)
    public Object command(@PathVariable TransferBills.Kind kind,@PathVariable TransferBills.Action action,
                          @RequestBody TransferBills.Command input) {
        session.prepareTransfer(TransferBills.permission(kind,action));
        return transfers.command(kind,action,input);
    }

    @GetMapping("/sources")
    @RequirePermission(RECEIVE)
    public Object sources(@RequestParam(required=false) UUID dispatch) {
        session.prepareTransfer(RECEIVE);
        return transfers.sources(dispatch);
    }

    @PostMapping("/available/{warehouse}")
    @RequirePermission(TransferBills.CREATE)
    public Object available(@PathVariable UUID warehouse,@RequestBody UUID[] products) {
        session.prepareTransfer(TransferBills.CREATE);
        return transfers.available(warehouse,products);
    }

    @GetMapping("/dispatches")
    @RequirePermission(SEND)
    public Object dispatches(@RequestParam(defaultValue="") String billNo) {
        session.prepareTransfer(SEND);
        return transfers.dispatches(billNo);
    }

    @GetMapping("/options")
    @RequirePermission(value={TransferBills.CREATE,SEND},anyOf=true)
    public Object options(@RequestParam(defaultValue="") String keyword) {
        session.prepareTransfer();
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
    public Object pending(@RequestParam(defaultValue="") String billNo) {
        session.prepareTransfer(RECEIVE);
        return transfers.pending(billNo);
    }

    public record Ticket(String ticket) {}
    @PostMapping("/tickets/verify")
    @RequirePermission(RECEIVE)
    public Object verify(@RequestBody Ticket ticket) {
        session.prepareTransfer(RECEIVE);
        return transfers.verify(ticket.ticket());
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

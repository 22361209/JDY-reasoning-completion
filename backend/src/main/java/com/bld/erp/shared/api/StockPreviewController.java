package com.bld.erp.shared.api;

import com.bld.erp.shared.application.DocumentAction;
import com.bld.erp.shared.application.StockSnapshotQueryService;
import com.bld.erp.shared.application.StockSnapshotQueryService.Line;
import com.bld.erp.system.security.RequireDocumentPermission;
import com.bld.erp.system.security.RequirePermission;
import java.util.List;
import java.util.Map;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/stock-preview")
public class StockPreviewController {
    private final StockSnapshotQueryService stocks;

    public StockPreviewController(StockSnapshotQueryService stocks) {
        this.stocks = stocks;
    }

    @PostMapping("/purchaseOrder")
    @RequirePermission("purchase.order.read")
    public List<Map<String, Object>> purchaseOrder(@RequestBody List<Line> lines) {
        return stocks.preview(lines);
    }

    @PostMapping("/purchaseRequisition")
    @RequireDocumentPermission(type = "purchaseRequisition", action = DocumentAction.READ)
    public List<Map<String, Object>> purchaseRequisition(@RequestBody List<Line> lines) {
        return stocks.preview(lines);
    }

    @PostMapping({"/outsourcingWorkOrder", "/outsourcingIssue", "/materialIssue"})
    @RequirePermission("production.document.read")
    public List<Map<String, Object>> materials(@RequestBody List<Line> lines) {
        return stocks.preview(lines);
    }

    @PostMapping({"/productionPlan", "/productionTask"})
    @RequirePermission("production.task.read")
    public List<Map<String, Object>> tasks(@RequestBody List<Line> lines) {
        return stocks.preview(lines);
    }
}

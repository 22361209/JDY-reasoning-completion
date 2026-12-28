package com.bld.erp.workbench;

import com.bld.erp.system.security.RequirePermission;
import com.bld.erp.system.security.WriteAccess;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/workbench")
public class WorkbenchController {
    private final WorkbenchService workbench;
    private final WorkbenchLayoutService layout;

    public WorkbenchController(WorkbenchService workbench, WorkbenchLayoutService layout) {
        this.workbench = workbench;
        this.layout = layout;
    }

    @GetMapping("/summary")
    @RequirePermission(read = RequirePermission.Read.WORKBENCH)
    public WorkbenchService.Summary summary() {
        return workbench.summary();
    }

    @GetMapping("/preferences")
    @RequirePermission(read = RequirePermission.Read.WORKBENCH)
    public WorkbenchLayoutService.Preferences preferences() {
        return layout.load();
    }

    @PutMapping("/preferences")
    @WriteAccess(WriteAccess.Policy.SAVE_WORKBENCH)
    public WorkbenchLayoutService.Preferences save(@RequestBody WorkbenchLayoutService.Preferences preferences) {
        return layout.save(preferences);
    }
}

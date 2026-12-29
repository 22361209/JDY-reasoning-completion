package com.bld.erp.collaboration;

import java.util.List;
import java.util.UUID;
import org.springframework.stereotype.Service;

@Service
public class InquiryTask {
    private final TaskService tasks;
    private final CollaborationAccess access;
    InquiryTask(TaskService tasks,CollaborationAccess access) {
        this.tasks=tasks;
        this.access=access;
    }

    public List<UUID> issue(UUID requestId,UUID assignee,String number,String note) {
        return tasks.create(access.scope(),new TaskService.Create(requestId,List.of(assignee),
            "TODO","HANDLE",null,null,null,"新品工程/核价评估 "+number+" "+note,null));
    }
}

package com.bld.erp.quality;

import com.bld.erp.collaboration.TaskService;
import com.bld.erp.shared.application.OperationLogCommand;
import com.bld.erp.shared.application.OperationLogService;
import com.bld.erp.system.security.CurrentPermissionService;
import com.bld.erp.system.security.CurrentSessionService;
import com.bld.erp.system.tenant.TenantContext;
import com.bld.erp.system.tenant.TenantJdbc;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.util.*;
import org.junit.jupiter.api.*;
import org.mockito.ArgumentCaptor;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.web.server.ResponseStatusException;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
import static com.bld.erp.shared.application.OperationLogCommand.StateField.*;

class InspectionDeletionTest {
    private final UUID actor=UUID.randomUUID(), id=UUID.randomUUID();
    private final String tenant=UUID.randomUUID().toString(), database=UUID.randomUUID().toString();
    private final TenantJdbc db=mock(TenantJdbc.class);
    private final OperationLogService logs=mock(OperationLogService.class);
    private final CurrentPermissionService permissions=mock(CurrentPermissionService.class);
    private final CurrentSessionService session=mock(CurrentSessionService.class);
    private final TaskService tasks=mock(TaskService.class);
    private final QualityService service=new QualityService(db,null,logs,tasks,mock(PlatformTransactionManager.class));
    private final QualityController controller=new QualityController(service,session,db,permissions);
    private final ObjectNode body=new ObjectMapper().createObjectNode().put("expectedVersion",4);

    @BeforeEach void setup() {
        TenantContext.setTenant(Map.of("enabled",true,"status","READY","id",tenant,"databaseId",database,
            "routeVersion",1,"code","qa","name","QA","databaseName","qa","redisKeyPrefix","qa","attachmentPrefix","qa"));
        when(session.currentUserId()).thenReturn(actor.toString());
        when(permissions.hasPermission("quality.inspection.record")).thenReturn(true);
        when(permissions.hasPermission("quality.inspection.view")).thenReturn(true);
    }

    @AfterEach void clear() { TenantContext.clear(); }

    private void head(String status,UUID owner) {
        when(db.queryForList(contains("FOR UPDATE OF h"),eq(id),eq(tenant),eq(database)))
            .thenReturn(List.of(Map.of("status",status,"revision",4L,"creator",owner.toString())));
    }

    private void denied(int code,String reason) {
        assertThatThrownBy(()->controller.discard(id,body)).isInstanceOfSatisfying(ResponseStatusException.class,e->{
            assertThat(e.getStatusCode().value()).isEqualTo(code);
            if(reason!=null) assertThat(e.getReason()).contains(reason);
        });
        verifyNoInteractions(logs,tasks);
        verify(db,never()).update(anyString(),any(Object[].class));
    }

    private void deleted(String status,String reason) {
        assertThat(controller.discard(id,body)).containsEntry("deleted",true);
        verify(db).update(contains("clock_timestamp()"),eq(actor),any(UUID.class),eq(id),eq(4),eq(status),eq(reason));
        if("FAILED".equals(status)) verify(tasks).cancelFailedInspection(id);
        else verifyNoInteractions(tasks);
        var command=ArgumentCaptor.forClass(OperationLogCommand.class);
        verify(logs).logCurrent(command.capture());
        var audit=command.getValue();
        assertThat(audit.targetId()).isEqualTo(id);
        assertThat(audit.action()).isEqualTo("DELETE");
        assertThat(audit.beforeState()).containsEntry(STATUS,status).containsEntry(VERSION,4);
        assertThat(audit.afterState()).containsEntry(VOID_REASON,reason);
    }

    @Test void simplifiedOpeningKeepsLegacyPurpose() {
        assertThat(QualityService.inspectionPurpose(body)).isEqualTo("首件");
        assertThat(QualityService.inspectionPurpose(body.putNull("purpose"))).isEqualTo("首件");
        assertThat(QualityService.inspectionPurpose(body.put("purpose","　"))).isEqualTo("首件");
        assertThat(QualityService.inspectionPurpose(body.put("purpose","巡检"))).isEqualTo("巡检");
        assertThatThrownBy(()->QualityService.inspectionPurpose(body.put("purpose","未知")))
            .isInstanceOf(ResponseStatusException.class);
    }

    @Test void ownerCanDiscardLegacyDraft() {
        head("DRAFT",actor);
        body.remove("expectedVersion");
        body.put("expectedRevision",4);
        deleted("DRAFT","删除草稿");
    }

    @Test void tenantAdminCanDiscardAnotherDraft() {
        head("DRAFT",UUID.randomUUID());
        when(permissions.currentRoleCode()).thenReturn("ADMIN");
        deleted("DRAFT","删除草稿");
    }

    @Test void ordinaryRecorderCannotDiscardOthersOrSubmitted() {
        head("DRAFT",UUID.randomUUID());
        denied(403,"开单本人");
        head("PASSED",actor);
        denied(403,"管理员");
        var access=new QualityService.DeletionAccess(actor,true,false);
        var details=body.deepCopy().put("status","PASSED");
        details.putObject("snapshot").put("openedBy",actor.toString());
        assertThat(access.describe(details).get("canDelete").asBoolean()).isFalse();
        var row=new HashMap<String,Object>();
        row.put("creator",actor.toString());
        row.put("status","PASSED");
        access.describe(row);
        assertThat(row).containsEntry("canDelete",false).doesNotContainKey("creator");
        new QualityService.DeletionAccess(actor,true,true).describe(row);
        assertThat(row).containsEntry("canDelete",true).containsEntry("deleteRequiresReason",true);
        assertThat(access.allowed("DRAFT",actor.toString())).isTrue();
        assertThat(access.allowed("DRAFT",UUID.randomUUID().toString())).isFalse();
        assertThat(access.allowed("FAILED",actor.toString())).isFalse();
        assertThat(new QualityService.DeletionAccess(actor,false,true).allowed("DRAFT",actor.toString())).isFalse();
    }

    @Test void submittedRequiresTrimmedReasonAndCurrentVersion() {
        head("SUBMITTED",actor);
        when(permissions.platformAdmin()).thenReturn(true);
        denied(400,"删除原因");
        for(String reason:List.of("　 "," 少 ","长".repeat(201))) {
            body.put("reason",reason);
            denied(400,"删除原因");
        }
        body.put("reason","录入有误").put("expectedVersion",3);
        denied(409,"版本");
        body.put("expectedRevision",4);
        denied(400,null);
    }

    @Test void platformAdminDeletionIsAuditedAndCannotRepeat() {
        head("FAILED",UUID.randomUUID());
        when(permissions.platformAdmin()).thenReturn(true);
        body.put("reason","  错误开单　");
        deleted("FAILED","错误开单");
        when(db.queryForList(contains("discardedDraft"),eq(id))).thenReturn(List.of(Map.of()));
        clearInvocations(db,logs,tasks);
        denied(404,null);
    }

    @Test void foreignTenantHasNoLockedHead() {
        head("DRAFT",actor);
        TenantContext.setTenant(Map.of("enabled",true,"status","READY","id",UUID.randomUUID(),"databaseId",UUID.randomUUID(),
            "routeVersion",1,"code","qb","name","QB","databaseName","qb","redisKeyPrefix","qb","attachmentPrefix","qb"));
        denied(404,null);
    }
}

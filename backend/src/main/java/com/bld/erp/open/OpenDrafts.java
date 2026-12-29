package com.bld.erp.open;

import com.bld.erp.collaboration.TaskService;
import com.bld.erp.purchase.application.PurchaseOrderAppService;
import com.bld.erp.purchase.application.PurchaseOrderAppService.*;
import com.bld.erp.sales.application.SalesOrderAppService;
import com.bld.erp.sales.application.SalesOrderAppService.*;
import com.bld.erp.shared.application.*;
import com.bld.erp.system.security.*;
import com.bld.erp.system.tenant.*;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.security.MessageDigest;
import java.nio.charset.StandardCharsets;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

@Service
public class OpenDrafts {
    public record Line(String productCode,String warehouseCode,BigDecimal qty,BigDecimal unitPrice,
                       BigDecimal taxRate,LocalDate planDeliveryDate) {}
    public record Draft(String partnerCode,LocalDate billDate,String remark,List<Line> lines) {}
    public record Reviewer(UUID id,String name) {}
    public record Result(String billNo,String status,boolean replayed) {}

    private final TenantJdbc db;
    private final SalesOrderAppService sales;
    private final PurchaseOrderAppService purchase;
    private final PurchaseWriteCoordinator writes;
    private final OperationLogService logs;
    private final TaskService tasks;
    private final ObjectMapper json;
    private final CurrentSessionService sessions;

    public OpenDrafts(TenantJdbc db,SalesOrderAppService sales,PurchaseOrderAppService purchase,
                      PurchaseWriteCoordinator writes,OperationLogService logs,TaskService tasks,
                      ObjectMapper json,CurrentSessionService sessions) {
        this.db=db;
        this.sales=sales;
        this.purchase=purchase;
        this.writes=writes;
        this.logs=logs;
        this.tasks=tasks;
        this.json=json;
        this.sessions=sessions;
    }

    // Called by the controller before opening the tenant transaction.
    public Optional<Reviewer> reviewer(boolean sale) {
        OpenAccess.require().check(sale?OpenAccess.SALES:OpenAccess.PURCHASE);
        String prefix=sale?"sales.order.":"purchase.order.";
        return sessions.accountRecipients(TenantContext.requireTenant().accountSetId()).stream()
            .filter(row->Arrays.asList(row.get("rights").toString().split(","))
                .containsAll(List.of(prefix+"read",prefix+"audit")))
            .map(row->new Reviewer((UUID)row.get("id"),(String)row.get("display_name"))).findFirst();
    }

    private static boolean code(String s) { return s!=null && !s.isBlank() && s.length()<=80; }
    private static boolean number(BigDecimal n,int scale) {
        return n!=null && n.signum()>=0 && n.scale()>=0 && n.scale()<=scale && n.precision()-n.scale()<=12;
    }

    // Preserve line order and omitted dates across retries, even after midnight.
    private String payloadDigest(boolean sale,Draft draft) {
        var body=json.createArrayNode().add(sale?"sale":"purchase").add(draft.partnerCode)
            .add(Objects.toString(draft.billDate,null)).add(draft.remark);
        for (var line:draft.lines) {
            body.addArray().add(line.productCode).add(line.warehouseCode)
                .add(line.qty.stripTrailingZeros().toPlainString())
                .add(line.unitPrice.stripTrailingZeros().toPlainString())
                .add(line.taxRate.stripTrailingZeros().toPlainString())
                .add(Objects.toString(line.planDeliveryDate,null));
        }
        return OpenAccess.digest(body.toString());
    }

    @TenantTransactional
    public Result create(boolean sale,String key,Draft draft,Optional<Reviewer> reviewer) {
        var access=OpenAccess.require();
        access.check(sale?OpenAccess.SALES:OpenAccess.PURCHASE);
        if (key==null || !key.matches("[a-zA-Z0-9_.:-]{1,128}") || !code(draft.partnerCode)
                || draft.remark!=null && draft.remark.length()>500 || draft.lines==null
                || draft.lines.isEmpty() || draft.lines.size()>100 || draft.lines.stream().anyMatch(l->
                    l==null || !code(l.productCode) || !code(l.warehouseCode) || !number(l.qty,4) || l.qty.signum()==0
                    || !number(l.unitPrice,6) || !number(l.taxRate,4) || l.taxRate.compareTo(BigDecimal.valueOf(100))>0))
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"请检查幂等键、往来单位及明细");
        String receipt="api/"+access.id()+"/"+OpenAccess.digest(key);
        String digest=payloadDigest(sale,draft);
        db.queryForList("SELECT pg_advisory_xact_lock(hashtextextended(?,0))",receipt);
        var prior=db.queryForList("""
            SELECT summary_params->>'digest' AS digest,summary_params->>'billNo' AS number
            FROM collab_task WHERE dedup_key=?
            """,receipt);
        if (!prior.isEmpty()) {
            if (!MessageDigest.isEqual(digest.getBytes(StandardCharsets.US_ASCII),
                    Objects.toString(prior.getFirst().get("digest"),"").getBytes(StandardCharsets.US_ASCII)))
                throw new ResponseStatusException(HttpStatus.CONFLICT,"幂等键已用于其他内容");
            return new Result((String)prior.getFirst().get("number"),"DRAFT",true);
        }
        var person=reviewer.orElseThrow(()->new ResponseStatusException(HttpStatus.CONFLICT,"账套内没有可审核该订单的用户"));
        String date=(draft.billDate==null?AccountTimeZone.today():draft.billDate).toString();
        Map<String,Object> saved;
        if (sale) {
            var lines=draft.lines.stream().map(l->new SalesOrderLineRequest(null,l.productCode,l.warehouseCode,
                null,null,l.qty,l.unitPrice,l.taxRate,null,null,null,Objects.toString(l.planDeliveryDate,null))).toList();
            saved=sales.saveDraft(new SalesOrderDraftRequest(null,draft.partnerCode,date,null,null,draft.remark,"CNY",lines,null));
        } else {
            var lines=draft.lines.stream().map(l->new PurchaseOrderLineRequest(null,l.productCode,l.warehouseCode,
                l.qty,l.unitPrice,l.taxRate,null,null,null,null,Objects.toString(l.planDeliveryDate,null))).toList();
            var request=new PurchaseOrderDraftRequest(null,draft.partnerCode,date,null,null,"CNY",draft.remark,lines);
            // The purchase coordinator locks master rows by supplierCode, not the external partnerCode.
            var graph=json.createObjectNode().put("supplierCode",draft.partnerCode);
            graph.set("lines",json.valueToTree(draft.lines));
            saved=writes.execute("purchaseOrder",null,"SAVE",null,graph,()->purchase.saveDraft(request));
        }
        String no=saved.get("billNo").toString();
        UUID id=UUID.fromString(saved.get("id").toString());
        logs.logCurrent(OperationLogCommand.success(sale?"SALES":"PURCHASE","API_CREATE_DRAFT",
            sale?"sales_order":"purchase_order",id,no,OperationLogCommand.ActorMode.CURRENT_USER,
            null,null,OperationLogCommand.state(OperationLogCommand.StateField.STATUS,"DRAFT"),access.actor()));
        tasks.requestDraftReview(person.id,person.name,sale,id,no,receipt,digest);
        return new Result(no,"DRAFT",false);
    }
}

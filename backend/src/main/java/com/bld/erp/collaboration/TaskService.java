package com.bld.erp.collaboration;

import com.bld.erp.shared.application.OperationLogCommand;
import com.bld.erp.shared.application.OperationLogService;
import com.bld.erp.shared.application.OperationReason;
import com.bld.erp.system.tenant.*;
import java.time.LocalDate;
import java.util.*;
import org.springframework.stereotype.Service;
import static com.bld.erp.collaboration.CollaborationAccess.*;

@Service
public class TaskService {
    record Create(UUID requestId,List<UUID> recipients,String taskType,String intent,Document docType,UUID docId,
                  LocalDate dueDate,String remark,UUID replyToTaskId) {}
    record Change(Long expectedVersion) {}
    private static final com.fasterxml.jackson.databind.ObjectMapper JSON=new com.fasterxml.jackson.databind.ObjectMapper()
        .enable(com.fasterxml.jackson.databind.DeserializationFeature.USE_BIG_DECIMAL_FOR_FLOATS);
    private final TenantJdbc db;
    private final RefreshSignals signals;
    private final OperationLogService log;
    TaskService(TenantJdbc db,RefreshSignals signals,OperationLogService log) {
        this.db=db; this.signals=signals; this.log=log;
    }

    static int offset(int page,int size) {
        valid(page>0 && page<=200 && size>=1 && size<=100);
        return (page-1)*size;
    }
    Object recipients(Scope scope,String q,int page,int size,Document doc,String intent,UUID departmentId,UUID roleId,String roleCode) {
        valid((intent==null || Set.of("HANDLE","ACK","AUDIT").contains(intent)) && q.length()<=100 && (!"AUDIT".equals(intent) || doc!=null));
        if(!scope.me().allowed(doc,false)) throw missing();
        return scope.users().values().stream().filter(u->u.allowed(doc,"AUDIT".equals(intent))
            && (departmentId==null || departmentId.equals(u.department()))
            && (roleId==null || roleId.equals(u.role())) && (roleCode==null || roleCode.equals(u.roleCode()))
            && u.name().toLowerCase(Locale.ROOT).contains(q.strip().toLowerCase(Locale.ROOT)))
            .skip(offset(page,size)).limit(size).map(u->{
                var row=new LinkedHashMap<String,Object>();
                row.put("userId",u.id()); row.put("displayName",u.name());
                row.put("departmentId",u.department()); row.put("departmentName",u.departmentName());
                row.put("roleId",u.role()); row.put("roleCode",u.roleCode()); row.put("roleName",u.roleName());
                return row;
            }).toList();
    }

    private Map<String,Object> source(Document doc,UUID id,boolean lock) {
        var rows=db.queryForList("SELECT bill_no,status,version FROM "+doc.table+" WHERE id=?"+(lock?" FOR UPDATE":""),id);
        if(rows.isEmpty() || "VOID".equals(rows.getFirst().get("status"))) throw missing();
        return rows.getFirst();
    }

    @TenantTransactional
    public List<UUID> create(Scope scope,Create c) {
        valid(c.requestId!=null && c.recipients!=null && !c.recipients.isEmpty() && c.recipients.size()<=50
            && c.recipients.stream().noneMatch(Objects::isNull) && new HashSet<>(c.recipients).size()==c.recipients.size()
            && (c.docType==null)==(c.docId==null) && (c.remark==null || c.remark.length()<=1000)
            && ("TODO".equals(c.taskType) && ("HANDLE".equals(c.intent) || "AUDIT".equals(c.intent) && c.docId!=null)
                || "NOTICE".equals(c.taskType) && "ACK".equals(c.intent)));
        if(c.remark!=null && c.remark.codePoints().anyMatch(cp->cp==0 ||
                Character.isISOControl(cp) && cp!='\n' && cp!='\r' && cp!='\t'))
            throw new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.BAD_REQUEST,"事项内容不能包含控制字符");
        if(c.docId==null && OperationReason.clean(c.remark).isEmpty())
            throw new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.BAD_REQUEST,"未关联单据时，请填写事项内容");
        var me=scope.me();
        if(c.replyToTaskId!=null) {
            var original=detail(scope,c.replyToTaskId);
            if(!Boolean.TRUE.equals(original.get("issuerEnabled")) || !c.recipients.equals(List.of(original.get("issuerUserId"))))
                throw new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.CONFLICT,
                    "原发起人已停用或不可接收，无法直接回复");
        }
        scope.require(me.id(),c.docType,false);
        var users=c.recipients.stream().sorted().map(id->scope.require(id,c.docType,"AUDIT".equals(c.intent))).toList();
        String prefix=me.id()+"/"+c.requestId+"/";
        db.queryForList("SELECT pg_advisory_xact_lock(hashtextextended(?,0))",prefix);
        var prior=db.queryForList("""
            SELECT id,assignee_user_id,task_type,intent,doc_type,doc_id,due_date,remark,
                   summary_params->>'replyToTaskId' AS reply_to FROM collab_task
            WHERE issuer_user_id=? AND dedup_key LIKE ? ORDER BY assignee_user_id
            """,me.id(),prefix+"%");
        var source=c.docId==null?Map.of():source(c.docType,c.docId,true);
        if(!prior.isEmpty()) {
            current(prior.size()==users.size() && prior.stream().allMatch(r->c.recipients.contains(r.get("assignee_user_id"))
                && c.taskType.equals(r.get("task_type")) && c.intent.equals(r.get("intent"))
                && Objects.equals(Objects.toString(c.docType,null),r.get("doc_type")) && Objects.equals(c.docId,r.get("doc_id"))
                && Objects.equals(Objects.toString(c.dueDate,null),Objects.toString(r.get("due_date"),null))
                && Objects.equals(Objects.toString(c.replyToTaskId,null),r.get("reply_to"))
                && Objects.equals(c.remark,r.get("remark"))));
            return prior.stream().map(r->(UUID)r.get("id")).toList();
        }
        if("AUDIT".equals(c.intent)) current("DRAFT".equals(source.get("status")));
        var ids=new ArrayList<UUID>();
        for(var u:users) {
            var id=db.queryForObject("""
                INSERT INTO collab_task(issuer_user_id,issuer_display_name,assignee_user_id,assignee_display_name,
                  task_type,intent,doc_type,doc_id,doc_no,summary_code,due_date,remark,source_version,dedup_key,summary_params)
                VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,jsonb_strip_nulls(jsonb_build_object('replyToTaskId',?::uuid))) RETURNING id
                """,UUID.class,me.id(),me.name(),u.id(),u.name(),c.taskType,c.intent,Objects.toString(c.docType,null),
                c.docId,source.get("bill_no"),c.intent,c.dueDate,c.remark,source.get("version"),prefix+u.id(),c.replyToTaskId);
            ids.add(id);
            audit("CREATE",id);
        }
        var targets=new HashSet<>(c.recipients); targets.add(me.id());
        signals.notifyAfterCommit(targets);
        return ids;
    }
    @TenantTransactional(propagation=org.springframework.transaction.annotation.Propagation.MANDATORY)
    public void cancelFailedInspection(UUID inspection) {
        // Share the pump's event lock, including on replay. The subsequent task update
        // sees any delivery that committed while we waited for that lock.
        db.queryForList("""
            SELECT id FROM collab_event WHERE kind='QUALITY_FAILED' AND source_id=? ORDER BY seq FOR UPDATE
            """,inspection);
        db.update("""
            UPDATE collab_event SET processed_at=clock_timestamp(),next_retry_at=NULL,error_code=NULL,version=version+1
            WHERE kind='QUALITY_FAILED' AND source_id=? AND processed_at IS NULL
            """,inspection);
        var recipients=db.queryForList("""
            UPDATE collab_task SET status='CANCELLED',completion_reason='INVALIDATED',
                completed_at=clock_timestamp(),updated_at=clock_timestamp(),version=version+1
            WHERE status='OPEN' AND summary_code='QUALITY_FAILED' AND summary_params->>'link'=?
            RETURNING assignee_user_id
            """,UUID.class,"/api/quality/inspections/"+inspection);
        signals.notifyAfterCommit(new HashSet<>(recipients));
    }

    private void audit(String action,UUID id) {
        log.logCurrent(OperationLogCommand.success("COLLAB","TASK_"+action,"collab_task",id,null,Map.of(),Map.of()));
    }

    // V13 stores the sales order number in the open API payload only.
    private static boolean salesReviewer(Scope scope) {
        return scope.me().rights().containsAll(Set.of("sales.order.read","sales.order.audit"));
    }

    @TenantTransactional(propagation=org.springframework.transaction.annotation.Propagation.MANDATORY)
    public void requestDraftReview(UUID reviewer,String name,boolean sales,UUID id,String no,
                                   String key,String digest) {
        var task=db.queryForObject("""
            INSERT INTO collab_task(assignee_user_id,assignee_display_name,task_type,intent,doc_type,
                doc_id,doc_no,summary_code,summary_params,remark,dedup_key,source_version)
            VALUES(?,?,'TODO',?,?,?,?,?,jsonb_build_object('source','OPEN_API','billNo',?::text,'digest',?::text),?,?,0)
            RETURNING id
            """,UUID.class,reviewer,name,sales?"HANDLE":"AUDIT",sales?null:"purchaseOrder",
            sales?null:id,sales?null:no,sales?"OPEN_SALES_REVIEW":"AUDIT",no,digest,
            "请审核接口创建的"+(sales?"销售":"采购")+"订单 "+no,key);
        audit("CREATE",task);
        signals.notifyAfterCommit(Set.of(reviewer));
    }

    @TenantTransactional(propagation=org.springframework.transaction.annotation.Propagation.MANDATORY)
    public void salesReview(String billNo, String state) {
        boolean reopen="DRAFT".equals(state);
        String status=switch(state) {
            case "AUDITED" -> "DONE";
            case "DRAFT" -> "OPEN";
            case "VOID","DELETED" -> "CANCELLED";
            default -> throw new IllegalArgumentException(state);
        };
        String reason=reopen?null:"DONE".equals(status)?"AUTO_AUDIT":"INVALIDATED";
        var people=db.queryForList("""
            UPDATE collab_task SET status=?,completion_reason=?,version=version+1,updated_at=now(),
              completed_at=CASE WHEN ? THEN NULL ELSE now() END,read_at=CASE WHEN ? THEN NULL ELSE read_at END
            WHERE summary_code='OPEN_SALES_REVIEW' AND summary_params->>'source'='OPEN_API'
              AND summary_params->>'billNo'=? AND
              ((? AND status='DONE' AND completion_reason='AUTO_AUDIT') OR (NOT ? AND status='OPEN'))
            RETURNING assignee_user_id
            """,UUID.class,status,reason,reopen,reopen,billNo,reopen,reopen);
        signals.notifyAfterCommit(new HashSet<>(people));
    }

    // Legacy OPEN receipts predate sales lifecycle hooks. Only a real draft
    // needs review. Keep the original row and digest for API retries.
    private static final String SALES_LIVE="""
         AND (t.summary_code<>'OPEN_SALES_REVIEW' OR t.status<>'OPEN' OR
              (t.summary_params->>'source'='OPEN_API' AND EXISTS (
                SELECT FROM sales_order so WHERE so.bill_no=t.summary_params->>'billNo' AND so.status='DRAFT')))
        """;
    private static String salesPermission(Scope scope) {
        if(!scope.me().rights().contains("sales.order.read"))return " AND t.summary_code<>'OPEN_SALES_REVIEW'";
        return salesReviewer(scope) ? SALES_LIVE : " AND (t.summary_code<>'OPEN_SALES_REVIEW' OR t.status='CANCELLED')";
    }

    // Read authorization follows the current source and manager, including after reassignment or deletion.
    private static final String LIVE=" AND (t.doc_type IS NULL OR "+
        String.join(" OR ",Arrays.stream(Document.values()).map(d->
            "(t.doc_type='"+d.name()+"' AND EXISTS(SELECT FROM "+d.table+" h WHERE h.id=t.doc_id AND h.status<>'VOID'))").toList())
        +") AND (t.intent<>'ARRIVAL' OR t.status<>'OPEN' OR (t.doc_type='purchaseIn' AND "+WatchService.matchesManager(Document.purchaseIn)
        +") OR (t.doc_type='outsourcingIn' AND "+WatchService.matchesManager(Document.outsourcingIn)+")) ";

    private static final String FIELDS="""
        CASE WHEN t.summary_code='OPEN_SALES_REVIEW' AND t.summary_params->>'source'='OPEN_API'
          THEN t.summary_params->>'billNo' END AS "salesNo",t.id,t.issuer_user_id,t.assignee_user_id,t.issuer_display_name AS "issuerDisplayName",
          t.assignee_display_name AS "assigneeDisplayName",t.task_type AS "taskType",t.intent,t.doc_type,
          t.doc_id AS "docId",t.doc_no AS "docNo",t.summary_code AS "summaryCode",t.summary_params->>'link' AS "deepLink",t.due_date AS "dueDate",
          CASE WHEN t.summary_code IN ('TRANSFER_SHORT','RELAY_READY') THEN t.summary_params::text END AS "transferParams",
          CASE WHEN t.doc_id IS NULL OR t.issuer_user_id=? THEN t.remark END remark,
          t.status,t.read_at AS "readAt",t.completed_at AS "completedAt",t.completion_reason AS "completionReason",
          t.version,t.created_at AS "createdAt",w.plan_line_id AS "planLineId",w.shared_material_warning AS "sharedMaterialWarning"
        FROM collab_task t LEFT JOIN urgent_watch w ON w.id=t.watch_id
        """;
    private static final String COLUMNS="SELECT "+FIELDS;
    private Map<String,Object> view(Scope scope,Map<String,Object> r) {
        var issuerId=(UUID)r.remove("issuer_user_id");
        var issuer=issuerId==null?null:scope.users().get(issuerId);
        var recipient=scope.users().get(r.remove("assignee_user_id"));
        var doc=r.get("doc_type")==null?null:Document.valueOf((String)r.get("doc_type"));
        r.put("issuerUserId",issuerId);
        r.put("issuerEnabled",issuer!=null && issuer.allowed(doc,false));
        if(issuer!=null) r.put("issuerDisplayName",issuer.name());
        r.put("assigneeEnabled",recipient!=null && recipient.allowed(doc,Set.of("AUDIT","ARRIVAL").contains(r.get("intent"))));
        if(recipient!=null) r.put("assigneeDisplayName",recipient.name());
        var no=(String)r.remove("salesNo");
        if(no!=null && !no.isBlank()) { r.put("doc_type","salesOrder"); r.put("docNo",no); }
        r.put("docType",r.remove("doc_type"));
        var payload=(String)r.remove("transferParams");
        try { r.put("summaryParams",payload==null?Map.of():JSON.readTree(payload)); }
        catch(java.io.IOException ex) { throw new IllegalStateException("调拨提醒内容不可用",ex); }
        String summary=switch(r.get("intent").toString()) {
            case "READY" -> "【急产型号已齐套 · 可排产】";
            case "ARRIVAL" -> "计划急等，已到厂待入库";
            case "ACK" -> "请确认知会";
            case "AUDIT" -> "请审核单据";
            default -> "请处理待办";
        };
        if("QUALITY_FAILED".equals(r.get("summaryCode"))) {
            summary="日常检验不合格，请复核";
            if("INVALIDATED".equals(r.get("completionReason"))) r.remove("deepLink");
        }
        if("TRANSFER_SHORT".equals(r.get("summaryCode"))) summary="在途短少，请核实";
        if("RELAY_READY".equals(r.get("summaryCode"))) summary="齐套接力，可开工";
        if("OPEN_SALES_REVIEW".equals(r.get("summaryCode"))) summary="请审核销售订单";
        if("SALES_BOOKING".equals(r.get("summaryCode"))) summary="打包回报，请约物流提货";
        if("SALES_SHORT_PACK".equals(r.get("summaryCode"))) summary="短包缺货，请确认按实发约车或等齐";
        if("INVALIDATED".equals(r.get("completionReason"))) summary="提醒已失效";
        else if(Boolean.TRUE.equals(r.get("sharedMaterialWarning"))) summary+=" 共料，排产前复核";
        r.put("summary",summary);
        return r;
    }
    // Each viewer needs their own current rights. A counterpart leaving the
    // account changes the available actions, never the visibility of our work.
    private String permitted(Scope scope,List<Object> args,boolean sent,boolean history) {
        args.add(scope.me().employee());
        args.add(scope.me().employee());
        var sql=new StringBuilder(history?" AND (t.status='CANCELLED' OR (TRUE "+LIVE+"))":LIVE)
            .append(salesPermission(scope))
            .append(scope.me().rights().contains("inventory.stock_transfer.audit") ? "" : " AND t.summary_code<>'TRANSFER_SHORT'")
            .append(scope.me().rights().contains("production.relayKanban.read") ? "" : " AND t.summary_code<>'RELAY_READY'")
            .append(scope.me().rights().contains("sales.out.read") ? "" : " AND t.summary_code NOT IN ('SALES_BOOKING','SALES_SHORT_PACK')")
            .append(scope.me().rights().contains("quality.inspection.view") ? "" : " AND t.summary_code<>'QUALITY_FAILED'")
            .append(" AND (t.doc_type IS NULL");
        for(var doc:Document.values()) if(scope.me().allowed(doc,false)) {
            sql.append(" OR (t.doc_type=?");
            args.add(doc.name());
            if(!sent && !scope.me().allowed(doc,true)) {
                sql.append(" AND (t.status='CANCELLED' OR t.intent NOT IN ('AUDIT','ARRIVAL') OR (t.issuer_user_id=? AND t.assignee_user_id<>?))");
                args.add(scope.me().id());
                args.add(scope.me().id());
            }
            sql.append(")");
        }
        return sql.append(")").toString();
    }

    Object list(Scope s,String box,String section,String status,Document doc,UUID docId,int page,int size) {
        valid(Set.of("inbox","notices","sent").contains(box) && (status==null || Set.of("OPEN","DONE","CANCELLED").contains(status))
            && (section==null || Set.of("assigned","notices","sent").contains(section)));
        int skip=offset(page,size);
        boolean sent="sent".equals(section==null?box:section);
        var me=s.me().id();
        var args=new ArrayList<Object>();
        args.add(me);
        var where=new StringBuilder(sent?" WHERE t.issuer_user_id=?":" WHERE t.assignee_user_id=?");
        if(!sent) {
            if(section==null) where.append(box.equals("notices")?" AND t.task_type='NOTICE'":" AND t.task_type='TODO'");
            else if(section.equals("assigned")) where.append(" AND t.task_type='TODO' AND t.issuer_user_id IS NOT NULL AND t.intent NOT IN ('READY','ARRIVAL')");
            else where.append(" AND (t.task_type='NOTICE' OR t.issuer_user_id IS NULL OR t.intent IN ('READY','ARRIVAL'))");
        }
        if(status!=null) { where.append(" AND t.status=?"); args.add(status); }
        if(doc!=null) { where.append(" AND t.doc_type=?"); args.add(doc.name()); }
        if(docId!=null) { where.append(" AND t.doc_id=?"); args.add(docId); }
        where.append(permitted(s,args,sent,status==null || status.equals("CANCELLED")));
        String order=section==null?" ORDER BY (t.status='OPEN' AND t.intent IN ('READY','ARRIVAL')) DESC,":" ORDER BY ";
        var query=new ArrayList<Object>(args);
        query.addFirst(me);
        query.add(size);
        query.add(skip);
        String columns=section==null?COLUMNS:"SELECT count(*) OVER() AS total, "+FIELDS;
        var rows=db.queryForList(columns+where+order+"t.created_at DESC,t.id LIMIT ? OFFSET ?",query.toArray());
        if(section==null) return rows.stream().map(row->view(s,row)).toList();
        Object total=rows.isEmpty() ? (skip==0 ? 0L : db.queryForObject("SELECT count(*) FROM collab_task t"+where,Long.class,args.toArray()))
            : rows.getFirst().get("total");
        rows.forEach(row->{ row.remove("total"); view(s,row); });
        return Map.of("rows",rows,"total",total);
    }

    Object summary(Scope s) {
        var args=new ArrayList<Object>();
        args.add(s.me().id());
        var sql="""
            SELECT count(*) AS total,count(*) FILTER(WHERE read_at IS NULL) unread,count(*) FILTER(WHERE intent<>'ACK') todo,
                count(*) FILTER(WHERE intent IN ('READY','ARRIVAL')) urgent
            FROM collab_task t WHERE assignee_user_id=? AND status='OPEN'
            """+permitted(s,args,false,false);
        return db.queryForMap(sql,args.toArray());
    }

    private Map<String,Object> find(Scope s,UUID id,boolean lock,boolean asIssuer) {
        var me=s.me().id();
        var args=new ArrayList<Object>(List.of(me,id,me,me));
        var sql=COLUMNS+" WHERE t.id=? AND (t.assignee_user_id=? OR t.issuer_user_id=?)"
            +permitted(s,args,asIssuer,false)+(lock?" FOR UPDATE OF t":"");
        var rows=db.queryForList(sql,args.toArray());
        if(rows.isEmpty()) throw missing();
        return rows.getFirst();
    }

    Map<String,Object> detail(Scope s,UUID id) {
        return view(s,find(s,id,false,false));
    }

    @TenantTransactional
    public Object change(Scope s,UUID id,Change change,String action) {
        var me=s.me().id();
        boolean cancel=action.equals("CANCEL"), read=action.equals("READ");
        var r=find(s,id,true,cancel);
        if(!me.equals(r.get(cancel?"issuer_user_id":"assignee_user_id"))) throw missing();
        valid(change.expectedVersion!=null);
        if(read && r.get("readAt")!=null) return view(s,r);
        current(Objects.equals(change.expectedVersion,r.get("version")) && "OPEN".equals(r.get("status"))
            && (cancel || read || !"AUDIT".equals(r.get("intent")) && !"OPEN_SALES_REVIEW".equals(r.get("summaryCode"))));
        db.update("""
            UPDATE collab_task SET status=?,read_at=CASE WHEN ? THEN read_at ELSE coalesce(read_at,now()) END,
                completed_at=CASE WHEN ? THEN NULL ELSE now() END, completion_reason=?,version=version+1,updated_at=now()
            WHERE id=? AND version=?
            """,read?"OPEN":cancel?"CANCELLED":"DONE",cancel,read,read?null:action,id,change.expectedVersion);
        audit(action,id);
        var targets=new HashSet<UUID>();
        targets.add((UUID)r.get("assignee_user_id"));
        if(r.get("issuer_user_id") instanceof UUID issuer) targets.add(issuer);
        signals.notifyAfterCommit(targets);
        return detail(s,id);
    }
}

package com.bld.erp.collaboration;

import com.bld.erp.shared.application.OperationLogCommand;
import com.bld.erp.shared.application.OperationLogService;
import com.bld.erp.system.tenant.*;
import java.time.LocalDate;
import java.util.*;
import org.springframework.stereotype.Service;
import static com.bld.erp.collaboration.CollaborationAccess.*;

@Service
public class TaskService {
    record Create(UUID requestId,List<UUID> recipients,String taskType,String intent,Document docType,UUID docId,
                  LocalDate dueDate,String remark) {}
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
        var me=scope.me();
        scope.require(me.id(),c.docType,false);
        var users=c.recipients.stream().sorted().map(id->scope.require(id,c.docType,"AUDIT".equals(c.intent))).toList();
        String prefix=me.id()+"/"+c.requestId+"/";
        db.queryForList("SELECT pg_advisory_xact_lock(hashtextextended(?,0))",prefix);
        var prior=db.queryForList("""
            SELECT id,assignee_user_id,task_type,intent,doc_type,doc_id,due_date,remark FROM collab_task
            WHERE issuer_user_id=? AND dedup_key LIKE ? ORDER BY assignee_user_id
            """,me.id(),prefix+"%");
        var source=c.docId==null?Map.of():source(c.docType,c.docId,true);
        if(!prior.isEmpty()) {
            current(prior.size()==users.size() && prior.stream().allMatch(r->c.recipients.contains(r.get("assignee_user_id"))
                && c.taskType.equals(r.get("task_type")) && c.intent.equals(r.get("intent"))
                && Objects.equals(Objects.toString(c.docType,null),r.get("doc_type")) && Objects.equals(c.docId,r.get("doc_id"))
                && Objects.equals(Objects.toString(c.dueDate,null),Objects.toString(r.get("due_date"),null))
                && Objects.equals(c.remark,r.get("remark"))));
            return prior.stream().map(r->(UUID)r.get("id")).toList();
        }
        if("AUDIT".equals(c.intent)) current("DRAFT".equals(source.get("status")));
        var ids=new ArrayList<UUID>();
        for(var u:users) {
            var id=db.queryForObject("""
                INSERT INTO collab_task(issuer_user_id,issuer_display_name,assignee_user_id,assignee_display_name,
                  task_type,intent,doc_type,doc_id,doc_no,summary_code,due_date,remark,source_version,dedup_key)
                VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING id
                """,UUID.class,me.id(),me.name(),u.id(),u.name(),c.taskType,c.intent,Objects.toString(c.docType,null),
                c.docId,source.get("bill_no"),c.intent,c.dueDate,c.remark,source.get("version"),prefix+u.id());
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

    // V13 has no salesOrder doc_type. Keep this a manual TODO with current grant checks.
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

    private boolean visible(Scope scope,Map<String,Object> r) {
        if("OPEN_SALES_REVIEW".equals(r.get("summaryCode")) && !salesReviewer(scope)) return false;
        if("TRANSFER_SHORT".equals(r.get("summaryCode")) && !scope.me().rights().contains("inventory.stock_transfer.audit")) return false;
        if("RELAY_READY".equals(r.get("summaryCode")) && !scope.me().rights().contains("production.relayKanban.read")) return false;
        if(String.valueOf(r.get("summaryCode")).startsWith("SALES_") && !scope.me().rights().contains("sales.out.read")) return false;
        if("QUALITY_FAILED".equals(r.get("summaryCode")) && !scope.me().rights().contains("quality.inspection.view")) return false;
        if(r.get("doc_type")==null) return true;
        var d=Document.valueOf((String)r.get("doc_type"));
        var user=scope.users().get(r.get("assignee_user_id"));
        var issuer=r.get("issuer_user_id")==null?null:scope.users().get(r.get("issuer_user_id"));
        return user!=null && user.allowed(d,Set.of("AUDIT","ARRIVAL").contains(r.get("intent")))
            && (r.get("issuer_user_id")==null || issuer!=null && issuer.allowed(d,false));
    }

    // Read authorization follows the current source and manager, including after reassignment or deletion.
    private static final String LIVE=" AND (t.doc_type IS NULL OR "+
        String.join(" OR ",Arrays.stream(Document.values()).map(d->
            "(t.doc_type='"+d.name()+"' AND EXISTS(SELECT FROM "+d.table+" h WHERE h.id=t.doc_id AND h.status<>'VOID'))").toList())
        +") AND (t.intent<>'ARRIVAL' OR t.status<>'OPEN' OR (t.doc_type='purchaseIn' AND "+WatchService.matchesManager(Document.purchaseIn)
        +") OR (t.doc_type='outsourcingIn' AND "+WatchService.matchesManager(Document.outsourcingIn)+")) ";

    private static final String COLUMNS="""
        SELECT t.id,t.issuer_user_id,t.assignee_user_id,t.issuer_display_name AS "issuerDisplayName",
          t.assignee_display_name AS "assigneeDisplayName",t.task_type AS "taskType",t.intent,t.doc_type,
          t.doc_id AS "docId",t.doc_no AS "docNo",t.summary_code AS "summaryCode",t.summary_params->>'link' AS "deepLink",t.due_date AS "dueDate",
          CASE WHEN t.summary_code IN ('TRANSFER_SHORT','RELAY_READY') THEN t.summary_params::text END AS "transferParams",
          CASE WHEN t.doc_id IS NULL OR t.issuer_user_id=? THEN t.remark END remark,
          t.status,t.read_at AS "readAt",t.completed_at AS "completedAt",t.completion_reason AS "completionReason",
          t.version,t.created_at AS "createdAt",w.plan_line_id AS "planLineId",w.shared_material_warning AS "sharedMaterialWarning"
        FROM collab_task t LEFT JOIN urgent_watch w ON w.id=t.watch_id
        """;
    private Map<String,Object> view(Map<String,Object> r) {
        r.remove("issuer_user_id"); r.remove("assignee_user_id");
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
    // Pass current account grants as bound arrays, so pagination and counters see identical rows.
    private String permitted(Scope scope,List<Object> args) {
        args.add(scope.me().employee());
        args.add(scope.me().employee());
        var sql=new StringBuilder(LIVE)
            .append(salesReviewer(scope) ? "" : " AND t.summary_code<>'OPEN_SALES_REVIEW'")
            .append(scope.me().rights().contains("inventory.stock_transfer.audit") ? "" : " AND t.summary_code<>'TRANSFER_SHORT'")
            .append(scope.me().rights().contains("production.relayKanban.read") ? "" : " AND t.summary_code<>'RELAY_READY'")
            .append(scope.me().rights().contains("sales.out.read") ? "" : " AND t.summary_code NOT IN ('SALES_BOOKING','SALES_SHORT_PACK')").append(scope.me().rights().contains("quality.inspection.view") ? "" : " AND t.summary_code<>'QUALITY_FAILED'").append(" AND (t.doc_type IS NULL");
        for(var doc:Document.values()) if(scope.me().allowed(doc,false)) {
            sql.append(" OR (t.doc_type=? AND (t.issuer_user_id IS NULL OR t.issuer_user_id=ANY(?::uuid[]))")
               .append(" AND t.assignee_user_id=ANY(?::uuid[]) AND (t.intent NOT IN ('AUDIT','ARRIVAL') OR t.assignee_user_id=ANY(?::uuid[])))");
            args.add(doc.name());
            var readers=members(scope,doc,false);
            args.add(readers);
            args.add(readers);
            args.add(members(scope,doc,true));
        }
        return sql.append(")").toString();
    }
    private String members(Scope s,Document doc,boolean audit) {
        return "{"+String.join(",",s.users().values().stream().filter(u->u.allowed(doc,audit)).map(u->u.id().toString()).toList())+"}";
    }

    List<Map<String,Object>> list(Scope s,String box,String status,Document doc,UUID docId,int page,int size) {
        valid(Set.of("inbox","notices","sent").contains(box) && (status==null || Set.of("OPEN","DONE","CANCELLED").contains(status)));
        int skip=offset(page,size);
        var me=s.me().id();
        var args=new ArrayList<Object>(Arrays.asList(me,box,me,box,me,box.equals("notices")?"NOTICE":"TODO",status,
            Objects.toString(doc,null),Objects.toString(doc,null),docId,docId));
        var sql=COLUMNS+"""
            WHERE ((?='sent' AND t.issuer_user_id=?) OR (?<>'sent' AND t.assignee_user_id=? AND t.task_type=?))
              AND t.status=coalesce(?,t.status) AND (?::text IS NULL OR t.doc_type=?)
              AND (?::uuid IS NULL OR t.doc_id=?)
            """+permitted(s,args)+" ORDER BY (t.status='OPEN' AND t.intent IN ('READY','ARRIVAL')) DESC,t.created_at DESC,t.id LIMIT ? OFFSET ?";
        args.add(size);
        args.add(skip);
        return db.queryForList(sql,args.toArray()).stream().map(this::view).toList();
    }

    Object summary(Scope s) {
        var args=new ArrayList<Object>();
        args.add(s.me().id());
        var sql="""
            SELECT count(*) FILTER(WHERE read_at IS NULL) unread,count(*) FILTER(WHERE intent<>'ACK') todo,
                count(*) FILTER(WHERE intent IN ('READY','ARRIVAL')) urgent
            FROM collab_task t WHERE assignee_user_id=? AND status='OPEN'
            """+permitted(s,args);
        return db.queryForMap(sql,args.toArray());
    }

    Map<String,Object> detail(Scope s,UUID id) {
        var me=s.me().id();
        var r=db.queryForList(COLUMNS+" WHERE t.id=? AND (t.assignee_user_id=? OR t.issuer_user_id=?)"+LIVE,me,id,me,me,s.me().employee(),s.me().employee());
        if(r.isEmpty() || !visible(s,r.getFirst())) throw missing();
        var row=r.getFirst();
        if(row.get("doc_type")!=null) source(Document.valueOf(row.get("doc_type").toString()),(UUID)row.get("docId"),false);
        return view(row);
    }

    @TenantTransactional
    public Object change(Scope s,UUID id,Change change,String action) {
        var me=s.me().id();
        var rows=db.queryForList(COLUMNS+" WHERE t.id=? AND (t.assignee_user_id=? OR t.issuer_user_id=?)"+LIVE+" FOR UPDATE OF t",me,id,me,me,s.me().employee(),s.me().employee());
        if(rows.isEmpty() || !visible(s,rows.getFirst())) throw missing();
        var r=rows.getFirst();
        boolean cancel=action.equals("CANCEL"), read=action.equals("READ");
        if(!me.equals(r.get(cancel?"issuer_user_id":"assignee_user_id"))) throw missing();
        valid(change.expectedVersion!=null);
        if(read && r.get("readAt")!=null) return view(r);
        current(Objects.equals(change.expectedVersion,r.get("version")) && "OPEN".equals(r.get("status"))
            && (cancel || read || !"AUDIT".equals(r.get("intent"))));
        db.update("""
            UPDATE collab_task SET status=?,read_at=CASE WHEN ? THEN read_at ELSE coalesce(read_at,now()) END,
                completed_at=CASE WHEN ? THEN NULL ELSE now() END, completion_reason=?,version=version+1,updated_at=now()
            WHERE id=? AND version=?
            """,read?"OPEN":cancel?"CANCELLED":"DONE",cancel,read,read?null:action,id,change.expectedVersion);
        audit(action,id);
        var targets=new HashSet<UUID>();
        targets.add((UUID)r.get("assignee_user_id"));targets.add((UUID)r.get("issuer_user_id"));
        signals.notifyAfterCommit(targets);
        return detail(s,id);
    }
}

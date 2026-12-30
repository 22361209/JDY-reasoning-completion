package com.bld.erp.production.application;

import com.bld.erp.system.tenant.*;
import com.bld.erp.masterdata.application.FitmentWriteLock;
import com.bld.erp.shared.application.OperationLogCommand;
import com.bld.erp.shared.application.OperationLogService;
import static com.bld.erp.shared.application.OperationLogCommand.StateField.*;
import static com.bld.erp.shared.application.OperationLogCommand.state;
import java.util.*;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.web.server.ResponseStatusException;

@Service
public class RoutingService {
    private final TenantJdbc db;
    private final OperationLogService logs;

    public RoutingService(TenantJdbc db, OperationLogService logs) {
        this.db = db;
        this.logs = logs;
    }

    public record Receipt(UUID id, String code, long version) {}

    public record Step(Integer seq, String stepName, String execMode, String workshop, String workshopCode, UUID vendorId,
                       String nextDestination, String workInstruction, UUID sopId) {}
    public record Draft(String code, String name, boolean isTemplate, String status, Long version,
                        String remark, List<Step> steps) {}
    public record State(Long version, String status) {}
    public record Selection(UUID productId, UUID routingId, Long routingVersion) {}
    public record Bindings(Long version, boolean unbind, List<Selection> products) {}

    private static void require(boolean ok) {
        if (!ok) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "请核对工艺路线、工序内容、责任车间及所选物料");
    }

    private static ResponseStatusException stale() {
        return new ResponseStatusException(HttpStatus.CONFLICT, "路线或物料绑定已变化，请刷新重试");
    }

    private static String field(String s, int limit, boolean required) {
        String value = s == null ? "" : s.strip();
        require(value.length() <= limit && (!required || !value.isBlank()));
        return value;
    }

    private static String ids(Collection<UUID> values) {
        require(!values.isEmpty() && values.size() <= 501 && values.stream().allMatch(Objects::nonNull));
        return "{" + String.join(",", values.stream().map(UUID::toString).toList()) + "}";
    }

    private static final String HEADER = """
        SELECT r.id,r.code,r.name,r.is_template AS "isTemplate",r.status,r.version,r.remark,
            (SELECT string_agg(s.step_name,' → ' ORDER BY s.seq) FROM prod_routing_step s
                WHERE s.routing_id=r.id) AS "stepSummary",
            (SELECT count(*) FROM prod_product_routing b WHERE b.routing_id=r.id) AS "boundCount"
        FROM prod_routing r
        """;
    private static final String STEPS = """
        s.seq,s.step_name AS "stepName",s.exec_mode AS "execMode",s.workshop,
        s.vendor_id AS "vendorId",v.name AS "vendorName",s.next_destination AS "nextDestination",
        s.work_instruction AS "workInstruction",s.sop_id AS "sopId",sop.code AS "sopCode"
        FROM prod_routing_step s LEFT JOIN md_supplier v ON v.id=s.vendor_id
        LEFT JOIN md_product sop ON sop.id=s.sop_id
        """;

    @TenantTransactional(readOnly=true)
    public Object list(String[] terms, String status, int page) {
        require(page > 0 && page <= 100000 && java.util.Arrays.stream(terms).allMatch(term -> term.length() <= 200));
        return db.queryForList(HEADER + """
            WHERE NOT EXISTS (SELECT FROM unnest(?::text[]) AS search(term)
              WHERE strpos(lower(r.code||' '||r.name),lower(search.term))=0) AND (?='' OR r.status=?)
            ORDER BY r.code LIMIT 31 OFFSET ?
            """, terms, status, status, (page-1)*30);
    }

    @TenantTransactional(readOnly=true, isolation=Isolation.REPEATABLE_READ)
    public Object detail(UUID id) {
        var rows = db.queryForList(HEADER+" WHERE r.id=?", id);
        if (rows.isEmpty()) throw stale();
        var result = rows.getFirst();
        result.put("steps", db.queryForList("SELECT "+STEPS+" WHERE s.routing_id=? ORDER BY s.seq", id));
        return result;
    }

    @TenantTransactional(readOnly=true)
    public Object products(String q, UUID category, UUID bound, int page, boolean exact, java.util.List<String> terms) {
        com.bld.erp.shared.application.SearchTerms.rejectNul(q);
        if (exact) q = field(q,80,true);
        require(page > 0 && page <= 100000 && q.length() <= 200);
        var phrases = com.bld.erp.shared.application.SearchTerms.whole(terms, q);
        String preferred = phrases.length == 1 ? phrases[0] : null;
        return db.queryForList("""
            SELECT p.id AS "productId",p.name,p.code,p.spec,c.name AS category,
                r.id AS "routingId",r.name AS "routingName",r.version AS "routingVersion",r.status
            FROM md_product p JOIN md_product_category c ON c.id=p.product_category_id
            LEFT JOIN prod_product_routing b ON b.product_id=p.id LEFT JOIN prod_routing r ON r.id=b.routing_id
            WHERE ((?::uuid IS NULL AND p.enabled AND p.audit_status='AUDITED') OR b.routing_id=?)
              AND (?::uuid IS NULL OR c.id=?)
              AND (NOT ? OR p.code=?)
              AND NOT EXISTS (SELECT FROM unnest(?::text[]) AS search(term)
                WHERE strpos(lower(p.code||' '||p.name),lower(search.term))=0
                  AND lower(coalesce(p.barcode,''))<>lower(search.term))
            ORDER BY (lower(p.code)=lower(?) OR lower(coalesce(p.barcode,''))=lower(?)) DESC,p.code,p.id LIMIT 31 OFFSET ?
            """, bound, bound, category, category, exact, q,
                phrases, preferred, preferred, (page-1)*30);
    }

    @TenantTransactional(readOnly=true)
    public Object options(String code) {
        String lookup = field(code,80,false);
        return Map.of("categories",db.queryForList("""
                SELECT * FROM (SELECT id,code,name FROM md_product_category
                    ORDER BY (code=?) DESC,code::numeric,code LIMIT 2000) choices ORDER BY code::numeric,code
                """,lookup),
            "workshops",db.queryForList("""
                SELECT code,name FROM md_production_department WHERE enabled AND audit_status='AUDITED'
                ORDER BY (code=?) DESC,code LIMIT 2000
                """,lookup),
            "vendors",db.queryForList("""
                SELECT id,code,name FROM md_supplier WHERE enabled AND audit_status='AUDITED'
                ORDER BY (code=?) DESC,code LIMIT 2000
                """,lookup),
            "sops",db.queryForList("""
                SELECT p.id,p.code,p.name FROM welding_sop_version s JOIN md_product p ON p.id=s.product_id
                WHERE s.status='PUBLISHED' AND p.enabled AND p.audit_status='AUDITED'
                ORDER BY (p.code=?) DESC,p.code LIMIT 2000
                """,lookup));
    }

    @TenantTransactional(readOnly=true)
    public Object guidance(List<UUID> products, String code, boolean includeDisabled) {
        require((products==null)!=(code==null));
        if (code!=null) code=field(code,80,true);
        if (products!=null) require(products.size()<=150);
        return db.queryForList("""
            SELECT b.product_id AS "productId",p.code AS "productCode",r.id AS "routingId",r.name AS "routingName",r.status,
            """ + STEPS + """
            JOIN prod_routing r ON r.id=s.routing_id JOIN prod_product_routing b ON b.routing_id=r.id
            JOIN md_product p ON p.id=b.product_id
            WHERE (b.product_id=ANY(?::uuid[]) OR p.code=?) AND (? OR r.status='ENABLED')
            ORDER BY b.product_id,s.seq LIMIT 15000
            """, products==null ? "{}" : ids(products), code, includeDisabled);
    }

    private Map<String,Object> lock(UUID id, Long version) {
        var rows = db.queryForList("SELECT * FROM prod_routing WHERE id=? FOR UPDATE",id);
        if (rows.isEmpty() || !Objects.equals(rows.getFirst().get("version"),version)) throw stale();
        return rows.getFirst();
    }

    private int count(UUID id) {
        return db.queryForObject("SELECT count(*) FROM prod_product_routing WHERE routing_id=?",Integer.class,id);
    }

    @TenantTransactional(readOnly=true)
    public Object workshops(String q) {
        require(q.length()<=200);
        return db.queryForList("""
            SELECT code,name FROM md_production_department WHERE enabled AND audit_status='AUDITED'
              AND strpos(lower(code||' '||name),lower(?))>0 ORDER BY (code=?) DESC,code LIMIT 50
            """,q.strip(),q.strip());
    }

    private Map<Integer,String> lockReferences(UUID routingId,List<Step> steps) {
        // Older clients echo the stored name without workshopCode. Read without a row lock under
        // FitmentWriteLock, then check the route version after the ordered reference locks.
        var previousNames=new HashMap<Integer,String>();
        if (routingId!=null && steps.stream().anyMatch(s->s!=null && "IN_HOUSE".equals(s.execMode)
                && (s.workshopCode==null || s.workshopCode.isEmpty()))) {
            db.queryForList("""
                SELECT seq,workshop FROM prod_routing_step WHERE routing_id=? AND exec_mode='IN_HOUSE'
                """,routingId).forEach(row->previousNames.put(((Number)row.get("seq")).intValue(),(String)row.get("workshop")));
        }
        record Lookup(int seq,String key,boolean byCode,boolean byName) {}
        var lookups=new ArrayList<Lookup>();
        var keys=new TreeSet<String>();
        var vendors = new HashSet<UUID>();
        var sops = new HashSet<UUID>();
        int previous=0;
        for (var step : steps) {
            require(step!=null && step.seq!=null && step.seq>previous);
            previous=step.seq;
            boolean local="IN_HOUSE".equals(step.execMode);
            String code=field(step.workshopCode,80,false);
            require(step.workshopCode==null || step.workshopCode.equals(code));
            require(local ? step.vendorId==null : "OUTSOURCE".equals(step.execMode)
                && code.isEmpty() && field(step.workshop,120,false).isEmpty());
            if (local) {
                // A selected code is authoritative. Empty code explicitly denotes a name snapshot
                // (also when copying or reordering). Absent code keeps legacy code-first input.
                String key=code.isEmpty() ? field(step.workshop,120,true) : code;
                boolean byName=code.isEmpty() && (step.workshopCode!=null || key.equals(previousNames.get(step.seq)));
                lookups.add(new Lookup(step.seq,key,!code.isEmpty(),byName));
                keys.add(key);
            }
            if (step.vendorId!=null) vendors.add(step.vendorId);
            if (step.sopId!=null) sops.add(step.sopId);
        }
        if (!vendors.isEmpty() && db.queryForList("""
            SELECT id FROM md_supplier WHERE id=ANY(?::uuid[]) AND enabled AND audit_status='AUDITED'
            ORDER BY id ASC FOR SHARE
            """,UUID.class,ids(vendors)).size()!=vendors.size())
            throw new ResponseStatusException(HttpStatus.CONFLICT,"外协厂不可用，请重新选择");
        if (!sops.isEmpty() && db.queryForList("""
            SELECT s.product_id FROM welding_sop s JOIN md_product p ON p.id=s.product_id
            JOIN welding_sop_version v ON v.product_id=s.product_id
            WHERE s.product_id=ANY(?::uuid[]) AND v.status='PUBLISHED' AND p.enabled AND p.audit_status='AUDITED'
            ORDER BY s.product_id ASC FOR SHARE
            """,UUID.class,ids(sops)).size()!=sops.size())
            throw new ResponseStatusException(HttpStatus.CONFLICT,"焊接 SOP 不可用，请重新选择");
        // Product references precede workshops. Lock every code/name candidate in ProductionGraph order.
        if (keys.isEmpty()) return Map.of();
        var values=keys.toArray(String[]::new);
        record Workshop(String code,String name,boolean usable) {}
        var rows=db.query("""
            SELECT code,name,enabled AND audit_status='AUDITED' AS usable FROM md_production_department
            WHERE code=ANY(?::text[]) OR name=ANY(?::text[]) ORDER BY id FOR SHARE
            """,(rs,i)->new Workshop(rs.getString("code"),rs.getString("name"),rs.getBoolean("usable")),values,values);
        var names=new HashMap<Integer,String>();
        for (var lookup:lookups) {
            var exact=rows.stream().filter(w->lookup.key().equals(w.code())).findFirst();
            // An empty code must never turn a disabled code into a new name-based assignment.
            if (lookup.byName() && !previousNames.containsValue(lookup.key()) && exact.isPresent() && !exact.get().usable())
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"责任车间编码未审核或已停用，请重新选择");
            var matches=lookup.byCode() || !lookup.byName() && exact.isPresent() ? exact.stream().toList()
                : rows.stream().filter(w->w.usable() && lookup.key().equals(w.name())).toList();
            if (matches.isEmpty() || !matches.getFirst().usable())
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"责任车间不存在、未审核或已停用，请重新选择");
            if (matches.size()>1)
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"责任车间重名，请按编码选择");
            names.put(lookup.seq(),field(matches.getFirst().name(),120,true));
        }
        return names;
    }

    @TenantTransactional
    public Receipt save(UUID id, Draft draft, UUID actor) {
        FitmentWriteLock.acquire(db);
        boolean create = id==null;
        require(draft.steps!=null && !draft.steps.isEmpty() && draft.steps.size()<=100
            && ("ENABLED".equals(draft.status) || "DISABLED".equals(draft.status)));
        String code = field(draft.code,80,true), name = field(draft.name,160,true), remark = field(draft.remark,1000,false);
        var workshops=lockReferences(id,draft.steps);
        try {
            if (create) {
                id = db.queryForObject("""
                    INSERT INTO prod_routing(code,name,is_template,status,remark,created_by,updated_by)
                    VALUES (?,?,?,?,?,?,?) RETURNING id
                    """,UUID.class,code,name,draft.isTemplate,draft.status,remark,actor,actor);
            } else {
                lock(id,draft.version);
                if (!draft.isTemplate && count(id)>1)
                    throw new ResponseStatusException(HttpStatus.CONFLICT,"单品路线只能绑定一个物料，请先解绑其他物料");
                if (db.update("""
                    UPDATE prod_routing SET code=?,name=?,is_template=?,status=?,remark=?,updated_by=?,
                        updated_at=now(),version=version+1 WHERE id=? AND version=?
                    """,code,name,draft.isTemplate,draft.status,remark,actor,id,draft.version)!=1) throw stale();
                db.update("DELETE FROM prod_routing_step WHERE routing_id=?",id);
            }
            for (var s : draft.steps) {
                db.update("""
                    INSERT INTO prod_routing_step(routing_id,seq,step_name,exec_mode,workshop,vendor_id,next_destination,work_instruction,sop_id)
                    VALUES (?,?,?,?,?,?,?,?,?)
                    """,id,s.seq,field(s.stepName,120,true),s.execMode,"IN_HOUSE".equals(s.execMode) ? workshops.get(s.seq) : "",s.vendorId,
                    field(s.nextDestination,200,true),field(s.workInstruction,500,false),s.sopId);
            }
            long version = create ? 0 : draft.version+1;
            logs.logCurrent(OperationLogCommand.success("PRODUCTION",create?"CREATE_ROUTING":"UPDATE_ROUTING","prod_routing",
                id,code,create?Map.of():state(VERSION,draft.version),
                state(VERSION,version,STATUS,draft.status,LINE_COUNT,draft.steps.size())));
            return new Receipt(id,code,version);
        } catch (DuplicateKeyException e) {
            throw e;
        } catch (DataIntegrityViolationException e) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,"工序关联的资料已变化，请重新选择");
        }
    }

    @TenantTransactional
    public void status(UUID id, State state, UUID actor) {
        FitmentWriteLock.acquire(db);
        require("ENABLED".equals(state.status) || "DISABLED".equals(state.status));
        var route=lock(id,state.version);
        if (db.update("""
            UPDATE prod_routing SET status=?,version=version+1,updated_by=?,updated_at=now()
            WHERE id=? AND version=?
            """,state.status,actor,id,state.version)!=1) throw stale();
        logs.logCurrent(OperationLogCommand.success("PRODUCTION","ENABLED".equals(state.status)?"ENABLE_ROUTING":"DISABLE_ROUTING",
            "prod_routing",id,(String)route.get("code"),state(STATUS,route.get("status"),VERSION,state.version),
            state(STATUS,state.status,VERSION,state.version+1)));
    }

    @TenantTransactional
    public void delete(UUID id, long version) {
        FitmentWriteLock.acquire(db);
        var route=lock(id,version);
        if (count(id)>0) throw new ResponseStatusException(HttpStatus.CONFLICT,"已有绑定物料，请先解绑再删除");
        db.update("DELETE FROM prod_routing_step WHERE routing_id=?",id);
        if (db.update("DELETE FROM prod_routing WHERE id=? AND version=?",id,version)!=1) throw stale();
        logs.logCurrent(OperationLogCommand.success("PRODUCTION","DELETE_ROUTING","prod_routing",id,
            (String)route.get("code"),state(VERSION,version,STATUS,route.get("status")),Map.of()));
    }

    @TenantTransactional
    public void bind(UUID id, Bindings command, UUID actor) {
        FitmentWriteLock.acquire(db);
        require(command.version!=null && command.products!=null && command.products.size()<=500 && command.products.stream().allMatch(Objects::nonNull));
        String products=ids(command.products.stream().map(Selection::productId).toList());
        // Lock even unbound products first. All old and new route headers follow in database UUID order.
        var locked=db.queryForList("""
            SELECT id FROM md_product WHERE id=ANY(?::uuid[])
              AND (? OR (enabled AND audit_status='AUDITED')) ORDER BY id ASC FOR UPDATE
            """,UUID.class,products,command.unbind);
        if (locked.size()!=command.products.size()) throw stale();
        // Binding rows are delete/insert only. The parent locks serialize even absent bindings.
        var old=new HashMap<UUID,UUID>();
        db.queryForList("SELECT * FROM prod_product_routing WHERE product_id=ANY(?::uuid[]) ORDER BY product_id ASC",products)
            .forEach(row -> old.put((UUID)row.get("product_id"),(UUID)row.get("routing_id")));
        var affected=new HashSet<>(old.values());
        affected.add(id);
        String routes=ids(affected);
        db.lockRows("SELECT id FROM prod_routing WHERE id=ANY(?::uuid[]) ORDER BY id ASC FOR UPDATE",routes);
        var route=lock(id,command.version);
        var versions=new HashMap<UUID,Long>();
        db.queryForList("SELECT id,version FROM prod_routing WHERE id=ANY(?::uuid[])",routes)
            .forEach(row -> versions.put((UUID)row.get("id"),(Long)row.get("version")));
        for (var item : command.products) {
            if (!Objects.equals(old.get(item.productId),item.routingId)
                || !Objects.equals(versions.get(item.routingId),item.routingVersion)
                || command.unbind!=id.equals(item.routingId)) throw stale();
        }
        if (!command.unbind) {
            if (!"ENABLED".equals(route.get("status"))) throw new ResponseStatusException(HttpStatus.CONFLICT,"停用路线不能绑定");
            if (Boolean.FALSE.equals(route.get("is_template")) && count(id)+locked.size()>1)
                throw new ResponseStatusException(HttpStatus.CONFLICT,"单品路线只能绑定一个物料");
        }
        if (db.update("DELETE FROM prod_product_routing WHERE product_id=ANY(?::uuid[])",products)!=old.size()) throw stale();
        if (!command.unbind && db.update("""
            INSERT INTO prod_product_routing(product_id,routing_id,updated_by)
            SELECT unnest(?::uuid[]),?,?
            """,products,id,actor)!=locked.size()) throw stale();
        if (db.update("""
            UPDATE prod_routing SET version=version+1,updated_at=now(),updated_by=? WHERE id=ANY(?::uuid[])
            """,actor,routes)!=affected.size()) throw stale();
        // Keep both snapshots under the operation log's 8 KiB per-state limit, including 500-item batches.
        for (int start=0; start<locked.size(); start+=100) {
            var batch=locked.subList(start,Math.min(start+100,locked.size()));
            logs.logCurrent(OperationLogCommand.success("PRODUCTION",command.unbind?"UNBIND_ROUTING":"BIND_ROUTING","prod_routing",
                id,(String)route.get("code"),state(VERSION,command.version,RESULT_IDS,batch.stream().map(old::get).toList()),
                state(VERSION,command.version+1,LINE_COUNT,batch.size(),RESULT_IDS,batch)));
        }
    }
}

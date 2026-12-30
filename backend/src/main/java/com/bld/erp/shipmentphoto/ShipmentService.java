package com.bld.erp.shipmentphoto;

import com.bld.erp.quality.PrivatePhotoStore;
import com.bld.erp.quality.PrivatePhotoStore.Stored;
import com.bld.erp.system.tenant.*;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.*;
import java.nio.charset.StandardCharsets;
import java.time.*;
import java.util.*;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.web.server.ResponseStatusException;
import static com.bld.erp.shipmentphoto.ShipmentPhotos.*;
import static com.bld.erp.shipmentphoto.PhotoStoragePort.*;

@Service
public class ShipmentService {
    record Actor(UUID id,String name) {}
    record Command(UUID requestId, Long expectedVersion, Integer slotId, Stage stage, String reason,
                   UUID customerId, UUID sourceId, String sourceType, String batch, String partNo, String product,
                   String packing, String marking, List<String> containers, List<String> extraItem,
                   List<String> extraLoad, PrivatePhotoStore.Upload upload) {}
    enum Action { CREATE, UPLOAD, DISABLE, ENABLE, RELEASE, APPROVE, REJECT }
    record Result(UUID id,long version) {}
    record Task(Order order,String number,long version,String status) {}
    record Export(Approved snapshot,PhotoStoragePort media) {}
    private final TenantJdbc db;
    private final PrivatePhotoStore store;
    private final ObjectMapper json=new ObjectMapper();
    public ShipmentService(TenantJdbc db,PrivatePhotoStore store) { this.db=db; this.store=store; }

    static ResponseStatusException bad(String msg) { return new ResponseStatusException(HttpStatus.BAD_REQUEST,msg); }
    static ResponseStatusException conflict(String msg) { return new ResponseStatusException(HttpStatus.CONFLICT,msg); }
    static ResponseStatusException missing() { return new ResponseStatusException(HttpStatus.NOT_FOUND,"当前账套未找到任务或来源"); }

    private String encode(Object value) {
        try { return json.writeValueAsString(value); }
        catch(JsonProcessingException e) { throw new IllegalStateException(e); }
    }
    private <T> T decode(String value,Class<T> type) {
        try { return json.readValue(value,type); }
        catch(JsonProcessingException e) { throw new IllegalStateException(e); }
    }

    @TenantTransactional(readOnly=true)
    public Object list(String[] terms) {
        return db.queryForList("""
            SELECT id,bill_no AS "shipmentNo",specification->>'orderNo' AS "orderNo",
              specification->>'customer' AS customer,is_new_customer AS "isNewCustomer",status,version,
              to_char(created_at,'YYYY-MM-DD HH24:MI') AS "createdAt"
            FROM shipment_photo_task WHERE NOT EXISTS (SELECT FROM unnest(?::text[]) AS search(term)
                WHERE strpos(lower(concat_ws(' ',bill_no,specification->>'customer',
              specification->>'orderNo')),lower(search.term))=0) ORDER BY created_at DESC,id LIMIT 500
            """,(Object) terms);
    }

    private static final String NEW_CUSTOMER="""
        NOT EXISTS(SELECT FROM sales_out o WHERE o.customer_id=c.id AND o.status='AUDITED'
                   AND o.red_source_bill_id IS NULL
                   AND NOT EXISTS(SELECT FROM sales_out r WHERE r.red_source_bill_id=o.id
                                  AND r.status IN ('AUDITED','RED_REVERSED')))
        """;

    @TenantTransactional(readOnly=true)
    public Object options(String[] terms) {
        return Map.of("customers",db.queryForList("SELECT c.id,c.code,c.name,"+NEW_CUSTOMER+"""
             AS "isNewCustomer" FROM md_customer c WHERE c.enabled AND c.audit_status='AUDITED'
             AND NOT EXISTS (SELECT FROM unnest(?::text[]) AS search(term)
                WHERE strpos(lower(c.code||' '||c.name),lower(search.term))=0) ORDER BY c.code LIMIT 500
            """,(Object) terms),"orders",db.queryForList("""
            SELECT o.id,o.bill_no AS code,c.name,o.customer_id AS "customerId",o.kind FROM (
              SELECT id,bill_no,customer_id,status,bill_date,'订单' AS kind FROM sales_order
              UNION ALL SELECT id,bill_no,customer_id,status,bill_date,'发货通知' FROM delivery_notice
            ) o
            JOIN md_customer c ON c.id=o.customer_id WHERE o.status='AUDITED' AND c.enabled AND c.audit_status='AUDITED'
            AND NOT EXISTS (SELECT FROM unnest(?::text[]) AS search(term)
                WHERE strpos(lower(o.bill_no||' '||c.name),lower(search.term))=0) ORDER BY o.bill_date DESC,o.id LIMIT 500
            """,(Object) terms));
    }

    private Task task(UUID id,boolean lock) {
        var rows=db.query("SELECT specification::text,bill_no,version,status FROM shipment_photo_task WHERE id=?"+
                (lock?" FOR UPDATE":""),(rs,n)->new Task(decode(rs.getString(1),Order.class),
                    rs.getString(2),rs.getLong(3),rs.getString(4)),id);
        if (rows.isEmpty()) throw missing();
        return rows.getFirst();
    }

    private record Item(int ordinal,boolean enabled,int revision,Status status,Stored file,
                        String photographer,Instant taken,String reviewer,Instant reviewed,String reason) {}

    private List<Item> items(UUID id) {
        return db.query("""
            SELECT s.ordinal,s.enabled,s.revision,s.status,f.file_id,f.mime,f.bytes,f.sha256,
                   f.photographer,f.created_at,r.operator_name,r.created_at,r.reason
            FROM shipment_photo_slot s LEFT JOIN shipment_photo_file f USING(task_id,ordinal,revision)
            LEFT JOIN shipment_photo_receipt r ON r.task_id=s.task_id AND r.ordinal=s.ordinal
                AND r.revision=s.revision AND r.action IN ('APPROVE','REJECT')
            WHERE s.task_id=? ORDER BY s.ordinal
            """,(rs,n)->new Item(rs.getInt(1),rs.getBoolean(2),rs.getInt(3),Status.valueOf(rs.getString(4)),
                rs.getObject(5)==null ? null : new Stored(rs.getObject(5,UUID.class),rs.getString(6),rs.getInt(7),rs.getString(8)),
                rs.getString(9),rs.getTimestamp(10)==null?null:rs.getTimestamp(10).toInstant(),
                rs.getString(11),rs.getTimestamp(12)==null?null:rs.getTimestamp(12).toInstant(),rs.getString(13)),id);
    }

    private ShipmentPhotos model(Order order,ShipmentMedia media) {
        try { return new ShipmentPhotos(order,media,Clock.systemUTC()); }
        catch(IllegalArgumentException e) { throw bad(e.getMessage()); }
    }
    private boolean blocked(Item item) {
        return item.enabled && (item.status!=Status.APPROVED || item.file==null || item.reviewed==null);
    }

    @TenantTransactional(readOnly=true,isolation=Isolation.REPEATABLE_READ)
    public Object detail(UUID id) {
        Task task=task(id,false);
        Order order=task.order;
        var slots=model(order,new ShipmentMedia(store,null)).slots();
        var result=json.createObjectNode().put("id",id.toString()).put("shipmentNo",task.number)
            .put("orderNo",order.orderNo()).put("customer",order.customer()).put("isNewCustomer",order.isNewCustomer())
            .put("required",true).put("stage","BEFORE_SHIPMENT").put("status",task.status).put("version",task.version);
        var requirements=result.putArray("requirements");
        requirements.addObject().put("label","包装").put("text",order.customerInstructions());
        requirements.addObject().put("label","激光打标").put("text",order.orderInstructions());
        var list=result.putArray("slots");
        for (Item row:items(id)) {
            var slot=slots.get(row.ordinal-1);
            var s=list.addObject().put("id",Integer.toString(row.ordinal)).put("label",slot.label())
                .put("target",slot.line()==null?slot.key().target():slot.line().partNo()+" · "+slot.line().product()+" · "+slot.line().lineBatch())
                .put("layer",slot.key().layer().name()).put("status",row.status.name()).put("enabled",row.enabled)
                .put("revision",row.revision).put("reason",row.reason);
            if (row.file!=null) s.put("imageUrl","/api/sales/shipment-photos/"+id+"/photos/"+row.ordinal+"/"+row.revision)
                .put("photographer",row.photographer).put("takenAt",row.taken.toString());
            if (row.reviewed!=null) s.put("reviewer",row.reviewer).put("reviewedAt",row.reviewed.toString());
        }
        if (list.size()!=slots.size()) throw conflict("货照清单不完整");
        return result;
    }

    @TenantTransactional(readOnly=true,isolation=Isolation.REPEATABLE_READ)
    public Object gate(UUID id) {
        var task=task(id,false);
        var rows=items(id);
        if (rows.stream().noneMatch(Item::enabled)) {
            return Map.of("status","BLOCKED","released",false,"version",task.version,
                "blockers",List.of(Map.of("status","ALL_DISABLED")));
        }
        var blockers=rows.stream().filter(this::blocked)
            .map(i->Map.of("ordinal",i.ordinal,"status",i.status)).toList();
        return Map.of("status",task.status,"released",task.status.equals("RELEASED") && blockers.isEmpty(),
            "version",task.version,"blockers",blockers);
    }

    @TenantTransactional(readOnly=true)
    public Stored image(UUID id,int ordinal,int revision) {
        var rows=db.query("""
            SELECT file_id,mime,bytes,sha256 FROM shipment_photo_file WHERE task_id=? AND ordinal=? AND revision=?
            """,(rs,n)->new Stored(rs.getObject(1,UUID.class),rs.getString(2),rs.getInt(3),rs.getString(4)),id,ordinal,revision);
        if (rows.isEmpty()) throw missing();
        return rows.getFirst();
    }

    @TenantTransactional(readOnly=true,isolation=Isolation.REPEATABLE_READ)
    public Export export(UUID id,long version) {
        Task task=task(id,false);
        if (task.version!=version || !task.status.equals("RELEASED")) throw conflict("请先完成审核并放行");
        var media=new ShipmentMedia(store,null);
        var model=model(task.order,media);
        var slots=model.slots();
        var photos=new HashMap<Key,Revision>();
        var waived=new HashSet<Key>();
        for (Item item:items(id)) {
            Slot slot=slots.get(item.ordinal-1);
            if (!item.enabled) { waived.add(slot.key()); continue; }
            if (blocked(item)) throw conflict("仍有未通过的货照");
            var file=item.file;
            var key=new ObjectKey(task.order.scope(),file.sha256(),file.id());
            media.bind(key,file);
            String ext=file.mime().equals("image/jpeg")?"jpg":"png";
            photos.put(slot.key(),new Revision(item.revision,key,"photo."+ext,ext,item.photographer,item.taken,
                    item.status,item.reviewer,item.reviewed,""));
        }
        if (photos.isEmpty() || photos.size()+waived.size()!=slots.size()) throw conflict("没有可导出的完整货照");
        return new Export(model.approvedSnapshot(version,photos,waived),media);
    }

    private static String text(String s) {
        if (s==null || s.isBlank() || s.length()>240 || s.codePoints().anyMatch(Character::isISOControl))
            throw bad("请填写有效的必填项或操作原因");
        return s.strip();
    }
    private static List<String> labels(List<String> items) {
        if (items==null) return List.of();
        if (items.size()>100) throw bad("拍摄项目过多");
        return items.stream().map(ShipmentService::text).toList();
    }

    private void create(UUID id,Command c) {
        if (c.expectedVersion!=0 || c.customerId==null) throw bad("请选择客户");
        var customer=db.queryForList("SELECT c.name,"+NEW_CUSTOMER+"""
             AS fresh FROM md_customer c WHERE c.id=? AND c.enabled AND c.audit_status='AUDITED' ORDER BY c.id FOR SHARE
            """,c.customerId);
        if (customer.isEmpty()) throw missing();
        String number;
        List<Line> lines;
        if (c.sourceId!=null) {
            boolean notice="发货通知".equals(c.sourceType);
            var source=db.queryForList(notice ? """
                SELECT bill_no FROM delivery_notice WHERE id=? AND customer_id=? AND status='AUDITED' ORDER BY id FOR SHARE
                """ : """
                SELECT bill_no FROM sales_order WHERE id=? AND customer_id=? AND status='AUDITED' ORDER BY id FOR SHARE
                """,String.class,c.sourceId,c.customerId);
            if (source.isEmpty()) throw missing();
            number=source.getFirst();
            db.queryForList(notice ? """
                SELECT id FROM md_product WHERE id IN (SELECT product_id FROM delivery_notice_line WHERE bill_id=?)
                ORDER BY id FOR SHARE
                """ : """
                SELECT id FROM md_product WHERE id IN (SELECT product_id FROM sales_order_line WHERE order_id=?)
                ORDER BY id FOR SHARE
                """,c.sourceId);
            lines=db.query(notice ? """
                SELECT l.line_no,coalesce(nullif(btrim(l.customer_material_code),''),l.product_code_snapshot,p.code),
                coalesce(l.product_name_snapshot,p.name) FROM delivery_notice_line l JOIN md_product p ON p.id=l.product_id
                WHERE l.bill_id=? ORDER BY l.id FOR SHARE OF l
                """ : """
                SELECT l.line_no,coalesce(nullif(btrim(l.customer_material_code),''),l.product_code_snapshot,p.code),
                coalesce(l.product_name_snapshot,p.name) FROM sales_order_line l JOIN md_product p ON p.id=l.product_id
                WHERE l.order_id=? ORDER BY l.id FOR SHARE OF l
                """,(rs,n)->new Line("第"+rs.getInt(1)+"行",rs.getString(2),rs.getString(3)),c.sourceId);
        } else {
            number=text(c.batch);
            lines=List.of(new Line("整批",text(c.partNo),text(c.product)));
        }
        if (lines.isEmpty()) throw bad("来源单没有明细");
        var scope=new Scope(TenantContext.requireTenant().accountSetId(),id.toString());
        var order=new Order(scope,number,customer.getFirst().get("name").toString(),(boolean)customer.getFirst().get("fresh"),
            lines,labels(c.containers),Objects.toString(c.packing,""),Objects.toString(c.marking,""),
            labels(c.extraItem),labels(c.extraLoad));
        if (order.customerInstructions().length()>1000 || order.orderInstructions().length()>1000) throw bad("要求文字过长");
        int count=model(order,new ShipmentMedia(store,null)).slots().size();
        db.update("""
            INSERT INTO shipment_photo_task(id,bill_no,customer_id,source_id,is_new_customer,specification)
            VALUES(?,?,?,?,?,?::jsonb)
            """,id,"CH-"+id.toString().replace("-","").substring(0,12).toUpperCase(Locale.ROOT),
                c.customerId,c.sourceId,order.isNewCustomer(),encode(order));
        db.update("INSERT INTO shipment_photo_slot(task_id,ordinal) SELECT ?,n FROM generate_series(1,?) n",id,count);
    }

    private String fingerprint(Actor actor,UUID target,Action action,Command c) {
        if (c.requestId==null || c.expectedVersion==null || c.expectedVersion<0) throw bad("请求编号和版本必填");
        return PhotoFile.digest(encode(Arrays.asList(actor.id,target,action,c)).getBytes(StandardCharsets.UTF_8));
    }

    private Optional<Result> receipt(UUID requestId,String digest) {
        var old=db.queryForList("SELECT fingerprint,result::text FROM shipment_photo_receipt WHERE request_id=?",requestId);
        if (old.isEmpty()) return Optional.empty();
        if (!digest.equals(old.getFirst().get("fingerprint"))) throw conflict("请求编号已用于其他操作");
        return Optional.of(decode(old.getFirst().get("result").toString(),Result.class));
    }

    private static void checkVersion(Task task,Command c) {
        if (task.version!=c.expectedVersion || task.status.equals("RELEASED")) throw conflict("任务已放行或版本已变化，请刷新");
    }

    private static Item selected(List<Item> rows,Integer ordinal) {
        if (ordinal==null || ordinal<1 || ordinal>rows.size()) throw bad("请选择拍照环节");
        var row=rows.get(ordinal-1);
        if (row.ordinal!=ordinal) throw conflict("货照清单不完整");
        return row;
    }

    private static byte[] checkUpload(List<Item> rows,Command c) {
        var row=selected(rows,c.slotId);
        if (!row.enabled) throw conflict("该环节已关闭");
        if (row.status!=Status.MISSING && row.status!=Status.REJECTED) throw conflict("仅可拍摄未拍或驳回项");
        if (c.upload==null || c.upload.data()==null || c.upload.data().length()>533336) throw bad("请上传 400 KB 以内的货照");
        byte[] bytes;
        try { bytes=Base64.getDecoder().decode(c.upload.data()); }
        catch (IllegalArgumentException invalid) { throw bad("图片编码无效"); }
        if (bytes.length<12 || bytes.length>400000) throw bad("请上传 400 KB 以内的货照");
        long total=rows.stream().filter(r->r.ordinal!=row.ordinal && r.file!=null).mapToLong(r->r.file.bytes()).sum();
        if (total+bytes.length>64L*1024*1024) throw conflict("货照原件合计超过 64 MiB");
        return bytes;
    }

    // Reject stale requests before taking a renderer permit. Recheck under the write lock.
    @TenantTransactional(readOnly=true,isolation=Isolation.REPEATABLE_READ)
    public Optional<Result> preflightUpload(Actor actor,UUID id,Command c) {
        var prior=receipt(c.requestId,fingerprint(actor,id,Action.UPLOAD,c));
        if (prior.isPresent()) return prior;
        checkVersion(task(id,false),c);
        checkUpload(items(id),c);
        return Optional.empty();
    }

    @TenantTransactional
    public Result execute(Actor actor,UUID target,Action action,Command c,PrivatePhotoStore.Prepared prepared) {
        String digest=fingerprint(actor,target,action,c);
        db.lockInventoryState();
        var prior=receipt(c.requestId,digest);
        if (prior.isPresent()) return prior.get();
        UUID id=target==null?UUID.randomUUID():target;
        String reason=action==Action.DISABLE || action==Action.REJECT?text(c.reason):"";
        Stage stage=c.stage==null?Stage.BEFORE_SHIPMENT:c.stage;
        Integer ordinal=null,revision=null;
        long version=c.expectedVersion+1;
        try {
            if (action==Action.CREATE) {
                try { create(id,c); }
                catch (IllegalArgumentException invalid) { throw bad("请核对来源单、客户料号及货照任务参数"); }
            }
            else {
                Task task=task(id,true);
                checkVersion(task,c);
                var rows=items(id);
                if (rows.size()!=model(task.order,new ShipmentMedia(store,null)).slots().size()) throw conflict("货照清单不完整");
                if (action==Action.RELEASE) {
                    if (rows.stream().noneMatch(Item::enabled)) throw conflict("请至少开启并审核通过一个拍照环节");
                    if (rows.stream().anyMatch(this::blocked)) throw conflict("必拍项尚有缺失、待审或驳回，请全部审核通过后放行");
                } else {
                    ordinal=c.slotId;
                    Item row=selected(rows,ordinal);
                    revision=row.revision;
                    if (action==Action.ENABLE || action==Action.DISABLE) {
                        if (task.order.isNewCustomer()) throw conflict("新客户必须拍货照，禁止关闭任何环节");
                        if (c.stage==null || row.enabled==(action==Action.ENABLE)) throw bad("请核对操作环节和开关状态");
                        db.update("UPDATE shipment_photo_slot SET enabled=? WHERE task_id=? AND ordinal=?",!row.enabled,id,ordinal);
                    } else {
                        if (!row.enabled) throw conflict("该环节已关闭");
                        if (action==Action.UPLOAD) {
                            byte[] bytes=checkUpload(rows,c);
                            var media=new ShipmentMedia(store,prepared);
                            var key=new ObjectKey(task.order.scope(),PhotoFile.digest(bytes));
                            media.putIfAbsent(key,bytes);
                            Stored file=media.file(key);
                            revision++;
                            db.update("""
                                INSERT INTO shipment_photo_file(task_id,ordinal,revision,file_id,mime,bytes,sha256,photographer)
                                VALUES(?,?,?,?,?,?,?,?)
                                """,id,ordinal,revision,file.id(),file.mime(),file.bytes(),file.sha256(),actor.name);
                            db.update("UPDATE shipment_photo_slot SET revision=?,status='PENDING_REVIEW' WHERE task_id=? AND ordinal=?",
                                revision,id,ordinal);
                        } else {
                            if (row.status!=Status.PENDING_REVIEW) throw conflict("仅可审核待审项");
                            db.update("UPDATE shipment_photo_slot SET status=? WHERE task_id=? AND ordinal=?",
                                action==Action.APPROVE?"APPROVED":"REJECTED",id,ordinal);
                        }
                    }
                }
                if (db.update("UPDATE shipment_photo_task SET version=version+1,status=? WHERE id=? AND version=?",
                        action==Action.RELEASE?"RELEASED":"BLOCKED",id,c.expectedVersion)!=1) throw conflict("版本冲突");
            }
            Result result=new Result(id,version);
            db.update("""
                INSERT INTO shipment_photo_receipt(request_id,task_id,version,ordinal,revision,action,stage,actor,operator_name,reason,fingerprint,result)
                VALUES(?,?,?,?,?,?,?,?,?,?,?,?::jsonb)
                """,c.requestId,id,version,ordinal,revision,action.name(),stage.name(),actor.id,actor.name,reason,digest,encode(result));
            return result;
        } catch (DuplicateKeyException duplicate) { throw conflict("请求重复，请刷新核对"); }
    }
}

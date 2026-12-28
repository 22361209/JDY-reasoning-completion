package com.bld.erp.sales.application;

import com.bld.erp.shared.application.*;
import com.bld.erp.system.security.CurrentSessionService;
import com.bld.erp.system.tenant.*;
import java.util.*;
import org.springframework.stereotype.Service;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.*;

@Service
public class SalesOrderAttachments {
    private final TenantJdbc db;
    private final CurrentSessionService session;
    private final OperationLogService logs;
    private final DocumentLockService locks;
    private final TransactionTemplate transaction;
    private final TransactionTemplate readOnly;
    public SalesOrderAttachments(TenantJdbc db,CurrentSessionService session,OperationLogService logs,DocumentLockService locks,
            @Qualifier("tenantTransactionManager") PlatformTransactionManager manager) {
        transaction=new TransactionTemplate(manager);
        readOnly=new TransactionTemplate(manager);
        readOnly.setReadOnly(true);
        this.db=db;
        this.session=session;
        this.logs=logs;
        this.locks=locks;
    }

    private record Order(UUID id, String no) {}
    private Order require(String key,UUID expectedId,long version) {
        boolean edit=expectedId!=null;
        boolean byId=key.matches("(?i)[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}");
        var rows=db.queryForList("SELECT id,bill_no,version,status,close_status FROM sales_order WHERE "
            +(byId?"id=?::uuid":"bill_no=?")+(edit?" FOR UPDATE":""),key);
        if(rows.size()!=1) throw new ResponseStatusException(NOT_FOUND,"销售订单不存在");
        var row=rows.getFirst();
        var no=row.get("bill_no").toString();
        if(edit) {
            if(!expectedId.equals(row.get("id")) || version!=((Number)row.get("version")).longValue())
                throw new ResponseStatusException(CONFLICT,"订单已变更，请刷新后重试");
            if(!"DRAFT".equals(row.get("status")) || !"OPEN".equals(row.get("close_status")))
                throw new ResponseStatusException(CONFLICT,"只有未关闭的草稿销售订单可以修改附件");
            locks.assertWritable("salesOrder",no);
        }
        return new Order((UUID)row.get("id"),no);
    }

    private List<Map<String,Object>> files(Order order) {
        return db.queryForList("""
            SELECT id,file_name AS "fileName",content_type AS "contentType",file_size AS "fileSize",
                uploaded_by_name AS "uploadedByName",created_at AS "createdAt"
            FROM sales_order_attachment WHERE order_id=? ORDER BY created_at,id
            """,order.id);
    }

    @TenantTransactional(readOnly=true)
    public List<Map<String,Object>> list(String key) { return files(require(key,null,0)); }

    @TenantTransactional(propagation=Propagation.NEVER)
    public List<Map<String,Object>> upload(String key,UUID orderId,long expectedVersion,UUID requestId,String name,byte[] bytes) {
        Objects.requireNonNull(orderId);
        var file=PrivateAttachmentStore.identify(name,bytes);
        // Avoid staging invalid edits or retries. Recheck under the order lock after the slow fsync.
        var prior=transaction.execute(tx->replay(require(key,orderId,expectedVersion),requestId,file));
        if(prior!=null) return prior;
        try(var staged=PrivateAttachmentStore.stage(file,bytes)) {
            session.refreshAttachmentLocks();
            return transaction.execute(tx->{
                var order=require(key,orderId,expectedVersion);
                var retry=replay(order,requestId,file);
                if(retry!=null) return retry;
                staged.publish();
                db.update("""
                    INSERT INTO sales_order_attachment(id,order_id,request_id,file_name,content_type,file_size,storage_key,sha256,uploaded_by,uploaded_by_name)
                    VALUES (?,?,?,?,?,?,?,?,?::uuid,left(?,100))
                    """,file.id(),order.id,requestId,file.name(),file.type(),file.size(),file.key(),file.hash(),
                    session.currentUserId(),session.currentDisplayName());
                db.update("""
                    INSERT INTO sales_order_attachment_request(order_id,request_id,payload_sha256,file_name,attachment_id,status)
                    VALUES (?,?,?,?,?,'ACTIVE')
                    """,order.id,requestId,file.hash(),file.name(),file.id());
                audit(order,"UPLOAD_ATTACHMENT",file.id());
                return files(order);
            });
        }
    }

    private List<Map<String,Object>> replay(Order order,UUID requestId,PrivateAttachmentStore.FileInfo file) {
        var previous=db.queryForList("SELECT file_name,payload_sha256,status FROM sales_order_attachment_request WHERE order_id=? AND request_id=?",
            order.id,requestId);
        if(!previous.isEmpty()) {
            var row=previous.getFirst();
            if(!"ACTIVE".equals(row.get("status"))) throw new ResponseStatusException(CONFLICT,"该附件已删除，请重新选择文件");
            if(!row.get("file_name").equals(file.name())
                    || !row.get("payload_sha256").equals(file.hash()))
                throw new ResponseStatusException(CONFLICT,"同一上传请求不能更换附件");
            return files(order);
        }
        if(db.queryForObject("SELECT count(*) FROM sales_order_attachment WHERE order_id=?",Integer.class,order.id)>=20) throw new ResponseStatusException(CONFLICT,"每张订单最多上传 20 个附件");
        return null;
    }

    @TenantTransactional
    public List<Map<String,Object>> delete(String key,UUID orderId,long expectedVersion,UUID id) {
        var order=require(key,Objects.requireNonNull(orderId),expectedVersion);
        var keys=db.queryForList("DELETE FROM sales_order_attachment WHERE order_id=? AND id=? RETURNING storage_key",String.class,order.id,id);
        if(keys.isEmpty()) throw new ResponseStatusException(NOT_FOUND,"订单附件不存在");
        if(db.update("""
                UPDATE sales_order_attachment_request SET status='DELETED'
                WHERE order_id=? AND attachment_id=? AND status='ACTIVE'
                """,order.id,id)!=1) throw new ResponseStatusException(CONFLICT,"附件状态异常，请刷新后重试");
        PrivateAttachmentStore.removeAfterCommit(keys);
        audit(order,"DELETE_ATTACHMENT",id);
        return files(order);
    }

    private void audit(Order order,String action,UUID id) {
        logs.logCurrent(OperationLogCommand.success("SALES",action,"sales_order_attachment",id,order.no,Map.of(),Map.of()));
    }

    public record Download(String name,String type,byte[] data) {}
    @TenantTransactional(propagation=Propagation.NEVER)
    public Download download(String key, UUID id) {
        var row=readOnly.execute(tx->{
            var rows=db.queryForList("SELECT * FROM sales_order_attachment WHERE order_id=? AND id=?",require(key,null,0).id,id);
            if(rows.isEmpty()) throw new ResponseStatusException(NOT_FOUND,"订单附件不存在");
            return rows.getFirst();
        });
        var data=PrivateAttachmentStore.read(row.get("storage_key").toString(),((Number)row.get("file_size")).intValue(),row.get("sha256").toString());
        return new Download(row.get("file_name").toString(),row.get("content_type").toString(),data);
    }
}

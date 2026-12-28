package com.bld.erp.sales.application;

import com.bld.erp.shared.application.*;
import com.bld.erp.system.security.CurrentSessionService;
import com.bld.erp.system.tenant.*;
import java.util.*;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.*;

@Service
public class SalesOrderAttachments {
    private final TenantJdbc db;
    private final CurrentSessionService session;
    private final OperationLogService logs;
    private final DocumentLockService locks;
    public SalesOrderAttachments(TenantJdbc db,CurrentSessionService session,OperationLogService logs,DocumentLockService locks) {
        this.db=db;
        this.session=session;
        this.logs=logs;
        this.locks=locks;
    }

    private record Order(UUID id, String no) {}
    private Order require(String key,boolean edit) {
        var rows=db.queryForList("""
            SELECT id,bill_no,status,close_status FROM sales_order WHERE bill_no=? OR id::text=?
            """+(edit?" FOR UPDATE":""),key,key);
        if(rows.size()!=1) throw new ResponseStatusException(NOT_FOUND,"销售订单不存在");
        var row=rows.getFirst();
        var no=row.get("bill_no").toString();
        if(edit) {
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
    public List<Map<String,Object>> list(String key) { return files(require(key,false)); }

    @TenantTransactional
    public List<Map<String,Object>> upload(String key,String name,byte[] bytes) {
        var order=require(key,true);
        if(files(order).size()>=20) throw new ResponseStatusException(CONFLICT,"每张订单最多上传 20 个附件");
        var file=PrivateAttachmentStore.write(name,bytes);
        db.update("""
            INSERT INTO sales_order_attachment(id,order_id,file_name,content_type,file_size,storage_key,sha256,uploaded_by,uploaded_by_name)
            VALUES (?,?,?,?,?,?,?,?::uuid,left(?,100))
            """,file.id(),order.id,file.name(),file.type(),file.size(),file.key(),file.hash(),session.currentUserId(),session.currentDisplayName());
        audit(order,"UPLOAD_ATTACHMENT",file.id());
        return files(order);
    }

    @TenantTransactional
    public List<Map<String,Object>> delete(String key,UUID id) {
        var order=require(key,true);
        var keys=db.queryForList("DELETE FROM sales_order_attachment WHERE order_id=? AND id=? RETURNING storage_key",String.class,order.id,id);
        if(keys.isEmpty()) throw new ResponseStatusException(NOT_FOUND,"订单附件不存在");
        PrivateAttachmentStore.removeAfterCommit(keys);
        audit(order,"DELETE_ATTACHMENT",id);
        return files(order);
    }

    private void audit(Order order,String action,UUID id) {
        logs.logCurrent(OperationLogCommand.success("SALES",action,"sales_order_attachment",id,order.no,Map.of(),Map.of()));
    }

    public record Download(String name,String type,byte[] data) {}
    @TenantTransactional(readOnly=true)
    public Download download(String key, UUID id) {
        var rows=db.queryForList("SELECT * FROM sales_order_attachment WHERE order_id=? AND id=?",require(key,false).id,id);
        if(rows.isEmpty()) throw new ResponseStatusException(NOT_FOUND,"订单附件不存在");
        var row=rows.getFirst();
        var data=PrivateAttachmentStore.read(row.get("storage_key").toString(),((Number)row.get("file_size")).intValue(),row.get("sha256").toString());
        return new Download(row.get("file_name").toString(),row.get("content_type").toString(),data);
    }
}

package com.bld.erp.sales.catalog;

import com.bld.erp.system.tenant.*;
import com.bld.erp.system.security.*;
import com.bld.erp.shared.application.*;
import com.bld.erp.sales.catalogcore.*;
import java.util.*;
import java.math.BigDecimal;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.*;
import com.bld.erp.masterdata.application.MasterDataCreateService;
import com.bld.erp.masterdata.application.FitmentWriteLock;
import static com.bld.erp.sales.catalog.CatalogAccess.*;

@Service
public class ProspectService {
    private final TenantJdbc db;
    private final OperationLogService logs;
    private final MasterDataCreateService master;

    ProspectService(TenantJdbc db,OperationLogService logs,MasterDataCreateService master) {
        this.db=db;
        this.logs=logs;
        this.master=master;
    }

    public record Edit(String shortName,String countryRegion,String contactInfo,UUID ownerUserId,Long expectedVersion) {}
    public record Change(Long expectedVersion,Boolean enabled) {}

    public Object list(String q,boolean manage,int page) {
        check(page>=1 && page<=100000,"页码无效");
        return db.queryForList("""
            SELECT id,code,short_name AS "shortName",country_region AS "countryRegion",status,version
            """+(manage?",contact_info AS \"contactInfo\",owner_user_id AS \"ownerUserId\",promoted_customer_id AS \"promotedCustomerId\" ":" ")+"""
            FROM sales_prospect WHERE (? OR status='ACTIVE')
            AND strpos(lower(concat_ws(' ',code,short_name,country_region)),lower(?))>0
            ORDER BY created_at DESC,id LIMIT 100 OFFSET ?
            """,manage,q.strip(),(page-1)*100);
    }

    // Call under the same tenant lock used by customer creation and renaming.
    private void rejectExistingCustomer(String name) {
        if (Boolean.TRUE.equals(db.queryForObject("""
            SELECT EXISTS (SELECT FROM md_customer
                WHERE vehicle_key_v1(?) IN (vehicle_key_v1(name),vehicle_key_v1(short_name)))
            """,Boolean.class,name)))
            throw new ResponseStatusException(CONFLICT,"正式客户已存在同名或同简称记录，请核对客户资料");
    }

    private void rejectDuplicate(UUID id,String name,String contact) {
        rejectExistingCustomer(name);
        if (Boolean.TRUE.equals(db.queryForObject("""
            WITH input AS (SELECT replace(vehicle_key_v1(?),' ','') AS value)
            SELECT EXISTS (SELECT FROM sales_prospect,input WHERE status='ACTIVE' AND id IS DISTINCT FROM ?::uuid
                 AND replace(vehicle_key_v1(contact_info),' ','')=input.value)
              OR EXISTS (SELECT FROM md_customer,input WHERE input.value IN
                 (replace(vehicle_key_v1(contact),' ',''),replace(vehicle_key_v1(phone),' ','')))
            """,Boolean.class,contact,id)))
            throw new ResponseStatusException(CONFLICT,"该联系方式已用于其他潜客或正式客户，请核对");
    }

    @TenantTransactional
    public Object save(UUID id,Edit edit,UUID owner) {
        String name=required(edit.shortName),country=required(edit.countryRegion),contact=required(edit.contactInfo);
        FitmentWriteLock.acquire(db);
        check(name.length()<=120 && country.length()<=160 && contact.length()<=120,"简称、国家地区或联系方式过长");
        rejectDuplicate(id,name,contact);
        if (id==null) {
            var row=db.queryForMap("""
                INSERT INTO sales_prospect(short_name,country_region,contact_info,owner_user_id)
                VALUES(?,?,?,?) RETURNING id,code,version
                """,name,country,contact,owner);
            audit(logs,"PROSPECT_CREATE","sales_prospect",(UUID)row.get("id"));
            return row;
        }
        current(db.update("""
            UPDATE sales_prospect SET short_name=?,country_region=?,contact_info=?,owner_user_id=?,
                updated_at=now(),version=version+1 WHERE id=? AND status<>'PROMOTED' AND version=?
            """,name,country,contact,owner,id,edit.expectedVersion)==1);
        audit(logs,"PROSPECT_EDIT","sales_prospect",id);
        return Map.of("version",edit.expectedVersion+1);
    }

    @TenantTransactional
    public Object status(UUID id,Change change) {
        check(change.enabled!=null,"请选择状态");
        if (change.enabled) {
            FitmentWriteLock.acquire(db);
            var rows=db.queryForList("SELECT short_name,contact_info FROM sales_prospect WHERE id=? FOR UPDATE",id);
            current(!rows.isEmpty());
            rejectDuplicate(id,(String)rows.getFirst().get("short_name"),(String)rows.getFirst().get("contact_info"));
        }
        current(db.update("""
            UPDATE sales_prospect SET status=?,version=version+1,updated_at=now()
            WHERE id=? AND version=? AND status<>'PROMOTED'
            """,change.enabled?"ACTIVE":"DISABLED",id,change.expectedVersion)==1);
        audit(logs,"PROSPECT_STATUS","sales_prospect",id);
        return Map.of("version",change.expectedVersion+1);
    }

    @TenantTransactional
    public Object promote(UUID id,Change change,Map<UUID,String> owners) {
        FitmentWriteLock.acquire(db);
        var rows=db.queryForList("SELECT * FROM sales_prospect WHERE id=? FOR UPDATE",id);
        current(!rows.isEmpty());
        var row=rows.getFirst();
        if (row.get("promoted_customer_id")!=null) return Map.of("customerId",row.get("promoted_customer_id"));
        current("ACTIVE".equals(row.get("status")) && Objects.equals(row.get("version"),change.expectedVersion));
        String name=(String)row.get("short_name");
        rejectDuplicate(id,name,(String)row.get("contact_info"));
        var owner=owners.get(row.get("owner_user_id"));
        check(owner!=null && !owner.isBlank(),"原负责人已停用或不在本账套，请先编辑潜客并更换负责人");
        var customer=master.promoteCustomer(id,Map.of("code","CUS-"+row.get("code"),"name",name,"shortName",name,
            "region",(String)row.get("country_region"),"contact",(String)row.get("contact_info"),
            "ownerName",owner));
        UUID customerId=UUID.fromString(customer.get("id").toString());
        db.update("""
            UPDATE sales_prospect SET status='PROMOTED',promoted_customer_id=?,version=version+1,updated_at=now() WHERE id=?
            """,customerId,id);
        db.update("""
            UPDATE sales_inquiry_record SET customer_type='CUSTOMER',customer_id=?,prospect_id=NULL WHERE prospect_id=?
            """,customerId,id);
        audit(logs,"PROSPECT_PROMOTE","sales_prospect",id);
        audit(logs,"CUSTOMER_CREATE","md_customer",customerId);
        return Map.of("customerId",customerId);
    }
}

package com.bld.erp.production.application;

import com.bld.erp.production.weldingsopcore.WeldingSopPolicy;
import com.bld.erp.production.weldingsopcore.WeldingSopPolicy.*;
import com.bld.erp.quality.PrivatePhotoStore.*;
import com.bld.erp.system.tenant.*;
import com.fasterxml.jackson.databind.*;
import org.springframework.transaction.annotation.Isolation;
import java.util.*;
import java.util.stream.Collectors;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

@Service
public class WeldingSopService {
    private final TenantJdbc db;
    private static final ObjectMapper JSON = new ObjectMapper()
        .enable(DeserializationFeature.FAIL_ON_NULL_FOR_PRIMITIVES)
        .enable(DeserializationFeature.FAIL_ON_NUMBERS_FOR_ENUMS)
        .disable(DeserializationFeature.ACCEPT_FLOAT_AS_INT);

    public WeldingSopService(TenantJdbc db) {
        this.db=db;
    }

    public record Document(Content content, Map<String,UUID> childPhotos) {
        public Document {
            childPhotos=Map.copyOf(childPhotos);
            Objects.requireNonNull(content);
        }
        Set<UUID> photos() {
            var ids=new HashSet<>(childPhotos.values());
            content.fixturePhotos().forEach(f -> ids.add(f.photoId()));
            content.steps().forEach(s -> ids.add(s.photoId()));
            ids.add(content.finishedPhotoId());
            ids.remove(null);
            return ids;
        }
    }
    public record Command(UUID requestId, Long expectedVersion, Integer version, String bomRevision,
                          Document document, Map<UUID,Upload> uploads) {}
    public record Receipt(int version,long revision,boolean published) {}
    private record Edition(int version,long revision,String status,String bomRevision,Document document) {}
    public record Part(int lineNo,String childProductCode,String childProductName,String childProductSpec,
                       String unitUsageText,String unit) {}
    public record Detail(UUID productId,String productCode,String productName,UUID bomId,String bomRevision,
                         List<Part> parts,long revision,int version,String status,Document document,boolean bomChanged) {}

    private static ResponseStatusException conflict() {
        return new ResponseStatusException(HttpStatus.CONFLICT,"SOP、请求内容或 BOM 已变化，请重新核对");
    }
    private static void require(boolean valid) {
        if (!valid) throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"请检查焊接步骤、图片与标注");
    }
    private static Document parse(String json) {
        try { return JSON.readValue(json,Document.class); }
        catch (java.io.IOException ex) { throw conflict(); }
    }

    @TenantTransactional(readOnly=true)
    public List<Map<String,Object>> list(String[] terms,boolean editing,boolean candidates) {
        return db.queryForList("""
            SELECT p.id AS "productId",p.code AS "productCode",p.name AS "productName",p.spec,
                   b.code AS "bomCode",v.edition AS version,v.status,r.created_at AS "updatedAt",
                   r.content->'content'->>'fixtureCode' AS "fixtureCode",
                   EXISTS(SELECT FROM welding_sop_version x WHERE x.product_id=p.id AND x.status='PUBLISHED') AS "hasCurrent"
            FROM md_product p JOIN prod_bom b ON b.product_id=p.id
            LEFT JOIN LATERAL (SELECT * FROM welding_sop_version x WHERE x.product_id=p.id
                AND (x.status='PUBLISHED' OR (? AND x.status='DRAFT')) ORDER BY edition DESC LIMIT 1) v ON true
            LEFT JOIN welding_sop_revision r ON r.product_id=p.id AND r.revision=v.revision
            WHERE p.enabled AND p.audit_status='AUDITED' AND b.enabled AND b.is_current AND b.audit_status='AUDITED'
                AND (v.edition IS NULL)=? AND NOT EXISTS (SELECT FROM unnest(?::text[]) AS search(term)
                WHERE strpos(lower(concat_ws(' ',p.code,p.name,b.code)),lower(search.term))=0)
            ORDER BY p.code LIMIT 500
            """,editing,candidates,terms);
    }

    // Published images retain their edition revision. Editors also need the monotone
    // head after an unpublished version has been discarded.
    private long head(UUID product) {
        return db.queryForObject("SELECT coalesce((SELECT revision FROM welding_sop WHERE product_id=?),0)",Long.class,product);
    }

    @TenantTransactional
    public Map<String,Boolean> discard(UUID product,long expected) {
        BomIntegrity.beginReference(db);
        if (db.queryForList("SELECT id FROM md_product WHERE id=? FOR UPDATE",product).isEmpty()) throw conflict();
        if (db.update("UPDATE welding_sop SET revision=revision+1 WHERE product_id=? AND revision=?",product,expected)!=1
                || db.update("""
                    UPDATE welding_sop_version SET status='OBSOLETE'
                    WHERE product_id=? AND revision=? AND status='DRAFT'
                    """,product,expected)!=1) throw conflict();
        return Map.of("deleted",true);
    }

    private Edition selected(UUID product,boolean editing) {
        return db.query("""
            SELECT v.edition,v.revision,v.status,r.bom_revision,r.content::text
            FROM welding_sop_version v JOIN welding_sop_revision r USING(product_id,revision)
            WHERE product_id=? AND (v.status='PUBLISHED' OR (? AND v.status='DRAFT'))
            ORDER BY edition DESC LIMIT 1
            """, (rs,i) -> new Edition(rs.getInt(1),rs.getLong(2),rs.getString(3),rs.getString(4),
                parse(rs.getString(5))),product,editing).stream().findFirst().orElse(null);
    }

    @TenantTransactional(readOnly=true,isolation=Isolation.REPEATABLE_READ)
    public Detail current(String productCode) {
        var product=db.queryForList("SELECT id FROM md_product WHERE code=?",UUID.class,productCode)
            .stream().findFirst().orElseThrow(WeldingSopService::conflict);
        return load(product,false);
    }

    @TenantTransactional(readOnly=true,isolation=Isolation.REPEATABLE_READ)
    public Detail detail(UUID product,boolean editing) {
        return load(product,editing);
    }

    private Map<String,Object> header(UUID product) {
        var rows=db.queryForList("SELECT p.code,p.name,b.id,"+BomIntegrity.REVISION+"""
             AS signature FROM prod_bom b JOIN md_product p ON p.id=b.product_id
             WHERE b.product_id=? AND b.is_current AND b.enabled AND b.audit_status='AUDITED'
               AND p.enabled AND p.audit_status='AUDITED'
            """,product);
        if (rows.size()!=1) throw conflict();
        return rows.getFirst();
    }

    private Detail load(UUID product,boolean editing) {
        var row=header(product);
        String signature=(String)row.get("signature");
        var version=selected(product,editing);
        boolean stale=version!=null && !version.bomRevision.equals(signature);
        if (!editing && (version==null || stale)) throw conflict();
        var parts=db.query("""
            SELECT l.line_no,m.code,m.name,coalesce(m.spec,''),m.unit,l.material_qty,l.product_qty,
                coalesce(l.unit_qty,l.qty),l.qty_numerator,l.qty_denominator
            FROM prod_bom_line l JOIN md_product m ON m.id=l.material_id WHERE l.bom_id=? ORDER BY l.line_no
            """,(rs,i)->new Part(rs.getInt(1),rs.getString(2),rs.getString(3),rs.getString(4),
                BomQuantityPolicy.usage(rs.getBigDecimal(6),rs.getBigDecimal(7),rs.getBigDecimal(8),
                    rs.getBigDecimal(9),rs.getBigDecimal(10)).ratio().display().toPlainString(),rs.getString(5)),
            row.get("id"));
        if (parts.isEmpty()) throw conflict();
        if (!editing) validateChildren(version.document,codes(parts));
        return new Detail(product,(String)row.get("code"),(String)row.get("name"),(UUID)row.get("id"),signature,parts,
            editing?head(product):version.revision,version==null?1:version.version,version==null?"DRAFT":version.status,
            version==null?null:version.document,stale);
    }

    private static Set<String> codes(List<Part> parts) {
        return parts.stream().map(Part::childProductCode).collect(Collectors.toSet());
    }

    private static void validateChildren(Document document,Set<String> codes) {
        require(codes.containsAll(document.childPhotos.keySet()));
        for (var photo:document.content.fixturePhotos())
            for (var marker:photo.markers()) require(codes.contains(marker.childCode()));
    }

    @TenantTransactional(readOnly=true,isolation=Isolation.REPEATABLE_READ)
    public Stored photo(UUID product,UUID photo,long revision,boolean editing) {
        var version=selected(product,editing);
        if (version==null || (editing?head(product):version.revision)!=revision || !version.document.photos().contains(photo)) throw conflict();
        var bom=header(product);
        if (!editing) {
            if (!version.bomRevision.equals(bom.get("signature"))) throw conflict();
            var codes=db.queryForList("""
                SELECT m.code FROM prod_bom_line l JOIN md_product m ON m.id=l.material_id WHERE l.bom_id=?
                """,String.class,bom.get("id"));
            if (codes.isEmpty()) throw conflict();
            validateChildren(version.document,new HashSet<>(codes));
        }
        return db.query("""
            SELECT id,mime,bytes,sha256 FROM welding_sop_file WHERE product_id=? AND photo_id=?
            """,(rs,i)->new Stored(rs.getObject(1,UUID.class),rs.getString(2),rs.getInt(3),rs.getString(4)),
            product,photo).stream().findFirst().orElseThrow(WeldingSopService::conflict);
    }

    private Optional<Receipt> replay(UUID actor,Command cmd,String fingerprint) {
        var prior=db.queryForList("""
            SELECT edition,revision,published,fingerprint FROM welding_sop_revision WHERE actor=? AND request_id=?
            """,actor,cmd.requestId);
        if (!prior.isEmpty()) {
            var r=prior.getFirst();
            if (!fingerprint.equals(r.get("fingerprint"))) throw conflict();
            return Optional.of(new Receipt((int)r.get("edition"),(long)r.get("revision"),(boolean)r.get("published")));
        }
        return Optional.empty();
    }

    private record Checked(Detail detail,Edition current) {}

    private Checked validate(UUID product,Command cmd,boolean publish) {
        var detail=load(product,true);
        if (detail.revision!=cmd.expectedVersion || !detail.bomRevision.equals(cmd.bomRevision)) throw conflict();
        var current=selected(product,false);
        var doc=cmd.document;
        var codes=codes(detail.parts);
        validateChildren(doc,codes);
        Version base=current==null?null:WeldingSopPolicy.current(product,current.version,current.document.content);
        try {
            var draft=base==null?WeldingSopPolicy.draft(product,doc.content,codes):base.cloneDraft().edit(doc.content,codes);
            if (cmd.version!=draft.version()) throw conflict();
            if (publish) draft.publish(base,codes);
        } catch (IllegalArgumentException invalid) { throw new ResponseStatusException(HttpStatus.BAD_REQUEST,invalid.getMessage()); }
        var photos=doc.photos();
        require(photos.size()<=6 && photos.containsAll(cmd.uploads.keySet()));
        var existing=detail.document==null?Set.<UUID>of():detail.document.photos();
        for (var id:photos) require(existing.contains(id) != cmd.uploads.containsKey(id));
        return new Checked(detail,current);
    }

    // Do not queue retries or already stale edits behind the shared image decoder.
    @TenantTransactional(readOnly=true,isolation=Isolation.REPEATABLE_READ)
    public Optional<Receipt> preflight(UUID product,UUID actor,Command cmd,boolean publish,String fingerprint) {
        var prior=replay(actor,cmd,fingerprint);
        if (prior.isEmpty()) validate(product,cmd,publish);
        return prior;
    }

    @TenantTransactional
    public Receipt write(UUID product,UUID actor,Command cmd,boolean publish,String fingerprint,
                         Map<UUID,Prepared> prepared) {
        BomIntegrity.beginReference(db);
        var prior=replay(actor,cmd,fingerprint);
        if (prior.isPresent()) return prior.get();
        if (db.queryForList("SELECT id FROM md_product WHERE id=? FOR UPDATE",product).isEmpty()) throw conflict();
        var checked=validate(product,cmd,publish);
        var detail=checked.detail;
        var current=checked.current;
        var doc=cmd.document;
        require(cmd.uploads.keySet().equals(prepared.keySet()));
        db.update("INSERT INTO welding_sop(product_id) VALUES(?) ON CONFLICT DO NOTHING",product);
        if (db.update("UPDATE welding_sop SET revision=revision+1 WHERE product_id=? AND revision=?",product,
                cmd.expectedVersion)!=1) throw conflict();
        long revision=cmd.expectedVersion+1;
        db.update("""
            INSERT INTO welding_sop_revision(product_id,revision,edition,actor,request_id,fingerprint,published,
                bom_id,bom_revision,content) VALUES(?,?,?,?,?,?,?,?,?,?::jsonb)
            """,product,revision,cmd.version,actor,cmd.requestId,fingerprint,publish,detail.bomId,detail.bomRevision,
            JSON.valueToTree(doc).toString());
        prepared.forEach((id,image)-> {
            Stored file=image.publish();
            db.update("""
                INSERT INTO welding_sop_file(id,product_id,revision,photo_id,mime,bytes,sha256) VALUES(?,?,?,?,?,?,?)
                """,file.id(),product,revision,id,file.mime(),file.bytes(),file.sha256());
        });
        for (var step:doc.content.steps())
            db.update("""
                INSERT INTO welding_sop_step(product_id,revision,line_no,title,key_points,hint,photo_id)
                VALUES(?,?,?,?,?,?,?)
                """,product,revision,step.order(),step.title(),step.keyPoints(),step.hint(),step.photoId());
        if (publish && current!=null && db.update("""
            UPDATE welding_sop_version SET status='OBSOLETE' WHERE product_id=? AND edition=? AND status='PUBLISHED'
            """,product,current.version)!=1) throw conflict();
        if (db.update("""
            INSERT INTO welding_sop_version(product_id,edition,revision,status) VALUES(?,?,?,?)
            ON CONFLICT(product_id,edition) DO UPDATE SET status=excluded.status,revision=excluded.revision
            WHERE welding_sop_version.status='DRAFT' OR
                (welding_sop_version.status='OBSOLETE' AND EXISTS (
                    SELECT FROM welding_sop_revision r WHERE r.product_id=welding_sop_version.product_id
                      AND r.revision=welding_sop_version.revision AND NOT r.published))
            """,product,cmd.version,revision,publish?"PUBLISHED":"DRAFT")!=1) throw conflict();
        return new Receipt(cmd.version,revision,publish);
    }
}

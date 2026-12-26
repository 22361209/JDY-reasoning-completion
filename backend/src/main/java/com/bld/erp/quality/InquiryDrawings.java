package com.bld.erp.quality;

import com.bld.erp.system.tenant.*;
import java.io.*;
import java.nio.file.*;
import java.util.*;
import java.util.zip.*;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

@Service
public class InquiryDrawings {
    private final TenantJdbc db;
    InquiryDrawings(TenantJdbc db) { this.db=db; }

    public void write(Set<UUID> products,OutputStream output) throws IOException {
        var t=TenantContext.requireTenant();
        var files=db.queryForList("""
            WITH current_drawing AS (
              SELECT DISTINCT ON (product_id) id,product_id FROM quality_drawing
              WHERE status='PUBLISHED' AND product_id=ANY(?::uuid[]) ORDER BY product_id,version DESC
            )
            SELECT d.product_id,f.id,f.mime,f.version,f.bytes,f.sha256 FROM current_drawing d
            JOIN quality_file f ON f.drawing_id=d.id CROSS JOIN tenant_runtime_state r
            WHERE r.account_set_id=?::uuid AND r.database_id=?::uuid AND f.kind='ORIGINAL'
            ORDER BY d.product_id
            """,products.toArray(UUID[]::new),t.accountSetId(),t.databaseId());
        if (files.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND,"没有已发布图纸");
        if (files.stream().mapToLong(f->(int)f.get("bytes")).sum()>512L*1024*1024)
            throw new ResponseStatusException(HttpStatus.PAYLOAD_TOO_LARGE,"请分批下载图纸");
        try (var zip=new ZipOutputStream(output)) {
            for (var row:files) {
                UUID id=(UUID)row.get("id");
                Path file=PrivateImages.file(id,(int)row.get("version"),false);
                if (!Files.isRegularFile(file,LinkOption.NOFOLLOW_LINKS)) throw new IOException("图纸文件不可用");
                int size=(int)row.get("bytes");
                byte[] data;
                try (var in=Files.newInputStream(file,LinkOption.NOFOLLOW_LINKS)) {
                    data=in.readNBytes(size+1);
                }
                if (data.length!=size || !PrivateImages.digest(data).equals(row.get("sha256")))
                    throw new IOException("图纸文件校验失败");
                String suffix=switch ((String)row.get("mime")) {
                    case "application/pdf" -> ".pdf";
                    case "image/png" -> ".png";
                    case "image/jpeg" -> ".jpg";
                    default -> throw new IOException("不支持的图纸格式");
                };
                zip.putNextEntry(new ZipEntry(row.get("product_id")+"/"+id+suffix));
                zip.write(data);
                zip.closeEntry();
            }
        }
    }
}

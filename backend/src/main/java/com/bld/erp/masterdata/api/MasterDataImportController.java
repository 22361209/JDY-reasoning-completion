package com.bld.erp.masterdata.api;

import com.bld.erp.system.security.RequirePermission;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.List;

import com.bld.erp.masterdata.application.MasterDataImportService;
import com.bld.erp.masterdata.application.MasterDataImportService.JobPage;
import com.bld.erp.masterdata.application.MasterDataImportService.JobView;
import com.bld.erp.masterdata.application.MasterDataImportService.TemplateView;
import com.bld.erp.system.security.WriteAccess;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.core.io.ClassPathResource;
import org.springframework.core.io.Resource;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RequestPart;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/master-data/import")
public class MasterDataImportController {
    private static final MediaType XLSX = MediaType.parseMediaType(
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    );

    private final MasterDataImportService importService;

    public MasterDataImportController(MasterDataImportService importService) {
        this.importService = importService;
    }

    @RequirePermission(read = RequirePermission.Read.IMPORT_TYPE)
    @GetMapping("/templates")
    public List<TemplateView> templates() {
        return importService.templates();
    }

    @RequirePermission(read = RequirePermission.Read.IMPORT_TYPE)
    @GetMapping("/templates/{type}")
    public ResponseEntity<Resource> template(@PathVariable String type) {
        var definition = importService.template(type);
        Resource resource = new ClassPathResource(definition.resourcePath());
        if (!resource.exists()) {
            throw new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR, "导入模板资源缺失");
        }
        if (definition.partner() || java.util.Set.of("customer","supplier","productCategory","productName","product").contains(type)) {
            // Keep the original workbooks readable. Append optional fields only to downloads.
            try (var input = resource.getInputStream();
                 var book = new org.apache.poi.xssf.usermodel.XSSFWorkbook(input);
                 var bytes = new java.io.ByteArrayOutputStream()) {
                var sheet = book.getSheet(com.bld.erp.masterdata.application.MasterDataImportDefinitionRegistry.DATA_SHEET);
                var header = sheet.getRow(1);
                var labels = definition.headers();
                if (definition.partner()) {
                    // Recreate changed inline-string cells so POI does not retain their old <is> values.
                    for (int i = 1; i <= 3; i++) {
                        var style = header.getCell(i).getCellStyle();
                        var cell = header.createCell(i);
                        cell.setCellStyle(style);
                        cell.setCellValue(labels.get(i));
                    }
                } else for (int column = header.getLastCellNum(); column < labels.size(); column++) {
                    var cell = header.createCell(column);
                    cell.setCellStyle(header.getCell(column - 1).getCellStyle());
                    cell.setCellValue(labels.get(column));
                    sheet.setColumnWidth(column, 16 * 256);
                }
                if ("productCategory".equals(type) || "product".equals(type))
                    com.bld.erp.masterdata.application.MasterDataImportWorkbookService.refreshCategoryLabels(book,definition);
                book.write(bytes);
                resource = new ByteArrayResource(bytes.toByteArray());
            } catch (IOException e) {
                throw new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR, "生成导入模板失败", e);
            }
        }
        return ResponseEntity.ok()
            .contentType(XLSX)
            .header(HttpHeaders.CONTENT_DISPOSITION, attachment(definition.fileName()))
            .body(resource);
    }

    @PostMapping(
        value = "/jobs/{type}/preview",
        consumes = MediaType.MULTIPART_FORM_DATA_VALUE
    )
    @WriteAccess(WriteAccess.Policy.PREVIEW_IMPORT)
    @ResponseStatus(HttpStatus.CREATED)
    public JobView preview(
        @PathVariable String type,
        @RequestPart("file") MultipartFile file,
        @RequestParam(defaultValue = "MERGE") String mode,
        @RequestParam(defaultValue = "1") int page,
        @RequestParam(defaultValue = "100") int pageSize
    ) {
        try (var input = file.getInputStream()) {
            return importService.preview(
                type,
                file.getOriginalFilename(),
                file.getSize(),
                input,
                page,
                pageSize, mode
            );
        } catch (IOException exception) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "无法读取上传的 Excel 文件");
        }
    }

    @RequirePermission(read = RequirePermission.Read.IMPORT_TYPE)
    @GetMapping("/jobs")
    public JobPage jobs(
        @RequestParam(required=false) String type,
        @RequestParam(defaultValue = "1") int page,
        @RequestParam(defaultValue = "20") int pageSize
    ) {
        return importService.list(page, pageSize, type);
    }

    @RequirePermission(read = RequirePermission.Read.IMPORT_TYPE)
    @GetMapping("/jobs/{jobId}")
    public JobView job(
        @PathVariable String jobId,
        @RequestParam(defaultValue = "1") int page,
        @RequestParam(defaultValue = "100") int pageSize
    ) {
        return importService.get(jobId, page, pageSize);
    }

    @RequirePermission(read = RequirePermission.Read.IMPORT_TYPE)
    @GetMapping("/jobs/{jobId}/error-receipt")
    public ResponseEntity<Resource> errorReceipt(@PathVariable String jobId) {
        var receipt = importService.errorReceipt(jobId);
        return ResponseEntity.ok()
            .contentType(receipt.fileName().endsWith(".csv") ? org.springframework.http.MediaType.parseMediaType("text/csv;charset=UTF-8") : XLSX)
            .contentLength(receipt.bytes().length)
            .header(HttpHeaders.CONTENT_DISPOSITION, attachment(receipt.fileName()))
            .body(new ByteArrayResource(receipt.bytes()));
    }

    @PostMapping("/jobs/{jobId}/confirm")
    @WriteAccess(WriteAccess.Policy.CONFIRM_IMPORT)
    public JobView confirm(
        @RequestParam(defaultValue="false") boolean confirmHighImpact,
        @RequestParam(required=false) String mode,
        @RequestParam(defaultValue="false") boolean replaceConfirmed,
        @RequestParam(defaultValue="false") boolean collisionsConfirmed,
        @PathVariable String jobId,
        @RequestParam(defaultValue = "1") int page,
        @RequestParam(defaultValue = "100") int pageSize
    ) {
        return importService.confirm(jobId, page, pageSize, mode, replaceConfirmed, collisionsConfirmed, confirmHighImpact);
    }

    private String attachment(String fileName) {
        return ContentDisposition.attachment()
            .filename(fileName, StandardCharsets.UTF_8)
            .build()
            .toString();
    }
}

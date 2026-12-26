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
import static com.bld.erp.sales.catalog.CatalogAccess.*;
import org.springframework.web.bind.annotation.*;
import jakarta.servlet.http.HttpServletResponse;
import java.io.*;
import com.bld.erp.collaboration.InquiryTask;
import com.bld.erp.quality.InquiryDrawings;
import com.bld.erp.masterdata.costing.CostService;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.HttpServletRequest;
import java.nio.file.Files;
import javax.xml.stream.XMLStreamException;

@RestController
@RequestMapping("/api/sales/inquiries")
public class InquiryController {
    private final InquiryService inquiries;
    private final CatalogAccess access;
    private final CostService costs;
    private final CatalogService catalog;
    private final InquiryTask tasks;
    private final InquiryDrawings drawings;
    private final ObjectMapper mapper;

    InquiryController(InquiryService inquiries,CatalogAccess access,CostService costs,CatalogService catalog,
                      InquiryTask tasks,InquiryDrawings drawings,ObjectMapper mapper) {
        this.inquiries=inquiries;
        this.access=access;
        this.costs=costs;
        this.catalog=catalog;
        this.tasks=tasks;
        this.drawings=drawings;
        this.mapper=mapper;
    }

    @GetMapping @RequirePermission(USE)
    public Object history(@RequestParam(required=false) UUID customerId,@RequestParam(required=false) UUID prospectId) {
        return inquiries.history(customerId,prospectId);
    }

    @GetMapping("/customers") @RequirePermission(USE)
    public Object customers(@RequestParam(defaultValue="") String q) {
        return inquiries.customers(q);
    }

    @GetMapping("/products") @RequirePermission({USE,MANAGE})
    public Object products(@RequestParam(defaultValue="") String q) {
        return inquiries.products(q);
    }

    @PostMapping("/feedback") @RequirePermission({USE,MANAGE})
    public Object feedback(@RequestBody CatalogService.Feedback feedback) {
        return Map.of("version",catalog.feedback(feedback,access.actor()));
    }

    public record Task(UUID requestId,UUID assigneeId,String number,String note) {}
    @PostMapping("/tasks") @RequirePermission(USE)
    public Object issue(@RequestBody Task task) {
        access.actor();
        String number=required(task.number);
        check(task.assigneeId!=null && number.length()<=120 && CatalogMatchEngine.split(number).size()==1
            && !CatalogMatchEngine.normalize(number).isEmpty(),"请填写号码并指定负责人");
        current(InquiryService.engine(catalog.materials(false)).match(number).status()==CatalogMatchEngine.Status.UNMATCHED);
        return tasks.issue(task.requestId,task.assigneeId,number,Objects.toString(task.note,""));
    }

    private InquiryService.Rights rights() {
        return new InquiryService.Rights(access.actor(),access.permissions().hasPermission(PRICE),
            access.permissions().hasPermission("master.customerMaterialPrice.read"),costs.inquiryReference());
    }

    @PostMapping("/preview") @RequirePermission(USE)
    public Object preview(HttpServletRequest http) {
        return process(http,null,false,false);
    }

    @PostMapping("/check_preview") @RequirePermission(USE)
    public Object checkPreview(HttpServletRequest http) {
        return process(http,null,true,false);
    }

    @PostMapping("/export-receipt") @RequirePermission(USE)
    public void receipt(HttpServletRequest http,HttpServletResponse response) {
        process(http,response,true,false);
    }

    @PostMapping("/export-drawings") @RequirePermission({USE,"quality.drawing.view"})
    public void drawings(HttpServletRequest http,HttpServletResponse response) {
        process(http,response,true,true);
    }

    private Object process(HttpServletRequest http,HttpServletResponse response,boolean verify,boolean zip) {
        var scope=rights();
        try (var workbook=new InquiryWorkbook()) {
            boolean sheetsOnly=!verify && "true".equals(http.getParameter("sheetsOnly"));
            workbook.read(http,mapper,sheetsOnly);
            if (sheetsOnly) return Map.of("sheets",workbook.source.sheets());
            if (workbook.source.rows().isEmpty()) {
                check(!verify,"请选择包含询价号码的工作表与列");
                return new InquiryService.Preview("",workbook.source.sheets(),workbook.source.sheet(),
                    workbook.source.column(),List.of(),Map.of(),false);
            }
            var preview=inquiries.preview(workbook.request,workbook.source,scope,verify);
            if (verify) preview.validate(workbook.request,!zip);
            if (response==null) return preview;
            var result=workbook.output();
            try (var out=Files.newOutputStream(result)) {
                if (zip) drawings.write(preview.products(),out);
                else workbook.receipt(preview,out);
            }
            if (!zip) response.setHeader("X-Inquiry-Id",inquiries.record(workbook.request,workbook.source,scope).toString());
            CatalogController.download(response,zip?"drawings.zip":"receipt.xlsx");
            Files.copy(result,response.getOutputStream());
            return null;
        } catch (IOException|XMLStreamException|IllegalArgumentException e) {
            throw new ResponseStatusException(BAD_REQUEST,"询价文件或参数无效，请检查模板和文件完整性",e);
        }
    }
}

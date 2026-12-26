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
import static com.bld.erp.sales.catalog.InquiryService.*;
import static com.bld.erp.sales.catalog.CatalogAccess.*;
import static com.bld.erp.sales.catalogcore.InquiryPricingMath.Mode;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.HttpServletRequest;
import java.io.*;
import java.nio.file.*;
import java.security.*;
import javax.xml.stream.XMLStreamException;
import org.springframework.web.multipart.MultipartHttpServletRequest;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;

/** Request-owned source. Never resolve user file names, fetch linked images or retain uploads. */
final class InquiryWorkbook implements AutoCloseable {
    private final InquiryExcelEngine excel=new InquiryExcelEngine();
    private Path upload;
    private Path result;
    Request request;
    Source source;

    void read(HttpServletRequest http,ObjectMapper mapper,boolean sheetsOnly) throws IOException,XMLStreamException {
        if (http.getContentLengthLong()>256L*1024*1024) throw new ResponseStatusException(PAYLOAD_TOO_LARGE,"文件超过 256 MiB");
        String type=Objects.toString(http.getContentType(),"").split(";")[0].strip();
        if ("application/json".equals(type)) {
            check(!sheetsOnly,"请选择 xlsx 文件");
            request=metadata(http.getInputStream(),mapper);
            String text=required(request.text());
            var rows=new ArrayList<Input>();
            for (String line:text.lines().toList()) {
                if (!line.isBlank()) rows.add(new Input(rows.size()+1,line.strip(),List.of()));
            }
            source=new Source(text,List.of(),"",1,rows);
        } else {
            if (http instanceof MultipartHttpServletRequest multi) {
                var file=multi.getFile("file");
                var json=multi.getFile("request");
                check(file!=null && !file.isEmpty(),"请选择 xlsx 文件");
                try (var in=json!=null?json.getInputStream():new ByteArrayInputStream(
                    required(multi.getParameter("request")).getBytes(java.nio.charset.StandardCharsets.UTF_8))) {
                    request=metadata(in,mapper);
                }
                receive(file.getInputStream(),sheetsOnly);
            } else {
                check("application/octet-stream".equals(type) ||
                    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet".equals(type),"仅支持 xlsx");
                byte[] metadata=Base64.getUrlDecoder().decode(required(http.getHeader("X-Inquiry-Request")));
                request=metadata(new ByteArrayInputStream(metadata),mapper);
                receive(http.getInputStream(),sheetsOnly);
            }
        }
        check((upload!=null || !source.rows().isEmpty()) && source.rows().size()<=20000,"请提供 1 至 20000 行有效数据");
        for (var row:source.rows()) check(row.number().length()<=512,"询价号码过长");
    }

    private Request metadata(InputStream in,ObjectMapper mapper) throws IOException {
        byte[] bytes=in.readNBytes(2_000_001);
        check(bytes.length<=2_000_000,"询价参数过长");
        var value=mapper.readValue(bytes,Request.class);
        check(value!=null,"缺少询价参数");
        return value;
    }

    private void receive(InputStream input,boolean sheetsOnly) throws IOException,XMLStreamException {
        MessageDigest digest;
        try { digest=MessageDigest.getInstance("SHA-256"); }
        catch (NoSuchAlgorithmException e) { throw new IllegalStateException(e); }
        try (input) {
            upload=Files.createTempFile("sales-inquiry-",".xlsx");
            try (var out=Files.newOutputStream(upload)) {
                byte[] buffer=new byte[65536];
                long size=0;
                for (int n;(n=input.read(buffer))!=-1;) {
                    size+=n;
                    if (size>256L*1024*1024) throw new ResponseStatusException(PAYLOAD_TOO_LARGE,"文件超过 256 MiB");
                    digest.update(buffer,0,n);
                    out.write(buffer,0,n);
                }
            }
        }
        var names=excel.sheets(upload);
        check(!names.isEmpty(),"没有工作表");
        if (sheetsOnly) {
            source=new Source("",names,names.getFirst(),1,List.of());
            return;
        }
        String name=Objects.requireNonNullElse(request.sheet(),names.getFirst());
        check(names.contains(name),"工作表不存在");
        var sheet=excel.read(upload,name);
        int column=request.column()!=null?request.column():sheet.rows().stream()
            .filter(row->row.number()==sheet.headerRow()).flatMap(row->row.cells().stream())
            .filter(cell->InquiryExcelEngine.isNumberHeader(cell.text()))
            .mapToInt(InquiryExcelEngine.Cell::column).findFirst().orElse(1);
        check(column>0 && column<=16384,"号码列无效");
        var rows=new ArrayList<Input>();
        for (var row:sheet.rows()) {
            if (row.number()<=sheet.headerRow()) continue;
            String number="";
            var warnings=new ArrayList<String>();
            for (var cell:row.cells()) {
                if (cell.column()==column) number=cell.text().strip();
                if (cell.warning()!=null) warnings.add(cell.column()+":"+cell.warning().name());
            }
            if (!number.isBlank() || !warnings.isEmpty()) rows.add(new Input(row.number(),number,warnings));
        }
        source=new Source(HexFormat.of().formatHex(digest.digest()),names,name,column,rows);
    }

    Path output() throws IOException {
        result=Files.createTempFile("sales-result-",".bin");
        return result;
    }

    void receipt(Preview preview,OutputStream out) throws IOException,XMLStreamException {
        var headers=new ArrayList<>(List.of("BLD NO."));
        switch (request.mode()) {
            case TAX_INCLUDED -> headers.addAll(List.of("含税单价","备注"));
            case TAX_EXCLUDED -> headers.add("未税单价");
            case USD -> headers.add("USD");
            case UNPRICED -> { }
        }
        var data=new LinkedHashMap<Integer,List<String>>();
        for (var line:preview.rows()) {
            if (line.productId()==null) continue;
            var cells=new ArrayList<>(List.of(line.bld()));
            if (request.mode()!=Mode.UNPRICED) cells.add(line.quote().amount().toPlainString());
            if (request.mode()==Mode.TAX_INCLUDED) cells.add(Objects.toString(line.quote().taxIncludedNote(),""));
            data.put(line.input().row(),cells);
        }
        if (upload!=null) {
            excel.append(upload,source.sheet(),new InquiryExcelEngine.ResultColumns(headers,data),out);
            return;
        }
        try (var book=new XSSFWorkbook()) {
            var sheet=book.createSheet("询价");
            var top=sheet.createRow(0);
            top.createCell(0).setCellValue("OE");
            for (int i=0;i<headers.size();i++) top.createCell(i+1).setCellValue(headers.get(i));
            for (var input:source.rows()) {
                var row=sheet.createRow(input.row());
                row.createCell(0).setCellValue(input.number());
                int col=1;
                for (var cell:data.getOrDefault(input.row(),List.of())) row.createCell(col++).setCellValue(cell);
            }
            book.write(out);
        }
    }

    @Override public void close() throws IOException {
        try { if (upload!=null) Files.deleteIfExists(upload); }
        finally { if (result!=null) Files.deleteIfExists(result); }
    }
}

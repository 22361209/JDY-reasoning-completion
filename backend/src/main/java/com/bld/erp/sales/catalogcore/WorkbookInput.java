package com.bld.erp.sales.catalogcore;

import java.io.*;
import java.nio.file.Path;
import java.util.HashSet;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;
import javax.xml.stream.*;
import com.bld.erp.sales.catalogcore.InquiryExcelEngine.Limits;

/** One operation, one budget, including preflight and the writer's second pass. */
final class WorkbookInput implements AutoCloseable {
    private final ZipFile zip;
    private final Limits limits;
    private long remaining;
    private int strings, characters, rows, cells;

    WorkbookInput(Path path, Limits limits) throws IOException {
        this.limits = limits;
        remaining = limits.xmlBytes();
        zip = new ZipFile(path.toFile());
        try {
            checkEntryCount(zip.size());
            var entries = zip.entries();
            var names = new HashSet<String>();
            while (entries.hasMoreElements()) {
                if (!names.add(entries.nextElement().getName())) throw new IOException("工作簿条目重名");
            }
        } catch (IOException e) {
            zip.close();
            throw e;
        }
    }

    void checkEntryCount(int count) throws IOException {
        if (count > limits.entries()) throw new IOException("ZIP 条目数超限");
    }

    void sharedString() throws IOException {
        if (++strings > limits.strings()) throw new IOException("共享字符串条数超限");
    }

    void characters(int length) throws IOException {
        if (length > limits.characters() - characters) throw new IOException("共享字符串总字符数超限");
        characters += length;
    }

    void countElement(XMLStreamReader r) throws IOException {
        if (!r.isStartElement()) return;
        if (r.getLocalName().equals("row") && ++rows > limits.rows()) throw new IOException("解析行数超限");
        if (r.getLocalName().equals("c") && ++cells > limits.cells()) throw new IOException("解析单元格数超限");
    }

    ZipEntry getEntry(String name) { return zip.getEntry(name); }

    InputStream open(ZipEntry part) throws IOException {
        return counted(zip.getInputStream(part));
    }

    InputStream counted(InputStream source) {
        return new CountingInputStream(source);
    }

    // Bound each actual read, even for an unknown or inaccurate uncompressed size.
    private final class CountingInputStream extends FilterInputStream {
        CountingInputStream(InputStream source) { super(source); }

        private void consume(int n) throws IOException {
            remaining -= n;
            if (remaining < 0) throw new IOException("工作簿实际解压字节数超限");
        }

        @Override public int read() throws IOException {
            int value = in.read();
            if (value >= 0) consume(1);
            return value;
        }

        @Override public int read(byte[] b, int off, int len) throws IOException {
            int n = in.read(b,off,(int)Math.min(len,remaining+1));
            if (n > 0) consume(n);
            return n;
        }

        @Override public long skip(long n) { return 0; }
        @Override public boolean markSupported() { return false; }
        @Override public void reset() throws IOException { throw new IOException("不支持重置工作簿输入"); }
    }

    static IOException xmlFailure(XMLStreamException failure) {
        if (failure.getNestedException() instanceof IOException cause) return cause;
        return new IOException("工作簿 XML 读取失败 " + failure.getMessage(),failure);
    }

    @Override public void close() throws IOException { zip.close(); }
}

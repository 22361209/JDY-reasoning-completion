package com.bld.erp.sales.exportdoccore;

import java.io.*;
import java.math.BigDecimal;
import java.util.*;
import org.apache.poi.ss.usermodel.CellType;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import static com.bld.erp.sales.exportdoccore.CiPlWorkbookExporter.*;
import static com.bld.erp.sales.exportdoccore.ContainerFitValidator.*;
import static com.bld.erp.sales.exportdoccore.ContainerFitValidator.Container.*;
import static com.bld.erp.sales.exportdoccore.ExportPaymentGuard.*;
import static com.bld.erp.sales.exportdoccore.PalletPlanningEngine.*;
import static java.math.BigDecimal.valueOf;
import static org.junit.jupiter.api.Assertions.*;

class ExportDocCoreTest {
    final AccountRef own = new AccountRef("Factory","A");
    final AccountRef agent = new AccountRef("Agent","B");
    final Order order = new Order("001","C","USD",own,null);
    final Seller seller = new Seller("Factory","Factory Inc.", new Bank(own,"USD","Demo Bank","00123456789123456789","ABCDUS00"));
    final Buyer buyer = new Buyer("C","NY","Customer Inc.","8 Branch Street");
    final Confirmation yes = new Confirmation(true," 客户书面授权 ");
    final Spec spec = new Spec(10, size(40,30,20), new BigDecimal("0.13245678"),new BigDecimal("0.15"));
    final Deck deck = new Deck(valueOf(110),valueOf(100),valueOf(15),valueOf(12),valueOf(800),12);
    final List<Line> lines = List.of(line("A",123),line("B",25));

    Size size(int l,int w,int h) { return new Size(valueOf(l),valueOf(w),valueOf(h)); }
    Line line(String id,int qty) {
        return new Line(id,order,"M-"+id,"Valve","P-"+id,"Valve "+id,"=1+1",qty,valueOf(2),spec);
    }
    Load load(Size size,int gross,Item... items) {
        return new Load(List.of(new Carton(List.of(items))),new Measurement(size,valueOf(gross)));
    }
    Plan single(Size size,int gross) {
        return measured(List.of(line("A",5)),List.of(load(size,gross,new Item("A",5))),valueOf(50000));
    }

    @Test void noConfirmationCanOverrideMixedSourcesOrBadOwnership() {
        for (Order other : List.of(new Order("2","C","USD",agent,null),new Order("2","C","CNY",own,null),
                new Order("2","D","USD",own,null),new Order("2","C","USD",own,agent),new Order("001","C","USD",own,agent)))
            assertThrows(IllegalArgumentException.class, () -> verify(List.of(order,other),seller,yes));
        assertThrows(IllegalArgumentException.class, () -> new Seller("Agent","Agent",seller.bank()));
        assertTrue(verify(List.of(order),seller,null).changedOrders().isEmpty());
    }

    @Test void depositOrAccountChangeRequiresAuditableConfirmation() {
        for (Order changed : List.of(new Order("2","C","USD",own,agent),
                new Order("3","C","USD",new AccountRef("Factory","X"),null),new Order("4","C","USD",agent,null))) {
            assertThrows(IllegalArgumentException.class, () -> verify(List.of(changed),seller,null));
            assertThrows(IllegalArgumentException.class, () -> verify(List.of(changed),seller,new Confirmation(false,"reason")));
            assertThrows(IllegalArgumentException.class, () -> verify(List.of(changed),seller,new Confirmation(true," ")));
            var result = verify(List.of(changed),seller,yes);
            assertEquals("客户书面授权",result.reason());
            assertEquals(List.of(changed),result.changedOrders());
        }
    }

    @Test void fullAndMixedBoxesHaveContinuousNumbersAndExactTotals() {
        Plan p = dynamic(lines,deck,true);
        assertEquals(2,p.pallets().size());
        assertEquals(12,p.pallets().getFirst().lastBox());
        Pallet last = p.pallets().getLast();
        assertEquals(13,last.firstBox());
        assertEquals(15,last.lastBox());
        assertEquals(List.of(new Item("A",3),new Item("B",5)),last.cartons().getLast().items());
        assertEquals(spec.unitNet().multiply(valueOf(148)),p.net());
        assertEquals(new BigDecimal("46.20"),p.gross());
        assertEquals(0,new BigDecimal("0.99").compareTo(p.cbm()));
        assertEquals(16,dynamic(lines,deck,false).pallets().getLast().lastBox());
        assertEquals(2,dynamic(List.of(line("A",7),line("B",5)),deck,true).pallets().getFirst().lastBox());
        assertThrows(UnsupportedOperationException.class, () -> last.cartons().clear());
    }

    @Test void invalidOrOversizedInputsStopBeforeExpansion() {
        assertThrows(IllegalArgumentException.class, () -> new Spec(0,spec.box(),valueOf(1),valueOf(1)));
        assertThrows(IllegalArgumentException.class, () -> new Spec(1,null,valueOf(1),valueOf(1)));
        assertThrows(IllegalArgumentException.class, () -> dynamic(List.of(line("A",Integer.MAX_VALUE)),deck,true));
        assertThrows(IllegalArgumentException.class, () -> dynamic(Collections.nCopies(501,line("A",1)),deck,true));
        assertThrows(IllegalArgumentException.class, () -> dynamic(lines,new Deck(valueOf(110),valueOf(110),
                valueOf(12),valueOf(12),valueOf(13),10),true));
        assertThrows(IllegalArgumentException.class, () -> new Buyer("A","B","C","x".repeat(513)));
    }

    @Test void measuredBindingRejectsSameTotalWithWrongDistributionAndInvalidLoads() {
        Size s = size(100,100,90);
        var source = List.of(line("A",3),line("B",5));
        for (Load invalid : List.of(load(s,20,new Item("A",4),new Item("B",4)),
                load(s,20,new Item("Q",8)),load(s,20,new Item("A",8),new Item("B",5)),
                load(s,1,new Item("A",3),new Item("B",5)),load(s,21,new Item("A",3),new Item("B",5)),
                load(size(1,1,1),20,new Item("A",3),new Item("B",5))))
            assertThrows(IllegalArgumentException.class, () -> measured(source,List.of(invalid),valueOf(20)));
        Measurement batch = new Measurement(s,valueOf(18));
        var loads = source.stream().map(l -> new Load(List.of(new Carton(List.of(new Item(l.id(),l.quantity())))),batch)).toList();
        assertEquals(valueOf(36),measured(source,loads,valueOf(20)).gross());
    }

    @Test void measuredRejectsBoxOutsidePalletEvenIfVolumeFits() {
        assertThrows(IllegalArgumentException.class, () -> single(size(20,100,100),20));
    }

    @Test void exactThirdsAndDecimalSizeScales() {
        List<Line> thirds = new ArrayList<>();
        for (String id : List.of("A","B","C")) {
            Size box = new Size(new BigDecimal(id.equals("A") ? "40.0" : "40"),valueOf(30),valueOf(20));
            thirds.add(new Line(id,order,id,id,id,id,"",1,valueOf(1),new Spec(3,box,valueOf(1),valueOf(1))));
        }
        Plan p = dynamic(thirds,deck,true);
        thirds.clear();
        assertEquals(3,p.lines().size());
        assertEquals(1,p.pallets().getFirst().lastBox());
    }

    @Test void maximumPalletCountHasWorkingExcelTotals() throws IOException {
        var batch = load(size(100,100,100),20,new Item("A",1));
        var p = measured(List.of(line("A",200)),Collections.nCopies(200,batch),valueOf(20));
        var out = new ByteArrayOutputStream();
        new CiPlWorkbookExporter().write(new Document("LCL",seller,buyer,p,LCL),null,out);
        try (var book = new XSSFWorkbook(new ByteArrayInputStream(out.toByteArray()))) {
            var pl = book.getSheet("PL");
            var total = pl.getRow(pl.getLastRowNum());
            assertEquals(4000,total.getCell(6).getNumericCellValue());
            assertEquals(200,total.getCell(8).getNumericCellValue());
        }
        assertThrows(IllegalArgumentException.class, () -> measured(List.of(line("A",201)),
                Collections.nCopies(201,batch),valueOf(20)));
    }

    @Test void fitThresholdsAndUtilization() {
        assertTrue(check(single(size(115,115,119),20),GP20).warnings().isEmpty());
        var orange = check(single(size(116,100,120),20),HQ40);
        assertFalse(orange.blocked());
        assertEquals(Severity.ORANGE,orange.warnings().getFirst().severity());
        assertTrue(check(single(size(100,100,120),20),GP40).blocked());
        assertTrue(check(single(size(100,236,100),20),GP20).blocked());
        assertTrue(check(single(size(100,100,259),20),HQ40).warnings().stream().anyMatch(w -> w.message().contains("柜门")));
        assertTrue(check(single(size(100,100,229),20),GP20).warnings().stream().anyMatch(w -> w.message().contains("柜门")));
        var over = check(single(size(600,235,240),21501),GP20);
        assertEquals(2,over.warnings().stream().filter(w -> w.pallet()==0).count());
        assertEquals(new BigDecimal("50.00"),check(single(size(100,100,100),13250),GP40).weightPercent().orElseThrow());
        assertEquals(new BigDecimal("3.57"),check(single(size(100,100,100),50),GP20).volumePercent().orElseThrow());
        assertTrue(check(single(size(100,100,100),20),LCL).weightPercent().isEmpty());
    }

    @ParameterizedTest @ValueSource(strings={"=SUM(A1)","  +1","\t-2","\n@abc","\ufeff=HYPERLINK()"})
    void escapesUntrustedText(String input) { assertEquals("'" + input,safe(input)); }

    @Test void exportCannotBypassGuards() {
        var out = new ByteArrayOutputStream();
        var other = new Seller("Agent","Agent",new Bank(agent,"USD","X","001","SWIFT"));
        for (Document doc : List.of(new Document("1",seller,buyer,single(size(110,240,90),20),GP20),
                new Document("2",other,buyer,dynamic(lines,deck,true),GP40),
                new Document("3",seller,new Buyer("X","Y","Z","Z"),dynamic(lines,deck,true),GP40)))
            assertThrows(IllegalArgumentException.class, () -> new CiPlWorkbookExporter().write(doc,null,out));
        assertEquals(0,out.size());
    }

    @Test void realWorkbookRoundTrip() throws IOException {
        var out = new ByteArrayOutputStream();
        var plan = dynamic(lines,deck,true);
        new CiPlWorkbookExporter().write(new Document("CI-01",seller,buyer,plan,GP20),null,out);
        try (var book = new XSSFWorkbook(new ByteArrayInputStream(out.toByteArray()))) {
            assertEquals(2,book.getNumberOfSheets());
            assertEquals("CI",book.getSheetName(0));
            assertEquals("PL",book.getSheetName(1));
            for (var sheet : book) {
                assertEquals(seller.title(),sheet.getRow(1).getCell(1).getStringCellValue());
                assertEquals(seller.bank().bankName(),sheet.getRow(2).getCell(1).getStringCellValue());
                assertEquals(seller.bank().number(),sheet.getRow(3).getCell(1).getStringCellValue());
                assertEquals(seller.bank().swift(),sheet.getRow(4).getCell(1).getStringCellValue());
                assertEquals(buyer.address(),sheet.getRow(6).getCell(1).getStringCellValue());
                var quantity = sheet.getRow(sheet.getLastRowNum()).getCell(4);
                assertTrue(quantity.getCellFormula().startsWith("SUM("));
                assertEquals(148,quantity.getNumericCellValue());
            }
            var ci = book.getSheet("CI");
            assertEquals(296,ci.getRow(ci.getLastRowNum()).getCell(6).getNumericCellValue());
            var pl = book.getSheet("PL");
            assertEquals("1-12",pl.getRow(9).getCell(1).getStringCellValue());
            assertEquals("P-A",pl.getRow(9).getCell(3).getStringCellValue());
            assertEquals("Mixed Carton",pl.getRow(12).getCell(11).getStringCellValue());
            assertEquals(CellType.STRING,pl.getRow(9).getCell(9).getCellType());
            assertEquals("'=1+1",pl.getRow(9).getCell(9).getStringCellValue());
            var total = pl.getRow(pl.getLastRowNum());
            assertEquals(15,total.getCell(8).getNumericCellValue());
            assertEquals(plan.net().doubleValue(),total.getCell(5).getNumericCellValue(),1e-9);
            assertEquals(plan.gross().doubleValue(),total.getCell(6).getNumericCellValue(),1e-9);
            assertEquals(plan.cbm().doubleValue(),total.getCell(7).getNumericCellValue(),1e-9);
        }
    }
}

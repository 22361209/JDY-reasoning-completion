package com.bld.erp.masterdata.api;

import com.bld.erp.shared.application.SearchTerms;
import org.springframework.util.MultiValueMap;
import com.bld.erp.shared.application.DocumentFxCalculator.Currency;

import com.bld.erp.masterdata.application.CustomerMaterialPriceService;
import com.bld.erp.system.security.RequirePermission;
import java.util.*;
import com.bld.erp.masterdata.application.PartnerAdjustment;
import com.bld.erp.masterdata.application.PartnerPriceWriter;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/master-data/customer-material-prices")
public class CustomerMaterialPriceController {
    private static final String READ="master.customerMaterialPrice.read";
    private static final String MANAGE="master.customerMaterialPrice.manage";
    private final CustomerMaterialPriceService service;

    public CustomerMaterialPriceController(CustomerMaterialPriceService service) { this.service=service; }

    @ExceptionHandler({org.springframework.http.converter.HttpMessageNotReadableException.class,
        org.springframework.web.method.annotation.MethodArgumentTypeMismatchException.class})
    @ResponseStatus(org.springframework.http.HttpStatus.BAD_REQUEST)
    public Map<String,String> invalidInput() { return Map.of("message","字段或参数格式无效"); }

    @ModelAttribute
    void rejectClientContext(jakarta.servlet.http.HttpServletRequest request) {
        for(String field:List.of("partnerType","side","accountSetId","operator","operatorId","operatorName","tenantId"))
            if(request.getParameterMap().containsKey(field))
                throw new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.BAD_REQUEST,"不允许指定身份或账套");
    }

    @GetMapping("/options")
    @RequirePermission(value={READ,MANAGE},anyOf=true)
    public List<Map<String,Object>> options(@RequestParam boolean products,@RequestParam(defaultValue="") String q, @RequestParam MultiValueMap<String,String> params) {
        return service.options(products,SearchTerms.whole(params.get("terms"), q));
    }

    @GetMapping("/mappings")
    @RequirePermission(value={READ,MANAGE},anyOf=true)
    public List<Map<String,Object>> mappings(@RequestParam(required=false) UUID partnerId,
        @RequestParam(required=false) UUID productId,@RequestParam(required=false) Boolean enabled,
        @RequestParam(defaultValue="") String q, @RequestParam MultiValueMap<String,String> params, @RequestParam(defaultValue="1") int page) {
        return service.mappings(partnerId,productId,enabled,SearchTerms.whole(params.get("terms"), q),page);
    }

    @GetMapping("/resolve")
    @RequirePermission(value={READ,MANAGE},anyOf=true)
    public Object resolve(@RequestParam UUID partnerId,
        @RequestParam UUID productId,
        @RequestParam Currency currencyCode) {
        return service.resolve(partnerId,productId,currencyCode);
    }

    @GetMapping("/suggestions")
    @RequirePermission(value={READ,MANAGE},anyOf=true)
    public List<Map<String,Object>> suggestions(@RequestParam UUID partnerId, @RequestParam(defaultValue="") String q,
            @RequestParam Currency currencyCode) {
        return service.suggestions(partnerId,q,currencyCode);
    }

    @GetMapping("/reverse")
    @RequirePermission(value={READ,MANAGE},anyOf=true)
    public Object reverse(@RequestParam UUID partnerId,
        @RequestParam String partnerCode,
        @RequestParam Currency currencyCode) {
        return service.reverse(partnerId,partnerCode,currencyCode);
    }

    @GetMapping("/compare")
    @RequirePermission(value={READ,MANAGE},anyOf=true)
    public Object compare(@RequestParam UUID productId,
        @RequestParam Currency currencyCode,
        @RequestParam(defaultValue="EXCLUDED") String taxBasis,
        @RequestParam(defaultValue="ASC") String sortDir,
        @RequestParam(defaultValue="1") int page,
        @RequestParam(defaultValue="50") int size) {
        return service.compare(productId,currencyCode,taxBasis,sortDir,page,size);
    }

    @GetMapping("/audit")
    @RequirePermission(value={READ,MANAGE},anyOf=true)
    public Object audit(@RequestParam(required=false) UUID mappingId,
        @RequestParam(required=false) String currencyCode,
        @RequestParam(required=false) UUID cursor,
        @RequestParam(required=false) UUID batchId,
        @RequestParam(required=false) String source,
        @RequestParam(required=false) java.time.LocalDate fromDate,
        @RequestParam(required=false) java.time.LocalDate toDate) {
        return service.audit(mappingId,currencyCode,cursor,batchId,source,fromDate,toDate);
    }

    @PostMapping("/adjustments/preview")
    @RequirePermission(MANAGE)
    public Object preview(@RequestBody PartnerAdjustment.Preview input) { return service.preview(input); }

    @PostMapping("/adjustments/confirm")
    @RequirePermission(MANAGE)
    public Object confirm(@RequestBody PartnerAdjustment.Confirm input) { return service.confirm(input); }

    @PostMapping("/mappings")
    @RequirePermission(MANAGE)
    public UUID create(@RequestBody CustomerMaterialPriceService.Create body) { return service.create(body); }

    @PatchMapping("/mappings/{id}")
    @RequirePermission(MANAGE)
    public UUID patch(@PathVariable UUID id,@RequestBody CustomerMaterialPriceService.Patch body) { return service.patch(id,body); }

    @PutMapping("/mappings/{id}/prices/{currency}")
    @RequirePermission(MANAGE)
    public UUID price(@PathVariable UUID id,@PathVariable Currency currency,
                      @RequestBody PartnerPriceWriter.Price body) { return service.put(id,currency,body); }
}

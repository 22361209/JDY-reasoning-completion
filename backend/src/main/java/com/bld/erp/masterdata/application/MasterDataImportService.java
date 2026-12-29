package com.bld.erp.masterdata.application;

import java.io.InputStream;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.PriorityQueue;
import java.util.Set;
import java.util.UUID;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.bld.erp.masterdata.application.MasterDataCreateService.CreateOptions;
import com.bld.erp.masterdata.application.MasterDataImportDefinitionRegistry.ImportDefinition;
import com.bld.erp.masterdata.application.MasterDataImportWorkbookService.ParsedRow;
import com.bld.erp.masterdata.application.MasterDataImportWorkbookService.ReceiptError;
import com.bld.erp.masterdata.application.MasterDataImportWorkbookService.RowError;
import com.bld.erp.production.application.BomImportService;
import com.bld.erp.shared.application.OperationLogCommand;
import com.bld.erp.shared.application.OperationLogService;
import com.bld.erp.system.security.CurrentSessionService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import com.bld.erp.system.tenant.TenantContext;
import com.bld.erp.system.tenant.TenantDataSourceRegistry;
import com.bld.erp.system.tenant.TenantJdbc;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;

@Service
public final class MasterDataImportService {
    private static final Logger LOGGER = LoggerFactory.getLogger(MasterDataImportService.class);
    private static final int DEFAULT_ROW_PAGE_SIZE = 100;
    private static final int MAX_ROW_PAGE_SIZE = 500;
    private static final int DEFAULT_JOB_PAGE_SIZE = 20;
    private static final int MAX_JOB_PAGE_SIZE = 100;
    private static final TypeReference<List<StoredRow>> STORED_ROWS_TYPE = new TypeReference<>() {
    };

    private final FitmentImportService fitment;
    private final PartnerPriceImportService prices;
    private final TransactionTemplate recovery;

    private String permission(ImportDefinition d) {
        if ("product".equals(d.type())) return "master.product.write";
        return d.partner()?"master."+d.type()+".manage":d.fitment()?FIT:MASTER;
    }
    private final com.bld.erp.system.security.CurrentPermissionService permissions;
    private static final String MASTER="master.data.manage", FIT="master.fitment.manage";

    private final BomImportService bomImport;
    private final TenantJdbc jdbcTemplate;
    private final MasterDataImportDefinitionRegistry definitions;
    private final MasterDataImportWorkbookService workbookService;
    private final MasterDataCreateService createService;
    private final CurrentSessionService currentSessionService;
    private final OperationLogService operationLogService;
    private final ObjectMapper objectMapper;
    private final TransactionTemplate transactions;

    public MasterDataImportService(
        TenantJdbc jdbcTemplate,
        BomImportService bomImport,
        FitmentImportService fitment, PartnerPriceImportService prices,
        com.bld.erp.system.security.CurrentPermissionService permissions,
        MasterDataImportDefinitionRegistry definitions,
        MasterDataImportWorkbookService workbookService,
        MasterDataCreateService createService,
        CurrentSessionService currentSessionService,
        OperationLogService operationLogService,
        ObjectMapper objectMapper,
        @org.springframework.beans.factory.annotation.Qualifier("tenantTransactionManager") PlatformTransactionManager transactionManager
    ) {
        this.fitment=fitment;
        this.prices=prices;
        recovery=new TransactionTemplate(transactionManager);
        recovery.setPropagationBehavior(org.springframework.transaction.TransactionDefinition.PROPAGATION_REQUIRES_NEW);
        this.permissions=permissions;
        this.bomImport = bomImport;
        this.jdbcTemplate = jdbcTemplate;
        this.definitions = definitions;
        this.workbookService = workbookService;
        this.createService = createService;
        this.currentSessionService = currentSessionService;
        this.operationLogService = operationLogService;
        this.objectMapper = objectMapper;
        this.transactions = new TransactionTemplate(transactionManager);
    }

    @org.springframework.beans.factory.annotation.Autowired
    private TenantDataSourceRegistry registry;

    @Scheduled(
        fixedDelayString = "${bld.master-data.import.cleanup-fixed-delay-ms:60000}",
        initialDelayString = "${bld.master-data.import.cleanup-initial-delay-ms:60000}"
    )
    public void expireOverdueImportBatches() {
        try {
            TenantContext.setPlatform();
            var accountSets = registry.readyAccounts();
            for (var accountSet : accountSets) {
                try {
                    TenantContext.setTenant(accountSet);
                    transactions.executeWithoutResult(ignored -> expireOverdueInCurrentTenant());
                } catch (RuntimeException exception) {
                    LOGGER.warn(
                        "A143 import expiry sweep failed: accountSetCode={}, errorType={}",
                        accountSet.get("code"),
                        exception.getClass().getSimpleName()
                    );
                } finally {
                    TenantContext.clear();
                }
            }
        } finally {
            TenantContext.clear();
        }
    }

    public List<TemplateView> templates() {
        var allowed=definitions.all().stream().filter(d->permissions.hasPermission(permission(d))).toList();
        if (allowed.isEmpty()) permissions.requirePermission(MASTER);
        return allowed.stream().map(definition -> new TemplateView(
            definition.type(),
            definition.title(),
            MasterDataImportDefinitionRegistry.TEMPLATE_VERSION,
            definition.fileName(),
            definition.partner() ? "按对照与币种更新" : definition.fitment() ? "按物料预检，确认后生效" : definition.bomImport() ? "每张母件整表建草稿，审核后生效" : "仅新增，确认后保存为草稿；任一错误整批不写入",
            MasterDataImportDefinitionRegistry.MAX_DATA_ROWS,
            MasterDataImportDefinitionRegistry.MAX_FILE_BYTES,
            "/api/master-data/import/templates/" + definition.type()
        )).toList();
    }

    public ImportDefinition template(String type) {
        var definition=definitions.require(type);
        permissions.requirePermission(permission(definition));
        return definition;
    }

    public JobView preview(
        String type,
        String originalFilename,
        long declaredSize,
        InputStream source,
        int rowPage,
        int rowPageSize
    ) {
        return preview(type,originalFilename,declaredSize,source,rowPage,rowPageSize,"MERGE");
    }

    public JobView preview(String type,String originalFilename,long declaredSize,InputStream source,
                           int rowPage,int rowPageSize,String mode) {
        var scope = currentScope();
        var definition = template(type);
        var parsed = workbookService.parse(definition, originalFilename, declaredSize, source);
        if (parsed.rows().isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Excel 未包含非空数据行");
        }
        var input=parsed.rows().stream().map(StoredRow::from).toList();
        var result=definition.fitment()?fitment.plan(type,mode,input,false,jdbcTemplate.queryForObject("""
            SELECT EXISTS(SELECT FROM md_import_batch WHERE account_set_id=? AND file_sha256=? AND status='COMMITTED')
            """,Boolean.class,scope.accountSetId(),parsed.sha256())):null;
        var partner=definition.partner()?prices.plan(type,input,false):null;
        var validated=partner!=null?partner.rows():result==null?validateRows(definition,input,false):result.rows();
        var validRows = (int) validated.stream().filter(StoredRow::valid).count();
        var errorRows = validated.size() - validRows;
        var status = errorRows == 0 && batchError(validated) == null ? JobStatus.VALIDATED : JobStatus.INVALID;
        var serializedRows = writeRows(validated);
        var jobId = Objects.requireNonNull(transactions.execute(ignored -> {
            var id = jdbcTemplate.queryForObject("""
                INSERT INTO md_import_batch (
                    account_set_id, account_set_code, created_by, created_by_username,
                    import_type, template_version, original_file_name, file_sha256, file_size_bytes,
                    status, total_rows, valid_rows, error_rows, committed_rows,
                    rows_payload, fitment_mode, fitment_plan, partner_price_plan, expires_at
                )
                VALUES (
                    ?::uuid, ?, ?::uuid, ?,
                    ?, ?, ?, ?, ?,
                    ?, ?, ?, ?, 0,
                    ?::jsonb, ?, ?::jsonb, ?::jsonb, now() + interval '30 minutes'
                )
                RETURNING id::text
                """,
                String.class,
                scope.accountSetId().toString(),
                scope.accountSetCode(),
                scope.userId().toString(),
                scope.username(),
                definition.type(),
                parsed.templateVersion(),
                safeOriginalFilename(originalFilename),
                parsed.sha256(),
                parsed.fileSizeBytes(),
                status.name(),
                validated.size(),
                validRows,
                errorRows,
                serializedRows,result==null?null:mode,result==null?null:writeRows(result.plan()),partner==null?null:writeRows(partner)
            );
            var batchId = UUID.fromString(id);
            if (definition.bomImport()) {
                var duplicate = jdbcTemplate.queryForObject("""
                    SELECT EXISTS(SELECT 1 FROM md_import_batch
                    WHERE account_set_id=? AND file_sha256=? AND status='COMMITTED')
                    """,Boolean.class,scope.accountSetId(),parsed.sha256());
                saveBomSummary(batchId,definition,validated,duplicate);
            }
            operationLogService.logCurrent(OperationLogCommand.success(
                "MASTER_DATA",
                "PREVIEW_MASTER_DATA_IMPORT",
                "MASTER_DATA_IMPORT",
                batchId,
                definition.type(),
                OperationLogCommand.ActorMode.CURRENT_USER,
                null,
                Map.of(),
                OperationLogCommand.state(
                    OperationLogCommand.StateField.STATUS, status.name(),
                    OperationLogCommand.StateField.SOURCE_COUNT, validated.size(),
                    OperationLogCommand.StateField.VERSION, 0
                ),
                summaryReason(definition.type(), validated.size(), errorRows, parsed.sha256()) + auditParents(definition,validated)
                    + (result==null?"":auditFitment(result.plan()))
            ));
            return batchId;
        }));
        return get(jobId.toString(), rowPage, rowPageSize);
    }

    public JobPage list(int page,int size) { return list(page,size,null); }

    public JobPage list(int requestedPage, int requestedPageSize,String type) {
        if (type==null) permissions.requirePermission(MASTER);
        else template(type);
        String filter=type==null?" AND fitment_mode IS NULL AND partner_price_plan IS NULL AND import_type <> 'product'":" AND import_type = ?";
        var args=new ArrayList<Object>();
        var page = positivePage(requestedPage);
        var pageSize = boundedPageSize(requestedPageSize, DEFAULT_JOB_PAGE_SIZE, MAX_JOB_PAGE_SIZE);
        var scope = currentScope();
        args.addAll(List.of(scope.accountSetId(),scope.accountSetCode(),scope.userId()));
        if (type!=null) args.add(type);
        expireOwned(scope,null,type);
        var total = jdbcTemplate.queryForObject("""
            SELECT COUNT(*)
            FROM md_import_batch
            WHERE account_set_id = ?::uuid
              AND account_set_code = ?
              AND created_by = ?::uuid
            """+filter, Long.class,args.toArray());
        args.add(pageSize);
        args.add(pageOffset(page,pageSize));
        var jobs = jdbcTemplate.queryForList("""
            SELECT id::text AS id,
                   import_type AS type,
                   template_version AS "templateVersion",
                   original_file_name AS "fileName",
                   file_sha256 AS "fileSha256",
                   file_size_bytes AS "fileSizeBytes",
                   status,
                   total_rows AS "totalRows",
                   valid_rows AS "validRows",
                   error_rows AS "errorRows",
                   committed_rows AS "committedRows",
                   partner_price_plan::text AS "partnerPlan",
                   created_at AS "createdAt",
                   expires_at AS "expiresAt",
                   committed_at AS "committedAt",
                   version, bom_summary AS "bomSummary"
            FROM md_import_batch
            WHERE account_set_id = ?::uuid
              AND account_set_code = ?
              AND created_by = ?::uuid
            """+filter+" ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?",args.toArray()
        ).stream().map(row -> view(row, List.of(), 1, 0, 0)).toList();
        return new JobPage(page, pageSize, total == null ? 0 : total, jobs);
    }

    public JobView get(String jobId, int requestedRowPage, int requestedRowPageSize) {
        var id = visibleJobId(jobId);
        var page = positivePage(requestedRowPage);
        var pageSize = boundedPageSize(requestedRowPageSize, DEFAULT_ROW_PAGE_SIZE, MAX_ROW_PAGE_SIZE);
        var scope = currentScope();
        var row = activeJob(scope,id);
        var storedRows = readRows(String.valueOf(row.get("rowsPayload")));
        return pageView(row, storedRows, page, pageSize);
    }

    public Receipt errorReceipt(String jobId) {
        var id = visibleJobId(jobId);
        var scope = currentScope();
        var row = activeJob(scope,id);
        var status = JobStatus.valueOf(String.valueOf(row.get("status")));
        if (status == JobStatus.EXPIRED) {
            throw new ResponseStatusException(HttpStatus.GONE, "预检任务已过期，请重新上传并预检");
        }
        var storedRows = readRows(String.valueOf(row.get("rowsPayload")));
        var definition = definitions.require(String.valueOf(row.get("type")));
        if (definition.partner()) return new Receipt(definition.title()+"回执.csv",
            prices.receipt(definition.title().split("物料")[0],partnerPlan(row),status));
        if (definition.fitment()) return new Receipt(definition.title()+"预检回执.xlsx",
            workbookService.fitmentReceipt(definition,storedRows,readPlan(row).summary()));
        if (definition.bomImport()) {
            var parsed = storedRows.stream().map(r -> new ParsedRow(r.rowNo,r.payload,r.errors)).toList();
            return new Receipt("bom-" + id + ".xlsx",workbookService.bomReceipt(definition,parsed));
        }
        var errors = storedRows.stream().flatMap(stored -> stored.errors().stream().map(error -> new ReceiptError(
            error.rowNo(),
            stored.payload().get("code"),
            error.field(),
            error.code(),
            error.message(),
            error.value()
        ))).toList();
        var bytes = workbookService.createErrorReceipt(String.valueOf(row.get("type")), errors);
        return new Receipt("master-data-import-" + id + "-errors.xlsx", bytes);
    }

    public JobView confirm(String jobId,int page,int size) {
        return confirm(jobId,page,size,null,false,false,false);
    }

    public JobView confirm(String jobId,int requestedRowPage,int requestedRowPageSize,String mode,
                           boolean replaced,boolean collisions,boolean high) {
        var id = visibleJobId(jobId);
        var page = positivePage(requestedRowPage);
        var pageSize = boundedPageSize(requestedRowPageSize, DEFAULT_ROW_PAGE_SIZE, MAX_ROW_PAGE_SIZE);
        final ConfirmOutcome outcome;
        try {
            outcome = Objects.requireNonNull(transactions.execute(ignored -> confirmInTransaction(id, page, pageSize,mode,replaced,collisions,high)));
        } catch (org.springframework.dao.PessimisticLockingFailureException busy) {
            throw busy; // Leave the validated batch retryable after lock timeout.
        } catch (DataIntegrityViolationException | ResponseStatusException exception) {
            if (exception instanceof ResponseStatusException e && e.getStatusCode().value()!=409) throw e;
            var raced = markAfterRollback(id, true, exception);
            if (raced.status() == JobStatus.COMMITTED || raced.status()==JobStatus.CONFIRMED) {
                return raced.job();
            }
            if (raced.status() == JobStatus.EXPIRED) {
                throw new ResponseStatusException(HttpStatus.GONE, "预检任务已过期，请重新上传并预检");
            }
            throw new ResponseStatusException(HttpStatus.CONFLICT, "确认时资料已变化，整批未写入");
        } catch (RuntimeException exception) {
            var failed = markAfterRollback(id, false, exception);
            if (failed.status() == JobStatus.COMMITTED || failed.status()==JobStatus.CONFIRMED) {
                return failed.job();
            }
            if (failed.status() == JobStatus.EXPIRED) {
                throw new ResponseStatusException(HttpStatus.GONE, "预检任务已过期，请重新上传并预检");
            }
            throw new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR, "导入确认失败，整批已回滚");
        }
        return switch (outcome.status()) {
            case COMMITTED, CONFIRMED -> outcome.job();
            case EXPIRED -> throw new ResponseStatusException(HttpStatus.GONE, "预检任务已过期，请重新上传并预检");
            case STALE -> throw new ResponseStatusException(HttpStatus.CONFLICT, "确认时资料已变化，整批未写入");
            default -> throw new ResponseStatusException(HttpStatus.CONFLICT, "当前任务状态不允许确认");
        };
    }

    private ConfirmOutcome confirmInTransaction(UUID id, int page, int pageSize,String mode,boolean replaced,boolean collisions,boolean high) {
        var scope = currentScope();
        lockImportBatch(scope,id);
        var row = ownedJob(scope, id, true);
        FitmentNormalizer.require(mode == null || mode.equals(row.get("fitmentMode")), "导入方式与预检不一致");
        var status = JobStatus.valueOf(String.valueOf(row.get("status")));
        if (status == JobStatus.COMMITTED || status == JobStatus.CONFIRMED) {
            return new ConfirmOutcome(status, view(row, List.of(), page, pageSize, 0));
        }
        if (status == JobStatus.EXPIRED) {
            return new ConfirmOutcome(status, view(row, List.of(), page, pageSize, 0));
        }
        if (!offsetDateTime(row.get("expiresAt")).isAfter(OffsetDateTime.now())) {
            expireLocked(id);
            var expired = ownedJob(scope, id, false);
            return new ConfirmOutcome(JobStatus.EXPIRED, view(expired, List.of(), page, pageSize, 0));
        }
        if (status==JobStatus.INVALID && row.get("partnerPlan")!=null)
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"存在错误行，请重新预检");
        if (status != JobStatus.VALIDATED) {
            return new ConfirmOutcome(status, view(row, List.of(), page, pageSize, 0));
        }
        var definition = definitions.require(String.valueOf(row.get("type")));
        var storedRows = readRows(String.valueOf(row.get("rowsPayload")));
        if (definition.partner()) {
            var expected=partnerPlan(row);
            FitmentNormalizer.require(expected.summary().effective(),"无有效价格或资料变更，无需确认导入");
            FitmentNormalizer.require(high || !expected.summary().requiresHighImpactConfirm(),"请确认大幅调价或零价");
            var actual=prices.plan(definition.type(),storedRows,true);
            FitmentNormalizer.check(expected.equals(actual),"价格资料已变化，请重新预检");
            prices.apply(definition.type(),actual,id,scope.userId(),scope.username());
        }
        if (definition.fitment()) {
            var plan=readPlan(row);
            var summary=plan.summary();
            FitmentNormalizer.require(!summary.mode().equals("REPLACE") || replaced,"请明确确认按物料替换");
            FitmentNormalizer.require(summary.collisions().isEmpty() || collisions,"请确认跨物料撞码");
            FitmentNormalizer.check(summary.mode().equals(row.get("fitmentMode")),"导入方式已变化");
            var actual=fitment.plan(definition.type(),summary.mode(),storedRows,true,summary.duplicate());
            FitmentNormalizer.check(actual.rows().stream().allMatch(StoredRow::valid) && plan.equals(actual.plan()),"预检已失效");
            fitment.apply(actual.plan(),scope.userId());
        }
        var validated = definition.partner() || definition.fitment()?storedRows:definition.bomImport()
            ? processBom(definition, storedRows, true)
            : validateRows(definition, storedRows, true);
        var errorRows = (int) validated.stream().filter(stored -> !stored.valid()).count();
        if (errorRows > 0 || batchError(validated) != null) {
            var validRows = validated.size() - errorRows;
            jdbcTemplate.update("""
                UPDATE md_import_batch
                SET status = 'STALE',
                    valid_rows = ?,
                    error_rows = ?,
                    committed_rows = 0,
                    rows_payload = ?::jsonb,
                    failure_reason = NULL,
                    updated_at = now(),
                    version = version + 1
                WHERE id = ?::uuid
                """, validRows, errorRows, writeRows(validated), id.toString());
            if (definition.bomImport()) saveBomSummary(id,definition,validated,duplicateWarning(row));
            var stale = ownedJob(scope, id, false);
            return new ConfirmOutcome(JobStatus.STALE, pageView(stale, validated, page, pageSize));
        }
        if (!definition.partner() && !definition.fitment() && !definition.bomImport()) for (var stored : stableCreateOrder(definition, validated)) {
            createService.create(definition.type(), stored.payload(), CreateOptions.importStrict(definition.defaults()));
        }
        jdbcTemplate.update("""
            UPDATE md_import_batch
            SET status = CASE WHEN partner_price_plan IS NULL THEN 'COMMITTED' ELSE 'CONFIRMED' END,
                valid_rows = total_rows,
                error_rows = 0,
                committed_rows = total_rows,
                rows_payload = '[]'::jsonb,
                failure_reason = NULL,
                committed_at = now(),
                payload_cleared_at = now(),
                updated_at = now(),
                version = version + 1
            WHERE id = ?::uuid
            """, id.toString());
        operationLogService.logCurrent(OperationLogCommand.success(
            "MASTER_DATA",
            "CONFIRM_MASTER_DATA_IMPORT",
            "MASTER_DATA_IMPORT",
            id,
            definition.type(),
            OperationLogCommand.ActorMode.CURRENT_USER,
            null,
            OperationLogCommand.state(
                OperationLogCommand.StateField.STATUS, JobStatus.VALIDATED.name(),
                OperationLogCommand.StateField.SOURCE_COUNT, validated.size()
            ),
            OperationLogCommand.state(
                OperationLogCommand.StateField.STATUS, definition.partner()?"CONFIRMED":"COMMITTED",
                OperationLogCommand.StateField.SOURCE_COUNT, validated.size()
            ),
            summaryReason(
                definition.type(),
                validated.size(),
                0,
                String.valueOf(row.get("fileSha256"))
            ) + auditParents(definition,validated)
                + (definition.fitment()?auditFitment(readPlan(row)):"")
        ));
        var committed = ownedJob(scope, id, false);
        return new ConfirmOutcome(definition.partner()?JobStatus.CONFIRMED:JobStatus.COMMITTED, view(committed, List.of(), page, pageSize, 0));
    }

    private void lockImportBatch(Scope scope,UUID id) {
        // Read the immutable job type before taking the job or any target row lock.
        var definition=definitions.require(ownedJob(scope,id,false).get("type").toString());
        if (definition.partner()) PartnerWriteLock.acquire(jdbcTemplate);
        else if (FitmentWriteLock.requiredFor(definition.type())) FitmentWriteLock.acquire(jdbcTemplate);
        else jdbcTemplate.execute("SET LOCAL lock_timeout = '5s'");
    }

    private PartnerPriceImportService.Plan partnerPlan(Map<String,Object> row) {
        try {
            return objectMapper.readValue((String)row.get("partnerPlan"),PartnerPriceImportService.Plan.class);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("价格预检计划无法读取",e);
        }
    }

    private ConfirmOutcome markAfterRollback(UUID id, boolean stale, RuntimeException exception) {
        return Objects.requireNonNull(recovery.execute(ignored -> {
            var scope = currentScope();
            lockImportBatch(scope,id);
            var row = ownedJob(scope, id, true);
            var status = JobStatus.valueOf(String.valueOf(row.get("status")));
            if (status == JobStatus.COMMITTED || status == JobStatus.CONFIRMED) {
                return new ConfirmOutcome(status, view(row, List.of(), 1, DEFAULT_ROW_PAGE_SIZE, 0));
            }
            if (status != JobStatus.VALIDATED) {
                return new ConfirmOutcome(status, view(row, List.of(), 1, DEFAULT_ROW_PAGE_SIZE, 0));
            }
            if (stale && row.get("partnerPlan")!=null) {
                // Drift invalidates the plan as a whole. Keep the original row diagnostics intact.
                jdbcTemplate.update("""
                    UPDATE md_import_batch SET status='STALE',updated_at=now(),version=version+1
                    WHERE id=?
                    """,id);
                return new ConfirmOutcome(JobStatus.STALE,
                    view(ownedJob(scope,id,false),List.of(),1,DEFAULT_ROW_PAGE_SIZE,0));
            }
            if (stale) {
                var storedRows = readRows(String.valueOf(row.get("rowsPayload")));
                var def=definitions.require(String.valueOf(row.get("type")));
                var validated = def.fitment()?storedRows:validateRows(def, storedRows, true);
                if (batchError(validated) == null && validated.stream().allMatch(StoredRow::valid) && !validated.isEmpty()) {
                    var first = validated.getFirst();
                    validated = replaceFirst(validated, first.withError(new RowError(
                        first.rowNo(), "code", "CONFIRM_CONFLICT", "确认时资料已变化，请重新预检", first.payload().get("code")
                    )));
                }
                var errorRows = (int) validated.stream().filter(value -> !value.valid()).count();
                jdbcTemplate.update("""
                    UPDATE md_import_batch
                    SET status = 'STALE',
                        valid_rows = ?,
                        error_rows = ?,
                        rows_payload = ?::jsonb,
                        failure_reason = NULL,
                        updated_at = now(),
                        version = version + 1
                    WHERE id = ?::uuid
                    """, validated.size() - errorRows, errorRows, writeRows(validated), id.toString());
                var definition = definitions.require(String.valueOf(row.get("type")));
                if (definition.bomImport()) saveBomSummary(id,definition,validated,duplicateWarning(row));
                var updated = ownedJob(scope, id, false);
                return new ConfirmOutcome(JobStatus.STALE, pageView(updated, validated, 1, DEFAULT_ROW_PAGE_SIZE));
            }
            jdbcTemplate.update("""
                UPDATE md_import_batch
                SET status = 'FAILED',
                    committed_rows = 0,
                    failure_reason = ?,
                    updated_at = now(),
                    version = version + 1
                WHERE id = ?::uuid
                """, "确认事务失败: " + exception.getClass().getSimpleName(), id.toString());
            var updated = ownedJob(scope, id, false);
            return new ConfirmOutcome(JobStatus.FAILED, view(updated, List.of(), 1, DEFAULT_ROW_PAGE_SIZE, 0));
        }));
    }

    private List<StoredRow> processBom(ImportDefinition definition, List<StoredRow> rows, boolean commit) {
        var parsed = rows.stream().map(r -> new ParsedRow(r.rowNo, r.payload, r.errors)).toList();
        return bomImport.process(parsed, definition.type().equals("bomUpgrade"), commit)
            .stream().map(StoredRow::from).toList();
    }

    private List<StoredRow> validateRows(
        ImportDefinition definition,
        List<StoredRow> inputRows,
        boolean confirming
    ) {
        // This path also runs after a rollback. It must never issue numbers or create drafts.
        if (definition.bomImport()) return processBom(definition, inputRows, false);
        var rows = inputRows.stream().sorted(Comparator.comparingInt(StoredRow::rowNo)).map(MutableRow::new).toList();
        if ("productName".equals(definition.type())) {
            rows.forEach(row -> {
                row.payload.put("code", normalized(row.payload.get("name")));
                // Workbooks use stable, visible category codes. Do not expose internal IDs in the template.
                if (row.payload.containsKey("categoryIds"))
                    row.payload.put("categoryCodes",row.payload.remove("categoryIds"));
            });
            addFileDuplicateErrors(rows, "name", "DUPLICATE_FILE_NAME", "工作簿内物料名称重复");
        } else {
            addFileDuplicateErrors(rows, "code", "DUPLICATE_FILE_CODE", "工作簿内编码重复");
        }
        if ("productCategory".equals(definition.type())) {
            addFileDuplicateErrors(rows, "name", "DUPLICATE_FILE_NAME", "工作簿内分类名称重复");
            validateCategoryParents(rows, confirming);
            validateExistingCategoryNames(rows);
        }
        if ("financialAccount".equals(definition.type())) {
            validateFinancialAccountFields(rows);
        }
        for (var row : rows) {
            if (!row.errors.isEmpty()) {
                continue;
            }
            try {
                var validated = createService.validateImportRow(
                    definition.type(), row.payload, CreateOptions.importStrict(definition.defaults()), confirming
                );
                row.payload.clear();
                row.payload.putAll(validated.normalizedPayload());
            } catch (ResponseStatusException exception) {
                var field = errorField(definition.type(), exception.getReason());
                var code = exception.getStatusCode().value() == HttpStatus.CONFLICT.value()
                    ? ("productName".equals(definition.type()) ? "DUPLICATE_DATABASE_NAME" : "DUPLICATE_DATABASE_CODE")
                    : "BUSINESS_RULE";
                row.addError(field, code, safeReason(exception),
                    row.payload.get("categoryIds".equals(field) ? "categoryCodes" : field));
            }
        }
        return rows.stream().map(MutableRow::stored).toList();
    }

    private void validateFinancialAccountFields(List<MutableRow> rows) {
        for (var row : rows) {
            var accountType = normalized(row.payload.get("accountType"));
            if ("CASH".equals(accountType)) {
                addForbiddenBankField(row, "bankName", "CASH 账户不得填写开户行");
                addForbiddenBankField(row, "accountNo", "CASH 账户不得填写账号");
                addForbiddenBankField(row, "accountHolder", "CASH 账户不得填写户名");
                continue;
            }
            if (!Set.of("BANK", "DEPOSIT").contains(accountType)) {
                continue;
            }
            addRequiredBankField(row, "bankName", "BANK/DEPOSIT 账户必须填写开户行");
            addRequiredBankField(row, "accountNo", "BANK/DEPOSIT 账户必须填写账号");
            addRequiredBankField(row, "accountHolder", "BANK/DEPOSIT 账户必须填写户名");
        }
    }

    private void addForbiddenBankField(MutableRow row, String field, String message) {
        var value = row.payload.get(field);
        if (!normalized(value).isBlank()) {
            row.addError(field, "FIELD_NOT_ALLOWED", message, value);
        }
    }

    private void addRequiredBankField(MutableRow row, String field, String message) {
        var value = row.payload.get(field);
        if (normalized(value).isBlank()) {
            row.addError(field, "REQUIRED", message, value);
        }
    }

    private void addFileDuplicateErrors(
        List<MutableRow> rows,
        String field,
        String code,
        String message
    ) {
        var grouped = new LinkedHashMap<String, List<MutableRow>>();
        for (var row : rows) {
            var value = normalized(row.payload.get(field));
            if (!value.isBlank()) {
                grouped.computeIfAbsent(value, ignored -> new ArrayList<>()).add(row);
            }
        }
        grouped.values().stream().filter(group -> group.size() > 1).forEach(group -> group.forEach(row ->
            row.addError(field, code, message, row.payload.get(field))
        ));
    }

    private void validateExistingCategoryNames(List<MutableRow> rows) {
        for (var row : rows) {
            if (!row.errors.isEmpty()) {
                continue;
            }
            var name = row.payload.get("name");
            if (name != null && !jdbcTemplate.queryForList(
                "SELECT 1 FROM md_product_category WHERE name = ? LIMIT 1", name
            ).isEmpty()) {
                row.addError("name", "DUPLICATE_DATABASE_NAME", "当前账套已存在相同分类名称", name);
            }
        }
    }

    private void validateCategoryParents(List<MutableRow> rows, boolean lockExistingParents) {
        var byCode = new LinkedHashMap<String, MutableRow>();
        rows.forEach(row -> {
            var code = normalized(row.payload.get("code"));
            if (!code.isBlank()) {
                byCode.putIfAbsent(code, row);
            }
        });
        // Resolve against the entire file before the graph walk (including forward references).
        var byName = new LinkedHashMap<String,List<String>>();
        byCode.forEach((code,row) -> byName.computeIfAbsent(normalized(row.payload.get("name")),
            ignored -> new ArrayList<>()).add(code));
        for (var row : rows) {
            String input = normalized(row.payload.getOrDefault("_parentInput",row.payload.get("parentCode")));
            if (input.isEmpty()) continue;
            // Imported rows have no persisted UUID yet. Their unique file code is their preview identity.
            var candidates = new LinkedHashMap<String,String>();
            if (byCode.containsKey(input)) candidates.put("file:"+input,input);
            for (var code : byName.getOrDefault(input,List.of())) candidates.put("file:"+code,code);
            var existing = jdbcTemplate.queryForList("""
                SELECT id,code FROM md_product_category WHERE code=? OR name=? ORDER BY id
                """ + (lockExistingParents ? " FOR SHARE" : ""),input,input);
            existing.forEach(candidate -> candidates.put(candidate.get("id").toString(),candidate.get("code").toString()));
            if (candidates.size()!=1) {
                if (candidates.isEmpty()) row.addError("parentCode","CATEGORY_PARENT_NOT_FOUND","上级分类不存在",input);
                else row.addError("parentCode","CATEGORY_PARENT_AMBIGUOUS","上级分类编码或名称存在歧义，请明确指定唯一分类",input);
                continue;
            }
            var identity = candidates.keySet().iterator().next();
            var resolved = candidates.get(identity);
            if (lockExistingParents && (!resolved.equals(row.payload.get("parentCode"))
                    || !identity.equals(row.payload.get("_parentIdentity")))) {
                row.addError("parentCode","CATEGORY_PARENT_CHANGED","上级分类已变化，请重新预检",input);
                continue;
            }
            row.payload.put("_parentInput",input);
            row.payload.put("_parentIdentity",identity);
            row.payload.put("parentCode",resolved);
        }
        var parentByCode = new LinkedHashMap<String, String>();
        byCode.forEach((code, row) -> parentByCode.put(code, normalized(row.payload.get("parentCode"))));
        var existingParentByCode = new LinkedHashMap<String, String>();
        for (var row : rows) {
            var code = normalized(row.payload.get("code"));
            var parent = normalized(row.payload.get("parentCode"));
            if (parent.isBlank()) {
                continue;
            }
            if (parent.equals(code)) {
                row.addError("parentCode", "CATEGORY_PARENT_SELF", "上级分类不能引用自身", parent);
            } else if (!byCode.containsKey(parent)) {
                if (!collectExistingCategoryAncestors(
                    parent,
                    byCode.keySet(),
                    existingParentByCode,
                    lockExistingParents
                )) {
                    row.addError("parentCode", "CATEGORY_PARENT_NOT_FOUND", "上级分类编码不存在", parent);
                }
            }
        }
        parentByCode.putAll(existingParentByCode);
        var cycleCodes = categoryCycleCodes(parentByCode);
        cycleCodes.forEach(code -> {
            var row = byCode.get(code);
            if (row != null) {
                row.addError("parentCode", "CATEGORY_PARENT_CYCLE", "分类上级关系形成环", row.payload.get("parentCode"));
            }
        });
    }

    private boolean collectExistingCategoryAncestors(
        String directParent,
        Set<String> importedCodes,
        Map<String, String> existingParentByCode,
        boolean lockExistingParents
    ) {
        var current = directParent;
        var directParentFound = existingParentByCode.containsKey(directParent);
        while (!current.isBlank()
            && !importedCodes.contains(current)
            && !existingParentByCode.containsKey(current)) {
            var lockClause = lockExistingParents ? " FOR SHARE" : "";
            var matches = jdbcTemplate.queryForList("""
                SELECT code, COALESCE(parent_code, '') AS "parentCode"
                FROM md_product_category
                WHERE code = ?
                LIMIT 1%s
                """.formatted(lockClause), current);
            if (matches.isEmpty()) {
                return directParentFound || !current.equals(directParent);
            }
            var match = matches.getFirst();
            var code = normalized(String.valueOf(match.get("code")));
            var parent = normalized(String.valueOf(match.get("parentCode")));
            existingParentByCode.put(code, parent);
            if (code.equals(directParent)) {
                directParentFound = true;
            }
            current = parent;
        }
        return directParentFound || importedCodes.contains(directParent);
    }

    private Set<String> categoryCycleCodes(Map<String, String> parentByCode) {
        var completed = new LinkedHashSet<String>();
        var cycles = new LinkedHashSet<String>();
        for (var start : parentByCode.keySet()) {
            if (completed.contains(start)) {
                continue;
            }
            var path = new ArrayList<String>();
            var pathIndexes = new HashMap<String, Integer>();
            var current = start;
            while (!current.isBlank() && parentByCode.containsKey(current) && !completed.contains(current)) {
                var existingIndex = pathIndexes.putIfAbsent(current, path.size());
                if (existingIndex != null) {
                    cycles.addAll(path.subList(existingIndex, path.size()));
                    break;
                }
                path.add(current);
                current = normalized(parentByCode.get(current));
            }
            completed.addAll(path);
        }
        return cycles;
    }

    private List<StoredRow> stableCreateOrder(ImportDefinition definition, List<StoredRow> rows) {
        if (!"productCategory".equals(definition.type())) {
            return rows.stream().sorted(Comparator.comparingInt(StoredRow::rowNo)).toList();
        }
        var byCode = new LinkedHashMap<String, StoredRow>();
        rows.forEach(row -> byCode.put(row.payload().get("code"), row));
        var indegree = new HashMap<String, Integer>();
        var children = new HashMap<String, List<String>>();
        byCode.keySet().forEach(code -> indegree.put(code, 0));
        byCode.forEach((code, row) -> {
            var parent = normalized(row.payload().get("parentCode"));
            if (byCode.containsKey(parent)) {
                indegree.put(code, indegree.get(code) + 1);
                children.computeIfAbsent(parent, ignored -> new ArrayList<>()).add(code);
            }
        });
        var ready = new PriorityQueue<String>(Comparator.comparingInt(code -> byCode.get(code).rowNo()));
        indegree.forEach((code, value) -> {
            if (value == 0) {
                ready.add(code);
            }
        });
        var ordered = new ArrayList<StoredRow>();
        while (!ready.isEmpty()) {
            var code = ready.remove();
            ordered.add(byCode.get(code));
            for (var child : children.getOrDefault(code, List.of())) {
                var next = indegree.compute(child, (ignored, value) -> value - 1);
                if (next == 0) {
                    ready.add(child);
                }
            }
        }
        if (ordered.size() != rows.size()) {
            throw new IllegalStateException("分类拓扑排序失败");
        }
        return List.copyOf(ordered);
    }

    private Map<String, Object> ownedJob(Scope scope, UUID id, boolean forUpdate) {
        var rows = jdbcTemplate.queryForList("""
            SELECT id::text AS id,
                   import_type AS type,
                   template_version AS "templateVersion",
                   original_file_name AS "fileName",
                   file_sha256 AS "fileSha256",
                   file_size_bytes AS "fileSizeBytes",
                   status,
                   total_rows AS "totalRows",
                   valid_rows AS "validRows",
                   error_rows AS "errorRows",
                   committed_rows AS "committedRows",
                   fitment_mode AS "fitmentMode",fitment_plan::text AS "fitmentPlan",partner_price_plan::text AS "partnerPlan",
                   rows_payload::text AS "rowsPayload",
                   created_at AS "createdAt",
                   expires_at AS "expiresAt",
                   committed_at AS "committedAt",
                   version, bom_summary AS "bomSummary"
            FROM md_import_batch
            WHERE id = ?::uuid
              AND account_set_id = ?::uuid
              AND account_set_code = ?
              AND created_by = ?::uuid
            %s
            """.formatted(forUpdate ? "FOR UPDATE" : ""),
            id.toString(), scope.accountSetId().toString(), scope.accountSetCode(),
            scope.userId().toString()
        );
        if (rows.isEmpty()) {
            if (Boolean.TRUE.equals(jdbcTemplate.queryForObject(
                    "SELECT EXISTS(SELECT FROM md_import_batch WHERE id=? AND account_set_id=? AND partner_price_plan IS NOT NULL)",
                    Boolean.class,id,scope.accountSetId())))
                throw new ResponseStatusException(HttpStatus.FORBIDDEN,"无权访问此导入任务");
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "导入任务不存在");
        }
        template(rows.getFirst().get("type").toString());
        return rows.getFirst();
    }

    private FitmentImportService.Plan readPlan(Map<String,Object> row) {
        try {
            return objectMapper.readValue((String)row.get("fitmentPlan"),FitmentImportService.Plan.class);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("预检计划无法读取",e);
        }
    }

    private Map<String,Object> activeJob(Scope scope,UUID id) {
        var row=ownedJob(scope,id,false);
        if (!offsetDateTime(row.get("expiresAt")).isAfter(OffsetDateTime.now()) &&
                !List.of("EXPIRED","COMMITTED","CONFIRMED").contains(row.get("status"))) {
            expireOwned(scope,id,row.get("type").toString());
            return ownedJob(scope,id,false);
        }
        return row;
    }

    private void expireOwned(Scope scope, UUID id,String type) {
        var args=new ArrayList<Object>(List.of(scope.accountSetId(),scope.accountSetCode(),scope.userId()));
        String filter=type==null?" AND fitment_mode IS NULL AND partner_price_plan IS NULL AND import_type <> 'product'":" AND import_type=?";
        if (type!=null) args.add(type);
        if (id!=null) {
            filter+=" AND id=?";
            args.add(id);
        }
        var sql = """
            UPDATE md_import_batch
            SET status = 'EXPIRED',
                partner_price_plan = CASE WHEN partner_price_plan IS NOT NULL THEN '{"expired":true}'::jsonb END,
                fitment_plan = CASE WHEN fitment_mode IS NOT NULL THEN '{}'::jsonb END,
                rows_payload = '[]'::jsonb,
                committed_rows = 0,
                committed_at = NULL,
                payload_cleared_at = now(),
                updated_at = now(),
                version = version + 1
            WHERE account_set_id = ?::uuid
              AND account_set_code = ?
              AND created_by = ?::uuid
              AND status IN ('VALIDATED', 'INVALID', 'STALE', 'FAILED')
              AND expires_at <= now()
            """ + filter;
        jdbcTemplate.update(sql,args.toArray());
    }

    private int expireOverdueInCurrentTenant() {
        return jdbcTemplate.update("""
            UPDATE md_import_batch
            SET status = 'EXPIRED',
                partner_price_plan = CASE WHEN partner_price_plan IS NOT NULL THEN '{"expired":true}'::jsonb END,
                fitment_plan = CASE WHEN fitment_mode IS NOT NULL THEN '{}'::jsonb END,
                rows_payload = '[]'::jsonb,
                committed_rows = 0,
                committed_at = NULL,
                payload_cleared_at = now(),
                updated_at = now(),
                version = version + 1
            WHERE status IN ('VALIDATED', 'INVALID', 'STALE', 'FAILED')
              AND expires_at <= now()
            """);
    }

    private void expireLocked(UUID id) {
        jdbcTemplate.update("""
            UPDATE md_import_batch
            SET status = 'EXPIRED',
                partner_price_plan = CASE WHEN partner_price_plan IS NOT NULL THEN '{"expired":true}'::jsonb END,
                fitment_plan = CASE WHEN fitment_mode IS NOT NULL THEN '{}'::jsonb END,
                rows_payload = '[]'::jsonb,
                committed_rows = 0,
                committed_at = NULL,
                payload_cleared_at = now(),
                updated_at = now(),
                version = version + 1
            WHERE id = ?::uuid
              AND status NOT IN ('COMMITTED','CONFIRMED')
            """, id.toString());
    }

    private JobView view(
        Map<String, Object> row,
        List<JobRowView> rows,
        int rowPage,
        int rowPageSize,
        int rowTotal
    ) {
        return view(row, rows, rowPage, rowPageSize, rowTotal, null);
    }

    private JobView view(Map<String,Object> row, List<JobRowView> rows, int rowPage,
                         int rowPageSize, int rowTotal, String batchError) {
        var status = JobStatus.valueOf(String.valueOf(row.get("status")));
        var expiresAt = offsetDateTime(row.get("expiresAt"));
        var summary=status==JobStatus.EXPIRED || row.get("partnerPlan")==null?null:partnerPlan(row).summary();
        return new JobView(
            String.valueOf(row.get("id")),
            String.valueOf(row.get("type")),
            number(row.get("templateVersion")),
            String.valueOf(row.get("fileName")),
            String.valueOf(row.get("fileSha256")),
            longNumber(row.get("fileSizeBytes")),
            status.name(),
            number(row.get("totalRows")),
            number(row.get("validRows")),
            number(row.get("errorRows")),
            number(row.get("committedRows")),
            status == JobStatus.VALIDATED && expiresAt.isAfter(OffsetDateTime.now()) && (summary==null || summary.effective()),
            offsetDateTime(row.get("createdAt")),
            expiresAt,
            nullableOffsetDateTime(row.get("committedAt")),
            longNumber(row.get("version")),
            rows,
            rowPage,
            rowPageSize,
            rowTotal, (String) row.get("bomSummary"), batchError,
            status==JobStatus.EXPIRED || row.get("fitmentPlan")==null?null:readPlan(row).summary(),
            summary
        );
    }

    private static String batchError(List<StoredRow> rows) {
        return rows.isEmpty() ? null : rows.getFirst().payload().get("_batchError");
    }

    private JobView pageView(Map<String,Object> job, List<StoredRow> rows, int page, int pageSize) {
        if (definitions.require(String.valueOf(job.get("type"))).bomImport()) {
            var groups = new LinkedHashMap<String,List<StoredRow>>();
            for (var row : rows) groups.computeIfAbsent(row.payload.getOrDefault("code",""), key -> new ArrayList<>()).add(row);
            var unassigned = groups.remove("");
            var visible = new ArrayList<JobRowView>();
            if (page == 1 && unassigned != null) unassigned.stream().map(StoredRow::view).forEach(visible::add);
            groups.values().stream().skip(pageOffset(page,pageSize)).limit(pageSize)
                .flatMap(List::stream).map(StoredRow::view).forEach(visible::add);
            bomImport.decoratePreview(visible.stream().map(JobRowView::payload).toList());
            return view(job, visible, page, pageSize, groups.size(), batchError(rows));
        }
        var offset = boundedOffset(page, pageSize, rows.size());
        var end = Math.min(offset + pageSize, rows.size());
        return view(job, rows.subList(offset,end).stream().map(StoredRow::view).toList(), page, pageSize, rows.size());
    }

    private List<StoredRow> readRows(String json) {
        if (json == null || json.isBlank() || "null".equals(json)) {
            return List.of();
        }
        try {
            return objectMapper.readValue(json, STORED_ROWS_TYPE).stream()
                .sorted(Comparator.comparingInt(StoredRow::rowNo))
                .toList();
        } catch (JsonProcessingException exception) {
            throw new IllegalStateException("导入任务行快照损坏", exception);
        }
    }

    private String writeRows(Object rows) {
        try {
            // Count encoded bytes before allocating the full JSON string (escaping and original values
            // can be larger than the input). The sink never retains the serialized batch.
            objectMapper.writeValue(new java.io.OutputStream() {
                private long remaining = MasterDataImportDefinitionRegistry.MAX_EXPANDED_BYTES;

                @Override public void write(int value) { charge(1); }
                @Override public void write(byte[] bytes, int offset, int length) { charge(length); }

                private void charge(int length) {
                    if ((remaining -= length) < 0)
                        throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "预检内容超过 50 MiB，请拆分文件");
                }
            }, rows);
            return objectMapper.writeValueAsString(rows);
        } catch (java.io.IOException exception) {
            if (exception.getCause() instanceof ResponseStatusException limit) throw limit;
            throw new IllegalStateException("导入任务行快照无法序列化", exception);
        }
    }

    private Scope currentScope() {
        var tenant = TenantContext.requireTenant();
        try {
            return new Scope(
                UUID.fromString(tenant.accountSetId()),
                tenant.accountSetCode(),
                UUID.fromString(currentSessionService.currentUserId()),
                currentSessionService.currentUsername()
            );
        } catch (IllegalArgumentException exception) {
            throw new IllegalStateException("当前导入作用域身份无效", exception);
        }
    }

    private UUID visibleJobId(String value) {
        try {
            return UUID.fromString(value == null ? "" : value.trim());
        } catch (IllegalArgumentException exception) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "导入任务不存在");
        }
    }

    private String errorField(String type, String reason) {
        var text = reason == null ? "" : reason;
        if ("productName".equals(type)) return text.contains("分类") ? "categoryIds" : "name";
        if ("warehouse".equals(type) && text.contains("员工")) return "manager";
        if ("employee".equals(type) && text.contains("所属部门")) return "department";
        if (text.contains("默认单位")) return "defaultUnitCode";
        if (text.contains("毛重")) return "grossWeight";
        if (text.contains("净重")) return "netWeight";
        if ("productCategory".equals(type) && text.contains("分类编码")) return "code";
        if (text.contains("物料分类")) return "category";
        if (text.contains("计量单位")) return "unit";
        if (text.contains("默认仓库")) return "defaultWarehouseCode";
        if (text.contains("默认供应商")) return "defaultSupplierCode";
        if (text.contains("默认生产车间")) return "defaultWorkshop";
        if (text.contains("账户类型") || text.contains("accountType")) return "accountType";
        if (text.contains("币种") || text.contains("currency")) return "currency";
        if (text.contains("开户行")) return "bankName";
        if (text.contains("账号")) return "accountNo";
        if (text.contains("户名")) return "accountHolder";
        if (text.contains("status")) return "status";
        if (text.contains("name") || text.contains("名称") || text.contains("姓名")) return "name";
        return "code";
    }

    private String safeReason(ResponseStatusException exception) {
        var reason = exception.getReason();
        if (reason == null || reason.isBlank()) {
            return "数据不符合主数据新增规则";
        }
        return reason.length() > 300 ? reason.substring(0, 300) : reason;
    }

    private static final String DUPLICATE_WARNING = " ⚠ 同一文件已在本账套导入，请勿重复建单";

    private boolean duplicateWarning(Map<String,Object> row) {
        return String.valueOf(row.get("bomSummary")).contains(DUPLICATE_WARNING);
    }

    private void saveBomSummary(UUID id, ImportDefinition definition, List<StoredRow> rows, boolean duplicate) {
        var parents = parentCount(rows);
        var created = parentCount(rows.stream().filter(r -> "1".equals(r.payload.get("next"))).toList());
        var upgrades = definition.type().equals("bomUpgrade")
            ? parentCount(rows.stream().filter(r -> r.payload.containsKey("next") && !"1".equals(r.payload.get("next"))).toList())
            : 0;
        var warnings = rows.stream().filter(r -> r.payload.containsKey("warning")).count();
        var batch = batchError(rows);
        var errors = rows.stream().filter(r -> !r.valid()).count() + (batch == null ? 0 : 1);
        var summary = "母件 " + parents + " · 新建 " + created + " · 升版 " + upgrades
            + " · 告警 " + (warnings + (duplicate ? 1 : 0)) + " · 错误 " + errors
            + (duplicate ? DUPLICATE_WARNING : "") + (batch == null ? "" : " ⚠ 批次错误");
        jdbcTemplate.update("UPDATE md_import_batch SET bom_summary=? WHERE id=?",summary,id);
    }

    private long parentCount(List<StoredRow> rows) {
        return rows.stream().map(r -> r.payload.get("code")).filter(code -> code != null && !code.isBlank()).distinct().count();
    }

    private String auditFitment(FitmentImportService.Plan plan) {
        var summary=plan.summary();
        return "; mode="+summary.mode()+"; products="+plan.groups().size()+"; collisions="+summary.collisions().size()
            +"; deleted="+summary.differences().stream().mapToInt(d->d.removed().size()).sum()
            +"; changed="+summary.differences().stream().mapToInt(d->d.changed().size()).sum()
            +"; added="+summary.differences().stream().mapToInt(d->d.added().size()).sum();
    }

    private String auditParents(ImportDefinition definition, List<StoredRow> rows) {
        return definition.bomImport() ? "; parents=" + parentCount(rows) : "";
    }

    private String summaryReason(String type, int rows, int errors, String sha256) {
        var digestPrefix = sha256 == null ? "unknown" : definitions.require(type).bomImport()
            ? sha256 : sha256.substring(0, Math.min(12, sha256.length()));
        return "type=" + type + "; rows=" + rows + "; errors=" + errors + "; sha256=" + digestPrefix;
    }

    private String safeOriginalFilename(String value) {
        var candidate = normalized(value).replace('\\', '/');
        var separator = candidate.lastIndexOf('/');
        if (separator >= 0) {
            candidate = candidate.substring(separator + 1);
        }
        var safe = new StringBuilder(candidate.length());
        candidate.codePoints().forEach(codePoint -> {
            if (!Character.isISOControl(codePoint)) {
                safe.appendCodePoint(codePoint);
            }
        });
        var filename = normalized(safe.toString());
        if (filename.isBlank()) {
            return "import.xlsx";
        }
        var codePoints = filename.codePointCount(0, filename.length());
        if (codePoints <= 255) {
            return filename;
        }
        return filename.substring(filename.offsetByCodePoints(0, codePoints - 255));
    }

    private String normalized(String value) {
        return value == null ? "" : value.trim();
    }

    private int positivePage(int page) {
        return Math.max(1, page);
    }

    private int boundedPageSize(int requested, int defaultValue, int maxValue) {
        return requested <= 0 ? defaultValue : Math.min(requested, maxValue);
    }

    private long pageOffset(int page, int pageSize) {
        return (long) (page - 1) * pageSize;
    }

    private int boundedOffset(int page, int pageSize, int total) {
        return (int) Math.min(pageOffset(page, pageSize), total);
    }

    private int number(Object value) {
        return value == null ? 0 : ((Number) value).intValue();
    }

    private long longNumber(Object value) {
        return value == null ? 0L : ((Number) value).longValue();
    }

    private OffsetDateTime offsetDateTime(Object value) {
        var result = nullableOffsetDateTime(value);
        if (result == null) {
            throw new IllegalStateException("导入任务时间字段缺失");
        }
        return result;
    }

    private OffsetDateTime nullableOffsetDateTime(Object value) {
        if (value == null) return null;
        if (value instanceof OffsetDateTime offsetDateTime) return offsetDateTime;
        if (value instanceof Timestamp timestamp) return timestamp.toInstant().atOffset(ZoneOffset.UTC);
        if (value instanceof Instant instant) return instant.atOffset(ZoneOffset.UTC);
        return OffsetDateTime.parse(String.valueOf(value));
    }

    private List<StoredRow> replaceFirst(List<StoredRow> rows, StoredRow replacement) {
        var result = new ArrayList<>(rows);
        result.set(0, replacement);
        return List.copyOf(result);
    }

    public enum JobStatus {
        VALIDATED,
        INVALID,
        COMMITTED, CONFIRMED,
        STALE,
        FAILED,
        EXPIRED
    }

    public record TemplateView(
        String type,
        String label,
        int templateVersion,
        String fileName,
        String description,
        int maxRows,
        long maxFileBytes,
        String downloadUrl
    ) {
    }

    public record JobPage(int page, int pageSize, long total, List<JobView> jobs) {
        public JobPage {
            jobs = List.copyOf(jobs);
        }
    }

    public record JobView(
        String id,
        String type,
        int templateVersion,
        String fileName,
        String fileSha256,
        long fileSizeBytes,
        String status,
        int totalRows,
        int validRows,
        int errorRows,
        int committedRows,
        boolean canConfirm,
        OffsetDateTime createdAt,
        OffsetDateTime expiresAt,
        OffsetDateTime committedAt,
        long version,
        List<JobRowView> rows,
        int rowPage,
        int rowPageSize,
        int rowTotal, String bomSummary, String batchError, FitmentImportService.Summary fitment, PartnerPriceImportService.Summary partnerPrice
    ) {
        public JobView {
            rows = List.copyOf(rows);
        }
    }

    public record JobRowView(
        int rowNo,
        String businessCode,
        boolean valid,
        Map<String, String> payload,
        List<RowError> errors
    ) {
    }

    public record Receipt(String fileName, byte[] bytes) {
        public Receipt {
            bytes = bytes.clone();
        }
    }

    private record Scope(UUID accountSetId, String accountSetCode, UUID userId, String username) {
    }

    private record ConfirmOutcome(JobStatus status, JobView job) {
    }

    record StoredRow(int rowNo, Map<String, String> payload, List<RowError> errors) {
        StoredRow {
            payload = Map.copyOf(new LinkedHashMap<>(payload));
            errors = List.copyOf(errors);
        }

        static StoredRow from(ParsedRow row) {
            return new StoredRow(row.rowNo(), row.payload(), row.errors());
        }

        boolean valid() {
            return errors.isEmpty();
        }

        StoredRow withError(RowError error) {
            var next = new ArrayList<>(errors);
            next.add(error);
            return new StoredRow(rowNo, payload, next);
        }

        JobRowView view() {
            var visible = new LinkedHashMap<>(payload);
            visible.keySet().removeIf(key -> key.startsWith("_"));
            return new JobRowView(rowNo, payload.getOrDefault("code", ""), valid(), visible, errors);
        }
    }

    private static final class MutableRow {
        private final int rowNo;
        private final LinkedHashMap<String, String> payload;
        private final ArrayList<RowError> errors;

        private MutableRow(StoredRow row) {
            rowNo = row.rowNo();
            payload = new LinkedHashMap<>(row.payload());
            errors = new ArrayList<>(row.errors());
        }

        private void addError(String field, String code, String message, String value) {
            var duplicate = errors.stream().anyMatch(error -> error.field().equals(field) && error.code().equals(code));
            if (!duplicate) {
                errors.add(new RowError(rowNo, field, code, message, value));
            }
        }

        private StoredRow stored() {
            return new StoredRow(rowNo, payload, errors);
        }
    }
}

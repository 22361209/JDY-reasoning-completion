package com.bld.erp.system.tenant;

import java.sql.SQLException;
import javax.sql.DataSource;
import org.springframework.dao.CannotAcquireLockException;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;

public final class TenantJdbc extends JdbcTemplate {
    public TenantJdbc(DataSource source) {
        super(source);
    }

    /** Consume every row in SQL lock order without retaining a mapped result. */
    public void lockRows(String sql, Object... parameters) {
        query(sql, statement -> {
            statement.setFetchSize(500);
            new org.springframework.jdbc.core.ArgumentPreparedStatementSetter(parameters).setValues(statement);
        }, (org.springframework.jdbc.core.RowCallbackHandler) row -> {});
    }

    /** Take after the fitment mutex (when used), before document and stock rows.
     * Posting still performs the activation checks in the same transaction. */
    public void lockInventoryState() {
        String account = TenantContext.requireTenant().accountSetId();
        if (queryForList("SELECT 1 FROM tenant_runtime_state WHERE singleton_key AND account_set_id=?::uuid FOR UPDATE", account).size() != 1)
            throw new org.springframework.web.server.ResponseStatusException(
                org.springframework.http.HttpStatus.CONFLICT, "当前账套库存状态不存在");
    }

    @Override
    protected DataAccessException translateException(String task, String sql, SQLException failure) {
        if ("PFX01".equals(failure.getSQLState())) {
            throw new org.springframework.web.server.ResponseStatusException(
                org.springframework.http.HttpStatus.CONFLICT, "来源单缺少历史汇率证据，暂不能退货或红冲");
        }
        // Spring's default SQLState translator does not classify PostgreSQL lock_timeout.
        if ("55P03".equals(failure.getSQLState())) {
            return new CannotAcquireLockException("租户资料锁等待超时", failure);
        }
        return super.translateException(task, sql, failure);
    }
}

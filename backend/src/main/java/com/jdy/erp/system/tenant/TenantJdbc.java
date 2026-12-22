package com.jdy.erp.system.tenant;

import java.sql.SQLException;
import javax.sql.DataSource;
import org.springframework.dao.CannotAcquireLockException;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;

public final class TenantJdbc extends JdbcTemplate {
    public TenantJdbc(DataSource source) {
        super(source);
    }

    @Override
    protected DataAccessException translateException(String task, String sql, SQLException failure) {
        // Spring's default SQLState translator does not classify PostgreSQL lock_timeout.
        if ("55P03".equals(failure.getSQLState())) {
            return new CannotAcquireLockException("租户资料锁等待超时", failure);
        }
        return super.translateException(task, sql, failure);
    }
}

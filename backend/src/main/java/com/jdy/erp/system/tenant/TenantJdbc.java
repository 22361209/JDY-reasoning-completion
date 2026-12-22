package com.jdy.erp.system.tenant;

import javax.sql.DataSource;
import org.springframework.jdbc.core.JdbcTemplate;

public final class TenantJdbc extends JdbcTemplate {
    public TenantJdbc(DataSource source) {
        super(source);
    }
}

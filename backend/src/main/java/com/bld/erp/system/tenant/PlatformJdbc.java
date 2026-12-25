package com.bld.erp.system.tenant;

import javax.sql.DataSource;
import org.springframework.jdbc.core.JdbcTemplate;

public final class PlatformJdbc extends JdbcTemplate {
    public PlatformJdbc(DataSource source) {
        super(source);
    }
}

package com.bld.erp.system.tenant;

import javax.sql.DataSource;

import com.zaxxer.hikari.HikariDataSource;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.actuate.jdbc.DataSourceHealthIndicator;
import org.springframework.boot.autoconfigure.jdbc.DataSourceProperties;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.PlatformTransactionManager;

@Configuration
public class TenantDataSourceConfig {
    @Bean(name = "platformDataSource", destroyMethod = "close")
    @ConfigurationProperties("spring.datasource.hikari")
    public HikariDataSource platformDataSource(DataSourceProperties properties) {
        return properties.initializeDataSourceBuilder().type(HikariDataSource.class).build();
    }

    // Health probes have no tenant context. Never route them to a business database.
    @Bean("dbHealthContributor")
    public DataSourceHealthIndicator dbHealthContributor(
        @Qualifier("platformDataSource") DataSource platformDataSource
    ) {
        return new DataSourceHealthIndicator(platformDataSource);
    }

    @Bean
    public DataSource dataSource(
        TenantDataSourceRegistry tenantDataSourceRegistry
    ) {
        return new TenantRoutingDataSource(tenantDataSourceRegistry);
    }

    @Bean
    public TenantJdbc jdbcTemplate(@Qualifier("dataSource") DataSource dataSource) {
        return new TenantJdbc(dataSource);
    }

    @Bean(name = "platformJdbcTemplate")
    public PlatformJdbc platformJdbcTemplate(@Qualifier("platformDataSource") DataSource platformDataSource) {
        return new PlatformJdbc(platformDataSource);
    }

    @Bean
    public PlatformTransactionManager tenantTransactionManager(@Qualifier("dataSource") DataSource dataSource) {
        var manager = new DataSourceTransactionManager(dataSource);
        var jdbc = new TenantJdbc(dataSource);
        manager.addListener(new org.springframework.transaction.TransactionExecutionListener() {
            @Override public void afterBegin(org.springframework.transaction.TransactionExecution tx, Throwable failure) {
                if (failure != null || tx.isReadOnly()) return;
                var actor = com.bld.erp.system.security.CurrentSessionService.tenantActorName();
                if (actor != null)
                    jdbc.queryForObject("SELECT set_config('erp.document_maker', ?, true)", String.class, actor);
            }
        });
        return manager;
    }

    @Bean(name = "platformTransactionManager")
    public PlatformTransactionManager platformTransactionManager(@Qualifier("platformDataSource") DataSource platformDataSource) {
        return new DataSourceTransactionManager(platformDataSource);
    }
}

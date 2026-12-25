package com.bld.erp.system.tenant;

import java.sql.Connection;
import java.sql.SQLException;
import org.springframework.jdbc.datasource.AbstractDataSource;
import java.lang.reflect.Proxy;

public final class TenantRoutingDataSource extends AbstractDataSource {
    private final TenantDataSourceRegistry registry;

    public TenantRoutingDataSource(TenantDataSourceRegistry registry) {
        this.registry = registry;
    }

    public Connection getConnection() throws SQLException {
        var lease = registry.acquire();
        try {
            var connection = lease.connection();
            return (Connection) Proxy.newProxyInstance(Connection.class.getClassLoader(),
                new Class<?>[]{Connection.class}, (proxy, method, args) -> {
                    try {
                        return method.invoke(connection, args);
                    } catch (java.lang.reflect.InvocationTargetException ex) {
                        throw ex.getCause();
                    } finally {
                        if ("close".equals(method.getName())) lease.close();
                    }
                });
        } catch (SQLException | RuntimeException e) {
            lease.close();
            throw e;
        }
    }

    public Connection getConnection(String username, String password) throws SQLException {
        throw new SQLException("禁止覆盖账套凭据");
    }
}

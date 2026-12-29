package com.opspilot.backend.e2e;

import javax.sql.DataSource;
import java.sql.Connection;
import java.sql.SQLException;
import java.util.UUID;

/** Read-only target check followed by a session advisory lock, never a schema/data operation. */
public final class FixtureDatabaseGuard implements AutoCloseable {
    private final Connection lock;
    private final int organisationKey;
    public FixtureDatabaseGuard(DataSource source, String database, String systemIdentifier, UUID organisation) throws SQLException {
        organisationKey = organisation.hashCode();
        lock = source.getConnection();
        try {
            lock.setReadOnly(true);
            try (var query = lock.createStatement(); var rows = query.executeQuery(
                    "select current_database(), system_identifier::text from pg_control_system()")) {
                if (!rows.next() || !database.equals(rows.getString(1)) || !systemIdentifier.equals(rows.getString(2))) {
                    throw new IllegalStateException("Database target mismatch");
                }
            }
            try (var query = lock.createStatement(); var rows = query.executeQuery(
                    "select count(*), count(*) filter (where success and version::integer between 1 and 13), max(version::integer) from flyway_schema_history")) {
                if (!rows.next() || rows.getInt(1) != 13 || rows.getInt(2) != 13 || rows.getInt(3) != 13) {
                    throw new IllegalStateException("Expected successful V1-V13");
                }
            }
            try (var query = lock.prepareStatement("select pg_try_advisory_lock(?, ?)")) {
                query.setInt(1, 0x4f505334); query.setInt(2, organisationKey);
                try (var rows = query.executeQuery()) {
                    if (!rows.next() || !rows.getBoolean(1)) throw new IllegalStateException("Provisioner already running");
                }
            }
        } catch (RuntimeException | SQLException failure) {
            lock.close(); throw failure;
        }
    }
    public void requireConnected() throws SQLException {
        if (lock.isClosed() || !lock.isValid(2)) throw new IllegalStateException("Provisioning lock lost");
    }
    @Override public void close() throws SQLException {
        try (var query = lock.prepareStatement("select pg_advisory_unlock(?, ?)")) {
            query.setInt(1, 0x4f505334); query.setInt(2, organisationKey);
            query.execute();
        } finally { lock.close(); }
    }
}

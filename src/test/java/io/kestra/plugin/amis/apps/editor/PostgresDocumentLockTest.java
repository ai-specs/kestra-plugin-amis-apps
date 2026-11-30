package io.kestra.plugin.amis.apps.editor;

import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import javax.sql.DataSource;
import java.sql.*;
import java.time.Duration;

class PostgresDocumentLockTest {
    @Test void transactionLockIsHeldAcrossOperationThenCommittedAndClosed() throws Exception {
        var source=mock(DataSource.class);var connection=mock(Connection.class);
        var metadata=mock(DatabaseMetaData.class);var statement=mock(PreparedStatement.class);var rows=mock(ResultSet.class);
        when(source.getConnection()).thenReturn(connection);when(connection.getMetaData()).thenReturn(metadata);
        when(metadata.getDatabaseProductName()).thenReturn("PostgreSQL");
        when(connection.prepareStatement("SELECT pg_try_advisory_xact_lock(?)")).thenReturn(statement);
        when(statement.executeQuery()).thenReturn(rows);when(rows.next()).thenReturn(true);when(rows.getBoolean(1)).thenReturn(true);
        var lock=new PostgresDocumentLock(source,Duration.ofSeconds(1));
        assertEquals("saved",lock.withLock("target",()->{verify(connection,never()).commit();return "saved";}));
        var order=inOrder(connection,statement,rows);
        order.verify(connection).setAutoCommit(false);order.verify(connection).setTransactionIsolation(Connection.TRANSACTION_READ_COMMITTED);
        order.verify(connection).prepareStatement(anyString());order.verify(statement).setQueryTimeout(2);
        order.verify(statement).setLong(1,PostgresDocumentLock.key("target"));order.verify(statement).executeQuery();
        order.verify(rows).next();order.verify(rows).getBoolean(1);order.verify(rows).close();
        order.verify(statement).close();order.verify(connection).commit();order.verify(connection).close();
    }
    @Test void failedOperationRollsBackAndDoesNotClaimFileRollback() throws Exception {
        var source=mock(DataSource.class);var connection=mock(Connection.class);var metadata=mock(DatabaseMetaData.class);
        var statement=mock(PreparedStatement.class);var rows=mock(ResultSet.class);
        when(source.getConnection()).thenReturn(connection);when(connection.getMetaData()).thenReturn(metadata);
        when(metadata.getDatabaseProductName()).thenReturn("PostgreSQL");when(connection.prepareStatement(anyString())).thenReturn(statement);
        when(statement.executeQuery()).thenReturn(rows);when(rows.next()).thenReturn(true);when(rows.getBoolean(1)).thenReturn(true);
        var expected=new java.io.IOException("simulated file failure");
        assertSame(expected,assertThrows(java.io.IOException.class,()->new PostgresDocumentLock(source,Duration.ofSeconds(1))
            .withLock("target",()->{throw expected;})));
        verify(connection).rollback();verify(connection).close();verify(connection,never()).commit();
    }
}

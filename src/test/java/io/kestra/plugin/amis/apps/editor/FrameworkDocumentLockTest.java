package io.kestra.plugin.amis.apps.editor;

import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import java.sql.*;
import java.time.Duration;
import io.micronaut.transaction.*;

class FrameworkDocumentLockTest {
    @Test void frameworkOwnsTransactionAndConnectionOnSuccessAndFailure() throws Exception {
        var operations=mock(TransactionOperations.class);
        var status=mock(TransactionStatus.class);
        var connection=mock(Connection.class);
        var metadata=mock(DatabaseMetaData.class);
        var statement=mock(PreparedStatement.class);var result=mock(ResultSet.class);
        when(status.getConnection()).thenReturn(connection);when(connection.getMetaData()).thenReturn(metadata);
        when(metadata.getDatabaseProductName()).thenReturn("PostgreSQL");when(connection.prepareStatement(anyString())).thenReturn(statement);
        when(statement.executeQuery()).thenReturn(result);when(result.next()).thenReturn(true);when(result.getBoolean(1)).thenReturn(true);
        when(operations.execute(any(),any())).thenAnswer(call->{
            TransactionDefinition definition=call.getArgument(0);
            assertEquals(TransactionDefinition.Propagation.REQUIRES_NEW,definition.getPropagationBehavior());
            assertEquals(TransactionDefinition.Isolation.READ_COMMITTED,definition.getIsolationLevel().orElseThrow());
            assertFalse(definition.isReadOnly().orElseThrow());
            return ((TransactionCallback)call.getArgument(1)).call(status);
        });
        var lock=new PostgresDocumentLock(operations,Duration.ofSeconds(1));
        assertEquals("saved",lock.withLock("target",()->{verify(result).close();return "saved";}));
        var expected=new java.io.IOException("failure");
        assertSame(expected,assertThrows(java.io.IOException.class,()->lock.withLock("target",()->{throw expected;})));
        verify(connection,never()).setAutoCommit(anyBoolean());verify(connection,never()).setTransactionIsolation(anyInt());
        verify(connection,never()).commit();verify(connection,never()).rollback();verify(connection,never()).close();
        verify(statement,times(2)).close();verify(result,times(2)).close();
    }
}

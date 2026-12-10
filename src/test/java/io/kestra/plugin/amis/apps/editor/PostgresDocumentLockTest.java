package io.kestra.plugin.amis.apps.editor;

import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import javax.sql.DataSource;
import java.sql.*;
import java.time.Duration;
import java.util.concurrent.TimeUnit;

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
    @Test void aSaveWaitingForAnotherSaveOfThisInstanceHoldsNoConnection() throws Exception {
        // The advisory lock as the database holds it: taken by the first connection until that transaction commits.
        var held=new java.util.concurrent.atomic.AtomicBoolean();
        var handedOut=new java.util.concurrent.atomic.AtomicInteger();
        var source=mock(DataSource.class);
        when(source.getConnection()).thenAnswer(call->{handedOut.incrementAndGet();return connection(held);});
        var entered=new java.util.concurrent.CountDownLatch(1);
        var release=new java.util.concurrent.CountDownLatch(1);
        var pool=java.util.concurrent.Executors.newFixedThreadPool(2);
        try {
            var first=pool.submit(()->new PostgresDocumentLock(source,Duration.ofSeconds(5)).withLock("target",()->{
                entered.countDown();
                if(!release.await(5,TimeUnit.SECONDS))throw new IllegalStateException("first save was not released");
                return "first";
            }));
            assertTrue(entered.await(2,TimeUnit.SECONDS));
            assertTrue(held.get(),"the first save holds the advisory lock");
            // The second save waits for the first one and then gives up. It never asks for a connection.
            var second=pool.submit(()->assertThrows(io.micronaut.http.exceptions.HttpStatusException.class,
                ()->new PostgresDocumentLock(source,Duration.ofMillis(200)).withLock("target",()->"second")).getStatus());
            assertEquals(io.micronaut.http.HttpStatus.LOCKED,second.get(5,TimeUnit.SECONDS));
            assertEquals(1,handedOut.get(),"only the save inside the critical section holds a connection");
            release.countDown();
            assertEquals("first",first.get(5,TimeUnit.SECONDS));
            assertFalse(held.get());
            // The first save finished: the document is free again and the next save takes a connection.
            assertEquals("second",new PostgresDocumentLock(source,Duration.ofSeconds(1)).withLock("target",()->"second"));
            assertEquals(2,handedOut.get());
        } finally {release.countDown();pool.shutdownNow();}
    }
    /** One connection of this pool. It reports PostgreSQL and answers the advisory lock from {@code held}. */
    private static Connection connection(java.util.concurrent.atomic.AtomicBoolean held) throws SQLException {
        var connection=mock(Connection.class);var metadata=mock(DatabaseMetaData.class);
        var statement=mock(PreparedStatement.class);
        var free=mock(ResultSet.class);var busy=mock(ResultSet.class);
        when(free.next()).thenReturn(true);when(free.getBoolean(1)).thenReturn(true);
        when(busy.next()).thenReturn(true);when(busy.getBoolean(1)).thenReturn(false);
        when(connection.getMetaData()).thenReturn(metadata);
        when(metadata.getDatabaseProductName()).thenReturn("PostgreSQL");
        when(connection.prepareStatement(anyString())).thenReturn(statement);
        when(statement.executeQuery()).thenAnswer(call->{
            if(held.get())return busy;
            held.set(true);return free;
        });
        doAnswer(call->{held.set(false);return null;}).when(connection).commit();
        return connection;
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

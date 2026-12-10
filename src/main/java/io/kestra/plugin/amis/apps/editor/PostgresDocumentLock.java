package io.kestra.plugin.amis.apps.editor;

import javax.sql.DataSource;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.sql.Connection;
import java.sql.SQLException;
import java.time.Duration;
import io.micronaut.http.HttpStatus;
import io.micronaut.http.exceptions.HttpStatusException;

public final class PostgresDocumentLock implements DocumentLock {
    private static final org.slf4j.Logger LOG=org.slf4j.LoggerFactory.getLogger(PostgresDocumentLock.class);
    // Saves of one instance queue on these before any of them takes a database connection. The stripes are shared
    // by every lock object because the editor creates one for each save.
    private static final java.util.concurrent.locks.ReentrantLock[] QUEUES=new java.util.concurrent.locks.ReentrantLock[64];
    static {for(int index=0;index<QUEUES.length;index++)QUEUES[index]=new java.util.concurrent.locks.ReentrantLock();}
    private final DataSource source;
    private final Duration timeout;
    private final io.micronaut.transaction.TransactionOperations<Connection> transactions;
    public PostgresDocumentLock(io.micronaut.transaction.TransactionOperations<Connection> transactions,Duration timeout) {
        validate(timeout);
        this.source=null;
        this.timeout=timeout;
        this.transactions=java.util.Objects.requireNonNull(transactions);
    }
    public PostgresDocumentLock(DataSource source, Duration timeout) {
        validate(timeout);
        this.source = java.util.Objects.requireNonNull(source); this.timeout = timeout;this.transactions=null;
    }
    private static void validate(Duration timeout){
        if(timeout==null||timeout.isNegative()||timeout.isZero()||timeout.compareTo(Duration.ofSeconds(10))>0)
            throw new IllegalArgumentException("Invalid editor lock configuration");
    }
    @Override public <T> T withLock(String target, Operation<T> operation) throws Exception {
        var queue=QUEUES[Math.floorMod(target.hashCode(),QUEUES.length)];
        // A save that waits for another save of this instance holds no database connection while it waits.
        // The wait and the database lock share one deadline.
        long deadline=System.nanoTime()+timeout.toNanos();
        try {
            if(!queue.tryLock(timeout.toNanos(),java.util.concurrent.TimeUnit.NANOSECONDS))
                throw new HttpStatusException(HttpStatus.LOCKED,"Editor document is busy");
        } catch(InterruptedException interrupted){Thread.currentThread().interrupt();throw new IllegalStateException("Editor lock wait interrupted",interrupted);}
        try{return locked(target,operation,deadline);}finally{queue.unlock();}
    }
    private <T> T locked(String target, Operation<T> operation,long deadline) throws Exception {
        if(transactions!=null){
            var definition=new io.micronaut.transaction.TransactionDefinition(){
                public Propagation getPropagationBehavior(){return Propagation.REQUIRES_NEW;}
                public java.util.Optional<Isolation> getIsolationLevel(){return java.util.Optional.of(Isolation.READ_COMMITTED);}
                public java.util.Optional<Duration> getTimeout(){return java.util.Optional.of(Duration.ofSeconds(30));}
                public java.util.Optional<Boolean> isReadOnly(){return java.util.Optional.of(false);}
            };
            try{return transactions.execute(definition,status->{
                try{return acquired(status.getConnection(),target,operation,deadline);}catch(Exception failure){throw new LockFailure(failure);}
            });}catch(LockFailure failure){throw (Exception)failure.getCause();}
        }
        try (Connection connection = source.getConnection()) {
            connection.setAutoCommit(false);
            connection.setTransactionIsolation(Connection.TRANSACTION_READ_COMMITTED);
            try{T result=acquired(connection,target,operation,deadline);connection.commit();return result;}
            catch(Exception|Error failure){try{connection.rollback();}catch(SQLException rollback){failure.addSuppressed(rollback);}throw failure;}
        }
    }
    private static final class LockFailure extends RuntimeException { LockFailure(Exception cause){super(cause);} }
    private <T>T acquired(Connection connection,String target,Operation<T> operation,long deadline)throws Exception {
            if (!"PostgreSQL".equals(connection.getMetaData().getDatabaseProductName())) {
                LOG.warn("Editor lock rejected unsupported JDBC database product");
                throw new HttpStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Editor saving requires PostgreSQL coordination");
            }
            try {
                try (var statement = connection.prepareStatement("SELECT pg_try_advisory_xact_lock(?)")) {
                    statement.setQueryTimeout(2);
                    statement.setLong(1, key(target));
                    while (true) {
                        try (var result = statement.executeQuery()) {
                            if (!result.next()) throw new SQLException("Missing advisory lock result");
                            if (result.getBoolean(1)) break;
                        }
                        if (System.nanoTime() >= deadline) throw new HttpStatusException(HttpStatus.LOCKED, "Editor document is busy");
                        Thread.sleep(20);
                    }
                }
                T result = operation.run();
                return result;
            } catch (Exception | Error failure) {
                LOG.warn("Editor lock operation failed: class={}",failure.getClass().getName());
                if(failure instanceof SQLException sql)LOG.warn("Editor JDBC lock failed: class={}, sqlState={}, vendorCode={}",
                    sql.getClass().getName(),sql.getSQLState(),sql.getErrorCode());
                throw failure;
            }
    }
    static long key(String target) {
        try {
            return ByteBuffer.wrap(MessageDigest.getInstance("SHA-256")
                .digest(("amis-editor-v1\0" + target).getBytes(StandardCharsets.UTF_8))).getLong();
        } catch (java.security.NoSuchAlgorithmException impossible) { throw new IllegalStateException(impossible); }
    }
}

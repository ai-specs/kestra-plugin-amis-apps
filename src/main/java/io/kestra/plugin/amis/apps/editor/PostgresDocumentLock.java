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
        if(transactions!=null){
            var definition=new io.micronaut.transaction.TransactionDefinition(){
                public Propagation getPropagationBehavior(){return Propagation.REQUIRES_NEW;}
                public java.util.Optional<Isolation> getIsolationLevel(){return java.util.Optional.of(Isolation.READ_COMMITTED);}
                public java.util.Optional<Duration> getTimeout(){return java.util.Optional.of(Duration.ofSeconds(30));}
                public java.util.Optional<Boolean> isReadOnly(){return java.util.Optional.of(false);}
            };
            try{return transactions.execute(definition,status->{
                try{return acquired(status.getConnection(),target,operation);}catch(Exception failure){throw new LockFailure(failure);}
            });}catch(LockFailure failure){throw (Exception)failure.getCause();}
        }
        try (Connection connection = source.getConnection()) {
            connection.setAutoCommit(false);
            connection.setTransactionIsolation(Connection.TRANSACTION_READ_COMMITTED);
            try{T result=acquired(connection,target,operation);connection.commit();return result;}
            catch(Exception|Error failure){try{connection.rollback();}catch(SQLException rollback){failure.addSuppressed(rollback);}throw failure;}
        }
    }
    private static final class LockFailure extends RuntimeException { LockFailure(Exception cause){super(cause);} }
    private <T>T acquired(Connection connection,String target,Operation<T> operation)throws Exception {
            if (!"PostgreSQL".equals(connection.getMetaData().getDatabaseProductName())) {
                LOG.warn("Editor lock rejected unsupported JDBC database product");
                throw new HttpStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Editor saving requires PostgreSQL coordination");
            }
            try {
                long deadline = System.nanoTime() + timeout.toNanos();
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

package io.kestra.plugin.amis.apps.editor;

import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
import org.h2.jdbcx.JdbcDataSource;
import java.util.concurrent.*;

class H2DocumentLockTest {
    @Test void independentConnectionsSerializeAndReleaseAfterRollback() throws Exception {
        var source=new JdbcDataSource();
        source.setURL("jdbc:h2:mem:p3-lock-test;DB_CLOSE_DELAY=-1;LOCK_TIMEOUT=100");
        try(var setup=source.getConnection();var statement=setup.createStatement()) {
            statement.execute("CREATE TABLE editor_test_lock (id INTEGER PRIMARY KEY)");
            statement.execute("INSERT INTO editor_test_lock VALUES (1)");
        }
        try(var first=source.getConnection();var second=source.getConnection()) {
            first.setAutoCommit(false);second.setAutoCommit(false);
            try(var lock=first.createStatement()){lock.executeQuery("SELECT id FROM editor_test_lock WHERE id=1 FOR UPDATE").close();}
            try(var lock=second.createStatement()) {
                assertThrows(java.sql.SQLException.class,()->lock.executeQuery("SELECT id FROM editor_test_lock WHERE id=1 FOR UPDATE"));
                first.rollback();
                try(var result=lock.executeQuery("SELECT id FROM editor_test_lock WHERE id=1 FOR UPDATE")){assertTrue(result.next());}
            }
            second.rollback();
        }
        assertThrows(io.micronaut.http.exceptions.HttpStatusException.class,
            ()->new PostgresDocumentLock(source,java.time.Duration.ofSeconds(1)).withLock("test",()->"unexpected"));
    }
}

package io.kestra.plugin.amis.apps.editor;

public interface DocumentLock {
    <T> T withLock(String target, Operation<T> operation) throws Exception;
    @FunctionalInterface interface Operation<T> { T run() throws Exception; }
}

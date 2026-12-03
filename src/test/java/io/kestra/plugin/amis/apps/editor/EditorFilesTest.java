package io.kestra.plugin.amis.apps.editor;

import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import io.kestra.core.storages.*;
import io.micronaut.http.exceptions.HttpStatusException;
import java.io.ByteArrayInputStream;
import java.nio.file.Path;
import java.util.concurrent.*;
import java.util.concurrent.atomic.*;

class EditorFilesTest {
    @Test void directoryTargetMismatchCannotAcquireLockOrAccessStorage() {
        var factory=mock(NamespaceFactory.class);
        var acquired=new AtomicInteger();
        DocumentLock lock=new DocumentLock(){public <T>T withLock(String key,Operation<T> operation)throws Exception{acquired.incrementAndGet();return operation.run();}};
        var files=new EditorFiles(factory,lock);
        var target=new EditorFiles.Target(null,"company","company","/allowed/placeholder.json");
        assertEquals(400,assertThrows(HttpStatusException.class,()->files.createDirectory(target,"/different")).getStatus().getCode());
        assertEquals(0,acquired.get());verifyNoInteractions(factory);
    }
    @Test void fileCreationUsesNoOverwriteAndReadsBackExactBytes() throws Exception {
        var factory=mock(NamespaceFactory.class);var namespace=mock(Namespace.class);
        when(factory.of(null,"company")).thenReturn(namespace);
        when(namespace.get(Path.of("/page.json"))).thenReturn(NamespaceFile.of("company","/page.json",1));
        when(namespace.getFileContent(any(NamespaceFile.class))).thenReturn(new ByteArrayInputStream(ORIGINAL));
        DocumentLock lock=new DocumentLock(){public <T>T withLock(String key,Operation<T> operation)throws Exception{return operation.run();}};
        var files=new EditorFiles(factory,lock);
        var created=files.create(new EditorFiles.Target(null,"company","company","/page.json"),ORIGINAL);
        assertEquals(new String(ORIGINAL),created.text());
        verify(namespace).putFile(eq(Path.of("/page.json")),any(java.io.InputStream.class),eq(Namespace.Conflicts.ERROR));
        assertEquals(new EditorFiles.Entry("/folder",true),files.createDirectory(new EditorFiles.Target(null,"company","company","/folder/placeholder.json"),"/folder"));
        verify(namespace).createDirectory(Path.of("/folder"));
    }
    @Test void creationRefusesExistingTargetsAndParentWritesWithoutStorageChanges() throws Exception {
        var factory=mock(NamespaceFactory.class);var namespace=mock(Namespace.class);
        when(factory.of(null,"company")).thenReturn(namespace);
        DocumentLock lock=new DocumentLock(){public <T>T withLock(String key,Operation<T> operation)throws Exception{return operation.run();}};
        var files=new EditorFiles(factory,lock);
        var target=new EditorFiles.Target(null,"company","company","/page.json");
        when(namespace.exists(Path.of("/page.json"))).thenReturn(true);
        assertEquals(409,assertThrows(HttpStatusException.class,()->files.create(target,ORIGINAL)).getStatus().getCode());
        when(namespace.exists(Path.of("/pages"))).thenReturn(true);
        var directory=new EditorFiles.Target(null,"company","company","/pages/placeholder.json");
        assertEquals(409,assertThrows(HttpStatusException.class,()->files.createDirectory(directory,"/pages")).getStatus().getCode());
        assertEquals(400,assertThrows(HttpStatusException.class,()->files.createDirectory(target,"/pages")).getStatus().getCode());
        var parent=new EditorFiles.Target(null,"company.team","company","/page.json");
        assertEquals(403,assertThrows(HttpStatusException.class,()->files.create(parent,ORIGINAL)).getStatus().getCode());
        assertEquals(403,assertThrows(HttpStatusException.class,()->files.createDirectory(parent,"/pages")).getStatus().getCode());
        verify(namespace,never()).putFile(any(Path.class),any(java.io.InputStream.class),any(Namespace.Conflicts.class));
        verify(namespace,never()).createDirectory(any(Path.class));
    }
    @Test void treeSynthesizesDirectDirectoriesFromExistingDescendants() throws Exception {
        var factory=mock(NamespaceFactory.class);var namespace=mock(Namespace.class);when(factory.of(null,"company")).thenReturn(namespace);
        var home=io.kestra.core.models.namespaces.files.NamespaceFileMetadata.builder().namespace("company").path("/pages/home.json").revision(1).last(true).build();
        when(namespace.children("/",true)).thenReturn(java.util.List.of(home));
        when(namespace.children("/pages",true)).thenReturn(java.util.List.of(home));
        var files=new EditorFiles(factory,null);
        assertEquals(java.util.List.of(new EditorFiles.Entry("/pages",true)),files.tree(null,"company","company","/"));
        assertEquals(java.util.List.of(new EditorFiles.Entry("/pages/home.json",false)),files.tree(null,"company","company","/pages"));
        when(namespace.children("/",true)).thenReturn(java.util.Collections.nCopies(501,home));
        assertEquals(413,assertThrows(HttpStatusException.class,()->files.tree(null,"company","company","/")).getStatus().getCode());
        verify(namespace,never()).getFileContent(any(NamespaceFile.class));
    }
    private static final byte[] ORIGINAL = "{\"type\":\"page\",\"title\":\"before\"}".getBytes();
    @Test void concurrentSameVersionHasExactlyOneWinner() throws Exception {
        var factory=mock(NamespaceFactory.class);
        var namespace=mock(Namespace.class);
        when(factory.of(null,"company")).thenReturn(namespace);
        var revision=new AtomicInteger(1);
        var content=new AtomicReference<>(ORIGINAL);
        when(namespace.get(Path.of("/page.json"))).thenAnswer(call->NamespaceFile.of("company","/page.json",revision.get()));
        when(namespace.getFileContent(any(NamespaceFile.class))).thenAnswer(call->new ByteArrayInputStream(content.get()));
        when(namespace.putFile(any(Path.class),any(java.io.InputStream.class))).thenAnswer(call->{
            content.set(((java.io.InputStream)call.getArgument(1)).readAllBytes());revision.incrementAndGet();return java.util.List.of();
        });
        var mutex=new Object();
        DocumentLock lock=new DocumentLock(){public <T>T withLock(String key,Operation<T> operation)throws Exception{synchronized(mutex){return operation.run();}}};
        var files=new EditorFiles(factory,lock);
        var target=new EditorFiles.Target(null,"company","company","/page.json");
        String version=files.open(target).etag();
        var start=new CyclicBarrier(2);var won=new AtomicInteger();var stale=new AtomicInteger();
        try(var pool=Executors.newFixedThreadPool(2)){
            var tasks=new java.util.ArrayList<Future<?>>();
            for(String title:java.util.List.of("A","B"))tasks.add(pool.submit(()->{
                try{start.await();files.save(target,version,("{\"type\":\"page\",\"title\":\""+title+"\"}").getBytes());won.incrementAndGet();}
                catch(HttpStatusException failure){assertEquals(412,failure.getStatus().getCode());stale.incrementAndGet();}
                catch(Exception failure){throw new RuntimeException(failure);}
            }));
            for(var task:tasks)task.get();
        }
        assertEquals(1,won.get());assertEquals(1,stale.get());assertEquals(2,revision.get());
        verify(namespace,times(1)).putFile(any(Path.class),any(java.io.InputStream.class));
    }
    @Test void parentAndInvalidTargetsCannotWrite() throws Exception {
        var factory=mock(NamespaceFactory.class);
        var files=new EditorFiles(factory,null);
        var parent=new EditorFiles.Target(null,"company.team","company","/page.json");
        assertEquals(403,assertThrows(HttpStatusException.class,()->files.save(parent,null,ORIGINAL)).getStatus().getCode());
        assertThrows(HttpStatusException.class,()->new EditorFiles.Target(null,"company.team","other","/page.json"));
        assertThrows(IllegalArgumentException.class,()->new EditorFiles.Target(null,"company","company","/../page.json"));
        verifyNoInteractions(factory);
    }
    @Test void missingAndMalformedPreconditionsCannotWrite() {
        var factory=mock(NamespaceFactory.class);var files=new EditorFiles(factory,null);
        var target=new EditorFiles.Target(null,"company","company","/page.json");
        assertEquals(428,assertThrows(HttpStatusException.class,()->files.save(target,null,ORIGINAL)).getStatus().getCode());
        assertEquals(400,assertThrows(HttpStatusException.class,()->files.save(target,"*",ORIGINAL)).getStatus().getCode());
        verifyNoInteractions(factory);
    }
    @Test void advisoryKeyIsStableAndTargetBound() {
        assertEquals(PostgresDocumentLock.key("company\0/a.json"),PostgresDocumentLock.key("company\0/a.json"));
        assertNotEquals(PostgresDocumentLock.key("company\0/a.json"),PostgresDocumentLock.key("company\0/b.json"));
    }
}

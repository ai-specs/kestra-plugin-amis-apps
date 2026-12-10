package io.kestra.plugin.amis.apps.editor;

import io.kestra.core.models.flows.Flow;
import io.kestra.core.runners.ProcessedFlow;
import io.kestra.core.serializers.YamlParser;
import io.kestra.plugin.amis.apps.runtime.PageDocument;
import io.kestra.plugin.amis.apps.runtime.PublishedFlowAccess;
import io.kestra.plugin.amis.apps.runtime.RouteDeclarations;
import io.kestra.plugin.amis.apps.runtime.RuntimeAssets;
import io.kestra.webserver.rbac.RbacConfiguration;
import io.kestra.webserver.rbac.TypedAuthorization;
import io.kestra.webserver.rbac.TypedAuthorizationGate;
import io.micronaut.http.HttpRequest;
import io.micronaut.http.HttpStatus;
import io.micronaut.http.exceptions.HttpStatusException;
import io.micronaut.security.authentication.Authentication;
import org.junit.jupiter.api.Test;
import org.reactivestreams.Publisher;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

import java.util.function.Supplier;

import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class EditorFileAuthorizationTest {
    @Test
    void fileAndTreeCannotReadParentNamespaces() {
        var namespaceFactory=mock(io.kestra.core.storages.NamespaceFactory.class);
        var handler=handler(namespaceFactory);
        for(String kind:java.util.List.of("file","tree")){
            var request=HttpRequest.GET("/company.team/app/editor-api/"+kind+"?namespace=company&path=/page.json");
            var failure=assertThrows(HttpStatusException.class,()->handle(handler,request,"editor-api/"+kind));
            assertEquals(HttpStatus.FORBIDDEN,failure.getStatus());
        }
        verifyNoInteractions(namespaceFactory);
    }

    @Test
    void everyEditorGateSeesTheRolesOfTheRequest() throws Exception{
        var gate=mock(TypedAuthorizationGate.class);
        when(gate.evaluationEnabled()).thenReturn(true);
        var owners=new java.util.concurrent.CopyOnWriteArrayList<io.kestra.webserver.rbac.RbacAuthorizer.Principal>();
        var identities=new java.util.concurrent.CopyOnWriteArrayList<io.kestra.webserver.rbac.RbacAuthorizer.Principal>();
        var operations=new java.util.concurrent.CopyOnWriteArrayList<TypedAuthorization.Operation>();
        when(gate.authorize(any(),any())).thenAnswer(invocation -> {
            identities.add(invocation.getArgument(0));operations.add(invocation.getArgument(1));
            return Mono.just(TypedAuthorization.Decision.allow(TypedAuthorization.QueryDomain.unrestricted()));
        });
        doAnswer(invocation -> {owners.add(invocation.getArgument(0));return Flux.defer((Supplier<? extends Publisher<Object>>)invocation.getArgument(2));})
            .when(gate).boundary(any(),eq("main"),any());
        when(gate.finishCurrent()).thenReturn(Mono.empty());
        var namespaces=mock(io.kestra.core.storages.NamespaceFactory.class);
        var namespace=mock(io.kestra.core.storages.Namespace.class);
        when(namespaces.of(isNull(),eq("company.team"))).thenReturn(namespace);
        when(namespace.get(any(java.nio.file.Path.class))).thenReturn(io.kestra.core.storages.NamespaceFile.of("company.team",java.nio.file.Path.of("/pages/home.json"),3));
        when(namespace.getFileContent(any(io.kestra.core.storages.NamespaceFile.class))).thenReturn(new java.io.ByteArrayInputStream("{\"type\":\"page\"}".getBytes(java.nio.charset.StandardCharsets.UTF_8)));
        var handler=new EditorHandler(gate,new RbacConfiguration(true,true),namespaces,
            ()-> { throw new AssertionError("Data source must not be accessed"); },mock(RuntimeAssets.class),mock(PageDocument.class));
        var request=HttpRequest.GET("/company.team/app/editor-api/file?namespace=company.team&path=/pages/home.json");
        var response=handler.handle(request,Authentication.build("editor-user",java.util.List.of("schema-editor")),snapshot(),"editor-api/file").block();
        assertEquals(HttpStatus.OK,response.getStatus());
        // The management operations are the same as before; the identity that opens them now carries the request roles.
        assertEquals(java.util.List.of(TypedAuthorization.Resource.FLOW,TypedAuthorization.Resource.NAMESPACE_FILE,
            TypedAuthorization.Resource.NAMESPACE_FILE),operations.stream().map(TypedAuthorization.Operation::resource).toList());
        assertEquals(1,owners.size());
        assertEquals(3,identities.size());
        for(var identity:owners)assertEquals("editor-user",identity.subject());
        for(var identity:owners)assertEquals(java.util.Set.of("schema-editor"),java.util.Set.copyOf(identity.roles()));
        for(var identity:identities)assertEquals(java.util.Set.of("schema-editor"),java.util.Set.copyOf(identity.roles()));
    }

    @Test void treeUsesFlowDeclarationAndExactListReadIntersectionBeforeStorage()throws Exception {
        var namespaces=mock(io.kestra.core.storages.NamespaceFactory.class);
        var files=mock(io.kestra.core.storages.Namespace.class);
        when(namespaces.of(isNull(),eq("company.team"))).thenReturn(files);
        var gate=mock(TypedAuthorizationGate.class);
        when(gate.evaluationEnabled()).thenReturn(true);
        var listScope=new TypedAuthorization.QueryDomain(java.util.List.of("company.team"),java.util.List.of(),java.util.List.of(),true,true,
            TypedAuthorization.DomainKind.RESTRICTED,java.util.List.of(new TypedAuthorization.QueryDomain.ResourceDomain(java.util.List.of("company.team"),
                java.util.List.of(),java.util.List.of(),java.util.List.of("/pages/home.json","/missing.json","/read-denied/secret.json","/undeclared/other.json"))));
        when(gate.authorize(any(),any())).thenAnswer(call->{
            TypedAuthorization.Operation operation=call.getArgument(1);
            if(operation.action()==TypedAuthorization.Action.LIST)return Mono.just(TypedAuthorization.Decision.allow(listScope));
            if("/read-denied/secret.json".equals(operation.resourceId()))return Mono.just(TypedAuthorization.Decision.deny("read denied"));
            return Mono.just(TypedAuthorization.Decision.allow(TypedAuthorization.QueryDomain.unrestricted()));
        });
        doAnswer(call->Flux.defer((Supplier<? extends Publisher<Object>>)call.getArgument(2))).when(gate).boundary(any(),eq("main"),any());
        when(gate.finishCurrent()).thenReturn(Mono.empty());
        when(files.children("/",true)).thenReturn(java.util.stream.Stream.of("/pages/home.json","/list-denied/hidden.json","/read-denied/secret.json","/undeclared/other.json")
            .map(path->io.kestra.core.models.namespaces.files.NamespaceFileMetadata.builder().namespace("company.team").path(path).revision(1).last(true).build()).toList());
        var metadata=mock(io.kestra.core.storages.FileAttributes.class);
        when(metadata.getType()).thenReturn(io.kestra.core.storages.FileAttributes.FileType.File);
        when(files.getFileMetadata(java.nio.file.Path.of("/pages/home.json"))).thenReturn(metadata);
        when(files.getFileMetadata(java.nio.file.Path.of("/missing.json"))).thenThrow(new java.io.FileNotFoundException());
        var handler=new EditorHandler(gate,new RbacConfiguration(true,true),namespaces,
            ()->{throw new AssertionError("tree must not write");},mock(RuntimeAssets.class),mock(PageDocument.class));
        assertTree(handler,"/",java.util.List.of(new EditorFiles.Entry("/pages",true)));
        assertTree(handler,"/pages",java.util.List.of(new EditorFiles.Entry("/pages/home.json",false)));
        assertTree(handler,"/list-denied",java.util.List.of());
        org.mockito.Mockito.verify(files,org.mockito.Mockito.never()).children(any(),org.mockito.ArgumentMatchers.anyBoolean());
        for(String path:java.util.List.of("/list-denied/hidden.json","/read-denied/secret.json","/undeclared/other.json"))
            org.mockito.Mockito.verify(files,org.mockito.Mockito.never()).getFileMetadata(java.nio.file.Path.of(path));
    }

    private static void assertTree(EditorHandler handler,String path,java.util.List<EditorFiles.Entry> expected) {
        var request=HttpRequest.GET("/company.team/app/editor-api/tree?namespace=company.team&path="+path);
        var response=handler.handle(request,Authentication.build("editor-user"),snapshot("""
            namespace: company.team
            id: app
            revision: 1
            triggers:
              - {id: home-page, type: io.kestra.plugin.amis.apps.PageTrigger, pageId: home, html: 'nsfile:///pages/home.html'}
              - {id: absent-page, type: io.kestra.plugin.amis.apps.PageTrigger, pageId: absent, html: 'nsfile:///missing.html'}
              - {id: hidden-page, type: io.kestra.plugin.amis.apps.PageTrigger, pageId: hidden, html: 'nsfile:///list-denied/hidden.html'}
              - {id: secret-page, type: io.kestra.plugin.amis.apps.PageTrigger, pageId: secret, html: 'nsfile:///read-denied/secret.html'}
            """),"editor-api/tree").block();
        assertEquals(HttpStatus.OK,response.getStatus());
        assertEquals(expected,response.body());
    }

    private static EditorHandler handler(io.kestra.core.storages.NamespaceFactory namespaceFactory) {
        var gate=mock(TypedAuthorizationGate.class);
        org.mockito.Mockito.when(gate.evaluationEnabled()).thenReturn(true);
        org.mockito.Mockito.when(gate.authorize(any(),any())).thenAnswer(invocation -> {
            var operation=(TypedAuthorization.Operation)invocation.getArgument(1);
            return Mono.just(TypedAuthorization.Decision.allow(TypedAuthorization.QueryDomain.unrestricted()));
        });
        doAnswer(invocation -> Flux.defer((Supplier<? extends Publisher<Object>>)invocation.getArgument(2)))
            .when(gate).boundary(any(),eq("main"),any());
        org.mockito.Mockito.when(gate.finishCurrent()).thenReturn(Mono.empty());
        return new EditorHandler(gate,new RbacConfiguration(true,true),namespaceFactory,
            ()-> { throw new AssertionError("Data source must not be accessed"); },mock(RuntimeAssets.class),mock(PageDocument.class));
    }

    private static Object handle(EditorHandler handler,HttpRequest<?> request,String kind) {
        return handler.handle(request,Authentication.build("editor-user"),snapshot(),kind).block();
    }

    private static PublishedFlowAccess.Snapshot snapshot() {
        return snapshot("""
            namespace: company.team
            id: app
            revision: 1
            triggers:
              - id: page-home
                type: io.kestra.plugin.amis.apps.PageTrigger
                pageId: home
                html: nsfile:///home.html
            """);
    }

    private static PublishedFlowAccess.Snapshot snapshot(String yaml) {
        Flow flow=new YamlParser().parse(yaml,Flow.class);
        return new PublishedFlowAccess.Snapshot(
            ProcessedFlow.of(io.kestra.core.services.FlowParsingService.toFlowWithSource(flow)),
            RouteDeclarations.from(flow));
    }
}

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
import io.micronaut.http.MutableHttpResponse;
import io.micronaut.http.exceptions.HttpStatusException;
import io.micronaut.security.authentication.Authentication;
import org.junit.jupiter.api.Test;
import org.reactivestreams.Publisher;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

import java.util.function.Supplier;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.spy;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class EditorCreateAuthorizationTest {
    @Test
    void ordinaryFileAndTreeCannotReadParentNamespaces() {
        var factory=mock(io.kestra.core.storages.NamespaceFactory.class);
        var handler=handler(deniedCreateGate(),factory);
        for(String kind:java.util.List.of("file","tree")){
            var request=HttpRequest.GET("/company.team/app/editor-api/"+kind+"?namespace=company&path=/page.json");
            assertStatus(HttpStatus.FORBIDDEN,()->handle(handler,request,"editor-api/"+kind));
        }
        verifyNoInteractions(factory);
    }

    @Test
    void referencedParentReadRequiresBothSourceAndTargetRead() throws Exception {
        var factory=mock(io.kestra.core.storages.NamespaceFactory.class);
        var source=mock(io.kestra.core.storages.Namespace.class);
        var parent=mock(io.kestra.core.storages.Namespace.class);
        when(factory.of(null,"company.team")).thenReturn(source);
        when(factory.of(null,"company")).thenReturn(parent);
        var sourceFile=io.kestra.core.storages.NamespaceFile.of("company.team","/page.json",1);
        var parentFile=io.kestra.core.storages.NamespaceFile.of("company","/layout.json",1);
        when(source.get(java.nio.file.Path.of("/page.json"))).thenReturn(sourceFile);
        when(parent.get(java.nio.file.Path.of("/layout.json"))).thenReturn(parentFile);
        when(source.getFileContent(sourceFile)).thenAnswer(call->new java.io.ByteArrayInputStream(
            "{\"type\":\"page\",\"definitions\":{\"layout\":{\"$ref\":\"nsfile:///layout.json\"}}}".getBytes(java.nio.charset.StandardCharsets.UTF_8)));
        when(parent.getFileContent(parentFile)).thenAnswer(call->new java.io.ByteArrayInputStream(
            "{\"type\":\"page\",\"title\":\"Parent layout\"}".getBytes(java.nio.charset.StandardCharsets.UTF_8)));
        var gate=deniedCreateGate();
        var request=HttpRequest.GET("/company.team/app/editor-api/related-file?namespace=company&path=/layout.json&sourcePath=/page.json");
        var response=handle(handler(gate,factory),request,"editor-api/related-file");
        assertEquals(HttpStatus.OK,response.getStatus());
        var body=(java.util.Map<?,?>)response.body();
        assertEquals(true,body.get("readonly"));assertEquals(false,body.get("canWrite"));
        assertEquals("company",body.get("namespace"));
        verify(gate).authorize(any(),argThat(operation->operation.resource()==TypedAuthorization.Resource.NAMESPACE_FILE
            &&operation.action()==TypedAuthorization.Action.READ&&"company.team".equals(operation.namespace())&&"/page.json".equals(operation.resourceId())));
        verify(gate).authorize(any(),argThat(operation->operation.resource()==TypedAuthorization.Resource.NAMESPACE_FILE
            &&operation.action()==TypedAuthorization.Action.READ&&"company".equals(operation.namespace())&&"/layout.json".equals(operation.resourceId())));
    }

    @Test
    void unrelatedParentFileIsDeniedBeforeTargetStorageAccess() throws Exception {
        var factory=mock(io.kestra.core.storages.NamespaceFactory.class);
        var source=mock(io.kestra.core.storages.Namespace.class);
        when(factory.of(null,"company.team")).thenReturn(source);
        var file=io.kestra.core.storages.NamespaceFile.of("company.team","/page.json",1);
        when(source.get(java.nio.file.Path.of("/page.json"))).thenReturn(file);
        when(source.getFileContent(file)).thenAnswer(call->new java.io.ByteArrayInputStream("{\"type\":\"page\"}".getBytes(java.nio.charset.StandardCharsets.UTF_8)));
        var request=HttpRequest.GET("/company.team/app/editor-api/related-file?namespace=company&path=/unrelated.json&sourcePath=/page.json");
        assertStatus(HttpStatus.FORBIDDEN,()->handle(handler(deniedCreateGate(),factory),request,"editor-api/related-file"));
        verify(factory,never()).of(null,"company");
    }

    @Test
    void siblingNamespaceCannotBeOpenedAsRelatedResource() {
        var factory=mock(io.kestra.core.storages.NamespaceFactory.class);
        var request=HttpRequest.GET("/company.team/app/editor-api/related-file?namespace=company2&path=/layout.json&sourcePath=/page.json");
        assertStatus(HttpStatus.FORBIDDEN,()->handle(handler(deniedCreateGate(),factory),request,"editor-api/related-file"));
        verifyNoInteractions(factory);
    }

    @Test
    void unsavedClientReferenceCannotAuthorizeRelatedResource() throws Exception {
        var factory=mock(io.kestra.core.storages.NamespaceFactory.class);
        var source=mock(io.kestra.core.storages.Namespace.class);
        when(factory.of(null,"company.team")).thenReturn(source);
        var file=io.kestra.core.storages.NamespaceFile.of("company.team","/page.json",1);
        when(source.get(java.nio.file.Path.of("/page.json"))).thenReturn(file);
        when(source.getFileContent(file)).thenAnswer(call->new java.io.ByteArrayInputStream("{\"type\":\"page\"}".getBytes(java.nio.charset.StandardCharsets.UTF_8)));
        var request=HttpRequest.GET("/company.team/app/editor-api/related-file?namespace=company&path=/layout.json&sourcePath=/page.json&draft=%7B%22%24ref%22%3A%22nsfile%3A%2F%2F%2Flayout.json%22%7D");
        assertStatus(HttpStatus.FORBIDDEN,()->handle(handler(deniedCreateGate(),factory),request,"editor-api/related-file"));
        verify(factory,never()).of(null,"company");
    }

    @Test
    void relatedSourceReadDenialCannotAccessAnyFileStorage() {
        var factory=mock(io.kestra.core.storages.NamespaceFactory.class);
        var gate=deniedCreateGate();
        doAnswer(call->{
            var operation=(TypedAuthorization.Operation)call.getArgument(1);
            return Mono.just(operation.resource()==TypedAuthorization.Resource.NAMESPACE_FILE
                ?TypedAuthorization.Decision.deny("file read denied")
                :TypedAuthorization.Decision.allow(TypedAuthorization.QueryDomain.unrestricted()));
        }).when(gate).authorize(any(),any());
        var request=HttpRequest.GET("/company.team/app/editor-api/related-file?namespace=company&path=/layout.json&sourcePath=/page.json");
        assertStatus(HttpStatus.FORBIDDEN,()->handle(handler(gate,factory),request,"editor-api/related-file"));
        verifyNoInteractions(factory);
    }

    @Test
    void relatedTargetReadDenialCannotReadParentStorage() throws Exception {
        var factory=mock(io.kestra.core.storages.NamespaceFactory.class);
        var source=mock(io.kestra.core.storages.Namespace.class);
        when(factory.of(null,"company.team")).thenReturn(source);
        var file=io.kestra.core.storages.NamespaceFile.of("company.team","/page.json",1);
        when(source.get(java.nio.file.Path.of("/page.json"))).thenReturn(file);
        when(source.getFileContent(file)).thenAnswer(call->new java.io.ByteArrayInputStream(
            "{\"type\":\"page\",\"definitions\":{\"layout\":{\"$ref\":\"nsfile:///layout.json\"}}}".getBytes(java.nio.charset.StandardCharsets.UTF_8)));
        var gate=deniedCreateGate();
        doAnswer(call->{
            var operation=(TypedAuthorization.Operation)call.getArgument(1);
            return Mono.just(operation.resource()==TypedAuthorization.Resource.NAMESPACE_FILE&&"company".equals(operation.namespace())
                ?TypedAuthorization.Decision.deny("parent read denied")
                :TypedAuthorization.Decision.allow(TypedAuthorization.QueryDomain.unrestricted()));
        }).when(gate).authorize(any(),any());
        var request=HttpRequest.GET("/company.team/app/editor-api/related-file?namespace=company&path=/layout.json&sourcePath=/page.json");
        assertStatus(HttpStatus.FORBIDDEN,()->handle(handler(gate,factory),request,"editor-api/related-file"));
        verify(factory,never()).of(null,"company");
    }

    @Test
    void fileCreateDeniedBeforeReadingBodyOrOpeningNamespace() {
        var namespaceFactory = mock(io.kestra.core.storages.NamespaceFactory.class);
        var gate = deniedCreateGate();
        var handler = handler(gate, namespaceFactory);
        var request = spy(HttpRequest.POST(
            "/company.team/app/editor-api/file?namespace=company.team&path=/new.json",
            "{\"type\":\"page\"}".getBytes(java.nio.charset.StandardCharsets.UTF_8))
            .contentType("application/json"));

        assertStatus(HttpStatus.FORBIDDEN, () -> handle(handler, request, "editor-api/file"));
        verifyNoInteractions(namespaceFactory);
        verify(request, never()).getBody(byte[].class);
        verify(request, never()).getBody();
        verify(gate).authorize(any(), argThat(operation ->
            operation.resource() == TypedAuthorization.Resource.NAMESPACE_FILE
                && operation.action() == TypedAuthorization.Action.CREATE
                && "company.team".equals(operation.namespace())
                && "/new.json".equals(operation.resourceId())
                && operation.sideEffect() == TypedAuthorization.SideEffect.STORAGE_WRITE));
    }

    @Test
    void directoryCreateDeniedBeforeOpeningNamespace() {
        var namespaceFactory = mock(io.kestra.core.storages.NamespaceFactory.class);
        var gate = deniedCreateGate();
        var handler = handler(gate, namespaceFactory);
        var request = HttpRequest.POST(
            "/company.team/app/editor-api/directory?namespace=company.team&path=/new-directory",
            new Object());

        assertStatus(HttpStatus.FORBIDDEN, () -> handle(handler, request, "editor-api/directory"));
        verifyNoInteractions(namespaceFactory);
        verify(gate).authorize(any(), argThat(operation ->
            operation.resource() == TypedAuthorization.Resource.NAMESPACE_FILE
                && operation.action() == TypedAuthorization.Action.CREATE
                && "company.team".equals(operation.namespace())
                && "/new-directory".equals(operation.resourceId())
                && operation.sideEffect() == TypedAuthorization.SideEffect.STORAGE_WRITE));
    }

    @Test
    void parentFileCreateDeniedBeforeCreateAuthorizationOrStorage() {
        var namespaceFactory = mock(io.kestra.core.storages.NamespaceFactory.class);
        var gate = deniedCreateGate();
        var handler = handler(gate, namespaceFactory);
        var request = spy(HttpRequest.POST(
            "/company.team/app/editor-api/file?namespace=company&path=/parent.json",
            "{\"type\":\"page\"}".getBytes(java.nio.charset.StandardCharsets.UTF_8))
            .contentType("application/json"));

        assertStatus(HttpStatus.FORBIDDEN, () -> handle(handler, request, "editor-api/file"));
        verifyNoInteractions(namespaceFactory);
        verify(request, never()).getBody(byte[].class);
        verify(request, never()).getBody();
        verify(gate).authorize(any(), argThat(operation -> operation.action() == TypedAuthorization.Action.READ));
        verify(gate, never()).authorize(any(), argThat(operation -> operation.action() == TypedAuthorization.Action.CREATE));
    }

    @Test
    void parentDirectoryCreateDeniedBeforeCreateAuthorizationOrStorage() {
        var namespaceFactory = mock(io.kestra.core.storages.NamespaceFactory.class);
        var gate = deniedCreateGate();
        var handler = handler(gate, namespaceFactory);
        var request = HttpRequest.POST(
            "/company.team/app/editor-api/directory?namespace=company&path=/parent",
            new Object());

        assertStatus(HttpStatus.FORBIDDEN, () -> handle(handler, request, "editor-api/directory"));
        verifyNoInteractions(namespaceFactory);
        verify(gate).authorize(any(), argThat(operation -> operation.action() == TypedAuthorization.Action.READ));
        verify(gate, never()).authorize(any(), argThat(operation -> operation.action() == TypedAuthorization.Action.CREATE));
    }

    private static TypedAuthorizationGate deniedCreateGate() {
        var gate = mock(TypedAuthorizationGate.class);
        when(gate.evaluationEnabled()).thenReturn(true);
        when(gate.authorize(any(), any())).thenAnswer(invocation -> {
            var operation = (TypedAuthorization.Operation) invocation.getArgument(1);
            return Mono.just(operation.action() == TypedAuthorization.Action.CREATE
                ? TypedAuthorization.Decision.deny("create denied")
                : TypedAuthorization.Decision.allow(TypedAuthorization.QueryDomain.unrestricted()));
        });
        doAnswer(invocation -> Flux.defer((Supplier<? extends Publisher<Object>>) invocation.getArgument(2)))
            .when(gate).boundary(any(), eq("main"), any());
        when(gate.finishCurrent()).thenReturn(Mono.empty());
        return gate;
    }

    private static EditorHandler handler(TypedAuthorizationGate gate,
                                         io.kestra.core.storages.NamespaceFactory namespaceFactory) {
        return new EditorHandler(gate, new RbacConfiguration(true, true), namespaceFactory,
            () -> { throw new AssertionError("Data source must not be accessed"); }, mock(RuntimeAssets.class), mock(PageDocument.class));
    }

    private static MutableHttpResponse<?> handle(EditorHandler handler, HttpRequest<?> request, String kind) {
        return handler.handle(request, Authentication.build("editor-user"), snapshot(), kind).block();
    }

    private static PublishedFlowAccess.Snapshot snapshot() {
        Flow flow = new YamlParser().parse("namespace: company.team\n"
            + "id: app\nrevision: 1\ntriggers:\n"
            + "  - id: page-home\n"
            + "    type: io.kestra.plugin.amis.apps.PageTrigger\n"
            + "    pageId: home\n"
            + "    schema: nsfile:///home.json\n", Flow.class);
        return new PublishedFlowAccess.Snapshot(
            ProcessedFlow.of(io.kestra.core.services.FlowParsingService.toFlowWithSource(flow)),
            RouteDeclarations.from(flow));
    }

    private static void assertStatus(HttpStatus expected, Runnable action) {
        var failure = assertThrows(HttpStatusException.class, action::run);
        assertEquals(expected, failure.getStatus());
    }

}

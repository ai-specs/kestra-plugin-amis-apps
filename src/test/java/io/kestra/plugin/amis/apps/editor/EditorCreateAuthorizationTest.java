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

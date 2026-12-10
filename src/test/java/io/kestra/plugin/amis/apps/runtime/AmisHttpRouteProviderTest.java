package io.kestra.plugin.amis.apps.runtime;

import io.kestra.core.models.executions.Execution;
import io.kestra.core.models.flows.Flow;
import io.kestra.core.runners.ProcessedFlow;
import io.kestra.core.serializers.YamlParser;
import io.kestra.plugin.amis.apps.ApiTrigger;
import io.kestra.plugin.amis.apps.domain.ApiConfiguration;
import io.kestra.webserver.rbac.HttpExtensionRouteProviderV1;
import io.micronaut.http.HttpMethod;
import io.micronaut.http.HttpRequest;
import io.micronaut.http.HttpStatus;
import io.micronaut.http.MediaType;
import io.micronaut.http.MutableHttpResponse;
import io.micronaut.http.ServerHttpRequest;
import io.micronaut.http.body.CloseableByteBody;
import io.micronaut.http.exceptions.HttpStatusException;
import io.micronaut.http.cookie.Cookie;
import io.micronaut.http.cookie.SameSite;
import io.micronaut.security.authentication.Authentication;
import io.micronaut.security.csrf.CsrfConfiguration;
import io.micronaut.security.csrf.generator.CsrfTokenGenerator;
import io.micronaut.security.csrf.validator.CsrfTokenValidator;
import org.junit.jupiter.api.Test;
import reactor.core.publisher.Mono;
import reactor.core.publisher.MonoSink;

import java.time.Instant;
import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.net.URI;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Supplier;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class AmisHttpRouteProviderTest {
    @Test
    void matchesPagesSchemasAssetsApisAndPollWithExactMethods() {
        AmisHttpRouteProvider provider = provider(snapshot(flow(false, false)), 2);
        assertTarget(provider, HttpMethod.GET, "/company.demo/greeting-app/home", true);
        assertTarget(provider, HttpMethod.GET, "/company.demo/greeting-app/", true);
        assertTarget(provider, HttpMethod.GET, "/company.demo/greeting-app/index", true);
        assertTarget(provider, HttpMethod.GET, "/company.demo/greeting-app/bootstrap", false);
        assertTarget(provider, HttpMethod.GET, "/company.demo/greeting-app/schemas/home", false);
        assertTarget(provider, HttpMethod.GET, "/company.demo/greeting-app/schemas/p1/home.json", false);
        assertTarget(provider, HttpMethod.GET, "/company.demo/greeting-app/assets/index.js", false);
        assertTarget(provider, HttpMethod.HEAD, "/company.demo/greeting-app/assets/index.js", false);
        assertTarget(provider, HttpMethod.POST, "/company.demo/greeting-app/apis/greet", false);
        assertTarget(provider, HttpMethod.GET, "/company.demo/greeting-app/apis/greet/executions/execution123", false);
        for (String path : new String[] {"/company.demo/greeting-app/pages/home", "/company.demo/greeting-app/home/",
            "/company.demo/greeting-app/%68ome", "/company.demo/greeting-app/../home", "/company.demo/greeting-app//home",
            "/company.demo/greeting-app", "/company.demo/greeting-app/schemas/home/", "/company.demo/greeting-app/schemas/p1/home",
            "/company.demo/greeting-app/schemas/../home.json", "/ui/login"}) {
            assertTrue(provider.match(HttpMethod.GET, path).isEmpty(), path);
        }
        assertTrue(provider.match(HttpMethod.POST, "/company.demo/greeting-app/home").isEmpty());
        assertTrue(provider.match(HttpMethod.POST, "/company.demo/greeting-app/bootstrap").isEmpty());
        assertTrue(provider.match(HttpMethod.GET, "/company.demo/greeting-app/apis/greet").isEmpty());
    }

    @Test void bootstrapDispatchReturnsPublishedDeclarationsAndServerLimitsWithoutReadingFiles() throws Exception {
        String source = "namespace: company.demo\nid: greeting-app\nrevision: 7\ntriggers:\n"
            + "  - id: page-home\n    type: io.kestra.plugin.amis.apps.PageTrigger\n    pageId: home\n    html: nsfile:///home.html\n"
            + "  - id: page-index\n    type: io.kestra.plugin.amis.apps.PageTrigger\n    pageId: index\n    html: nsfile:///index.html\n"
            + "  - id: page-hidden\n    type: io.kestra.plugin.amis.apps.PageTrigger\n    pageId: hidden\n    html: nsfile:///hidden.html\n    disabled: true\n"
            + "  - id: api-greet\n    type: io.kestra.plugin.amis.apps.ApiTrigger\n    apiId: greet\n"
            + "  - id: api-hidden\n    type: io.kestra.plugin.amis.apps.ApiTrigger\n    apiId: hidden\n    disabled: true\n";
        var selected = snapshot(YamlParser.parse(source, Flow.class));
        var access = mock(PublishedFlowAccess.class);
        when(access.lookupAfterEntry(anyString(), anyString())).thenReturn(selected);
        when(access.withFlowExecutionPermission(any(), eq(selected), any())).thenAnswer(call -> invokeSupplier(call.getArgument(2)));
        var invocation = mock(PublishedFlowInvocation.class);
        when(invocation.finishRequest()).thenReturn(Mono.empty());
        var files = mock(io.kestra.webserver.rbac.FlowNamespaceFileReaderV1.class);
        var provider = new AmisHttpRouteProvider(access, invocation, mock(PublishedExecutionResults.class),
            new PublishedFlowSchemas(files), mock(RuntimeAssets.class), mock(PageDocument.class), htmlDocument(),
            new PublishedFlowHtml(files), 1, java.time.Duration.ofSeconds(5));
        var request = authenticated(HttpRequest.GET("/company.demo/greeting-app/bootstrap"));
        var response = Mono.from(provider.handle(request, provider.match(request.getMethod(), request.getPath()).orElseThrow())).block();
        assertEquals(HttpStatus.OK, response.getStatus());
        assertTrue(response.getContentType().orElseThrow().toString().startsWith("application/json"));
        assertEquals("no-store", response.header("Cache-Control"));
        assertEquals("7", response.header("X-AMIS-Flow-Revision"));
        var body = new com.fasterxml.jackson.databind.ObjectMapper().readTree((String) response.body());
        assertEquals(1, body.path("version").intValue());
        assertEquals("company.demo", body.path("namespace").textValue());
        assertEquals("greeting-app", body.path("flowId").textValue());
        assertEquals(7, body.path("flowRevision").intValue());
        assertEquals(List.of("home", "index"), mapper().convertValue(body.path("pageIds"), new com.fasterxml.jackson.core.type.TypeReference<List<String>>() {}));
        assertEquals(List.of("greet"), mapper().convertValue(body.path("apiIds"), new com.fasterxml.jackson.core.type.TypeReference<List<String>>() {}));
        assertEquals(30_000, body.path("limits").path("requestTimeoutMs").intValue());
        assertEquals(250, body.path("limits").path("pollIntervalMs").intValue());
        assertEquals(5_000, body.path("limits").path("pollTimeoutMs").intValue());
        // The contract carries no page-specific or address-bearing fields: those come from the page URL only.
        for (String absent : new String[] {"pageId", "schemaUrl", "apiBase", "assetBase"}) assertFalse(body.has(absent), absent);
        verifyNoInteractions(files);
        // A stale revision header is refused before any declaration is read.
        var stale = authenticated(HttpRequest.GET("/company.demo/greeting-app/bootstrap").header("X-AMIS-Flow-Revision", "6"));
        var conflict = Mono.from(provider.handle(stale, provider.match(stale.getMethod(), stale.getPath()).orElseThrow())).block();
        assertEquals(HttpStatus.CONFLICT, conflict.getStatus());
    }

    private static com.fasterxml.jackson.databind.ObjectMapper mapper() { return new com.fasterxml.jackson.databind.ObjectMapper(); }

    @Test
    void targetDocumentReturnOnlyAppliesToPages() {
        AmisHttpRouteProvider provider = provider(snapshot(flow(false, false)), 2);
        assertTrue(provider.match(HttpMethod.GET, "/company.demo/greeting-app/home").orElseThrow().documentReturn());
        assertTrue(provider.match(HttpMethod.GET, "/company.demo/greeting-app/").orElseThrow().documentReturn());
        assertFalse(provider.match(HttpMethod.GET, "/company.demo/greeting-app/schemas/home").orElseThrow().documentReturn());
    }

    @Test
    void providerHasStableCapabilityIdAndSyncCapacityIsValidated() {
        AmisHttpRouteProvider provider = provider(snapshot(flow(false, false)), 2);
        assertEquals("amis-apps", provider.id());
        assertThrows(IllegalArgumentException.class, () -> provider(snapshot(flow(false, false)), 0));
    }

    @Test
    void deniedAssetAuthorizationDoesNotReadAsset() {
        PublishedFlowAccess access = mock(PublishedFlowAccess.class);
        PublishedFlowAccess.Snapshot snapshot = snapshot(flow(false, false));
        AtomicReference<String> lookupThread = new AtomicReference<>();
        when(access.lookupAfterEntry("company.demo", "greeting-app")).thenAnswer(call -> {
            lookupThread.set(Thread.currentThread().getName());
            return snapshot;
        });
        PublishedFlowInvocation invocation = mock(PublishedFlowInvocation.class);
        when(invocation.finishRequest()).thenReturn(Mono.empty());
        when(access.withFlowExecutionPermission(any(), eq(snapshot), any())).thenReturn(Mono.error(new HttpStatusException(HttpStatus.FORBIDDEN, "denied")));
        RuntimeAssets assets = mock(RuntimeAssets.class);
        AmisHttpRouteProvider provider = new AmisHttpRouteProvider(access, invocation,
            mock(PublishedExecutionResults.class), mock(SchemaResolver.class), assets, mock(PageDocument.class), 2);
        String callerThread = Thread.currentThread().getName();
        HttpRequest<?> request = authenticated(HttpRequest.GET("/company.demo/greeting-app/assets/index.js"));
        assertStatus(HttpStatus.FORBIDDEN, () -> Mono.from(provider.handle(request, provider.match(HttpMethod.GET,
            request.getUri().getRawPath()).orElseThrow())).block());
        assertNotNull(lookupThread.get());
        assertNotEquals(callerThread, lookupThread.get());
        verifyNoInteractions(assets);
    }

    @Test
    void serverRequestAssetDenialDoesNotMoveByteBody() {
        PublishedFlowAccess access = mock(PublishedFlowAccess.class);
        PublishedFlowAccess.Snapshot snapshot = snapshot(flow(false, false));
        when(access.lookupAfterEntry(anyString(), anyString())).thenReturn(snapshot);
        when(access.withFlowExecutionPermission(any(), eq(snapshot), any()))
            .thenReturn(Mono.error(new HttpStatusException(HttpStatus.FORBIDDEN, "denied")));
        PublishedFlowInvocation invocation = mock(PublishedFlowInvocation.class);
        when(invocation.finishRequest()).thenReturn(Mono.empty());
        ServerHttpRequest<?> request = serverRequest(HttpMethod.GET, "/company.demo/greeting-app/assets/index.js", null);
        CloseableByteBody body = mock(CloseableByteBody.class);
        when(request.byteBody()).thenReturn(body);
        AmisHttpRouteProvider provider = new AmisHttpRouteProvider(access, invocation, mock(PublishedExecutionResults.class),
            mock(SchemaResolver.class), mock(RuntimeAssets.class), mock(PageDocument.class), 1);
        assertStatus(HttpStatus.FORBIDDEN, () -> Mono.from(provider.handle(request, provider.match(HttpMethod.GET,
            request.getUri().getRawPath()).orElseThrow())).block());
        verify(body, never()).move();
    }

    @Test
    void serverRequestMalformedJsonClosesInputAndBodyBeforeRejecting() throws Exception {
        PublishedFlowAccess access = mock(PublishedFlowAccess.class);
        PublishedFlowAccess.Snapshot snapshot = snapshot(flow(false, false));
        when(access.lookupAfterEntry(anyString(), anyString())).thenReturn(snapshot);
        when(access.withFlowExecutionPermission(any(), eq(snapshot), any())).thenAnswer(call -> invokeSupplier(call.getArgument(2)));
        PublishedFlowInvocation invocation = mock(PublishedFlowInvocation.class);
        when(invocation.finishRequest()).thenReturn(Mono.empty());
        CloseableByteBody body = mock(CloseableByteBody.class);
        when(body.move()).thenReturn(body);
        InputStream input = spy(new ByteArrayInputStream("{\"x\":1} trailing".getBytes(java.nio.charset.StandardCharsets.UTF_8)));
        when(body.toInputStream()).thenReturn(input);
        ServerHttpRequest<?> request = serverRequest(HttpMethod.POST, "/company.demo/greeting-app/apis/greet", "application/json");
        when(request.byteBody()).thenReturn(body);
        AmisHttpRouteProvider provider = new AmisHttpRouteProvider(access, invocation, mock(PublishedExecutionResults.class),
            mock(SchemaResolver.class), mock(RuntimeAssets.class), mock(PageDocument.class), 1);
        assertStatus(HttpStatus.BAD_REQUEST, () -> Mono.from(provider.handle(request, provider.match(HttpMethod.POST,
            request.getUri().getRawPath()).orElseThrow())).block());
        verify(input).close();
        verify(body).close();
        verify(invocation, never()).submit(any(), any(), anyString(), anyMap());
    }

    @Test
    void cancelledServerRequestClosesBlockingBodyWithoutSubmitting() throws Exception {
        PublishedFlowAccess access = mock(PublishedFlowAccess.class);
        PublishedFlowAccess.Snapshot snapshot = snapshot(flow(true, false));
        when(access.lookupAfterEntry(anyString(), anyString())).thenReturn(snapshot);
        when(access.withFlowExecutionPermission(any(), eq(snapshot), any())).thenAnswer(call -> invokeSupplier(call.getArgument(2)));
        PublishedFlowInvocation invocation = mock(PublishedFlowInvocation.class);
        when(invocation.finishRequest()).thenReturn(Mono.empty());
        CloseableByteBody body = mock(CloseableByteBody.class);
        when(body.move()).thenReturn(body);
        CountDownLatch reading = new CountDownLatch(1);
        CountDownLatch closed = new CountDownLatch(1);
        InputStream input = new InputStream() {
            @Override public int read() throws java.io.IOException {
                reading.countDown();
                try { Thread.sleep(10_000); } catch (InterruptedException interrupted) { Thread.currentThread().interrupt(); }
                throw new java.io.IOException("cancelled");
            }
            @Override public void close() { closed.countDown(); }
        };
        when(body.toInputStream()).thenReturn(input);
        ServerHttpRequest<?> request = serverRequest(HttpMethod.POST, "/company.demo/greeting-app/apis/greet", "application/json");
        when(request.byteBody()).thenReturn(body);
        PublishedFlowInvocation.Submission ignored = null;
        AmisHttpRouteProvider provider = new AmisHttpRouteProvider(access, invocation, mock(PublishedExecutionResults.class),
            mock(SchemaResolver.class), mock(RuntimeAssets.class), mock(PageDocument.class), 1);
        reactor.core.Disposable subscription = Mono.from(provider.handle(request, provider.match(HttpMethod.POST,
            request.getUri().getRawPath()).orElseThrow())).subscribe();
        assertTrue(reading.await(2, TimeUnit.SECONDS));
        subscription.dispose();
        assertTrue(closed.await(2, TimeUnit.SECONDS));
        verify(invocation, never()).submit(any(), any(), anyString(), anyMap());
        verify(body).close();
    }

    @Test
    void slowServerUploadTimesOutClosesResourcesAndRejectsInvalidBodyTimeouts() throws Exception {
        PublishedFlowAccess access = mock(PublishedFlowAccess.class);
        PublishedFlowAccess.Snapshot snapshot = snapshot(flow(false, false));
        when(access.lookupAfterEntry(anyString(), anyString())).thenReturn(snapshot);
        when(access.withFlowExecutionPermission(any(), eq(snapshot), any())).thenAnswer(call -> invokeSupplier(call.getArgument(2)));
        PublishedFlowInvocation invocation = mock(PublishedFlowInvocation.class);
        when(invocation.finishRequest()).thenReturn(Mono.empty());
        CloseableByteBody body = mock(CloseableByteBody.class);
        when(body.move()).thenReturn(body);
        CountDownLatch reading = new CountDownLatch(1);
        CountDownLatch closed = new CountDownLatch(1);
        when(body.toInputStream()).thenReturn(new InputStream() {
            @Override public int read() throws java.io.IOException {
                reading.countDown();
                try { Thread.sleep(10_000); } catch (InterruptedException interrupted) { Thread.currentThread().interrupt(); }
                throw new java.io.IOException("timeout");
            }
            @Override public void close() { closed.countDown(); }
        });
        ServerHttpRequest<?> request = serverRequest(HttpMethod.POST, "/company.demo/greeting-app/apis/greet", "application/json");
        when(request.byteBody()).thenReturn(body);
        AmisHttpRouteProvider provider = new AmisHttpRouteProvider(access, invocation, mock(PublishedExecutionResults.class),
            mock(SchemaResolver.class), mock(RuntimeAssets.class), mock(PageDocument.class), 1, java.time.Duration.ofMillis(20));
        assertStatus(HttpStatus.REQUEST_TIMEOUT, () -> Mono.from(provider.handle(request, provider.match(HttpMethod.POST,
            request.getUri().getRawPath()).orElseThrow())).block());
        assertTrue(reading.await(2, TimeUnit.SECONDS));
        assertTrue(closed.await(2, TimeUnit.SECONDS));
        verify(body).close();
        verify(invocation, never()).submit(any(), any(), anyString(), anyMap());
        assertThrows(IllegalArgumentException.class, () -> new AmisHttpRouteProvider(access, invocation,
            mock(PublishedExecutionResults.class), mock(SchemaResolver.class), mock(RuntimeAssets.class), mock(PageDocument.class), 1, java.time.Duration.ZERO));
        assertThrows(IllegalArgumentException.class, () -> new AmisHttpRouteProvider(access, invocation,
            mock(PublishedExecutionResults.class), mock(SchemaResolver.class), mock(RuntimeAssets.class), mock(PageDocument.class), 1, java.time.Duration.ofSeconds(31)));
        assertThrows(IllegalArgumentException.class, () -> new AmisHttpRouteProvider(access, invocation,
            mock(PublishedExecutionResults.class), mock(SchemaResolver.class), mock(RuntimeAssets.class), mock(PageDocument.class), 1, java.time.Duration.ofMillis(-1)));
    }

    @Test
    void flowPermissionWaitsForFirstEntryFinishAndFinishFailureDoesNotDispatch() throws Exception {
        PublishedFlowAccess access = mock(PublishedFlowAccess.class);
        PublishedFlowAccess.Snapshot snapshot = snapshot(flow(false, false));
        when(access.lookupAfterEntry(anyString(), anyString())).thenReturn(snapshot);
        AtomicReference<MonoSink<Void>> finish = new AtomicReference<>();
        CountDownLatch finishSubscribed = new CountDownLatch(1);
        when(access.withFlowExecutionPermission(any(), eq(snapshot), any())).thenReturn(Mono.error(new HttpStatusException(HttpStatus.FORBIDDEN, "denied")));
        PublishedFlowInvocation invocation = mock(PublishedFlowInvocation.class);
        when(invocation.finishRequest()).thenReturn(Mono.create(sink -> {
            finish.set(sink);
            finishSubscribed.countDown();
        }));
        AmisHttpRouteProvider provider = new AmisHttpRouteProvider(access, invocation, mock(PublishedExecutionResults.class),
            mock(SchemaResolver.class), mock(RuntimeAssets.class), mock(PageDocument.class), 1);
        HttpRequest<?> request = authenticated(HttpRequest.GET("/company.demo/greeting-app/assets/index.js"));
        var result = Mono.from(provider.handle(request, provider.match(HttpMethod.GET,
            request.getUri().getRawPath()).orElseThrow())).materialize().toFuture();
        assertTrue(finishSubscribed.await(2, TimeUnit.SECONDS));
        verify(access, never()).withFlowExecutionPermission(any(), any(), any());
        finish.get().success();
        assertTrue(result.get(2, TimeUnit.SECONDS).isOnError());
        assertEquals(HttpStatus.FORBIDDEN, ((HttpStatusException) result.get().getThrowable()).getStatus());
        verify(access).withFlowExecutionPermission(any(), eq(snapshot), any());

        reset(access, invocation);
        when(access.lookupAfterEntry(anyString(), anyString())).thenReturn(snapshot);
        when(invocation.finishRequest()).thenReturn(Mono.error(new HttpStatusException(HttpStatus.SERVICE_UNAVAILABLE, "finish failed")));
        assertStatus(HttpStatus.SERVICE_UNAVAILABLE, () -> Mono.from(provider.handle(request,
            provider.match(HttpMethod.GET, request.getUri().getRawPath()).orElseThrow())).block());
        verify(access, never()).withFlowExecutionPermission(any(), any(), any());
    }

    @Test
    void malformedBodiesAreRejectedBeforeInvocation() {
        PublishedFlowAccess access = mock(PublishedFlowAccess.class);
        PublishedFlowAccess.Snapshot snapshot = snapshot(flow(false, false));
        when(access.lookupAfterEntry(anyString(), anyString())).thenReturn(snapshot);
        when(access.withFlowExecutionPermission(any(), eq(snapshot), any())).thenAnswer(call -> invokeSupplier(call.getArgument(2)));
        PublishedFlowInvocation invocation = mock(PublishedFlowInvocation.class);
        when(invocation.finishRequest()).thenReturn(Mono.empty());
        AmisHttpRouteProvider provider = new AmisHttpRouteProvider(access, invocation, mock(PublishedExecutionResults.class),
            mock(SchemaResolver.class), mock(RuntimeAssets.class), mock(PageDocument.class), 2);
        for (String body : List.of("{\"a\":1,\"a\":2}", "{\"a\":1} trailing", "[]")) {
            HttpRequest<byte[]> request = authenticated(HttpRequest.POST("/company.demo/greeting-app/apis/greet", body.getBytes(java.nio.charset.StandardCharsets.UTF_8))
                .contentType(MediaType.APPLICATION_JSON_TYPE));
            assertStatus(HttpStatus.BAD_REQUEST, () -> Mono.from(provider.handle(request, provider.match(HttpMethod.POST,
                request.getUri().getRawPath()).orElseThrow())).block());
        }
        String oversized = "{\"value\":\"" + "x".repeat(1_048_570) + "\"}";
        HttpRequest<byte[]> request = authenticated(HttpRequest.POST("/company.demo/greeting-app/apis/greet", oversized.getBytes(java.nio.charset.StandardCharsets.UTF_8))
            .contentType(MediaType.APPLICATION_JSON_TYPE));
        assertStatus(HttpStatus.BAD_REQUEST, () -> Mono.from(provider.handle(request, provider.match(HttpMethod.POST,
            request.getUri().getRawPath()).orElseThrow())).block());
        verify(invocation, times(4)).finishRequest();
        verify(invocation, never()).submit(any(), any(), anyString(), anyMap());
    }

    @Test
    void syncTimeoutReturnsPendingAndDoesNotSubmitTwice() {
        PublishedFlowAccess access = mock(PublishedFlowAccess.class);
        PublishedFlowAccess.Snapshot snapshot = snapshot(flow(true, false));
        when(access.lookupAfterEntry(anyString(), anyString())).thenReturn(snapshot);
        when(access.withFlowExecutionPermission(any(), eq(snapshot), any())).thenAnswer(call -> invokeSupplier(call.getArgument(2)));
        PublishedFlowInvocation invocation = mock(PublishedFlowInvocation.class);
        Execution execution = Execution.newExecution(snapshot.flow(), List.of());
        RouteDeclarations.Api declaration = snapshot.declarations().apis().getFirst();
        when(invocation.submit(any(), eq(snapshot), eq("greet"), anyMap())).thenReturn(Mono.just(new PublishedFlowInvocation.Submitted(execution, declaration)));
        when(invocation.finishRequest()).thenReturn(Mono.empty());
        PublishedExecutionResults results = mock(PublishedExecutionResults.class);
        ApiResponseEnvelope pending = ApiResponseEnvelope.pending(snapshot.declarations(), "greet", execution.getId(),
            new ApiResponseEnvelope.Binding("company.demo", "greeting-app", "greet", execution.getId(), declaration.resultOutput()),
            "RUNNING");
        when(results.read(any(), eq(snapshot), eq("greet"), eq(execution.getId()))).thenReturn(Mono.just(pending));
        AmisHttpRouteProvider provider = new AmisHttpRouteProvider(access, invocation, results, mock(SchemaResolver.class),
            mock(RuntimeAssets.class), mock(PageDocument.class), 1);
        HttpRequest<byte[]> request = authenticated(HttpRequest.POST("/company.demo/greeting-app/apis/greet", "{}".getBytes(java.nio.charset.StandardCharsets.UTF_8))
            .contentType(MediaType.APPLICATION_JSON_TYPE));
        MutableHttpResponse<?> response = Mono.from(provider.handle(request, provider.match(HttpMethod.POST,
            request.getUri().getRawPath()).orElseThrow())).block();
        assertEquals(HttpStatus.ACCEPTED, response.getStatus());
        verify(invocation, times(1)).submit(any(), eq(snapshot), eq("greet"), anyMap());
    }

    @Test
    void syncResultWaitIsReducedByRequestTimeAndCannotExceedEitherBudget() {
        var declared = java.time.Duration.ofSeconds(30);
        assertEquals(declared, AmisHttpRouteProvider.resultWait(declared, 0, 0));
        assertEquals(java.time.Duration.ofSeconds(5), AmisHttpRouteProvider.resultWait(declared, 30_000, 24_000_000_000L));
        assertEquals(java.time.Duration.ZERO, AmisHttpRouteProvider.resultWait(declared, 30_000, 29_000_000_000L));
        assertEquals(java.time.Duration.ofSeconds(2), AmisHttpRouteProvider.resultWait(java.time.Duration.ofSeconds(2), 30_000, 0));
    }

    @Test
    void syncBudgetReturnsAcknowledgedExecutionWithoutStartingResultWait() {
        PublishedFlowAccess access = mock(PublishedFlowAccess.class);
        PublishedFlowAccess.Snapshot snapshot = snapshot(flow(true, false));
        when(access.lookupAfterEntry(anyString(), anyString())).thenReturn(snapshot);
        when(access.withFlowExecutionPermission(any(), eq(snapshot), any())).thenAnswer(call -> invokeSupplier(call.getArgument(2)));
        PublishedFlowInvocation invocation = mock(PublishedFlowInvocation.class);
        Execution execution = Execution.newExecution(snapshot.flow(), List.of());
        RouteDeclarations.Api declaration = snapshot.declarations().apis().getFirst();
        when(invocation.submit(any(), eq(snapshot), eq("greet"), anyMap())).thenReturn(Mono.just(new PublishedFlowInvocation.Submitted(execution, declaration)));
        when(invocation.finishRequest()).thenReturn(Mono.empty());
        PublishedExecutionResults results = mock(PublishedExecutionResults.class);
        ApiResponseEnvelope pending = ApiResponseEnvelope.pending(snapshot.declarations(), "greet", execution.getId(),
            new ApiResponseEnvelope.Binding("company.demo", "greeting-app", "greet", execution.getId(), declaration.resultOutput()),
            "RUNNING");
        when(results.read(any(), eq(snapshot), eq("greet"), eq(execution.getId()))).thenReturn(Mono.just(pending));
        AmisHttpRouteProvider provider = new AmisHttpRouteProvider(access, invocation, results, mock(SchemaResolver.class),
            mock(RuntimeAssets.class), mock(PageDocument.class), 1);
        HttpRequest<byte[]> request = authenticated(HttpRequest.POST("/company.demo/greeting-app/apis/greet", "{}".getBytes(java.nio.charset.StandardCharsets.UTF_8))
            .contentType(MediaType.APPLICATION_JSON_TYPE).header("X-AMIS-Response-Budget-Ms", "1000"));
        MutableHttpResponse<?> response = Mono.from(provider.handle(request, provider.match(HttpMethod.POST,
            request.getUri().getRawPath()).orElseThrow())).block();
        assertEquals(HttpStatus.ACCEPTED, response.getStatus());
        assertEquals(execution.getId(), ((ApiResponseEnvelope) response.body()).executionId());
        verifyNoInteractions(results);
        verify(invocation, times(1)).submit(any(), eq(snapshot), eq("greet"), anyMap());
    }

    @Test
    void syncEmptyResultsAreServiceUnavailableRatherThanAnEmptyResponse() {
        PublishedFlowAccess access = mock(PublishedFlowAccess.class);
        PublishedFlowAccess.Snapshot snapshot = snapshot(flow(true, false));
        when(access.lookupAfterEntry(anyString(), anyString())).thenReturn(snapshot);
        when(access.withFlowExecutionPermission(any(), eq(snapshot), any())).thenAnswer(call -> invokeSupplier(call.getArgument(2)));
        PublishedFlowInvocation invocation = mock(PublishedFlowInvocation.class);
        Execution execution = Execution.newExecution(snapshot.flow(), List.of());
        RouteDeclarations.Api declaration = snapshot.declarations().apis().getFirst();
        when(invocation.submit(any(), eq(snapshot), eq("greet"), anyMap())).thenReturn(Mono.just(new PublishedFlowInvocation.Submitted(execution, declaration)));
        when(invocation.finishRequest()).thenReturn(Mono.empty());
        PublishedExecutionResults results = mock(PublishedExecutionResults.class);
        when(results.read(any(), eq(snapshot), eq("greet"), eq(execution.getId()))).thenReturn(Mono.empty());
        AmisHttpRouteProvider provider = new AmisHttpRouteProvider(access, invocation, results, mock(SchemaResolver.class),
            mock(RuntimeAssets.class), mock(PageDocument.class), 1);
        HttpRequest<byte[]> request = authenticated(HttpRequest.POST("/company.demo/greeting-app/apis/greet",
            "{}".getBytes(java.nio.charset.StandardCharsets.UTF_8)).contentType(MediaType.APPLICATION_JSON_TYPE));
        assertStatus(HttpStatus.SERVICE_UNAVAILABLE, () -> Mono.from(provider.handle(request, provider.match(HttpMethod.POST,
            request.getUri().getRawPath()).orElseThrow())).block());
        verify(invocation, times(1)).submit(any(), eq(snapshot), eq("greet"), anyMap());
    }

    @Test
    void syncCapacityReturns429WithoutSubmissionAndCancellationReleasesPermit() throws Exception {
        PublishedFlowAccess access = mock(PublishedFlowAccess.class);
        PublishedFlowAccess.Snapshot snapshot = snapshot(flow(true, false));
        when(access.lookupAfterEntry(anyString(), anyString())).thenReturn(snapshot);
        when(access.withFlowExecutionPermission(any(), eq(snapshot), any())).thenAnswer(call -> invokeSupplier(call.getArgument(2)));
        PublishedFlowInvocation invocation = mock(PublishedFlowInvocation.class);
        Execution execution = Execution.newExecution(snapshot.flow(), List.of());
        RouteDeclarations.Api declaration = snapshot.declarations().apis().getFirst();
        CountDownLatch submitted = new CountDownLatch(1);
        CountDownLatch resubmitted = new CountDownLatch(1);
        AtomicInteger submitCount = new AtomicInteger();
        when(invocation.submit(any(), eq(snapshot), eq("greet"), anyMap())).thenAnswer(call -> {
            if (submitCount.incrementAndGet() == 1) {
                submitted.countDown();
                return Mono.never();
            }
            resubmitted.countDown();
            return Mono.never();
        });
        when(invocation.finishRequest()).thenReturn(Mono.empty());
        AmisHttpRouteProvider provider = new AmisHttpRouteProvider(access, invocation, mock(PublishedExecutionResults.class),
            mock(SchemaResolver.class), mock(RuntimeAssets.class), mock(PageDocument.class), 1);
        HttpRequest<byte[]> request = authenticated(HttpRequest.POST("/company.demo/greeting-app/apis/greet", "{}".getBytes(java.nio.charset.StandardCharsets.UTF_8))
            .contentType(MediaType.APPLICATION_JSON_TYPE));
        reactor.core.Disposable first = Mono.from(provider.handle(request, provider.match(HttpMethod.POST,
            request.getUri().getRawPath()).orElseThrow())).subscribe();
        assertTrue(submitted.await(2, TimeUnit.SECONDS));
        assertStatus(HttpStatus.TOO_MANY_REQUESTS, () -> Mono.from(provider.handle(request, provider.match(HttpMethod.POST,
            request.getUri().getRawPath()).orElseThrow())).block());
        first.dispose();
        reactor.core.Disposable second = Mono.from(provider.handle(request, provider.match(HttpMethod.POST,
            request.getUri().getRawPath()).orElseThrow())).subscribe();
        assertTrue(resubmitted.await(2, TimeUnit.SECONDS));
        second.dispose();
        verify(invocation, times(2)).submit(any(), eq(snapshot), eq("greet"), anyMap());
    }

    /** A SYNC declaration with a submission the test controls. */
    private record SubmissionCase(AmisHttpRouteProvider provider, PublishedFlowInvocation invocation, PublishedFlowAccess.Snapshot snapshot,
                                  java.util.concurrent.atomic.AtomicInteger submits, java.util.concurrent.CountDownLatch latch) {
        HttpRequest<byte[]> request() {
            return authenticated(HttpRequest.POST("/company.demo/greeting-app/apis/greet", "{}".getBytes(java.nio.charset.StandardCharsets.UTF_8))
                .contentType(MediaType.APPLICATION_JSON_TYPE));
        }
        io.kestra.webserver.rbac.HttpExtensionRouteProviderV1.Target route(HttpRequest<?> request) {
            return provider.match(request.getMethod(), request.getUri().getRawPath()).orElseThrow();
        }
    }

    private static SubmissionCase submissionCase(boolean sync, int capacity, AsyncSubmissionRate rate) {
        PublishedFlowAccess access = mock(PublishedFlowAccess.class);
        PublishedFlowAccess.Snapshot snapshot = snapshot(flow(sync, false));
        when(access.lookupAfterEntry(anyString(), anyString())).thenReturn(snapshot);
        when(access.withFlowExecutionPermission(any(), eq(snapshot), any())).thenAnswer(call -> invokeSupplier(call.getArgument(2)));
        PublishedFlowInvocation invocation = mock(PublishedFlowInvocation.class);
        Execution execution = Execution.newExecution(snapshot.flow(), List.of());
        java.util.concurrent.atomic.AtomicInteger submits = new java.util.concurrent.atomic.AtomicInteger();
        java.util.concurrent.CountDownLatch latch = new java.util.concurrent.CountDownLatch(1);
        when(invocation.submit(any(), eq(snapshot), eq("greet"), anyMap())).thenAnswer(call -> {
            submits.incrementAndGet();
            latch.countDown();
            return Mono.never();
        });
        when(invocation.finishRequest()).thenReturn(Mono.empty());
        return new SubmissionCase(rate == null
            ? new AmisHttpRouteProvider(access, invocation, mock(PublishedExecutionResults.class),
                mock(SchemaResolver.class), mock(RuntimeAssets.class), mock(PageDocument.class), capacity)
            : new AmisHttpRouteProvider(access, invocation, mock(PublishedExecutionResults.class),
                new PublishedFlowSchemas(mock(io.kestra.webserver.rbac.FlowNamespaceFileReaderV1.class)), mock(RuntimeAssets.class),
                mock(PageDocument.class), htmlDocument(), new PublishedFlowHtml(mock(io.kestra.webserver.rbac.FlowNamespaceFileReaderV1.class)),
                capacity, java.time.Duration.ofSeconds(5), rate),
            invocation, snapshot, submits, latch);
    }

    @Test
    void slowUploadDoesNotHoldSyncCapacity() throws Exception {
        var slow = submissionCase(true, 1, null);
        CloseableByteBody body = mock(CloseableByteBody.class);
        when(body.move()).thenReturn(body);
        CountDownLatch reading = new CountDownLatch(1);
        CountDownLatch closed = new CountDownLatch(1);
        when(body.toInputStream()).thenReturn(new InputStream() {
            @Override public int read() throws java.io.IOException {
                reading.countDown();
                try { Thread.sleep(10_000); } catch (InterruptedException interrupted) { Thread.currentThread().interrupt(); }
                throw new java.io.IOException("cancelled");
            }
            @Override public void close() { closed.countDown(); }
        });
        ServerHttpRequest<?> stalled = serverRequest(HttpMethod.POST, "/company.demo/greeting-app/apis/greet", "application/json");
        when(stalled.byteBody()).thenReturn(body);
        reactor.core.Disposable stalledCall = Mono.from(slow.provider().handle(stalled, slow.route(stalled))).subscribe();
        assertTrue(reading.await(2, TimeUnit.SECONDS), "the first request is inside its slow upload");
        // The only SYNC capacity is free while that upload is pending: the next complete request is submitted, not refused.
        var complete = slow.request();
        reactor.core.Disposable completeCall = Mono.from(slow.provider().handle(complete, slow.route(complete))).subscribe();
        assertTrue(slow.latch().await(2, TimeUnit.SECONDS), "a complete request must reach the submission");
        awaitSubmissions(slow, 1);
        // With the capacity now taken by real work, a further SYNC request is refused and creates nothing.
        assertStatus(HttpStatus.TOO_MANY_REQUESTS, () -> Mono.from(slow.provider().handle(complete, slow.route(complete))).block());
        assertEquals(1, slow.submits().get());
        stalledCall.dispose();
        completeCall.dispose();
        assertTrue(closed.await(2, TimeUnit.SECONDS), "the cancelled upload releases its body");
        assertEquals(1, slow.submits().get(), "the stalled upload never submitted");
    }

    @Test
    void asyncSubmissionsAreCountedPerAccountAndRefusedBeforeTheBodyIsRead() throws Exception {
        var clock = new java.util.concurrent.atomic.AtomicLong();
        var limit = submissionCase(false, 1, new AsyncSubmissionRate(2, clock::get));
        var request = limit.request();
        var first = Mono.from(limit.provider().handle(request, limit.route(request))).subscribe();
        var second = Mono.from(limit.provider().handle(request, limit.route(request))).subscribe();
        awaitSubmissions(limit, 2);
        assertStatus(HttpStatus.TOO_MANY_REQUESTS, () -> Mono.from(limit.provider().handle(request, limit.route(request))).block());
        awaitSubmissions(limit, 2);
        // The refusal comes before the upload: the client's body is not moved at all.
        CloseableByteBody body = mock(CloseableByteBody.class);
        ServerHttpRequest<?> refused = serverRequest(HttpMethod.POST, "/company.demo/greeting-app/apis/greet", "application/json");
        when(refused.byteBody()).thenReturn(body);
        assertStatus(HttpStatus.TOO_MANY_REQUESTS, () -> Mono.from(limit.provider().handle(refused, limit.route(refused))).block());
        verify(body, never()).move();
        // Another account has its own ceiling, and the window refills with time.
        var other = authenticated(HttpRequest.POST("/company.demo/greeting-app/apis/greet", "{}".getBytes(java.nio.charset.StandardCharsets.UTF_8))
            .contentType(MediaType.APPLICATION_JSON_TYPE));
        ((HttpRequest<?>) other).setAttribute(io.micronaut.security.filters.SecurityFilter.AUTHENTICATION, Authentication.build("grace"));
        var otherCall = Mono.from(limit.provider().handle(other, limit.route(other))).subscribe();
        awaitSubmissions(limit, 3);
        clock.set(30_000_000_000L);
        var refilled = Mono.from(limit.provider().handle(request, limit.route(request))).subscribe();
        awaitSubmissions(limit, 4);
        assertStatus(HttpStatus.TOO_MANY_REQUESTS, () -> Mono.from(limit.provider().handle(request, limit.route(request))).block());
        first.dispose(); second.dispose(); otherCall.dispose(); refilled.dispose();
    }

    @Test
    void syncSubmissionsAreBoundedByConcurrencyOnly() throws Exception {
        var clock = new java.util.concurrent.atomic.AtomicLong();
        var sync = submissionCase(true, 2, new AsyncSubmissionRate(1, clock::get));
        var first = sync.request();
        var second = Mono.from(sync.provider().handle(first, sync.route(first))).subscribe();
        var secondCall = Mono.from(sync.provider().handle(first, sync.route(first))).subscribe();
        awaitSubmissions(sync, 2);
        assertStatus(HttpStatus.TOO_MANY_REQUESTS, () -> Mono.from(sync.provider().handle(first, sync.route(first))).block());
        awaitSubmissions(sync, 2);
        second.dispose(); secondCall.dispose();
    }

    @Test
    void assetResponsesStayNoStoreAndPassTheGateOnEveryRequest() throws Exception {
        String script = "export const marker = true;";
        String style = "body{color:black}";
        String root = "META-INF/kestra/amis-apps/runtime/";
        var files = Map.of(
            root + "runtime-manifest.json", new com.fasterxml.jackson.databind.ObjectMapper().writeValueAsBytes(Map.of("version", 1, "entry", "index.html",
                "assets", Map.of("index.html", Map.of("sha256", hash("__AMIS_BASE__ __AMIS_CSRF__ __AMIS_BOOTSTRAP__"), "contentType", "text/html; charset=utf-8"),
                    "assets/runtime.js", Map.of("sha256", hash(script), "contentType", "text/javascript; charset=utf-8"),
                    "assets/index-DfIiiUEZ.js", Map.of("sha256", hash(script), "contentType", "text/javascript; charset=utf-8"),
                    "assets/runtime.css", Map.of("sha256", hash(style), "contentType", "text/css; charset=utf-8")))),
            root + "index.html", "__AMIS_BASE__ __AMIS_CSRF__ __AMIS_BOOTSTRAP__".getBytes(java.nio.charset.StandardCharsets.UTF_8),
            root + "assets/runtime.js", script.getBytes(java.nio.charset.StandardCharsets.UTF_8),
            root + "assets/index-DfIiiUEZ.js", script.getBytes(java.nio.charset.StandardCharsets.UTF_8),
            root + "assets/runtime.css", style.getBytes(java.nio.charset.StandardCharsets.UTF_8));
        var assets = new RuntimeAssets(path -> {
            byte[] bytes = files.get(path);
            return bytes == null ? null : new ByteArrayInputStream(bytes);
        });
        var access = mock(PublishedFlowAccess.class);
        var snapshot = snapshot(flow(false, false));
        when(access.lookupAfterEntry(anyString(), anyString())).thenReturn(snapshot);
        when(access.withFlowExecutionPermission(any(), eq(snapshot), any())).thenAnswer(call -> invokeSupplier(call.getArgument(2)));
        var invocation = mock(PublishedFlowInvocation.class);
        when(invocation.finishRequest()).thenReturn(Mono.empty());
        var provider = new AmisHttpRouteProvider(access, invocation, mock(PublishedExecutionResults.class),
            mock(SchemaResolver.class), assets, mock(PageDocument.class), 2);
        // An asset is never left to a browser cache: every use is a request, and every request passes the gates again.
        String hashedPath = "/company.demo/greeting-app/assets/index-DfIiiUEZ.js";
        var hashed = authenticated(HttpRequest.GET(hashedPath));
        var stable = authenticated(HttpRequest.GET("/company.demo/greeting-app/assets/runtime.js"));
        var head = authenticated(HttpRequest.HEAD("/company.demo/greeting-app/assets/runtime.css"));
        var first = asset(provider, hashed);
        var second = asset(provider, hashed);
        var stableResponse = asset(provider, stable);
        var headResponse = asset(provider, head);
        byte[] scriptBytes = script.getBytes(java.nio.charset.StandardCharsets.UTF_8);
        for (var response : List.of(first, second, stableResponse, headResponse)) {
            assertEquals(HttpStatus.OK, response.getStatus());
            assertEquals("no-store", response.header("Cache-Control"));
            assertNull(response.header("ETag"));
            assertEquals("nosniff", response.header("X-Content-Type-Options"));
            assertEquals("1", response.header("X-AMIS-Flow-Revision"));
        }
        assertArrayEquals(scriptBytes, (byte[]) first.body());
        assertArrayEquals(scriptBytes, (byte[]) second.body());
        assertArrayEquals(scriptBytes, (byte[]) stableResponse.body());
        assertNull(headResponse.body());
        assertEquals("text/css", headResponse.getContentType().map(MediaType::getName).orElse(null));
        // The process holds one verified copy; a response never hands out that copy itself.
        assertNotSame(first.body(), second.body());
        ((byte[]) first.body())[0] = (byte) 'X';
        assertArrayEquals(scriptBytes, (byte[]) asset(provider, hashed).body());
        // The held copy does not stand in for authorization: a denial of a later request is still a denial.
        when(access.withFlowExecutionPermission(any(), eq(snapshot), any())).thenReturn(Mono.error(new HttpStatusException(HttpStatus.FORBIDDEN, "denied")));
        for (HttpRequest<?> denied : List.of(hashed, stable, head)) {
            assertStatus(HttpStatus.FORBIDDEN, () -> Mono.from(provider.handle(denied, provider.match(denied.getMethod(), denied.getPath()).orElseThrow())).block());
        }
    }

    private static MutableHttpResponse<?> asset(AmisHttpRouteProvider provider, HttpRequest<?> request) {
        return Mono.from(provider.handle(request, provider.match(request.getMethod(), request.getPath()).orElseThrow())).block();
    }

    private static String hash(String value) throws Exception {
        return java.util.HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256")
            .digest(value.getBytes(java.nio.charset.StandardCharsets.UTF_8)));
    }

    private static void awaitSubmissions(SubmissionCase pending, int expected) throws InterruptedException {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(2);
        while (pending.submits().get() < expected && System.nanoTime() < deadline) Thread.sleep(5);
        assertEquals(expected, pending.submits().get());
    }

    private static Object invokeSupplier(Supplier<?> supplier) { return supplier.get(); }

    private static <T> T authenticated(T request) {
        ((HttpRequest<?>) request).setAttribute(io.micronaut.security.filters.SecurityFilter.AUTHENTICATION, Authentication.build("ada"));
        return request;
    }

    @SuppressWarnings("unchecked")
    private static ServerHttpRequest<?> serverRequest(HttpMethod method, String path, String contentType) {
        ServerHttpRequest<?> request = mock(ServerHttpRequest.class);
        when(request.getMethod()).thenReturn(method);
        when(request.getHeaders()).thenReturn(HttpRequest.GET(path).getHeaders());
        when(request.getUri()).thenReturn(URI.create(path));
        when(request.getContentType()).thenReturn(contentType == null ? Optional.empty() : Optional.of(MediaType.of(contentType)));
        doReturn(Optional.of(Authentication.build("ada"))).when(request)
            .getAttribute(eq(io.micronaut.security.filters.SecurityFilter.AUTHENTICATION), eq(Authentication.class));
        return request;
    }

    @Test void schemaHttpDispatchUsesPublishedFlowReaderAndCurrentIdentity() throws Exception {
        var access = mock(PublishedFlowAccess.class);
        var snapshot = snapshot(flow(false, false));
        when(access.lookupAfterEntry("company.demo", "greeting-app")).thenReturn(snapshot);
        when(access.withFlowExecutionPermission(any(), eq(snapshot), any())).thenAnswer(call -> invokeSupplier(call.getArgument(2)));
        var invocation = mock(PublishedFlowInvocation.class);
        when(invocation.finishRequest()).thenReturn(Mono.empty());
        var files = mock(io.kestra.webserver.rbac.FlowNamespaceFileReaderV1.class);
        var request = authenticated(HttpRequest.GET("/company.demo/greeting-app/schemas/home").header("X-AMIS-Flow-Revision", "1"));
        var identity = request.getAttribute(io.micronaut.security.filters.SecurityFilter.AUTHENTICATION, Authentication.class).orElseThrow();
        byte[] bytes = "{\"type\":\"page\",\"body\":[]}".getBytes(java.nio.charset.StandardCharsets.UTF_8);
        when(files.read(same(identity), eq("main"), same(snapshot.flow()), eq("company.demo"), eq("/home.json"), eq(1_048_576)))
            .thenReturn(Mono.just(Optional.of(new io.kestra.webserver.rbac.FlowNamespaceFileReaderV1.Content("company.demo", "/home.json", bytes))));
        var provider = new AmisHttpRouteProvider(access, invocation, mock(PublishedExecutionResults.class),
            new PublishedFlowSchemas(files), mock(RuntimeAssets.class), mock(PageDocument.class), 1);
        var response = Mono.from(provider.handle(request, provider.match(HttpMethod.GET, request.getUri().getRawPath()).orElseThrow())).block();
        assertEquals(HttpStatus.OK, response.getStatus());
        assertArrayEquals(bytes, (byte[]) response.body());
        assertEquals("1", response.header("X-AMIS-Flow-Revision"));
        assertEquals(java.util.HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256").digest(bytes)), response.header("X-AMIS-Schema-SHA256"));
        verify(files).read(same(identity), eq("main"), same(snapshot.flow()), eq("company.demo"), eq("/home.json"), eq(1_048_576));
        verifyNoMoreInteractions(files);
    }

    @Test void invalidSchemaHttpDispatchReturns400WithoutParentReadAndPreservesReaderFailures() {
        var access = mock(PublishedFlowAccess.class);
        var snapshot = snapshot(flow(false, false));
        when(access.lookupAfterEntry("company.demo", "greeting-app")).thenReturn(snapshot);
        when(access.withFlowExecutionPermission(any(), eq(snapshot), any())).thenAnswer(call -> invokeSupplier(call.getArgument(2)));
        var invocation = mock(PublishedFlowInvocation.class);
        when(invocation.finishRequest()).thenReturn(Mono.empty());
        var files = mock(io.kestra.webserver.rbac.FlowNamespaceFileReaderV1.class);
        var request = authenticated(HttpRequest.GET("/company.demo/greeting-app/schemas/home"));
        when(files.read(any(), anyString(), any(), eq("company.demo"), eq("/home.json"), anyInt()))
            .thenReturn(Mono.just(Optional.of(new io.kestra.webserver.rbac.FlowNamespaceFileReaderV1.Content(
                "company.demo", "/home.json", "{invalid-json".getBytes(java.nio.charset.StandardCharsets.UTF_8)))));
        var provider = new AmisHttpRouteProvider(access, invocation, mock(PublishedExecutionResults.class),
            new PublishedFlowSchemas(files), mock(RuntimeAssets.class), mock(PageDocument.class), 1);
        var route = provider.match(HttpMethod.GET, request.getUri().getRawPath()).orElseThrow();
        assertStatus(HttpStatus.BAD_REQUEST, () -> Mono.from(provider.handle(request, route)).block());
        verify(files, times(1)).read(any(), anyString(), any(), eq("company.demo"), eq("/home.json"), anyInt());
        verifyNoMoreInteractions(files);
        for (RuntimeException original : new RuntimeException[] {new IllegalArgumentException("reader failure"),
            new HttpStatusException(HttpStatus.FORBIDDEN, "denied"), new HttpStatusException(HttpStatus.SERVICE_UNAVAILABLE, "IO failure")}) {
            reset(files);
            when(files.read(any(), anyString(), any(), anyString(), anyString(), anyInt())).thenReturn(Mono.error(original));
            assertSame(original, Mono.from(provider.handle(request, route)).materialize().block().getThrowable());
            verify(files).read(any(), anyString(), any(), eq("company.demo"), eq("/home.json"), anyInt());
            verifyNoMoreInteractions(files);
        }
    }

    @Test void p2RevisionHeaderInvalidOrStaleStopsBeforeSchemaReadAndSubmit() {
        var selected = snapshot(flow(false, false));
        var access = mock(PublishedFlowAccess.class);
        when(access.lookupAfterEntry(anyString(), anyString())).thenReturn(selected);
        when(access.withFlowExecutionPermission(any(), eq(selected), any())).thenAnswer(call -> invokeSupplier(call.getArgument(2)));
        var invocation = mock(PublishedFlowInvocation.class);
        when(invocation.finishRequest()).thenReturn(Mono.empty());
        var schemas = mock(SchemaResolver.class);
        var provider = new AmisHttpRouteProvider(access, invocation, mock(PublishedExecutionResults.class), schemas,
            mock(RuntimeAssets.class), mock(PageDocument.class), 1);
        for (String path : List.of("/company.demo/greeting-app/schemas/home", "/company.demo/greeting-app/apis/greet")) {
            for (String value : List.of("", "0", "01", "+1", " 1", "1 ", "2147483648", "1,1", "2")) {
                var request = serverRequest(path.contains("/apis/") ? HttpMethod.POST : HttpMethod.GET, path, "application/json");
                var headers = mock(io.micronaut.http.HttpHeaders.class);
                when(headers.getAll("X-AMIS-Flow-Revision")).thenReturn(List.of(value));
                when(request.getHeaders()).thenReturn(headers);
                if (value.equals("2")) {
                    var response = Mono.from(provider.handle(request, provider.match(request.getMethod(), path).orElseThrow())).block();
                    assertEquals(HttpStatus.CONFLICT, response.getStatus());
                    assertEquals("FLOW_REVISION_CONFLICT", response.header("X-AMIS-Error-Code"));
                    assertEquals("no-store", response.header("Cache-Control"));
                    assertEquals("nosniff", response.header("X-Content-Type-Options"));
                    assertEquals(Map.of("status", 1, "msg", "Flow declaration changed", "data", Map.of(), "code", "FLOW_REVISION_CONFLICT"), response.body());
                } else assertStatus(HttpStatus.BAD_REQUEST,
                    () -> Mono.from(provider.handle(request, provider.match(request.getMethod(), path).orElseThrow())).block());
            }
            var request = serverRequest(path.contains("/apis/") ? HttpMethod.POST : HttpMethod.GET, path, "application/json");
            var headers = mock(io.micronaut.http.HttpHeaders.class);
            when(headers.getAll("X-AMIS-Flow-Revision")).thenReturn(List.of("1", "1"));
            when(request.getHeaders()).thenReturn(headers);
            assertStatus(HttpStatus.BAD_REQUEST,
                () -> Mono.from(provider.handle(request, provider.match(request.getMethod(), path).orElseThrow())).block());
        }
        verifyNoInteractions(schemas);
        verify(invocation, never()).submit(any(), any(), anyString(), any());
    }

    @Test void p2RevisionComparisonDoesNotBypassFlowAuthorization() {
        var selected = snapshot(flow(false, false));
        var access = mock(PublishedFlowAccess.class);
        when(access.lookupAfterEntry(anyString(), anyString())).thenReturn(selected);
        when(access.withFlowExecutionPermission(any(), eq(selected), any())).thenReturn(Mono.error(new HttpStatusException(HttpStatus.FORBIDDEN, "denied")));
        var invocation = mock(PublishedFlowInvocation.class);
        when(invocation.finishRequest()).thenReturn(Mono.empty());
        var schemas = mock(SchemaResolver.class);
        var provider = new AmisHttpRouteProvider(access, invocation, mock(PublishedExecutionResults.class), schemas,
            mock(RuntimeAssets.class), mock(PageDocument.class), 1);
        var request = authenticated(HttpRequest.GET("/company.demo/greeting-app/schemas/home").header("X-AMIS-Flow-Revision", "2"));
        assertStatus(HttpStatus.FORBIDDEN, () -> Mono.from(provider.handle(request, provider.match(request.getMethod(), request.getPath()).orElseThrow())).block());
        verifyNoInteractions(schemas);
    }

    @Test void pageHtmlDispatchServesTheDeclaredDocumentWithCsrfAndRevision() throws Exception {
        String source = "namespace: company.demo\nid: greeting-app\nrevision: 3\ntriggers:\n"
            + "  - id: page-home\n    type: io.kestra.plugin.amis.apps.PageTrigger\n    pageId: home\n    html: nsfile:///home.html\n"
            + "  - id: page-detail\n    type: io.kestra.plugin.amis.apps.PageTrigger\n    pageId: detail\n    html: nsfile:///detail.html\n"
            + "  - id: api-hidden\n    type: io.kestra.plugin.amis.apps.ApiTrigger\n    apiId: hidden\n    disabled: true\n";
        var selected = snapshot(YamlParser.parse(source, Flow.class));
        var access = mock(PublishedFlowAccess.class);
        when(access.lookupAfterEntry(anyString(), anyString())).thenReturn(selected);
        when(access.withFlowExecutionPermission(any(), eq(selected), any())).thenAnswer(call -> invokeSupplier(call.getArgument(2)));
        var invocation = mock(PublishedFlowInvocation.class);
        when(invocation.finishRequest()).thenReturn(Mono.empty());
        var files = mock(io.kestra.webserver.rbac.FlowNamespaceFileReaderV1.class);
        var request = authenticated(HttpRequest.GET("/company.demo/greeting-app/home"));
        var identity = request.getAttribute(io.micronaut.security.filters.SecurityFilter.AUTHENTICATION, Authentication.class).orElseThrow();
        byte[] html = ("<!doctype html><html><head><meta name=\"csrf-token\" content=\"__AMIS_CSRF__\"></head><body>home\n"
            + "<script type=\"module\" src=\"./assets/runtime.js\"></script>\n"
            + "<script src=\"/api/v1/main/namespaces/company.demo/files?path=/evil.js\"></script></body></html>")
            .getBytes(java.nio.charset.StandardCharsets.UTF_8);
        when(files.read(same(identity), eq("main"), same(selected.flow()), eq("company.demo"), eq("/home.html"), eq(1_048_576)))
            .thenReturn(Mono.just(Optional.of(new io.kestra.webserver.rbac.FlowNamespaceFileReaderV1.Content("company.demo", "/home.html", html))));
        var provider = new AmisHttpRouteProvider(access, invocation, mock(PublishedExecutionResults.class),
            new PublishedFlowSchemas(files), mock(RuntimeAssets.class), mock(PageDocument.class), htmlDocument(),
            new PublishedFlowHtml(files), 1);
        var response = Mono.from(provider.handle(request, provider.match(request.getMethod(), request.getPath()).orElseThrow())).block();
        assertEquals(HttpStatus.OK, response.getStatus());
        String body = new String((byte[]) response.body(), java.nio.charset.StandardCharsets.UTF_8);
        assertTrue(body.contains("home"));
        assertTrue(body.contains("csrf-token"));
        assertFalse(body.contains("__AMIS_CSRF__"));
        assertTrue(response.getContentType().orElseThrow().toString().startsWith("text/html"));
        assertTrue(response.header("Content-Security-Policy").contains("default-src 'self'"));
        // The document comes from the namespace: only the canonical runtime element may carry the response nonce.
        var nonce = java.util.regex.Pattern.compile("script-src 'nonce-([^']+)'").matcher(response.header("Content-Security-Policy"));
        assertTrue(nonce.find());
        assertTrue(body.contains("<script type=\"module\" src=\"./assets/runtime.js\" nonce=\"" + nonce.group(1) + "\"></script>"));
        assertEquals(1, body.split("nonce=", -1).length - 1, "no other element may receive the nonce");
        assertTrue(body.contains("<script src=\"/api/v1/main/namespaces/company.demo/files?path=/evil.js\"></script>"));
        assertTrue(response.header("Content-Security-Policy").contains("form-action 'none'"));
        assertTrue(response.header("Content-Security-Policy").contains("base-uri 'none'"));
        assertEquals("no-store", response.header("Cache-Control"));
        assertEquals("nosniff", response.header("X-Content-Type-Options"));
        assertEquals("3", response.header("X-AMIS-Flow-Revision"));
        assertEquals("token", response.getCookies().findCookie("XSRF-TOKEN").orElseThrow().getValue());
        assertEquals(SameSite.Strict, response.getCookies().findCookie("XSRF-TOKEN").orElseThrow().getSameSite().orElseThrow());
        verify(files).read(same(identity), eq("main"), same(selected.flow()), eq("company.demo"), eq("/home.html"), eq(1_048_576));
        verifyNoMoreInteractions(files);
    }

    @Test void indexPageServesTheFlowRootAndTheIndexAlias() throws Exception {
        var selected = snapshot(YamlParser.parse("namespace: company.demo\nid: greeting-app\nrevision: 3\ntriggers:\n"
            + "  - id: page-index\n    type: io.kestra.plugin.amis.apps.PageTrigger\n    pageId: index\n    html: nsfile:///index.html\n", Flow.class));
        var access = mock(PublishedFlowAccess.class);
        when(access.lookupAfterEntry(anyString(), anyString())).thenReturn(selected);
        when(access.withFlowExecutionPermission(any(), eq(selected), any())).thenAnswer(call -> invokeSupplier(call.getArgument(2)));
        var invocation = mock(PublishedFlowInvocation.class);
        when(invocation.finishRequest()).thenReturn(Mono.empty());
        var files = mock(io.kestra.webserver.rbac.FlowNamespaceFileReaderV1.class);
        when(files.read(any(), eq("main"), same(selected.flow()), eq("company.demo"), eq("/index.html"), eq(1_048_576)))
            .thenReturn(Mono.just(Optional.of(new io.kestra.webserver.rbac.FlowNamespaceFileReaderV1.Content("company.demo", "/index.html",
                "<html>index</html>".getBytes(java.nio.charset.StandardCharsets.UTF_8)))));
        var provider = new AmisHttpRouteProvider(access, invocation, mock(PublishedExecutionResults.class),
            new PublishedFlowSchemas(files), mock(RuntimeAssets.class), mock(PageDocument.class), htmlDocument(),
            new PublishedFlowHtml(files), 1);
        for (String path : List.of("/company.demo/greeting-app/", "/company.demo/greeting-app/index")) {
            var request = authenticated(HttpRequest.GET(path));
            var response = Mono.from(provider.handle(request, provider.match(request.getMethod(), request.getPath()).orElseThrow())).block();
            assertEquals(HttpStatus.OK, response.getStatus(), path);
            assertEquals("<html>index</html>", new String((byte[]) response.body(), java.nio.charset.StandardCharsets.UTF_8), path);
        }
    }

    @Test void missingPageUsesTheConfigured404PageAndOtherwiseReturns404() throws Exception {
        var selected = snapshot(YamlParser.parse("namespace: company.demo\nid: greeting-app\nrevision: 3\ntriggers:\n"
            + "  - id: page-home\n    type: io.kestra.plugin.amis.apps.PageTrigger\n    pageId: home\n    html: nsfile:///home.html\n"
            + "  - id: page-missing\n    type: io.kestra.plugin.amis.apps.PageTrigger\n    pageId: \"404\"\n    html: nsfile:///404.html\n", Flow.class));
        var access = mock(PublishedFlowAccess.class);
        when(access.lookupAfterEntry(anyString(), anyString())).thenReturn(selected);
        when(access.withFlowExecutionPermission(any(), eq(selected), any())).thenAnswer(call -> invokeSupplier(call.getArgument(2)));
        var invocation = mock(PublishedFlowInvocation.class);
        when(invocation.finishRequest()).thenReturn(Mono.empty());
        var files = mock(io.kestra.webserver.rbac.FlowNamespaceFileReaderV1.class);
        when(files.read(any(), eq("main"), same(selected.flow()), eq("company.demo"), eq("/404.html"), eq(1_048_576)))
            .thenReturn(Mono.just(Optional.of(new io.kestra.webserver.rbac.FlowNamespaceFileReaderV1.Content("company.demo", "/404.html",
                "<html>not found</html>".getBytes(java.nio.charset.StandardCharsets.UTF_8)))));
        var provider = new AmisHttpRouteProvider(access, invocation, mock(PublishedExecutionResults.class),
            new PublishedFlowSchemas(files), mock(RuntimeAssets.class), mock(PageDocument.class), htmlDocument(),
            new PublishedFlowHtml(files), 1);
        var missing = authenticated(HttpRequest.GET("/company.demo/greeting-app/missing"));
        var response = Mono.from(provider.handle(missing, provider.match(missing.getMethod(), missing.getPath()).orElseThrow())).block();
        assertEquals(HttpStatus.NOT_FOUND, response.getStatus());
        assertEquals("<html>not found</html>", new String((byte[]) response.body(), java.nio.charset.StandardCharsets.UTF_8));
        var direct = authenticated(HttpRequest.GET("/company.demo/greeting-app/404"));
        var directResponse = Mono.from(provider.handle(direct, provider.match(direct.getMethod(), direct.getPath()).orElseThrow())).block();
        assertEquals(HttpStatus.OK, directResponse.getStatus());
        assertEquals("<html>not found</html>", new String((byte[]) directResponse.body(), java.nio.charset.StandardCharsets.UTF_8));
    }

    @Test void missingHtmlDocumentUsesThe404PageAndMissing404PageReturnsEmpty404() throws Exception {
        var selected = snapshot(YamlParser.parse("namespace: company.demo\nid: greeting-app\nrevision: 3\ntriggers:\n"
            + "  - id: page-home\n    type: io.kestra.plugin.amis.apps.PageTrigger\n    pageId: home\n    html: nsfile:///home.html\n", Flow.class));
        var access = mock(PublishedFlowAccess.class);
        when(access.lookupAfterEntry(anyString(), anyString())).thenReturn(selected);
        when(access.withFlowExecutionPermission(any(), eq(selected), any())).thenAnswer(call -> invokeSupplier(call.getArgument(2)));
        var invocation = mock(PublishedFlowInvocation.class);
        when(invocation.finishRequest()).thenReturn(Mono.empty());
        var files = mock(io.kestra.webserver.rbac.FlowNamespaceFileReaderV1.class);
        when(files.read(any(), eq("main"), same(selected.flow()), eq("company.demo"), eq("/home.html"), eq(1_048_576)))
            .thenReturn(Mono.just(Optional.empty()));
        var provider = new AmisHttpRouteProvider(access, invocation, mock(PublishedExecutionResults.class),
            new PublishedFlowSchemas(files), mock(RuntimeAssets.class), mock(PageDocument.class), htmlDocument(),
            new PublishedFlowHtml(files), 1);
        var request = authenticated(HttpRequest.GET("/company.demo/greeting-app/home"));
        assertStatus(HttpStatus.NOT_FOUND, () -> Mono.from(provider.handle(request,
            provider.match(request.getMethod(), request.getPath()).orElseThrow())).block());
        verify(files).read(any(), eq("main"), same(selected.flow()), eq("company.demo"), eq("/home.html"), eq(1_048_576));
        verifyNoMoreInteractions(files);
    }

    private static HtmlDocument htmlDocument() {
        CsrfConfiguration csrf = mock(CsrfConfiguration.class);
        when(csrf.getCookieName()).thenReturn("XSRF-TOKEN");
        @SuppressWarnings("unchecked")
        CsrfTokenGenerator<HttpRequest<?>> generator = mock(CsrfTokenGenerator.class);
        when(generator.generateCsrfToken(any())).thenReturn("token");
        @SuppressWarnings("unchecked")
        CsrfTokenValidator<HttpRequest<?>> validator = mock(CsrfTokenValidator.class);
        return new HtmlDocument(csrf, generator, validator);
    }

    private static PublishedFlowAccess.Snapshot snapshot(Flow flow) {
        return new PublishedFlowAccess.Snapshot(ProcessedFlow.of(io.kestra.core.services.FlowParsingService.toFlowWithSource(flow)),
            RouteDeclarations.from(flow));
    }

    private static Flow flow(boolean sync, boolean disabled) {
        String mode = sync ? "SYNC" : "ASYNC";
        return new YamlParser().parse("namespace: company.demo\nid: greeting-app\nrevision: 1\ntriggers:\n  - id: page-home\n    type: io.kestra.plugin.amis.apps.PageTrigger\n    pageId: home\n    html: nsfile:///home.html\n  - id: api-greet\n    type: io.kestra.plugin.amis.apps.ApiTrigger\n    apiId: greet\n    mode: " + mode + (sync ? "\n    syncTimeout: PT0.01S" : "") + "\n", Flow.class);
    }

    private static AmisHttpRouteProvider provider(PublishedFlowAccess.Snapshot snapshot, int capacity) {
        PublishedFlowAccess access = mock(PublishedFlowAccess.class);
        when(access.lookupAfterEntry(anyString(), anyString())).thenReturn(snapshot);
        when(access.withFlowExecutionPermission(any(), eq(snapshot), any())).thenAnswer(call -> invokeSupplier(call.getArgument(2)));
        return new AmisHttpRouteProvider(access, mock(PublishedFlowInvocation.class), mock(PublishedExecutionResults.class),
            mock(SchemaResolver.class), mock(RuntimeAssets.class), mock(PageDocument.class), capacity);
    }

    private static void assertTarget(AmisHttpRouteProvider provider, HttpMethod method, String path, boolean document) {
        HttpExtensionRouteProviderV1.Target target = provider.match(method, path).orElseThrow(() -> new AssertionError(path));
        assertEquals(document, target.documentReturn(), path);
        assertEquals("company.demo", target.namespace(), path);
    }

    private static void assertStatus(HttpStatus status, Runnable action) {
        HttpStatusException error = assertThrows(HttpStatusException.class, action::run);
        assertEquals(status, error.getStatus());
    }
}

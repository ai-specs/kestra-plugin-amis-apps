package io.kestra.plugin.amis.apps.runtime;

import io.kestra.plugin.amis.apps.domain.HtmlReference;
import io.kestra.webserver.rbac.FlowNamespaceFileReaderV1;
import io.micronaut.security.authentication.Authentication;
import reactor.core.publisher.Mono;

import java.util.Objects;
import java.util.Optional;

/** Request-bound consumer of the published Flow-authorized HTML file reader. */
final class PublishedFlowHtml {
    static final int MAX_BYTES = 1_048_576;

    private final FlowNamespaceFileReaderV1 files;

    PublishedFlowHtml(FlowNamespaceFileReaderV1 files) {
        this.files = Objects.requireNonNull(files, "Published Flow namespace reader required");
    }

    Mono<Optional<byte[]>> resolve(Authentication identity, PublishedFlowAccess.Snapshot snapshot,
                                   String namespace, String uri) {
        return Mono.defer(() -> {
            Objects.requireNonNull(identity, "Production identity required");
            Objects.requireNonNull(snapshot, "Validated runtime Flow required");
            if (!snapshot.flow().getNamespace().equals(namespace)) {
                return Mono.error(new IllegalArgumentException("HTML namespace differs from runtime Flow"));
            }
            HtmlReference reference = HtmlReference.parse(uri);
            return files.read(identity, "main", snapshot.flow(), namespace, reference.path(), MAX_BYTES)
                .map(content -> content.map(value -> {
                    if (!namespace.equals(value.namespace()) || !reference.path().equals(value.path())) {
                        throw new IllegalStateException("Published file tuple differs from requested HTML document");
                    }
                    return value.bytes();
                }));
        });
    }
}

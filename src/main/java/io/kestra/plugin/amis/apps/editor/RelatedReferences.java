package io.kestra.plugin.amis.apps.editor;

import com.fasterxml.jackson.core.JsonFactory;
import com.fasterxml.jackson.core.StreamReadConstraints;
import com.fasterxml.jackson.core.StreamReadFeature;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.kestra.plugin.amis.apps.domain.AmisSchema;
import io.kestra.plugin.amis.apps.domain.Identifiers;
import io.kestra.plugin.amis.apps.domain.SchemaReference;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Set;
import java.util.TreeSet;

public final class RelatedReferences {
    public static final int MAX_REFERENCES = 128;
    private static final ObjectMapper MAPPER = new ObjectMapper(JsonFactory.builder()
        .streamReadConstraints(StreamReadConstraints.builder().maxNestingDepth(AmisSchema.MAX_DEPTH).build())
        .enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION).build())
        .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS);

    private RelatedReferences() { }

    public static List<String> refs(byte[] bytes) {
        if (bytes == null || bytes.length == 0 || bytes.length > AmisSchema.MAX_BYTES) {
            throw new IllegalArgumentException("JSON byte limit exceeded or empty input");
        }
        try {
            String json = StandardCharsets.UTF_8.newDecoder()
                .onMalformedInput(CodingErrorAction.REPORT).onUnmappableCharacter(CodingErrorAction.REPORT)
                .decode(ByteBuffer.wrap(bytes)).toString();
            JsonNode root = MAPPER.readTree(json);
            if (root == null) throw new IllegalArgumentException("JSON document is empty");
            Set<String> paths = new TreeSet<>();
            collect(root, paths);
            return List.copyOf(paths);
        } catch (IOException exception) {
            throw new IllegalArgumentException("Invalid, non-UTF-8 or over-depth JSON", exception);
        }
    }

    public static boolean allows(String sourceNs, String targetNs, String path, byte[] sourceBytes) {
        try {
            Identifiers.namespace(sourceNs);
            Identifiers.namespace(targetNs);
            new SchemaReference(path);
            if (!sourceNs.startsWith(targetNs + ".")) {
                return false;
            }
            AmisSchema.parse(sourceBytes);
            return refs(sourceBytes).contains(path);
        } catch (IllegalArgumentException exception) {
            return false;
        }
    }

    private static void collect(JsonNode node, Set<String> paths) {
        if (node.isObject()) {
            JsonNode reference = node.get("$ref");
            if (reference != null && reference.isTextual()) {
                try {
                    paths.add(SchemaReference.parse(reference.textValue()).path());
                } catch (IllegalArgumentException exception) {
                }
                if (paths.size() > MAX_REFERENCES) throw new IllegalArgumentException("Related resource limit exceeded");
            }
        }
        if (node.isContainerNode()) {
            for (JsonNode child : node) {
                collect(child, paths);
            }
        }
    }
}

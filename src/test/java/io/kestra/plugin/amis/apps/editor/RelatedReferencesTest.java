package io.kestra.plugin.amis.apps.editor;

import io.kestra.plugin.amis.apps.domain.AmisSchema;
import org.junit.jupiter.api.Test;

import java.nio.charset.StandardCharsets;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

class RelatedReferencesTest {
    private static final byte[] SOURCE = json("""
        {"type":"page","body":{"$ref":"nsfile:///layouts/shared.json"}}
        """);

    @Test void allowsOnlyExplicitReferencesInStrictAncestorNamespaces() {
        assertTrue(RelatedReferences.allows("company.team.app", "company.team", "/layouts/shared.json", SOURCE));
        assertTrue(RelatedReferences.allows("company.team.app", "company", "/layouts/shared.json", SOURCE));
        for (String target : List.of("company.team.app", "company.team.app.child", "company.other", "other")) {
            assertFalse(RelatedReferences.allows("company.team.app", target, "/layouts/shared.json", SOURCE));
        }
        assertFalse(RelatedReferences.allows("company2.team", "company", "/layouts/shared.json", SOURCE));
        assertFalse(RelatedReferences.allows("company.team", "company", "/unlisted.json", SOURCE));
        assertFalse(RelatedReferences.allows(null, "company", "/layouts/shared.json", SOURCE));
    }

    @Test void discoversOnlyRefFieldsAndReturnsSortedUniquePathsFromLayouts() {
        assertEquals(List.of("/a.json", "/z.json"), RelatedReferences.refs(json("""
            {"type":"container","body":[{"$ref":"nsfile:///z.json"},
            {"nested":{"$ref":"nsfile:///a.json"}},{"$ref":"nsfile:///z.json"},
            {"text":"nsfile:///ordinary.json"},"nsfile:///string.json",
            {"$ref":"#/definitions/local"},{"$ref":"#local"},{"$ref":42}]}
            """)));
        assertFalse(RelatedReferences.allows("company.team", "company", "/a.json",
            json("{\"type\":\"container\",\"$ref\":\"nsfile:///a.json\"}")));
        assertFalse(RelatedReferences.allows("company.team", "company", "/a.json",
            json("{\"type\":\"page\",\"text\":\"nsfile:///a.json\"}")));
    }

    @Test void ignoresUnsafeAndExternalReferencesWithoutNormalizingThem() {
        for (String reference : List.of("https://example.com/a.json", "nsfile:///../a.json",
            "nsfile:///folder/../a.json", "nsfile:///%61.json", "nsfile:///a.json#local",
            "nsfile:///a.json?query", "nsfile://host/a.json", "nsfile:////a.json", "/a.json")) {
            byte[] source = json("{\"type\":\"page\",\"$ref\":\"" + reference + "\"}");
            assertEquals(List.of(), RelatedReferences.refs(source), reference);
            assertFalse(RelatedReferences.allows("company.team", "company", "/a.json", source), reference);
        }
        for (String path : List.of("/%61.json", "/folder/../a.json", "a.json")) {
            assertFalse(RelatedReferences.allows("company.team", "company", path, SOURCE));
        }
    }

    @Test void rejectsDuplicateKeysMalformedJsonAndInvalidUtf8() {
        for (byte[] source : List.of(json("{\"$ref\":\"nsfile:///a.json\",\"$ref\":\"nsfile:///b.json\"}"),
            json("{\"nested\":{\"key\":1,\"key\":2}}"), json("{} {}"), json("{"),
            new byte[]{(byte) 0xc3, (byte) 0x28}, new byte[0])) {
            assertThrows(IllegalArgumentException.class, () -> RelatedReferences.refs(source));
            assertFalse(RelatedReferences.allows("company.team", "company", "/a.json", source));
        }
        assertThrows(IllegalArgumentException.class, () -> RelatedReferences.refs(null));
    }

    @Test void enforcesExactByteAndDepthLimits() {
        String prefix = "{\"type\":\"page\",\"padding\":\"";
        String suffix = "\",\"$ref\":\"nsfile:///a.json\"}";
        byte[] atLimit = json(prefix + "x".repeat(AmisSchema.MAX_BYTES - prefix.length() - suffix.length()) + suffix);
        assertEquals(AmisSchema.MAX_BYTES, atLimit.length);
        assertEquals(List.of("/a.json"), RelatedReferences.refs(atLimit));
        assertThrows(IllegalArgumentException.class,
            () -> RelatedReferences.refs(json(new String(atLimit, StandardCharsets.UTF_8) + " ")));
        assertEquals(List.of(), RelatedReferences.refs(json("[".repeat(64) + "0" + "]".repeat(64))));
        assertThrows(IllegalArgumentException.class,
            () -> RelatedReferences.refs(json("[".repeat(65) + "0" + "]".repeat(65))));
    }

    @Test void refusesTooManyDistinctReferences() {
        String entries=java.util.stream.IntStream.rangeClosed(0,128)
            .mapToObj(index->"{\"$ref\":\"nsfile:///file"+index+".json\"}")
            .collect(java.util.stream.Collectors.joining(","));
        byte[] bytes=json("{\"type\":\"page\",\"definitions\":["+entries+"]}");
        assertThrows(IllegalArgumentException.class,()->RelatedReferences.refs(bytes));
        assertFalse(RelatedReferences.allows("company.team","company","/file0.json",bytes));
    }

    private static byte[] json(String value) {
        return value.getBytes(StandardCharsets.UTF_8);
    }
}

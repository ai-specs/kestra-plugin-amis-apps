package io.kestra.plugin.amis.apps.runtime;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** The forwarded document is authored inside the namespace; only the canonical runtime element may run. */
class HtmlDocumentTest {
    private static final String NONCE = "kJb7cQ1mV0zN4pR8sW2uTg";
    private static final String ELEMENT = "<script type=\"module\" src=\"./assets/runtime.js\"></script>";
    private static final String TRUSTED = "<script type=\"module\" src=\"./assets/runtime.js\" nonce=\"" + NONCE + "\"></script>";

    @Test void canonicalRuntimeElementReceivesTheNonceAndNothingElseChanges() {
        String document = "<!doctype html><html><head><meta name=\"csrf-token\" content=\"t\"></head><body><div id=\"root\"></div>\n"
            + ELEMENT + "<p>after</p></body></html>";
        assertEquals(document.replace(ELEMENT, TRUSTED), HtmlDocument.runtimeDocument(document, NONCE));
        assertEquals(TRUSTED + "<p>x</p>" + TRUSTED,
            HtmlDocument.runtimeDocument(ELEMENT + "<p>x</p>" + ELEMENT, NONCE));
    }

    @Test void attributeOrderQuotesAndWhitespaceOfTheRuntimeElementAreAccepted() {
        for (String element : List.of(
            "<script src='./assets/runtime.js' type='module'></script>",
            "<SCRIPT TYPE=module SRC=./assets/runtime.js></SCRIPT>",
            "<script\n  type = \"module\"\n  src = \"./assets/runtime.js\" ></script >",
            "<script defer type=\"module\" async src=\"./assets/runtime.js\"></script>")) {
            String output = HtmlDocument.runtimeDocument("<body>" + element + "</body>", NONCE);
            String lower = output.toLowerCase(Locale.ROOT);
            assertEquals(1, count(output, "nonce="), element);
            assertTrue(lower.contains(" nonce=\"" + NONCE.toLowerCase(Locale.ROOT) + "\">"), element);
            assertTrue(lower.contains("./assets/runtime.js"), element);
            assertTrue(Pattern.compile("type[ \\t\\n\\f\\r]*=[ \\t\\n\\f\\r]*[\"']?module[\"']?[ \\t\\n\\f\\r]").matcher(lower).find(), element);
        }
    }

    @Test void selfClosingSpellingIsReadTheWayHtmlReadsIt() {
        // HTML ignores the self-closing mark on a script element, so these are the same canonical element.
        assertEquals("<script type=\"module\" src=\"./assets/runtime.js\" nonce=\"" + NONCE + "\"/></script>",
            HtmlDocument.runtimeDocument("<script type=\"module\" src=\"./assets/runtime.js\"/></script>", NONCE));
        assertEquals("<script type=\"module\" src=\"./assets/runtime.js\"  nonce=\"" + NONCE + "\"/></script >",
            HtmlDocument.runtimeDocument("<script type=\"module\" src=\"./assets/runtime.js\" /></script >", NONCE));
        // Without an end tag the element is not empty, so it is not trusted.
        assertEquals(0, count(HtmlDocument.runtimeDocument("<script src='./assets/runtime.js' type='module'/>", NONCE), "nonce="));
        // Without whitespace or a closing quote before it, the "/" belongs to the attribute value.
        for (String element : List.of(
            "<script type=\"module\" src=./assets/runtime.js/></script>",
            "<script type=\"module\" src=\"./assets/runtime.js\"//></script>",
            "<script type=\"module\" src=\"./assets/runtime.js\"/defer></script >")) {
            assertEquals(0, count(HtmlDocument.runtimeDocument(element, NONCE), "nonce="), element);
        }
        // The nonce goes onto exactly one element in each document.
        assertEquals(2, count(HtmlDocument.runtimeDocument(
            "<script type=\"module\" src=\"./assets/runtime.js\"/></script><script type=\"module\" src=\"./assets/runtime.js\"></script>", NONCE), " nonce="));
    }

    @Test void documentWithoutACanonicalElementIsReturnedUnchanged() {
        for (String document : List.of("<html><body>static</body></html>", "", "<p>no script</p>",
            "<script>inline()</script>", "<script src=\"./assets/other.js\"></script>")) {
            assertEquals(document, HtmlDocument.runtimeDocument(document, NONCE), document);
        }
    }

    @Test void otherScriptElementsNeverReceiveTheNonce() {
        String document = String.join("\n",
            "<script>alert(1)</script>",
            "<script src=\"https://evil.example/x.js\"></script>",
            "<script src=\"/api/v1/main/namespaces/company.demo/files?path=/evil.js\"></script>",
            "<script type=\"module\" src=\"./assets/runtime.jsx\"></script>",
            "<script type=\"module\" src=\"../assets/runtime.js\"></script>",
            "<script type=\"module\" src=\"/ui/assets/evil.js\"></script>",
            "<script type=\"text/javascript\" src=\"./assets/runtime.js\"></script>",
            "<div onload=\"alert(1)\">text</div><a href=\"javascript:alert(1)\">link</a>",
            "<form action=\"https://evil.example\"><input name=\"csrf-token\"></form>");
        assertEquals(document, HtmlDocument.runtimeDocument(document, NONCE));
    }

    @Test void runtimeElementWithAnyOtherAttributeOrWithABodyIsNotTrusted() {
        for (String element : List.of(
            "<script type=\"module\" src=\"./assets/runtime.js\" onload=\"alert(1)\"></script>",
            "<script type=\"module\" src=\"./assets/runtime.js\" data-x=\"1\"></script>",
            "<script type=\"module\" src=\"./assets/runtime.js\" integrity=\"sha256-x\"></script>",
            "<script type=\"module\" src=\"./assets/runtime.js\">run()</script>",
            "<script src=\"https://evil.example/x.js\" type=\"module\" src=\"./assets/runtime.js\"></script>",
            "<script type=\"module\" src=\"./assets/runtime.js?x=1\"></script>",
            "<script type=\"module\" src=\"./assets/runtime.js/\"></script>",
            "<script type=\"module\" src=\"//evil.example/assets/runtime.js\"></script>",
            "<script type=\"module\" src=\"./assets/runtime.js\" defer=\"x></script>")) {
            assertEquals(0, count(HtmlDocument.runtimeDocument(element, NONCE), "nonce="), element);
        }
    }

    @Test void onlyTheExactCanonicalElementIsRewrittenEvenInsideDeceptiveMarkup() {
        for (String document : List.of(
            "<div data-x=\"" + ELEMENT + "\">text</div>",
            "<script type=\"module\" src=\"./assets/runtime.js\" =\"></script>",
            "<script type=\"module\" src=\"./assets/runtime.js\"/\"></script>",
            "<script data-x=\"a>b\" type=\"module\" src=\"./assets/runtime.js\"></script>",
            "<script type=\"module\" src=\"./assets/runtime.js\" defer=\"a>b\"></script>",
            "<!-- " + ELEMENT + " -->",
            "<script>var sample = '" + ELEMENT + "';</script>")) {
            // The nonce is inserted into the canonical element only; where that element sits is the browser's reading.
            String output = HtmlDocument.runtimeDocument(document, NONCE);
            assertEquals(document.replace(ELEMENT, TRUSTED), output, document);
            assertEquals(count(document, ELEMENT), count(output, " nonce=\"" + NONCE + "\""), document);
        }
    }

    @Test void policyTrustsOnlyTheNonceAndClosesFormBaseAndFraming() {
        String policy = HtmlDocument.contentSecurityPolicy(NONCE);
        Matcher scripts = Pattern.compile("script-src ([^;]+);").matcher(policy);
        assertTrue(scripts.find());
        assertEquals("'nonce-" + NONCE + "' 'strict-dynamic'", scripts.group(1));
        assertFalse(policy.contains("'unsafe-eval'"));
        for (String directive : List.of("base-uri 'none'", "form-action 'none'", "frame-ancestors 'self'", "object-src 'none'",
            "connect-src 'self'", "default-src 'self'")) assertTrue(policy.contains(directive), directive);
    }

    /** The transport browser test serves this same text, so the real runtime is checked under the policy production sends. */
    @Test void policyAndRuntimeElementEqualTheSharedContract() throws Exception {
        var contract = new com.fasterxml.jackson.databind.ObjectMapper()
            .readTree(java.nio.file.Files.readString(java.nio.file.Path.of("contracts/forwarded-page-policy.json")));
        assertEquals(1, contract.path("version").intValue());
        String template = contract.path("contentSecurityPolicy").asText();
        String placeholder = contract.path("noncePlaceholder").asText();
        assertEquals(1, count(template, placeholder), "the contract carries the nonce once");
        assertEquals(HtmlDocument.RUNTIME_SOURCE, contract.path("runtimeElement").path("src").asText());
        assertEquals("module", contract.path("runtimeElement").path("type").asText());
        assertEquals(template.replace(placeholder, NONCE), HtmlDocument.contentSecurityPolicy(NONCE));
        assertEquals(template.replace(placeholder, "AAAAAAAAAAAAAAAAAAAAAAAAAA"), HtmlDocument.contentSecurityPolicy("AAAAAAAAAAAAAAAAAAAAAAAAAA"));
    }

    @Test void policyNeverTrustsScriptsByOrigin() {
        String first = HtmlDocument.contentSecurityPolicy("AAAAAAAAAAAAAAAAAAAAAAAAAA");
        String second = HtmlDocument.contentSecurityPolicy("BBBBBBBBBBBBBBBBBBBBBB");
        assertNotEquals(first, second);
        for (String policy : new String[] {first, second}) {
            assertFalse(Pattern.compile("script-src[^;]*'self'").matcher(policy).find());
            assertTrue(policy.startsWith("default-src 'self'; script-src 'nonce-"));
        }
    }

    private static int count(String value, String part) {
        return value.split(Pattern.quote(part), -1).length - 1;
    }
}

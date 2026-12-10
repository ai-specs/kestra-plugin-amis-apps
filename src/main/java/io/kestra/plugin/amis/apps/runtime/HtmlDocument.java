package io.kestra.plugin.amis.apps.runtime;

import io.micronaut.http.HttpRequest;
import io.micronaut.http.HttpResponse;
import io.micronaut.http.HttpStatus;
import io.micronaut.http.MutableHttpResponse;
import io.micronaut.http.cookie.Cookie;
import io.micronaut.http.cookie.SameSite;
import io.micronaut.security.csrf.CsrfConfiguration;
import io.micronaut.security.csrf.generator.CsrfTokenGenerator;
import io.micronaut.security.csrf.validator.CsrfTokenValidator;

import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Renders a namespace HTML document with the same CSRF and browser security contract as the runtime shell.
 * The document is authored inside the Flow's namespace, so only the fixed runtime script may execute: each
 * response carries a fresh nonce, only the canonical runtime script element receives it, and the policy
 * leaves every other script, inline handler, form target and base URL to the browser to block.
 */
public final class HtmlDocument {
    /** Source of the fixed runtime script, resolved against the page URL. */
    static final String RUNTIME_SOURCE = "./assets/runtime.js";
    private static final Set<String> OPTIONAL_ATTRIBUTES = Set.of("async", "defer");
    // HTML whitespace and tag syntax, matched the way the HTML tokenizer reads a start tag.
    private static final String WHITESPACE = "[ \\t\\n\\f\\r]";
    private static final Pattern SCRIPT_OPEN = Pattern.compile("(?is)<script\\b([^>]*)>");
    private static final Pattern ATTRIBUTE = Pattern.compile("([^" + WHITESPACE + "=/>\"']+)(?:" + WHITESPACE + "*=" + WHITESPACE
        + "*(\"[^\"]*\"|'[^']*'|[^" + WHITESPACE + ">]*))?");
    private static final Pattern SCRIPT_CLOSE = Pattern.compile(WHITESPACE + "*</script" + WHITESPACE + "*>", Pattern.CASE_INSENSITIVE);
    private static final SecureRandom RANDOM = new SecureRandom();
    private final CsrfConfiguration csrf;
    private final CsrfTokenGenerator<HttpRequest<?>> generator;
    private final CsrfTokenValidator<HttpRequest<?>> validator;

    public HtmlDocument(CsrfConfiguration csrf, CsrfTokenGenerator<HttpRequest<?>> generator,
                        CsrfTokenValidator<HttpRequest<?>> validator) {
        this.csrf = Objects.requireNonNull(csrf);
        this.generator = Objects.requireNonNull(generator);
        this.validator = Objects.requireNonNull(validator);
    }

    public MutableHttpResponse<?> ok(HttpRequest<?> request, byte[] html) {
        return response(request, html, HttpStatus.OK);
    }

    public MutableHttpResponse<?> notFound(HttpRequest<?> request, byte[] html) {
        return response(request, html, HttpStatus.NOT_FOUND);
    }

    private MutableHttpResponse<?> response(HttpRequest<?> request, byte[] html, HttpStatus status) {
        Objects.requireNonNull(html, "HTML document required");
        String token = null;
        try {
            token = request.getCookies().findCookie(csrf.getCookieName()).map(Cookie::getValue)
                .filter(value -> validator.validateCsrfToken(request, value)).orElse(null);
        } catch (UnsupportedOperationException ignored) {
            // Simple client requests used by isolated tests may not expose cookies.
        }
        if (token == null || token.isBlank()) token = generator.generateCsrfToken(request);
        if (token == null || token.isBlank()) throw new IllegalStateException("CSRF token generation is unavailable");
        byte[] entropy = new byte[18];
        RANDOM.nextBytes(entropy);
        String nonce = Base64.getUrlEncoder().withoutPadding().encodeToString(entropy);
        String document = runtimeDocument(new String(html, StandardCharsets.UTF_8).replace("__AMIS_CSRF__", escape(token)), nonce);
        return HttpResponse.status(status).body(document.getBytes(StandardCharsets.UTF_8))
            .contentType("text/html; charset=utf-8")
            .header("Cache-Control", "no-store")
            .header("X-Content-Type-Options", "nosniff")
            .header("Content-Security-Policy", contentSecurityPolicy(nonce))
            .cookie(Cookie.of(csrf.getCookieName(), token).path("/").httpOnly(true).secure(request.isSecure()).sameSite(SameSite.Strict));
    }

    /** The policy for a document whose author is not the host: no script source is trusted by origin. */
    public static String contentSecurityPolicy(String nonce) {
        return "default-src 'self'; script-src 'nonce-" + nonce + "' 'strict-dynamic'; style-src 'self' 'unsafe-inline'; "
            + "img-src 'self' data:; font-src 'self' data:; connect-src 'self'; worker-src 'self'; object-src 'none'; "
            + "base-uri 'none'; form-action 'none'; frame-ancestors 'self'";
    }

    /**
     * Gives the nonce to each canonical runtime script element: an empty module element whose source is the
     * runtime and whose other attributes are at most async and defer. A "/" right before the ">" is read the way
     * HTML reads it: it only marks the tag self-closing, which is ignored for a script element. Every other script
     * element is left unchanged, so the policy blocks it. A document without the canonical element is returned
     * unchanged.
     */
    static String runtimeDocument(String document, String nonce) {
        Matcher scripts = SCRIPT_OPEN.matcher(document);
        StringBuilder result = new StringBuilder(document.length() + 32);
        int copied = 0;
        boolean stamped = false;
        while (scripts.find()) {
            Matcher close = SCRIPT_CLOSE.matcher(document);
            close.region(scripts.end(), document.length());
            if (!close.lookingAt() || !canonical(scripts.group(1))) continue;
            // Insert immediately before the ">" that ends the start tag, or before the "/" that precedes it.
            int end = document.charAt(scripts.end() - 2) == '/' ? scripts.end() - 2 : scripts.end() - 1;
            result.append(document, copied, end).append(" nonce=\"").append(nonce).append('"');
            copied = end;
            stamped = true;
        }
        if (!stamped) return document;
        return result.append(document, copied, document.length()).toString();
    }

    /** True when the whole start tag is one module runtime element and nothing else. */
    private static boolean canonical(String attributes) {
        // A "/" ends the attributes only after whitespace or a quoted value; elsewhere the browser keeps it in the value.
        String content = attributes.replaceFirst("(?<=" + WHITESPACE + "|[\"'])/" + WHITESPACE + "*$", "");
        Map<String, String> parsed = new HashMap<>();
        Matcher matcher = ATTRIBUTE.matcher(content);
        int consumed = 0;
        while (matcher.find()) {
            if (!htmlWhitespace(content.substring(consumed, matcher.start()))) return false;
            consumed = matcher.end();
            String value = matcher.group(2);
            if (value != null && !value.isEmpty() && (value.charAt(0) == '"' || value.charAt(0) == '\'')) {
                // A quoted value must close inside the start tag; an open quote makes the rest of the tag unreadable.
                if (value.length() < 2 || value.charAt(value.length() - 1) != value.charAt(0)) return false;
                value = value.substring(1, value.length() - 1);
            }
            // The browser keeps the first occurrence of a repeated attribute.
            parsed.putIfAbsent(matcher.group(1).toLowerCase(Locale.ROOT), value);
        }
        return htmlWhitespace(content.substring(consumed))
            && "module".equalsIgnoreCase(parsed.get("type")) && RUNTIME_SOURCE.equals(parsed.get("src"))
            && parsed.keySet().stream().allMatch(name -> name.equals("type") || name.equals("src") || OPTIONAL_ATTRIBUTES.contains(name));
    }

    private static boolean htmlWhitespace(CharSequence value) {
        for (int index = 0; index < value.length(); index++) {
            if (" \t\n\f\r".indexOf(value.charAt(index)) < 0) return false;
        }
        return true;
    }

    private static String escape(String value) {
        return value.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
            .replace("\"", "&quot;").replace("'", "&#39;");
    }
}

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
import java.util.Objects;

/** Renders a namespace HTML document with the same CSRF and browser security contract as the runtime shell. */
public final class HtmlDocument {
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
        String document = new String(html, StandardCharsets.UTF_8).replace("__AMIS_CSRF__", escape(token));
        return HttpResponse.status(status).body(document.getBytes(StandardCharsets.UTF_8))
            .contentType("text/html; charset=utf-8")
            .header("Cache-Control", "no-store")
            .header("X-Content-Type-Options", "nosniff")
            .header("Content-Security-Policy", PageDocument.CONTENT_SECURITY_POLICY)
            .cookie(Cookie.of(csrf.getCookieName(), token).path("/").httpOnly(true).secure(request.isSecure()).sameSite(SameSite.Strict));
    }

    private static String escape(String value) {
        return value.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
            .replace("\"", "&quot;").replace("'", "&#39;");
    }
}

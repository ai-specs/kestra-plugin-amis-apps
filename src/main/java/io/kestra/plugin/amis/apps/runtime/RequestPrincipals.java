package io.kestra.plugin.amis.apps.runtime;

import io.micronaut.security.authentication.Authentication;
import io.kestra.webserver.rbac.RbacAuthorizer;

import java.util.List;
import java.util.Objects;

/**
 * The authorization principal of the current request. Every gate of this extension opens its evaluation with the
 * same subject and roles, so one request is never a different identity at two gates.
 */
public final class RequestPrincipals {
    private RequestPrincipals() { }

    public static RbacAuthorizer.Principal of(Authentication authentication) {
        Objects.requireNonNull(authentication, "Authentication required");
        return new RbacAuthorizer.Principal(authentication.getName(), List.copyOf(authentication.getRoles()), null, null, List.of());
    }
}

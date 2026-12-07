package io.kestra.plugin.amis.apps.domain;

public record AppRoute(String namespace, String flowId, Kind kind, String declarationId) {
    public enum Kind { PAGE, API }

    public AppRoute {
        Identifiers.namespace(namespace);
        Identifiers.flowId(flowId);
        Identifiers.id(declarationId);
        if (kind == null) {
            throw new IllegalArgumentException("Missing route kind");
        }
    }

    public static AppRoute parse(String rawPath) {
        if (rawPath == null || rawPath.length() > 512) {
            throw new IllegalArgumentException("Invalid URL path");
        }
        String[] parts = rawPath.split("/", -1);
        if (parts.length < 4 || !parts[0].isEmpty()) {
            throw new IllegalArgumentException("Expected /namespace/flowId/{pageId} or /namespace/flowId/apis/{apiId}");
        }
        if (parts.length == 4 && parts[3].isEmpty()) {
            return new AppRoute(parts[1], parts[2], Kind.PAGE, "index");
        }
        if (parts.length == 4) {
            return new AppRoute(parts[1], parts[2], Kind.PAGE, Identifiers.pageId(parts[3]));
        }
        if (parts.length == 5 && parts[3].equals("apis")) {
            return new AppRoute(parts[1], parts[2], Kind.API, Identifiers.id(parts[4]));
        }
        throw new IllegalArgumentException("Invalid application route");
    }
}

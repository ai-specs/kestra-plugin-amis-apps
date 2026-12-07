package io.kestra.plugin.amis.apps.ui;

import io.kestra.core.models.flows.Flow;
import io.kestra.core.repositories.FlowRepositoryInterface;
import io.kestra.plugin.amis.apps.PageTrigger;
import io.kestra.plugin.amis.apps.runtime.RouteDeclarations;
import io.micronaut.context.annotation.Requires;
import io.micronaut.data.model.Pageable;
import io.micronaut.http.HttpResponse;
import io.micronaut.http.HttpStatus;
import io.micronaut.http.MediaType;
import io.micronaut.http.annotation.Controller;
import io.micronaut.http.annotation.Get;
import io.micronaut.http.annotation.Produces;
import io.micronaut.http.annotation.QueryValue;
import io.micronaut.scheduling.TaskExecutors;
import io.micronaut.scheduling.annotation.ExecuteOn;
import io.micronaut.security.annotation.Secured;
import io.micronaut.security.authentication.Authentication;
import io.micronaut.security.rules.SecurityRule;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

@Controller("/api/v1/{tenant}/extensions/amis-apps")
@Produces(MediaType.APPLICATION_JSON)
@ExecuteOn(TaskExecutors.IO)
@Secured(SecurityRule.IS_AUTHENTICATED)
@Requires(property = "kestra.amis-apps.enabled", value = "true")
public final class AmisPageCatalogController {
    private final FlowRepositoryInterface flows;

    public AmisPageCatalogController(FlowRepositoryInterface flows) {
        this.flows = flows;
    }

    @Get("/capabilities")
    public HttpResponse<?> capabilities(String tenant, Authentication authentication) {
        if (authentication == null || authentication.getName() == null || authentication.getName().isBlank()) {
            return error(HttpStatus.UNAUTHORIZED, "authentication_required");
        }
        if (!"main".equals(tenant)) return error(HttpStatus.NOT_FOUND, "not_found");
        return HttpResponse.ok(Map.of("allowed", true)).header("Cache-Control", "no-store");
    }

    @Get("/pages{?page,size}")
    public HttpResponse<?> pages(String tenant, Authentication authentication,
                                 @QueryValue(defaultValue = "1") int page,
                                 @QueryValue(defaultValue = "25") int size) {
        if (authentication == null || authentication.getName() == null || authentication.getName().isBlank()) {
            return error(HttpStatus.UNAUTHORIZED, "authentication_required");
        }
        if (!"main".equals(tenant)) return error(HttpStatus.NOT_FOUND, "not_found");
        if (page < 1 || size < 1 || size > 100) return error(HttpStatus.BAD_REQUEST, "invalid_page");
        try {
            var result = flows.find(Pageable.from(page, size), tenant, PageTrigger.class);
            List<Map<String, Object>> items = new ArrayList<>();
            for (Flow candidate : result) {
                var stored = flows.findById(tenant, candidate.getNamespace(), candidate.getId(),
                    Optional.ofNullable(candidate.getRevision()), false);
                if (stored.isEmpty()) continue;
                var item = item(stored.get());
                if (item != null) items.add(item);
            }
            return HttpResponse.ok(Map.of("items", items, "total", result.getTotal(), "page", page, "size", size,
                    "catalogEmpty", result.getTotal() == 0))
                .header("Cache-Control", "no-store");
        } catch (RuntimeException failure) {
            return error(HttpStatus.SERVICE_UNAVAILABLE, "page_catalog_unavailable");
        }
    }

    private static Map<String, Object> item(Flow flow) {
        if (flow == null || flow.isDeleted() || flow.isDisabled()) return null;
        final RouteDeclarations declarations;
        try {
            declarations = RouteDeclarations.from(flow);
        } catch (RuntimeException invalid) {
            return null;
        }
        if (declarations.activation() != RouteDeclarations.Status.ACTIVE || declarations.pages().isEmpty()) return null;
        List<Map<String, Object>> pages = new ArrayList<>();
        for (RouteDeclarations.Page page : declarations.pages()) {
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("pageId", page.pageId());
            row.put("triggerId", page.triggerId());
            String prefix = "/" + declarations.namespace() + "/" + declarations.flowId() + "/";
            String path = page.pageId().equals("index") ? prefix : prefix + page.pageId();
            row.put("path", path);
            row.put("aliases", page.pageId().equals("index")
                ? List.of(prefix, prefix + "index") : List.of(path));
            row.put("available", !page.disabled());
            pages.add(row);
        }
        Map<String, Object> row = new LinkedHashMap<>();
        row.put("namespace", declarations.namespace());
        row.put("flowId", declarations.flowId());
        row.put("revision", declarations.flowRevision());
        row.put("pages", pages);
        return row;
    }

    private static HttpResponse<?> error(HttpStatus status, String code) {
        return HttpResponse.status(status).body(Map.of("code", code)).header("Cache-Control", "no-store");
    }
}

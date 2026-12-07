package io.kestra.plugin.amis.apps.ui;

import io.kestra.core.models.flows.Flow;
import io.kestra.core.repositories.ArrayListTotal;
import io.kestra.core.repositories.FlowRepositoryInterface;
import io.kestra.core.serializers.YamlParser;
import io.kestra.plugin.amis.apps.PageTrigger;
import io.micronaut.data.model.Pageable;
import io.micronaut.http.HttpResponse;
import io.micronaut.http.HttpStatus;
import io.micronaut.security.authentication.Authentication;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Proxy;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;

class AmisPageCatalogControllerTest {
    private static final Flow FLOW = flow(false);
    private static final Flow DISABLED_PAGE = flow(true);
    private static final Flow INDEX_FLOW = YamlParser.parse("""
        id: app
        namespace: company.team
        revision: 3
        triggers:
          - id: page-index
            type: io.kestra.plugin.amis.apps.PageTrigger
            pageId: index
            html: nsfile:///pages/index.html
        """, Flow.class);
    private final Authentication authentication = Authentication.build("tester");

    @Test
    void listsEachFlowWithAllDeclaredPageUrls() {
        var controller = controller(FLOW);
        HttpResponse<?> response = controller.pages("main", authentication, 1, 25);
        assertEquals(HttpStatus.OK, response.getStatus());
        var body = (Map<?, ?>) response.body();
        assertEquals(1L, body.get("total"));
        assertEquals(false, body.get("catalogEmpty"));
        var items = (List<?>) body.get("items");
        assertEquals(1, items.size());
        var item = (Map<?, ?>) items.getFirst();
        assertEquals("company.team", item.get("namespace"));
        assertEquals("app", item.get("flowId"));
        var pages = (List<?>) item.get("pages");
        assertEquals(1, pages.size());
        var page = (Map<?, ?>) pages.getFirst();
        assertEquals("home", page.get("pageId"));
        assertEquals("/company.team/app/home", page.get("path"));
        assertEquals(true, page.get("available"));
    }

    @Test
    void indexPageUsesTheFlowRootCanonicalUrl() {
        var controller = controller(INDEX_FLOW);
        HttpResponse<?> response = controller.pages("main", authentication, 1, 25);
        assertEquals(HttpStatus.OK, response.getStatus());
        var item = (Map<?, ?>) ((List<?>) ((Map<?, ?>) response.body()).get("items")).getFirst();
        var page = (Map<?, ?>) ((List<?>) item.get("pages")).getFirst();
        assertEquals("index", page.get("pageId"));
        assertEquals("/company.team/app/", page.get("path"));
        assertEquals(List.of("/company.team/app/", "/company.team/app/index"), page.get("aliases"));
    }

    @Test
    void disabledPageIsListedWithoutBeingMarkedAvailable() {
        var controller = controller(DISABLED_PAGE);
        HttpResponse<?> response = controller.pages("main", authentication, 1, 25);
        assertEquals(HttpStatus.OK, response.getStatus());
        var item = (Map<?, ?>) ((List<?>) ((Map<?, ?>) response.body()).get("items")).getFirst();
        var page = (Map<?, ?>) ((List<?>) item.get("pages")).getFirst();
        assertEquals(false, page.get("available"));
        assertEquals("/company.team/app/home", page.get("path"));
    }

    @Test
    void flowWithoutSingleReadPermissionIsOmitted() {
        var controller = controller(FLOW, false);
        var response = controller.pages("main", authentication, 1, 25);
        assertEquals(HttpStatus.OK, response.getStatus());
        assertEquals(List.of(), ((Map<?, ?>) response.body()).get("items"));
        assertEquals(1L, ((Map<?, ?>) response.body()).get("total"));
    }

    @Test
    void rejectsInvalidPagingAndNonMainTenant() {
        var controller = controller(FLOW);
        assertEquals(HttpStatus.BAD_REQUEST, controller.pages("main", authentication, 0, 25).getStatus());
        assertEquals(HttpStatus.BAD_REQUEST, controller.pages("main", authentication, 1, 101).getStatus());
        assertEquals(HttpStatus.NOT_FOUND, controller.pages("other", authentication, 1, 25).getStatus());
        assertEquals(HttpStatus.UNAUTHORIZED, controller.pages("main", null, 1, 25).getStatus());
        assertEquals(HttpStatus.UNAUTHORIZED, controller.capabilities("main", null).getStatus());
    }

    @Test
    void repositoryFailureFailsClosedWithoutLeakingDetails() {
        var controller = new AmisPageCatalogController((FlowRepositoryInterface) Proxy.newProxyInstance(
            getClass().getClassLoader(), new Class<?>[]{FlowRepositoryInterface.class}, (instance, method, arguments) -> {
                throw new IllegalStateException("database password");
            }));
        var response = controller.pages("main", authentication, 1, 25);
        assertEquals(HttpStatus.SERVICE_UNAVAILABLE, response.getStatus());
        assertEquals(Map.of("code", "page_catalog_unavailable"), response.body());
    }

    private static AmisPageCatalogController controller(Flow flow) {
        return controller(flow, true);
    }

    private static AmisPageCatalogController controller(Flow flow, boolean readable) {
        return new AmisPageCatalogController((FlowRepositoryInterface) Proxy.newProxyInstance(
            AmisPageCatalogControllerTest.class.getClassLoader(), new Class<?>[]{FlowRepositoryInterface.class}, (instance, method, arguments) -> {
                if (method.getName().equals("find")) {
                    assertEquals("main", arguments[1]);
                    assertEquals(PageTrigger.class, arguments[2]);
                    return ArrayListTotal.of((Pageable) arguments[0], List.of(flow));
                }
                if (method.getName().equals("findById")) {
                    assertEquals("main", arguments[0]);
                    assertEquals(flow.getNamespace(), arguments[1]);
                    assertEquals(flow.getId(), arguments[2]);
                    assertEquals(Optional.of(flow.getRevision()), arguments[3]);
                    assertEquals(false, arguments[4]);
                    return readable ? Optional.of(flow) : Optional.empty();
                }
                throw new AssertionError("Unexpected repository scan: " + method.getName());
            }));
    }

    private static Flow flow(boolean disabledPage) {
        String declaration = """
            id: app
            namespace: company.team
            revision: 3
            triggers:
              - id: page-home
                type: io.kestra.plugin.amis.apps.PageTrigger
                pageId: home
                html: nsfile:///pages/home.html
            """;
        if (disabledPage) declaration = declaration.replace("- id: page-home", "- id: page-home\n    disabled: true");
        return YamlParser.parse(declaration, Flow.class);
    }
}

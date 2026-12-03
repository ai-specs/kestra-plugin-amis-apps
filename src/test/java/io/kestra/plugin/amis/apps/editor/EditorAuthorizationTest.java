package io.kestra.plugin.amis.apps.editor;

import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
import io.kestra.webserver.rbac.TypedAuthorization;
import static io.kestra.webserver.rbac.TypedAuthorization.*;
import java.util.List;

class EditorAuthorizationTest {
    @Test void formalManagementOperationsUseCurrentContractAndExactFileId(){
        for(Action action:List.of(Action.READ,Action.UPDATE,Action.CREATE)){
            var operation=EditorHandler.managementOperation(Resource.NAMESPACE_FILE,action,"company.p3.team","/pages/home.json",false);
            assertEquals(TypedAuthorization.CONTRACT_VERSION,operation.contractVersion());
            assertEquals(2,operation.contractVersion());assertEquals("/pages/home.json",operation.resourceId());
            assertEquals(Coverage.SINGLE,operation.coverage());assertEquals(Source.REST,operation.source());
            assertEquals(action==Action.READ?SideEffect.READ_ONLY:SideEffect.STORAGE_WRITE,operation.sideEffect());
        }
    }
    @Test void treeReadAndListDomainsIntersectByExactPath(){
        var read=new QueryDomain(List.of("company.p3.team"),List.of(),List.of(),true,true,DomainKind.RESTRICTED,
            List.of(new QueryDomain.ResourceDomain(List.of("company.p3.team"),List.of(),List.of(),List.of("/pages/home.json"))));
        var list=new QueryDomain(List.of("company.p3.team"),List.of(),List.of(),true,true,DomainKind.RESTRICTED,
            List.of(new QueryDomain.ResourceDomain(List.of("company.p3.team"),List.of(),List.of(),List.of("/pages/home.json","/pages/other.json"))));
        assertTrue(read.intersect(list).resourceAllowed("company.p3.team","/pages/home.json"));
        assertFalse(read.intersect(list).resourceAllowed("company.p3.team","/pages/other.json"));
        assertFalse(read.intersect(list).resourceAllowed("company.p3.team","/pages/outside.json"));
    }
}

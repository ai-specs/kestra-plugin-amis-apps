package io.kestra.plugin.amis.apps.testing.p3;

import io.kestra.webserver.rbac.*;
import static io.kestra.webserver.rbac.TypedAuthorization.*;
import io.micronaut.context.annotation.Requires;
import jakarta.inject.Singleton;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.concurrent.*;

@Singleton
@Requires(property="amis.p3.test-policy",value="true")
public final class P3Policy implements AuthorizationEvaluationProviderV1,TypedAuthorizationResolver,RbacAuthorizer {
    private Decision decision(Principal principal,Operation operation,boolean revoked) {
        audit("policy",principal.subject(),operation.resource().name()+":"+operation.action().name()+":"+operation.namespace());
        String subject=principal.subject();
        if(subject.equals("p3-admin"))return Decision.allow(operation.queryDomain());
        if(!List.of("p3-reader","p3-runtime","p3-revoked").contains(subject)||revoked&&subject.equals("p3-revoked"))
            return Decision.deny("Explicit P3 test policy denied");
        if(operation.namespace()!=null&&!operation.namespace().equals("company.p3.team"))return Decision.deny("Outside explicit P3 test namespace");
        if(operation.resource()==TypedAuthorization.Resource.FLOW&&(operation.action()==TypedAuthorization.Action.READ
            ||!subject.equals("p3-reader")&&operation.action()==TypedAuthorization.Action.EXECUTE))return Decision.allow(operation.queryDomain());
        if(operation.resource()==TypedAuthorization.Resource.EXTENSION_ROUTE&&operation.action()==TypedAuthorization.Action.EXECUTE)return Decision.allow(operation.queryDomain());
        if(operation.resource()==TypedAuthorization.Resource.NAMESPACE_FILE&&!subject.equals("p3-runtime")
            &&(operation.action()==TypedAuthorization.Action.READ||operation.action()==TypedAuthorization.Action.LIST||subject.equals("p3-revoked"))){
            if(subject.equals("p3-reader")&&operation.action()==TypedAuthorization.Action.READ)
                return Decision.allow(new QueryDomain(List.of("company.p3.team"),List.of(),List.of(),true,true,
                    DomainKind.RESTRICTED,List.of(new QueryDomain.ResourceDomain(List.of("company.p3.team"),List.of(),List.of(),List.of("/pages/home.json")))));
            return Decision.allow(operation.queryDomain());
        }
        return Decision.deny("Explicit P3 test management policy denied");
    }
    static synchronized void audit(String kind,String subject,String operation) {
        try { Files.writeString(Path.of("/tmp/p3-policy-audit.ndjson"),new com.fasterxml.jackson.databind.ObjectMapper()
            .writeValueAsString(java.util.Map.of("kind",kind,"subject",subject,"operation",operation))+"\n",
            java.nio.file.StandardOpenOption.CREATE,java.nio.file.StandardOpenOption.APPEND); }
        catch(java.io.IOException failure){throw new IllegalStateException("P3 test audit unavailable",failure);}
    }
    @Override public CompletionStage<AuthorizationEvaluationV1> begin(Principal principal,String tenant) {
        boolean revoked=Files.exists(Path.of("/tmp/p3-policy-revoked"));
        return CompletableFuture.completedFuture(new AuthorizationEvaluationV1(){
            public CompletionStage<Decision> authorize(Operation operation){return CompletableFuture.completedFuture(decision(principal,operation,revoked));}
            public CompletionStage<Void> close(){return CompletableFuture.completedFuture(null);}
        });
    }
    @Override public CompletionStage<Decision> authorize(Principal principal,Operation operation) {
        return CompletableFuture.completedFuture(decision(principal,operation,Files.exists(Path.of("/tmp/p3-policy-revoked"))));
    }
    @Override public CompletionStage<Boolean> authorize(Principal principal,RbacAuthorizer.Resource resource,RbacAuthorizer.Action action) {
        return CompletableFuture.completedFuture(principal.subject().equals("p3-admin"));
    }
}

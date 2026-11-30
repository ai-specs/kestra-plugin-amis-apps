package io.kestra.plugin.amis.apps.testing.p3;

import io.kestra.webserver.oidc.UserDirectoryV1;
import io.micronaut.context.annotation.Context;
import io.micronaut.context.annotation.Requires;
import io.micronaut.context.annotation.Value;

@Context
@Requires(property="amis.p3.test-policy",value="true")
public final class P3Users {
    public P3Users(UserDirectoryV1 users,@Value("${amis.p3.test-password}")String password){
        for(String subject:java.util.List.of("p3-reader","p3-runtime","p3-revoked"))
            if(users.find(subject).isEmpty())users.create(subject,subject,subject+"@example.invalid",password);
    }
}

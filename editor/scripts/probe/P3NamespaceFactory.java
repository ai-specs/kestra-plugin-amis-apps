package io.kestra.plugin.amis.apps.testing.p3;

import io.kestra.core.storages.*;
import io.kestra.core.namespace.NamespaceFileMetadataStateStore;
import io.micronaut.context.annotation.Requires;
import io.micronaut.context.annotation.Replaces;
import jakarta.inject.Singleton;
import java.lang.reflect.*;

@Singleton
@Requires(property="amis.p3.test-policy",value="true")
@Replaces(NamespaceFactory.class)
public final class P3NamespaceFactory extends NamespaceFactory {
    public P3NamespaceFactory(NamespaceFileMetadataStateStore store,NamespaceFileBackend backend){super(store,backend);}
    @Override public Namespace of(String tenant,String namespace){
        Namespace delegate=super.of(tenant,namespace);
        return (Namespace)Proxy.newProxyInstance(Namespace.class.getClassLoader(),new Class[]{Namespace.class},(proxy,method,args)->{
            P3Policy.audit("namespace","request",namespace+":"+method.getName());
            try{return method.invoke(delegate,args);}catch(InvocationTargetException failure){throw failure.getCause();}
        });
    }
}

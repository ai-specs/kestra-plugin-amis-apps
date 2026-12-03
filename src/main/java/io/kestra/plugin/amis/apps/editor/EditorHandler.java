package io.kestra.plugin.amis.apps.editor;

import com.fasterxml.jackson.databind.ObjectMapper;
import io.kestra.core.storages.NamespaceFactory;
import io.kestra.plugin.amis.apps.runtime.*;
import io.kestra.webserver.rbac.*;
import static io.kestra.webserver.rbac.TypedAuthorization.*;
import io.micronaut.http.*;
import io.micronaut.http.exceptions.HttpStatusException;
import io.micronaut.http.body.CloseableByteBody;
import io.micronaut.security.authentication.Authentication;
import reactor.core.publisher.Mono;
import java.util.*;
import java.time.Duration;
import javax.sql.DataSource;

public final class EditorHandler {
    private final TypedAuthorizationGate gate;
    private final RbacConfiguration configuration;
    private final NamespaceFactory namespaces;
    private final java.util.function.Supplier<io.micronaut.transaction.TransactionOperations<java.sql.Connection>> dataSource;
    private final RuntimeAssets assets;
    private final PageDocument documents;
    private final ObjectMapper mapper = new ObjectMapper();
    public EditorHandler(TypedAuthorizationGate gate, RbacConfiguration configuration, NamespaceFactory namespaces,
        java.util.function.Supplier<io.micronaut.transaction.TransactionOperations<java.sql.Connection>> dataSource, RuntimeAssets assets, PageDocument documents) {
        this.gate=gate; this.configuration=configuration; this.namespaces=namespaces; this.dataSource=dataSource;
        this.assets=assets; this.documents=documents;
    }
    public Mono<MutableHttpResponse<?>> handle(HttpRequest<?> request, Authentication identity, PublishedFlowAccess.Snapshot snapshot, String kind) {
        if(configuration.enabled()&&!gate.evaluationEnabled())return Mono.error(new HttpStatusException(HttpStatus.SERVICE_UNAVAILABLE,"Editor authorization is unavailable"));
        var principal = new RbacAuthorizer.Principal(identity.getName(), List.of(), null,null,List.of());
        java.util.function.Supplier<Mono<MutableHttpResponse<?>>> work = () -> allowed(principal, Resource.FLOW, Action.READ,
            snapshot.declarations().namespace(), snapshot.declarations().flowId(), false)
            .flatMap(ignore -> dispatch(request, principal, snapshot, kind));
        Mono<MutableHttpResponse<?>> result = !configuration.enabled()?Mono.defer(work)
            :gate.boundary(principal,"main",work).singleOrEmpty()
                .<MutableHttpResponse<?>>flatMap(response -> gate.finishCurrent().thenReturn(response));
        return result.doOnError(error->{
            var classes=new java.util.ArrayList<String>();Throwable cause=error;
            for(int index=0;cause!=null&&index<6;index++,cause=cause.getCause())classes.add(cause.getClass().getName());
            org.slf4j.LoggerFactory.getLogger(EditorHandler.class).warn("Editor failure category classes={}",classes);
        }).onErrorMap(IllegalArgumentException.class,error->new HttpStatusException(HttpStatus.BAD_REQUEST,"Invalid editor schema or target"))
            .onErrorMap(java.io.FileNotFoundException.class,error->new HttpStatusException(HttpStatus.NOT_FOUND,"Editor file not found"))
            .onErrorMap(java.sql.SQLException.class,error->{
                org.slf4j.LoggerFactory.getLogger(EditorHandler.class).warn("Editor SQL dependency failed: class={}, sqlState={}, vendorCode={}",
                    error.getClass().getName(),error.getSQLState(),error.getErrorCode());
                return new HttpStatusException(HttpStatus.SERVICE_UNAVAILABLE,"Editor coordination failed; reload before retrying");
            })
            .subscribeOn(reactor.core.scheduler.Schedulers.boundedElastic());
    }
    private Mono<Decision> allowed(RbacAuthorizer.Principal principal, Resource resource, Action action, String ns, String id, boolean query) {
        if (!configuration.enabled()) return Mono.just(Decision.allow(QueryDomain.unrestricted()));
        var operation = managementOperation(resource,action,ns,id,query);
        return gate.authorize(principal, operation).filter(Decision::allowed)
            .switchIfEmpty(Mono.error(new HttpStatusException(HttpStatus.FORBIDDEN,"Editor management permission required")));
    }
    static Operation managementOperation(Resource resource,Action action,String namespace,String path,boolean query){
        return new Operation(TypedAuthorization.CONTRACT_VERSION,Source.REST,resource,action,"main",namespace,path,
            new QueryDomain(List.of(namespace),List.of(),List.of(),true,query),query?Coverage.COMPLETE_QUERY:Coverage.SINGLE,
            Aggregate.NONE,action==Action.UPDATE||action==Action.CREATE?SideEffect.STORAGE_WRITE:SideEffect.READ_ONLY);
    }
    private Mono<MutableHttpResponse<?>> dispatch(HttpRequest<?> request, RbacAuthorizer.Principal principal,
        PublishedFlowAccess.Snapshot snapshot, String kind) {
        String ns=snapshot.declarations().namespace(), flow=snapshot.declarations().flowId();
        String prefix="/"+ns+"/"+flow+"/";
        if (kind.equals("editor")) return Mono.fromCallable(() -> {
            var pages=snapshot.declarations().pages().stream().filter(p->!p.disabled())
                .map(p->Map.of("pageId",p.pageId(),"path",p.schema().path(),"url",prefix+"pages/"+p.pageId())).toList();
            var previewAsset=assets.asset("assets/preview.js").orElseThrow(()->new IllegalStateException("Preview asset is missing"));
            String previewHash=java.util.Base64.getEncoder().encodeToString(java.util.HexFormat.of().parseHex(previewAsset.sha256()));
            String host=request.getHeaders().get("Host");
            if(host==null||!host.matches("(?:[A-Za-z0-9.-]+|\\[[A-Fa-f0-9:]+\\])(?::[0-9]{1,5})?"))
                throw new HttpStatusException(HttpStatus.BAD_REQUEST,"Invalid editor origin");
            String imageAssets=(request.isSecure()?"https://":"http://")+host+prefix+"editor-assets/";
            return documents.response(request,prefix,mapper.writeValueAsString(Map.of("version",1,"namespace",ns,"flowId",flow,
                "pages",pages,"apiBase",prefix+"editor-api/")))
                .header("Content-Security-Policy", "default-src 'none'; script-src 'self' 'sha256-"+previewHash+"'; style-src 'self' 'unsafe-inline'; img-src data: "+imageAssets+"; font-src 'self' data:; worker-src 'self'; connect-src 'self'; frame-src 'self'; media-src 'none'; object-src 'none'; base-uri 'self'; form-action 'none'; frame-ancestors 'self'");
        });
        if (kind.startsWith("editor-assets/")) return Mono.fromCallable(() -> {
            var asset=assets.asset("assets/"+kind.substring("editor-assets/".length()))
                .orElseThrow(()->new HttpStatusException(HttpStatus.NOT_FOUND,"Editor asset not found"));
            return (request.getMethod()==HttpMethod.HEAD ? HttpResponse.ok() : HttpResponse.ok(asset.bytes()))
                .contentType(asset.contentType()).contentLength(asset.bytes().length);
        });
        String targetNs=single(request,"namespace"), path=single(request,"path");
        String tenant=snapshot.flow().getTenantId();
        var files=new EditorFiles(namespaces,new DocumentLock(){
            public <T> T withLock(String target, Operation<T> work) throws Exception {
                var source=dataSource.get();
                if(source==null)throw new HttpStatusException(HttpStatus.SERVICE_UNAVAILABLE,"Editor coordination is unavailable");
                return new PostgresDocumentLock(source,Duration.ofSeconds(5)).withLock(target,work);
            }
        });
        if(kind.equals("editor-api/related-file")){
            var source=new EditorFiles.Target(tenant,ns,ns,single(request,"sourcePath"));
            var related=new EditorFiles.Target(tenant,ns,targetNs,path);
            if(!related.readonly())return Mono.error(new HttpStatusException(HttpStatus.FORBIDDEN,"Related resource must be in a parent namespace"));
            return allowed(principal,Resource.NAMESPACE_FILE,Action.READ,ns,source.path(),false)
                .flatMap(read->Mono.fromCallable(()->files.open(source)))
                .flatMap(content->{
                    if(!RelatedReferences.allows(ns,targetNs,path,content.text().getBytes(java.nio.charset.StandardCharsets.UTF_8)))
                        return Mono.error(new HttpStatusException(HttpStatus.FORBIDDEN,"File is not a referenced parent resource"));
                    return allowed(principal,Resource.NAMESPACE_FILE,Action.READ,targetNs,path,false)
                        .flatMap(read->Mono.fromCallable(()->content(files.open(related),false)));
                });
        }
        if(!ns.equals(targetNs))return Mono.error(new HttpStatusException(HttpStatus.FORBIDDEN,"Editor file management is limited to its URL namespace"));
        if(kind.equals("editor-api/tree")) {
            new EditorFiles.Target(tenant,ns,targetNs,path.equals("/")?"/placeholder.json":path+"/placeholder.json");
            return allowed(principal,Resource.NAMESPACE_FILE,Action.LIST,targetNs,null,true).flatMap(decision ->
                Mono.fromCallable(()->files.tree(tenant,ns,targetNs,path))
                    .flatMapMany(reactor.core.publisher.Flux::fromIterable)
                    .concatMap(entry->entry.directory()?Mono.just(entry):allowed(principal,Resource.NAMESPACE_FILE,Action.READ,targetNs,entry.path(),false)
                        .map(read->entry).onErrorResume(HttpStatusException.class,error->error.getStatus()==HttpStatus.FORBIDDEN
                            ?Mono.empty():Mono.error(error)),1)
                    .collectList().map(HttpResponse::ok));
        }
        if (request.getMethod()==HttpMethod.POST) {
            boolean directory=kind.equals("editor-api/directory");
            var creationTarget=new EditorFiles.Target(tenant,ns,targetNs,directory?path+"/placeholder.json":path);
            if(creationTarget.readonly())return Mono.error(new HttpStatusException(HttpStatus.FORBIDDEN,"Parent files are read-only"));
            return allowed(principal,Resource.NAMESPACE_FILE,Action.CREATE,targetNs,path,false).flatMap(create -> {
                if(directory)return Mono.fromCallable(()->HttpResponse.created(files.createDirectory(creationTarget,path)));
                return allowed(principal,Resource.NAMESPACE_FILE,Action.READ,targetNs,path,false)
                    .flatMap(read->allowed(principal,Resource.NAMESPACE_FILE,Action.UPDATE,targetNs,path,false)
                        .map(decision->true).onErrorResume(HttpStatusException.class,error->error.getStatus()==HttpStatus.FORBIDDEN?Mono.just(false):Mono.error(error))
                        .flatMap(canWrite->readBody(request).flatMap(bytes->Mono.fromCallable(()->content(files.create(creationTarget,bytes),canWrite).status(HttpStatus.CREATED)))));
            });
        }
        var target=new EditorFiles.Target(tenant,ns,targetNs,path);
        return allowed(principal,Resource.NAMESPACE_FILE,Action.READ,targetNs,path,false).flatMap(ignore -> {
            if(request.getMethod()==HttpMethod.GET) {
                Mono<Boolean> writable=target.readonly()?Mono.just(false):allowed(principal,Resource.NAMESPACE_FILE,Action.UPDATE,targetNs,path,false)
                    .map(decision->true).onErrorResume(HttpStatusException.class,error->error.getStatus()==HttpStatus.FORBIDDEN?Mono.just(false):Mono.error(error));
                return writable.flatMap(canWrite->Mono.fromCallable(()->content(files.open(target),canWrite)));
            }
            if(target.readonly())return Mono.error(new HttpStatusException(HttpStatus.FORBIDDEN,"Parent files are read-only"));
            return allowed(principal,Resource.NAMESPACE_FILE,Action.UPDATE,targetNs,path,false)
                .flatMap(write -> readBody(request).flatMap(bytes -> Mono.fromCallable(()->content(files.save(target,ifMatch(request),bytes),true))));
        });
    }
    private static MutableHttpResponse<?> content(EditorFiles.Content file,boolean canWrite) {
        return HttpResponse.ok(Map.of("namespace",file.namespace(),"path",file.path(),"revision",file.revision(),
            "sha256",file.sha256(),"etag",file.etag(),"text",file.text(),"readonly",file.readonly(),"canWrite",canWrite))
            .header("ETag",file.etag()).contentType("application/json");
    }
    private static String single(HttpRequest<?> request,String name){
        var values=request.getParameters().getAll(name);
        if(values.size()!=1)throw new HttpStatusException(HttpStatus.BAD_REQUEST,"Explicit editor target required");
        return values.getFirst();
    }
    private static String ifMatch(HttpRequest<?> request){
        var values=request.getHeaders().getAll("If-Match");
        if(values.isEmpty())return null;
        if(values.size()!=1)throw new HttpStatusException(HttpStatus.BAD_REQUEST,"Single If-Match required");
        return values.getFirst();
    }
    private static Mono<byte[]> readBody(HttpRequest<?> request){
        if(!request.getContentType().map(type->type.matches(MediaType.APPLICATION_JSON_TYPE)).orElse(false))
            return Mono.error(new HttpStatusException(HttpStatus.UNSUPPORTED_MEDIA_TYPE,"JSON required"));
        Mono<byte[]> result;
        if(request instanceof ServerHttpRequest<?> server) result=Mono.using(server.byteBody()::move,
            body->Mono.fromCallable(()->{try(var input=body.toInputStream()){return EditorFiles.bounded(input);}})
                .subscribeOn(reactor.core.scheduler.Schedulers.boundedElastic()),CloseableByteBody::close);
        else result=Mono.fromSupplier(()->request.getBody(byte[].class).orElseThrow(()->new HttpStatusException(HttpStatus.BAD_REQUEST,"Missing JSON")));
        return result.timeout(Duration.ofSeconds(30)).onErrorMap(java.util.concurrent.TimeoutException.class,
            error->new HttpStatusException(HttpStatus.REQUEST_TIMEOUT,"Editor upload timed out"));
    }
}

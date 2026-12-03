package io.kestra.plugin.amis.apps.editor;

import io.kestra.core.storages.NamespaceFactory;
import io.kestra.core.storages.NamespaceFile;
import io.kestra.plugin.amis.apps.domain.Identifiers;
import io.kestra.plugin.amis.apps.domain.SchemaReference;
import io.kestra.plugin.amis.apps.domain.AmisSchema;
import io.micronaut.http.HttpStatus;
import io.micronaut.http.exceptions.HttpStatusException;
import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.HexFormat;
import java.util.List;

public final class EditorFiles {
    public static final int MAX_BYTES = 1_048_576;
    private final NamespaceFactory factory;
    private final DocumentLock lock;
    public EditorFiles(NamespaceFactory factory, DocumentLock lock) { this.factory = factory; this.lock = lock; }
    public record Target(String storageTenant, String flowNamespace, String namespace, String path) {
        public Target {
            if (storageTenant != null && !storageTenant.equals("main")) throw bad();
            Identifiers.namespace(flowNamespace); Identifiers.namespace(namespace);
            if (!flowNamespace.equals(namespace) && !flowNamespace.startsWith(namespace + ".")) throw denied();
            new SchemaReference(path);
        }
        public boolean readonly() { return !flowNamespace.equals(namespace); }
        public String key() { return "main\0" + namespace + "\0" + path; }
    }
    public record Content(String namespace, String path, int revision, String sha256, String etag, String text, boolean readonly) { }
    public record Entry(String path, boolean directory) { }
    public Content open(Target target) throws Exception {
        var ns = factory.of(target.storageTenant(), target.namespace());
        NamespaceFile file = ns.get(Path.of(target.path()));
        byte[] bytes;
        try (InputStream input = ns.getFileContent(file)) { bytes = bounded(input); }
        String text = StandardCharsets.UTF_8.newDecoder().onMalformedInput(java.nio.charset.CodingErrorAction.REPORT)
            .onUnmappableCharacter(java.nio.charset.CodingErrorAction.REPORT).decode(java.nio.ByteBuffer.wrap(bytes)).toString();
        String sha = hash(bytes);
        String etag = "\"" + hash((target.key() + "\0" + file.revision() + "\0" + sha).getBytes(StandardCharsets.UTF_8)) + "\"";
        return new Content(target.namespace(), target.path(), file.revision(), sha, etag, text, target.readonly());
    }
    public List<Entry> tree(String storageTenant, String flowNamespace, String namespace, String directory) throws Exception {
        Identifiers.namespace(flowNamespace); Identifiers.namespace(namespace);
        if (!namespace.equals(flowNamespace) && !flowNamespace.startsWith(namespace + ".")) throw denied();
        if (storageTenant != null && !storageTenant.equals("main")) throw bad();
        if (!directory.equals("/")) new SchemaReference(directory + "/placeholder.json");
        var children = factory.of(storageTenant, namespace).children(directory, true);
        if (children.size() > 500) throw new HttpStatusException(HttpStatus.REQUEST_ENTITY_TOO_LARGE, "Directory exceeds editor limit");
        String prefix=directory.equals("/")?"/":directory+"/";
        var entries=new java.util.TreeMap<String,Entry>();
        for(var child:children){
            String childPath=child.getPath();
            if(!childPath.startsWith(prefix)||childPath.equals(directory)||childPath.equals(prefix))continue;
            String relative=childPath.substring(prefix.length());
            int separator=relative.indexOf('/');
            if(separator>=0){String path=prefix+relative.substring(0,separator);entries.put(path,new Entry(path,true));}
            else if(child.isDirectory()){String path=childPath.endsWith("/")?childPath.substring(0,childPath.length()-1):childPath;entries.put(path,new Entry(path,true));}
            else if(childPath.endsWith(".json"))entries.put(childPath,new Entry(childPath,false));
        }
        return List.copyOf(entries.values());
    }
    public Content save(Target target, String ifMatch, byte[] bytes) throws Exception {
        if (target.readonly()) throw denied();
        if (ifMatch == null) throw new HttpStatusException(HttpStatus.PRECONDITION_REQUIRED, "If-Match is required");
        if (!ifMatch.matches("\"[a-f0-9]{64}\"")) throw bad();
        if (bytes == null || bytes.length == 0 || bytes.length > MAX_BYTES) throw new HttpStatusException(HttpStatus.REQUEST_ENTITY_TOO_LARGE, "Schema size is invalid");
        byte[] owned = bytes.clone();
        AmisSchema.parse(owned);
        return lock.withLock(target.key(), () -> {
            Content before = open(target);
            if (!before.etag().equals(ifMatch)) throw new HttpStatusException(HttpStatus.PRECONDITION_FAILED, "Schema changed; reload before saving");
            factory.of(target.storageTenant(), target.namespace()).putFile(Path.of(target.path()), new ByteArrayInputStream(owned));
            Content after = open(target);
            if (!after.sha256().equals(hash(owned))) throw new HttpStatusException(HttpStatus.CONFLICT, "Save result is uncertain; reload the file");
            return after;
        });
    }
    public Content create(Target target, byte[] bytes) throws Exception {
        if (target.readonly()) throw denied();
        if (bytes == null || bytes.length == 0 || bytes.length > MAX_BYTES) throw bad();
        byte[] owned = bytes.clone();
        AmisSchema.parse(owned);
        return lock.withLock(target.key(), () -> {
            var namespace = factory.of(target.storageTenant(), target.namespace());
            if (namespace.exists(Path.of(target.path()))) throw new HttpStatusException(HttpStatus.CONFLICT,"File already exists");
            namespace.putFile(Path.of(target.path()),new ByteArrayInputStream(owned),io.kestra.core.storages.Namespace.Conflicts.ERROR);
            Content after = open(target);
            if (!after.sha256().equals(hash(owned))) throw new HttpStatusException(HttpStatus.CONFLICT,"Create result is uncertain; reload the file");
            return after;
        });
    }
    public Entry createDirectory(Target target, String directory) throws Exception {
        if (target.readonly()) throw denied();
        new SchemaReference(directory + "/placeholder.json");
        if (!target.path().equals(directory + "/placeholder.json")) throw bad();
        return lock.withLock(target.key(), () -> {
            var namespace = factory.of(target.storageTenant(), target.namespace());
            if (namespace.exists(Path.of(directory))) throw new HttpStatusException(HttpStatus.CONFLICT,"Directory already exists");
            namespace.createDirectory(Path.of(directory));
            return new Entry(directory,true);
        });
    }
    static byte[] bounded(InputStream input) throws Exception {
        byte[] bytes = input.readNBytes(MAX_BYTES + 1);
        if (bytes.length == 0 || bytes.length > MAX_BYTES) throw new HttpStatusException(HttpStatus.REQUEST_ENTITY_TOO_LARGE, "Schema size is invalid");
        return bytes;
    }
    static String hash(byte[] bytes) {
        try { return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes)); }
        catch (java.security.NoSuchAlgorithmException impossible) { throw new IllegalStateException(impossible); }
    }
    private static HttpStatusException bad() { return new HttpStatusException(HttpStatus.BAD_REQUEST, "Invalid editor target or version"); }
    private static HttpStatusException denied() { return new HttpStatusException(HttpStatus.FORBIDDEN, "Editor target is read-only or outside the Flow namespace hierarchy"); }
}

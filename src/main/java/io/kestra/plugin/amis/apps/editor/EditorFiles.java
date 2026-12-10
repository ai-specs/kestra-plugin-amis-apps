package io.kestra.plugin.amis.apps.editor;

import io.kestra.core.storages.NamespaceFactory;
import io.kestra.core.storages.FileAttributes;
import io.kestra.core.storages.NamespaceFile;
import io.kestra.plugin.amis.apps.domain.Identifiers;
import io.kestra.plugin.amis.apps.domain.SchemaReference;
import io.kestra.plugin.amis.apps.domain.AmisSchema;
import io.micronaut.http.HttpStatus;
import io.micronaut.http.exceptions.HttpStatusException;
import java.io.ByteArrayInputStream;
import java.io.FileNotFoundException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.List;

public final class EditorFiles {
    public static final int MAX_BYTES = 1_048_576;
    static final int MAX_TREE_FILES = 500;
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
    List<Entry> tree(String storageTenant, String flowNamespace, String namespace, String directory, List<String> visiblePaths) throws Exception {
        new Target(storageTenant,flowNamespace,namespace,directory.equals("/")?"/placeholder.json":directory+"/placeholder.json");
        if (visiblePaths.size() > MAX_TREE_FILES) throw new HttpStatusException(HttpStatus.REQUEST_ENTITY_TOO_LARGE, "Directory exceeds editor limit");
        if (visiblePaths.isEmpty()) return List.of();
        String prefix=directory.equals("/")?"/":directory+"/";
        var files = factory.of(storageTenant, namespace);
        var entries=new java.util.TreeMap<String,Entry>();
        for(String path:visiblePaths){
            new SchemaReference(path);
            if(!path.startsWith(prefix))continue;
            try {
                if(files.getFileMetadata(Path.of(path)).getType()!=FileAttributes.FileType.File)continue;
            } catch(FileNotFoundException absent) { continue; }
            int separator=path.indexOf('/',prefix.length());
            String entry=separator>=0?path.substring(0,separator):path;
            entries.put(entry,new Entry(entry,separator>=0));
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

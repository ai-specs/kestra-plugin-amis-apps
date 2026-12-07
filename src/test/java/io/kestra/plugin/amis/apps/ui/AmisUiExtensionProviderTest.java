package io.kestra.plugin.amis.apps.ui;

import io.kestra.webserver.ui.UiExtensionProviderV1;
import io.kestra.webserver.ui.UiExtensionRegistry;
import org.junit.jupiter.api.Test;

import java.net.URL;
import java.net.URLClassLoader;
import java.nio.file.Path;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

class AmisUiExtensionProviderTest {
    @Test
    void packagedManifestAndResourcesAreAcceptedByThePublishedHostRegistry() throws Exception {
        String plugin = System.getProperty("amis.pluginJar");
        assertNotNull(plugin, "Gradle must provide the packaged plugin jar");
        var loader = new URLClassLoader(new URL[]{Path.of(plugin).toUri().toURL()}, getClass().getClassLoader()) {
            @Override
            protected Class<?> loadClass(String name, boolean resolve) throws ClassNotFoundException {
                if (name.equals("io.kestra.plugin.amis.apps.ui.AmisUiExtensionProvider")) {
                    synchronized (getClassLoadingLock(name)) {
                        Class<?> loaded = findLoadedClass(name);
                        if (loaded == null) loaded = findClass(name);
                        if (resolve) resolveClass(loaded);
                        return loaded;
                    }
                }
                return super.loadClass(name, resolve);
            }
        };
        try (loader) {
            Class<?> type = loader.loadClass("io.kestra.plugin.amis.apps.ui.AmisUiExtensionProvider");
            var provider = (UiExtensionProviderV1) type.getDeclaredConstructor().newInstance();
            var registry = new UiExtensionRegistry(List.of(provider));
            assertEquals(1, registry.descriptors().size());
            var descriptor = registry.descriptors().getFirst();
            assertEquals("amis-apps", descriptor.id());
            assertEquals("entry.js", descriptor.entry());
            assertEquals("/api/v1/main/extensions/amis-apps/capabilities", descriptor.capabilityPath());
            assertTrue(descriptor.files().containsKey("runtime.css"));
        }
    }
}

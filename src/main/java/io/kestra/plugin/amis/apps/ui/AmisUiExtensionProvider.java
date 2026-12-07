package io.kestra.plugin.amis.apps.ui;

import com.fasterxml.jackson.databind.ObjectMapper;
import io.kestra.webserver.ui.UiExtensionDescriptorV1;
import io.kestra.webserver.ui.UiExtensionProviderV1;
import io.micronaut.context.annotation.Requires;
import jakarta.inject.Singleton;

import java.io.IOException;
import java.util.Collection;
import java.util.List;

@Singleton
@Requires(property = "kestra.amis-apps.enabled", value = "true")
public final class AmisUiExtensionProvider implements UiExtensionProviderV1 {
    private final UiExtensionDescriptorV1 descriptor;

    public AmisUiExtensionProvider() {
        try (var input = AmisUiExtensionProvider.class.getResourceAsStream("/ui-extensions/amis-apps/manifest.json")) {
            if (input == null) throw new IllegalStateException("AMIS Apps UI resources missing");
            descriptor = new ObjectMapper().readValue(input, UiExtensionDescriptorV1.class);
        } catch (IOException failure) {
            throw new IllegalStateException("Invalid AMIS Apps UI manifest", failure);
        }
    }

    @Override
    public Collection<UiExtensionDescriptorV1> extensions() {
        return List.of(descriptor);
    }
}

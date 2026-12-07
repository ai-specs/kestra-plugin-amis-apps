<script setup>
import {computed, ref} from 'vue'
import {hostBasePath} from './page-url.mjs'

const props = defineProps({context: {type: Object, required: true}, text: {type: Object, required: true}})
const copied = ref('')
const createFlowUrl = computed(() => hostBasePath(props.context) + '/ui/main/flows/new')
const namespacesUrl = computed(() => hostBasePath(props.context) + '/ui/main/namespaces')

const flowYaml = `id: my-app
namespace: company.demo
tasks:
  - id: responseValue
    type: io.kestra.plugin.core.debug.Return
    format: '{{ {"message": "Hello from Flow"} | toJson }}'
outputs:
  - id: response
    type: JSON
    value: '{{ outputs.responseValue.value }}'
triggers:
  - id: page-index
    type: io.kestra.plugin.amis.apps.PageTrigger
    pageId: index
    html: nsfile:///index.html
  - id: api-run
    type: io.kestra.plugin.amis.apps.ApiTrigger
    apiId: run`

const htmlDocument = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="csrf-token" content="__AMIS_CSRF__">
  <meta name="amis-schema" content="./schemas/index.json">
  <title>My AMIS page</title>
  <link rel="stylesheet" href="./assets/runtime.css">
</head>
<body>
  <div id="root"></div>
  <script type="module" src="./assets/runtime.js"><\/script>
</body>
</html>`

const schemaDocument = `{
  "type": "page",
  "title": "Hello AMIS",
  "body": {
    "type": "form",
    "api": "post:run",
    "body": [
      {"type": "input-text", "name": "name", "label": "Name"},
      {"type": "tpl", "tpl": "Result: \${message}"}
    ]
  }
}`

async function copy(kind, value) {
  try {
    await navigator.clipboard.writeText(value)
    copied.value = kind
  } catch {
    copied.value = 'error'
  }
}
</script>

<template>
  <section class="amis-apps-guide" aria-labelledby="amis-guide-title">
    <div class="amis-guide-heading">
      <h2 id="amis-guide-title">{{ text.guideTitle }}</h2>
      <p>{{ text.guideDescription }}</p>
      <p class="amis-guide-note">{{ text.guideNote }}</p>
    </div>
    <ol class="amis-guide-steps">
      <li><strong>{{ text.guideStep1 }}</strong><p>{{ text.guideStep1Detail }}</p></li>
      <li><strong>{{ text.guideStep2 }}</strong><p>{{ text.guideStep2Detail }}</p></li>
      <li><strong>{{ text.guideStep3 }}</strong><p>{{ text.guideStep3Detail }}</p></li>
      <li><strong>{{ text.guideStep4 }}</strong><p>{{ text.guideStep4Detail }}</p></li>
    </ol>
    <div class="amis-guide-actions">
      <a class="kel-button" :href="createFlowUrl" target="_blank" rel="noopener noreferrer">{{ text.guideCreateFlow }}</a>
      <a class="kel-button" :href="namespacesUrl" target="_blank" rel="noopener noreferrer">{{ text.guideManageFiles }}</a>
    </div>
    <div class="amis-guide-code">
      <div class="amis-guide-block">
        <div class="amis-guide-block-header">
          <span>Flow YAML</span>
          <button class="kel-button kel-button--small" type="button" @click="copy('flow', flowYaml)">{{ copied === 'flow' ? text.guideCopied : text.guideCopy }}</button>
        </div>
        <pre><code>{{ flowYaml }}</code></pre>
      </div>
      <div class="amis-guide-block">
        <div class="amis-guide-block-header">
          <span>/index.html</span>
          <button class="kel-button kel-button--small" type="button" @click="copy('html', htmlDocument)">{{ copied === 'html' ? text.guideCopied : text.guideCopy }}</button>
        </div>
        <pre><code>{{ htmlDocument }}</code></pre>
      </div>
      <div class="amis-guide-block">
        <div class="amis-guide-block-header">
          <span>/index.json</span>
          <button class="kel-button kel-button--small" type="button" @click="copy('schema', schemaDocument)">{{ copied === 'schema' ? text.guideCopied : text.guideCopy }}</button>
        </div>
        <pre><code>{{ schemaDocument }}</code></pre>
      </div>
    </div>
    <p v-if="copied === 'error'" class="amis-guide-error" role="alert">{{ text.guideCopyFailed }}</p>
  </section>
</template>

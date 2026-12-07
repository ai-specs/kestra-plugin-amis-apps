<script setup>
import {computed, onMounted, ref, watch} from 'vue'
import {ElPagination} from 'element-plus'
import KsListingPage from '@kestra-io/design-system/components/Basic/KsContainer/KsListingPage'
import KsTable from '@kestra-io/design-system/components/Data/KsTable/KsTable'
import KsTableColumn from '@kestra-io/design-system/components/Data/KsTable/KsTableColumn'
import KsInput from '@kestra-io/design-system/components/Form/KsInput'
import {apiBase, filterRows, pageUrl, status} from './page-url.mjs'
import {messagesFor} from './messages.mjs'
import PageGuide from './PageGuide.vue'

const props = defineProps({context: {type: Object, required: true}})
const rows = ref([])
const total = ref(0)
const page = ref(1)
const size = ref(25)
const search = ref('')
const loading = ref(false)
const error = ref('')
const catalogEmpty = ref(false)
const text = computed(() => messagesFor(props.context.locale))
const filtered = computed(() => filterRows(rows.value, search.value))
const emptyCatalog = computed(() => !loading.value && !error.value && rows.value.length === 0 && catalogEmpty.value)
const rowKey = row => row.namespace + '/' + row.flowId

async function load() {
  loading.value = true
  error.value = ''
  try {
    const response = await props.context.request(apiBase(props.context) + '/extensions/amis-apps/pages?page=' + page.value + '&size=' + size.value, {headers: {Accept: 'application/json'}})
    const body = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(body?.code || 'request_failed')
    if (!Array.isArray(body.items) || !Number.isFinite(body.total)) throw new Error('invalid_response')
    rows.value = body.items
    total.value = Number(body.total)
    catalogEmpty.value = body.catalogEmpty === true || (Number(body.total) === 0 && body.items.length === 0)
  } catch (failure) {
    rows.value = []
    total.value = 0
    catalogEmpty.value = false
    error.value = failure?.message || 'request_failed'
  } finally {
    loading.value = false
  }
}

function open(page) {
  return pageUrl(props.context, page.path)
}

function changePage(next) {
  page.value = next
  void load()
}

function changeSize(next) {
  size.value = next
  page.value = 1
  void load()
}

watch(search, () => { page.value = 1 })
onMounted(load)
</script>

<template>
  <KsListingPage class="amis-apps-page" :aria-busy="loading">
    <header class="amis-apps-header">
      <div>
        <h1>{{ text.title }}</h1>
        <p>{{ text.description }}</p>
      </div>
      <div class="amis-apps-actions">
        <KsInput v-model="search" class="amis-apps-search" :placeholder="text.search" clearable />
        <button class="kel-button" type="button" :disabled="loading" @click="load">{{ text.refresh }}</button>
      </div>
    </header>
    <p v-if="error" class="amis-apps-error" role="alert">{{ text.error }} <button class="kel-button kel-button--small" type="button" @click="load">{{ text.retry }}</button></p>
    <PageGuide v-if="emptyCatalog" :context="context" :text="text" />
    <KsTable v-else :data="filtered" :row-key="rowKey" :empty-text="loading ? text.loading : text.noPages" class="amis-apps-table">
      <KsTableColumn :label="text.namespace" min-width="180">
        <template #default="{row}"><code>{{ row.namespace }}</code></template>
      </KsTableColumn>
      <KsTableColumn :label="text.flow" min-width="180">
        <template #default="{row}"><code>{{ row.flowId }}</code></template>
      </KsTableColumn>
      <KsTableColumn :label="text.pages" min-width="360">
        <template #default="{row}">
          <div class="amis-page-links">
            <template v-for="item in row.pages" :key="item.pageId">
              <a v-if="item.available" class="amis-page-link" :href="open(item)" target="_blank" rel="noopener noreferrer" :aria-label="text.openPage + ': ' + item.pageId" :title="open(item)">
                <span class="amis-page-id">{{ item.pageId }}</span>
                <code class="amis-page-url">{{ open(item) }}</code>
                <span aria-hidden="true">↗</span>
              </a>
              <span v-else class="amis-page-disabled" :title="text.disabled">
                <span class="amis-page-id">{{ item.pageId }}</span>
                <code class="amis-page-url">{{ open(item) }}</code>
                <span aria-hidden="true">·</span>
              </span>
            </template>
          </div>
        </template>
      </KsTableColumn>
      <KsTableColumn :label="text.status" width="150">
        <template #default="{row}"><span class="amis-status" :data-status="status(row, text)">{{ status(row, text) }}</span></template>
      </KsTableColumn>
    </KsTable>
    <div v-if="total > size || page > 1" class="amis-apps-pagination">
      <ElPagination :total="total" :current-page="page" :page-size="size" :page-sizes="[10, 25, 50, 100]" layout="sizes, prev, pager, next, total" size="small" @update:current-page="changePage" @update:page-size="changeSize" />
    </div>
  </KsListingPage>
</template>

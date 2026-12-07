const en = Object.freeze({
  title: 'AMIS Apps',
  description: 'Pages declared by Flows. Open a page in a new tab.',
  search: 'Search pages',
  refresh: 'Refresh',
  loading: 'Loading pages…',
  noPages: 'No AMIS pages are available.',
  error: 'Unable to load AMIS pages.',
  retry: 'Retry',
  namespace: 'Namespace',
  flow: 'Flow',
  pages: 'Pages',
  status: 'Status',
  active: 'Active',
  partiallyDisabled: 'Partially disabled',
  disabled: 'Disabled',
  openPage: 'Open page in a new tab'
})

const zh = Object.freeze({
  title: 'AMIS 应用',
  description: 'Flow 声明的页面。点击页面可在新标签页打开。',
  search: '搜索页面',
  refresh: '刷新',
  loading: '正在加载页面…',
  noPages: '没有可用的 AMIS 页面。',
  error: '无法加载 AMIS 页面。',
  retry: '重试',
  namespace: '命名空间',
  flow: 'Flow',
  pages: '页面',
  status: '状态',
  active: '可用',
  partiallyDisabled: '部分停用',
  disabled: '已停用',
  openPage: '在新标签页打开页面'
})

const englishLocales = ['de', 'es', 'fr', 'hi', 'it', 'ja', 'ko', 'pl', 'pt', 'pt_BR', 'ru']
export const messages = Object.freeze(Object.assign({en, zh_CN: zh}, Object.fromEntries(englishLocales.map(locale => [locale, en]))))
export function messagesFor(locale) {
  return messages[locale] ?? messages.en
}

import {createApp, h, shallowReactive} from 'vue'
import {ElConfigProvider} from 'element-plus'
import en from 'element-plus/es/locale/lang/en.mjs'
import zhCn from 'element-plus/es/locale/lang/zh-cn.mjs'
import ExtensionPage from './ExtensionPage.vue'
import '@kestra-io/design-system/styleBase'
import './style.css'

export const contractVersion = 1
const mounted = new WeakSet()
const nativeLocale = locale => locale === 'zh_CN' ? zhCn : en

export async function mount(container, context) {
  if (context?.contractVersion !== 1 || mounted.has(container) || context.signal.aborted) throw new Error('Invalid extension lifecycle')
  mounted.add(container)
  const root = container.shadowRoot ?? container.attachShadow({mode: 'open'})
  const target = document.createElement('div')
  target.className = 'extension-body amis-apps-extension'
  let app
  let disposed = false
  const unmount = () => {
    if (disposed) return
    disposed = true
    context.signal.removeEventListener('abort', unmount)
    app?.unmount()
    root.replaceChildren()
    mounted.delete(container)
  }
  context.signal.addEventListener('abort', unmount, {once: true})
  try {
    await Promise.all((context.styles ?? []).map(href => new Promise((resolve, reject) => {
      const link = document.createElement('link')
      link.rel = 'stylesheet'
      link.href = href
      link.onload = resolve
      link.onerror = () => reject(new Error('Extension stylesheet unavailable'))
      root.append(link)
    })))
    if (disposed) throw new Error('Extension mount cancelled')
    root.append(target)
    const state = shallowReactive({context})
    const update = next => {
      if (disposed) return
      state.context = next
      container.classList.remove('light', 'dark', 'dark-2')
      if (next.theme === 'dark-2') container.classList.add('dark', 'dark-2')
      else container.classList.add(next.theme)
      target.lang = next.locale.replaceAll('_', '-')
    }
    update(context)
    app = createApp({
      setup() {
        return () => h(ElConfigProvider, {namespace: 'kel', locale: nativeLocale(state.context.locale)}, {
          default: () => h(ExtensionPage, {context: state.context})
        })
      }
    })
    app.mount(target)
    return {update, unmount}
  } catch (failure) {
    unmount()
    throw failure
  }
}

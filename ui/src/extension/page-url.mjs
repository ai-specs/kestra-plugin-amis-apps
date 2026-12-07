export function apiBase(context) {
  const base = String(context?.apiBase ?? '').replace(/\/$/, '')
  if (!/^\/(?:[A-Za-z0-9_-]+\/)*api\/v1\/[A-Za-z0-9_-]+$/.test(base)) throw new Error('Invalid API base')
  return base
}

export function hostBasePath(context) {
  return apiBase(context).replace(/\/api\/v1\/[A-Za-z0-9_-]+$/, '')
}

const pagePath = /^\/[a-z0-9][a-z0-9_-]*(?:\.[a-z0-9_-]+)*\/[A-Za-z0-9][A-Za-z0-9._-]*\/(?:[A-Za-z0-9_][A-Za-z0-9_-]{0,99})?$/
export function pageUrl(context, path) {
  if (typeof path !== 'string' || !pagePath.test(path)) {
    throw new Error('Invalid AMIS page path')
  }
  return hostBasePath(context) + path
}

export function filterRows(rows, search) {
  const term = String(search ?? '').trim().toLocaleLowerCase()
  if (!term) return rows
  return rows.flatMap(row => {
    const flowMatches = [row.namespace, row.flowId].some(value => typeof value === 'string' && value.toLocaleLowerCase().includes(term))
    const pages = flowMatches ? row.pages : (row.pages ?? []).filter(page => String(page.pageId ?? '').toLocaleLowerCase().includes(term))
    return pages.length ? [{...row, pages}] : []
  })
}

export function status(row, text) {
  const pages = row?.pages ?? []
  if (!pages.length || pages.every(page => page.available)) return text.active
  if (pages.every(page => !page.available)) return text.disabled
  return text.partiallyDisabled
}

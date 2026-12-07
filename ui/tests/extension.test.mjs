import test from 'node:test'
import assert from 'node:assert/strict'
import {apiBase, filterRows, hostBasePath, pageUrl, status} from '../src/extension/page-url.mjs'
import {messagesFor} from '../src/extension/messages.mjs'

const context = {apiBase: '/api/v1/main'}
const text = messagesFor('en')

test('extension page URLs preserve host base path and reject escapes', () => {
  assert.equal(apiBase(context), '/api/v1/main')
  assert.equal(hostBasePath({apiBase: '/kestra/api/v1/main'}), '/kestra')
  assert.equal(pageUrl(context, '/company.team/app/home'), '/company.team/app/home')
  assert.equal(pageUrl(context, '/company.team/app/'), '/company.team/app/')
  assert.equal(pageUrl({apiBase: '/kestra/api/v1/main'}, '/company.team/app/home'), '/kestra/company.team/app/home')
  assert.equal(pageUrl({apiBase: '/kestra/api/v1/main'}, '/company.team/app/'), '/kestra/company.team/app/')
  for (const invalid of ['https://evil.invalid/company.team/app/home', '//evil.invalid/company.team/app/home', '/company.team/app/pages/home', '/company.team/app/../home', '/company.team/app/a%2fb', '/company.team/app/apis/run', '/company.team/app']) {
    assert.throws(() => pageUrl(context, invalid))
  }
})

test('extension list search covers namespace, flow and page identifiers', () => {
  const rows = [
    {namespace: 'company.team', flowId: 'app', pages: [{pageId: 'home', available: true}, {pageId: 'admin', available: true}]},
    {namespace: 'company.other', flowId: 'site', pages: [{pageId: 'landing', available: true}]}
  ]
  assert.deepEqual(filterRows(rows, 'team').map(row => row.flowId), ['app'])
  assert.deepEqual(filterRows(rows, 'landing').map(row => row.flowId), ['site'])
  assert.deepEqual(filterRows(rows, 'ADMIN').map(row => row.pages.map(page => page.pageId)), [['admin']])
  assert.deepEqual(filterRows(rows, 'team').map(row => row.pages.map(page => page.pageId)), [['home', 'admin']])
  assert.equal(filterRows(rows, 'missing').length, 0)
})

test('extension list status distinguishes active, partial and disabled pages', () => {
  assert.equal(status({pages: [{available: true}]}, text), text.active)
  assert.equal(status({pages: [{available: true}, {available: false}]}, text), text.partiallyDisabled)
  assert.equal(status({pages: [{available: false}]}, text), text.disabled)
})

test('extension translations fall back to English for unsupported locale input', () => {
  assert.equal(messagesFor('zh_CN').title, 'AMIS 应用')
  assert.equal(messagesFor('de').title, 'AMIS Apps')
  assert.equal(messagesFor('unknown').title, 'AMIS Apps')
})

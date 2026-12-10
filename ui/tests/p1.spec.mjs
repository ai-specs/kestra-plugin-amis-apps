import {test, expect} from '@playwright/test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {simpleForm, controlsForm, pageSchema, queryTable} from './p1-schemas.mjs';
const origin = 'http://127.0.0.1:4178';
const prefix = '/company.p1/app';
const api = `${prefix}/apis/run`;
const config = {version: 1, namespace: 'company.p1', flowId: 'app', pageId: 'home', schemaUrl: `${prefix}/schemas/home`, apiBase: `${prefix}/apis/`, assetBase: `${prefix}/assets/`, limits: {requestTimeoutMs: 2000, pollIntervalMs: 100, pollTimeoutMs: 4000}};
const ready = {status: 0, msg: 'saved', resultReady: true, executionState: 'SUCCESS', executionId: 'p1-execution', data: {message: 'CHANGED'}};
const pending = {...ready, resultReady: false, executionState: 'RUNNING', executionUrl: `${api}/executions/p1-execution`, data: {}};
const observations = new WeakMap();
async function setup(page, schema = pageSchema(simpleForm), options = {}) {
  const evidence = {scope: 'test-transport', writes: [], reads: [], errors: []}; observations.set(page, evidence);
  page.on('pageerror', error => evidence.errors.push({source: page.url(), message: error.message}));
  const html = await readFile(new URL('../dist/index.html', import.meta.url), 'utf8');
  await page.route('**/*', async route => {
    const request = route.request(); const url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === `${prefix}/home`) return route.fulfill({contentType: 'text/html', body: html.replace('__AMIS_BASE__', `${prefix}/`).replace('__AMIS_CSRF__', 'p1-test-transport-csrf').replace('__AMIS_BOOTSTRAP__', JSON.stringify(config))});
    if (url.pathname.startsWith(`${prefix}/assets/`)) return route.fulfill({response: await route.fetch({url: origin + url.pathname.slice(prefix.length)})});
    if (url.pathname === config.schemaUrl) return route.fulfill({json: schema});
    if (url.pathname === api && request.method() === 'POST') {
      evidence.writes.push(request.postDataJSON());
      if (options.lost) return route.abort('failed');
      if (options.status) return route.fulfill({status: options.status, json: {status: 1}});
      if (options.reply) return route.fulfill({json: {...ready, data: options.reply(request.postDataJSON())}});
      return route.fulfill({status: options.pending ? 202 : 200, json: options.pending ? pending : options.failed ? {...ready, status: 1, executionState: 'FAILED'} : ready});
    }
    if (url.pathname === pending.executionUrl) {
      evidence.reads.push({method: request.method(), path: url.pathname});
      return route.fulfill({status: options.hold ? 202 : 200, json: options.hold ? {...pending, executionState: options.paused ? 'PAUSED' : 'RUNNING'} : ready});
    }
    return route.continue();
  });
  await page.goto(`${prefix}/home`);
  return evidence;
}
async function submit(page) {await page.locator('input[name="name"]').fill('CHANGED'); await page.getByRole('button', {name: 'Save changed data', exact: true}).click();}
test.afterEach(async ({page}, info) => {
  const evidence = observations.get(page);
  if (evidence) {await info.attach('p1-transport-observations', {body: JSON.stringify(evidence), contentType: 'application/json'}); expect(evidence.errors).toEqual([]);}
});
for (const locale of ['en', 'zh-CN']) for (const theme of ['light', 'dark']) for (const width of ['desktop', 'narrow']) {
  test(`P1 TRANSPORT controls ${locale} ${theme} ${width}`, async ({page}) => {
    await page.setViewportSize({width: width === 'desktop' ? 1280 : 390, height: 900});
    await page.addInitScript(({locale, theme}) => {localStorage.setItem('lang', locale); localStorage.setItem('theme', theme);}, {locale, theme});
    const evidence = await setup(page, pageSchema({...controlsForm, body: [
      ...controlsForm.body,
      {type: 'tpl', tpl: 'Current tag: ${tags[0]}'}
    ]}));
    await page.locator('input[name="name"]').fill('CHANGED');
    await page.locator('input[name="quantity"]').fill('7');
    await page.locator('.cxd-Select, .dark-Select').first().click();
    await page.getByText('Beta', {exact: true}).click();
    if (width === 'narrow') await page.getByRole('button', {name: /^(Confirm|确认|确定)$/}).click();
    if (width === 'narrow') {
      await page.locator('.cxd-DatePicker input, .dark-DatePicker input').click();
      await page.getByRole('button', {name: locale === 'zh-CN' ? '28日' : '28', exact: true}).click();
      await page.getByRole('button', {name: /^(Confirm|确认|确定)$/}).click();
    } else {
      await page.locator('.cxd-DatePicker input, .dark-DatePicker input').fill('2026-12-01');
      await page.locator('.cxd-DatePicker input, .dark-DatePicker input').press('Tab');
    }
    await page.getByRole('checkbox').locator('..').click();
    await page.locator('input[name="details"]').fill('conditional');
    const tagInput = page.getByRole('textbox').last();
    await tagInput.fill('updated');
    await tagInput.press('Tab');
    await expect(tagInput).not.toBeFocused();
    await expect(tagInput).toHaveValue('updated');
    await expect(page.getByText('Current tag: updated', {exact: true})).toBeVisible();
    await page.getByRole('button', {name: 'Save changed data', exact: true}).click();
    await expect(page.getByText('Saved: CHANGED', {exact: true})).toBeVisible();
    expect(evidence.writes).toHaveLength(1);
    expect(evidence.writes[0]).toMatchObject({name: 'CHANGED', quantity: 7, category: 'beta', date: width === 'narrow' ? '2026-11-28' : '2026-12-01', enabled: true, details: 'conditional', tags: ['updated']});
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.locator('input[name="name"]').focus(); await expect(page.locator('input[name="name"]')).toBeFocused();
  });
}
test('P1 TRANSPORT required validation prevents POST', async ({page}) => {
  const e = await setup(page); await page.getByRole('button', {name: 'Save changed data'}).click();
  await expect(page.locator('.cxd-Form-feedback')).toBeVisible(); expect(e.writes).toHaveLength(0);
});
test('P1 TRANSPORT conditional visibility and conditional POST', async ({page}) => {
  const schema = pageSchema({type: 'form', body: [{type: 'switch', name: 'load', label: 'Load records'}, {type: 'service', visibleOn: '${load}', initFetchOn: '${load}', api: {method: 'post', url: 'run', data: {action: 'conditional'}}, body: {type: 'tpl', tpl: 'Conditional: ${message}'}}], actions: []});
  const e = await setup(page, schema); expect(e.writes).toHaveLength(0); await page.getByRole('checkbox').locator('..').click();
  await expect(page.getByText('Conditional: CHANGED', {exact: true})).toBeVisible(); expect(e.writes).toEqual([{action: 'conditional'}]);
});
test('P1 TRANSPORT page init POST loads business data', async ({page}) => {
  const e = await setup(page, {type: 'page', title: 'P1 TEST TRANSPORT', initApi: {method: 'post', url: 'run', data: {action: 'init'}}, body: {type: 'tpl', tpl: 'Initial: ${message}'}});
  await expect(page.getByText('Initial: CHANGED', {exact: true})).toBeVisible(); expect(e.writes).toEqual([{action: 'init'}]);
});
test('P1 TRANSPORT CRUD POST pagination and empty result', async ({page}) => {
  const e = await setup(page, pageSchema(queryTable), {reply: data => ({items: Number(data.page) === 1 ? [{id: 1, name: 'ROW-ONE'}, {id: 2, name: 'ROW-TWO'}] : [], total: 3})});
  await expect(page.getByText('ROW-ONE', {exact: true})).toBeVisible();
  await page.getByText('2', {exact: true}).click(); await expect(page.getByText('No business records', {exact: true})).toBeVisible();
  expect(e.writes.map(value => Number(value.page))).toEqual([1, 2]); expect(e.writes.every(value => value.action === 'query')).toBe(true);
});
test('P1 TRANSPORT dialog form saves changed data', async ({page}) => {
  const e = await setup(page, pageSchema({type: 'button', label: 'Open form', actionType: 'dialog', dialog: {title: 'Business dialog', closeOnConfirm: false, body: simpleForm}}));
  await page.getByRole('button', {name: 'Open form'}).click(); await page.locator('input[name="name"]').fill('CHANGED');
  await page.getByRole('dialog').getByRole('button', {name: 'Confirm', exact: true}).click();
  await expect(page.getByText('Saved: CHANGED', {exact: true})).toBeVisible(); expect(e.writes).toEqual([{name: 'CHANGED'}]);
});
test('P1 TRANSPORT paused keeps busy cancel and duplicate merge', async ({page}) => {
  const e = await setup(page, undefined, {pending: true, hold: true, paused: true}); await submit(page);
  await expect(page.getByRole('status')).toHaveText('Execution paused; waiting for resume…'); await expect(page.locator('main')).toHaveAttribute('aria-busy', 'true');
  const disabledState=await page.locator('fieldset.amis-content').evaluate(node=>({disabled:node.disabled,childDisabled:[...node.querySelectorAll('button')].every(button=>button.matches(':disabled'))}));
  expect(disabledState).toEqual({disabled:true,childDisabled:true});
  const submitButton = page.getByRole('button', {name: 'Save changed data'});
  await page.keyboard.press('Enter'); expect(e.writes).toHaveLength(1);
  for (let step = 0; step < 12 && !await page.getByRole('button', {name: 'Cancel request', exact: true}).evaluate(node => node === document.activeElement); step++) await page.keyboard.press('Tab');
  await page.keyboard.press('Tab'); await page.keyboard.press('Shift+Tab');
  await expect(page.getByRole('button', {name: 'Cancel request', exact: true})).toBeFocused();
  await page.keyboard.press('Enter'); await expect(page.getByRole('alert')).toContainText('Request cancelled');
  await expect(page.getByRole('button', {name: 'Resume result query'})).toBeVisible();
});
test('P1 TRANSPORT double submission creates one POST', async ({page}) => {
  const e = await setup(page, undefined, {pending: true, hold: true}); await page.locator('input[name="name"]').fill('CHANGED');
  await page.getByRole('button', {name: 'Save changed data'}).dblclick(); await expect(page.getByRole('status')).toContainText('Waiting'); expect(e.writes).toHaveLength(1);
});
for (const [id, leave] of [['refresh', false], ['leave and reenter', true]]) {
  test(`P1 TRANSPORT ${id === 'refresh' ? 'refresh' : 'leave and reenter'} resumes only original GET`, async ({page}) => {
    const e = await setup(page, undefined, {pending: true, hold: true}); await submit(page); await expect(page.getByRole('button', {name: 'Cancel request', exact: true})).toBeVisible();
    await expect.poll(() => e.reads.length).toBeGreaterThan(0);
    if (leave) {await page.goto('about:blank'); await page.goto(`${prefix}/home`);} else await page.reload();
    await expect(page.getByRole('button', {name: 'Resume result query'})).toBeVisible(); expect(e.writes).toHaveLength(1);
    const before = e.reads.length; await page.getByRole('button', {name: 'Resume result query'}).click(); await expect.poll(() => e.reads.length).toBeGreaterThan(before); expect(e.writes).toHaveLength(1);
  });
}
test('P1 TRANSPORT lost submission response prevents implicit retry', async ({page}) => {
  const e = await setup(page, undefined, {lost: true}); await submit(page); await expect(page.getByText('Submission outcome is unknown. Automatic retry is disabled.')).toBeVisible();
  await page.reload(); await submit(page); await expect(page.getByRole('alert')).toContainText('outcome is unknown'); expect(e.writes).toHaveLength(1);
});
test('P1 TRANSPORT HTTP error is visible without empty success', async ({page}) => {
  await setup(page, undefined, {status: 503}); await submit(page); await expect(page.getByRole('alert')).toContainText('HTTP 503'); await expect(page.getByText('Saved: CHANGED', {exact: true})).toHaveCount(0);
});
test('P1 TRANSPORT failed execution is visible', async ({page}) => {
  await setup(page, undefined, {failed: true}); await submit(page); await expect(page.getByRole('alert')).toContainText('Execution failed (FAILED)');
});

// Production shape of the simplified PageTrigger: the Flow namespace HTML document is forwarded as-is
// (no embedded bootstrap), so the runtime must derive the Flow contract from the page URL and the
// relative <meta name="amis-schema"> declaration before it can load anything. The production response
// also carries the forwarded-page policy: a per-response nonce on the canonical runtime element, and no
// script trusted by its URL. HtmlDocument is held to the same text by contracts/forwarded-page-policy.json.
const forwarded = '/company.p1/p1-async';
const pagePolicy = JSON.parse(await readFile(new URL('../../contracts/forwarded-page-policy.json', import.meta.url), 'utf8'));
const pageNonce = 'p1-transport-nonce-0123456789abcd';
const runtimeElement = '<script type="module" src="./assets/runtime.js"></script>';
// A script the document references by same-origin URL, as the namespace file route serves it: a JavaScript body, no nosniff.
const fileRouteScript = '/api/v1/main/namespaces/company.p1/files?path=/evil.js';
test('P1 TRANSPORT forwarded Flow HTML without embedded bootstrap renders and submits', async ({page}) => {
  const evidence = {scope: 'test-transport', writes: [], reads: [], errors: [], schema: [], assets: [], order: [], csp: []}; observations.set(page, evidence);
  page.on('pageerror', error => evidence.errors.push({source: page.url(), message: error.message}));
  page.on('console', message => {if (/Content Security Policy/.test(message.text())) evidence.csp.push(message.text());});
  const document = await readFile(new URL('../../examples/p1/home.html', import.meta.url), 'utf8');
  assert(!document.includes('amis-bootstrap') && document.includes('__AMIS_CSRF__'));
  // Production stamps the response nonce onto the canonical runtime element and onto nothing else.
  assert.equal(document.split(runtimeElement).length, 2, 'the example carries exactly one canonical runtime element');
  const html = document.replace('__AMIS_CSRF__', 'p1-test-transport-csrf')
    .replace(runtimeElement, runtimeElement.replace('></script>', ` nonce="${pageNonce}"></script>`))
    .replace('</body>', `<script src="${fileRouteScript}"></script></body>`);
  assert.equal(html.split(pageNonce).length, 2, 'the nonce is on one element only');
  await page.route('**/*', async route => {
    const request = route.request(); const url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === `${forwarded}/home`) return route.fulfill({status: 200, contentType: 'text/html; charset=utf-8',
      headers: {'Content-Security-Policy': pagePolicy.contentSecurityPolicy.replace(pagePolicy.noncePlaceholder, pageNonce), 'X-Content-Type-Options': 'nosniff'}, body: html});
    if (url.pathname + url.search === fileRouteScript) return route.fulfill({contentType: 'application/javascript', body: 'window.__namespaceFileGadget = true;'});
    // The Flow's published runtime contract: declarations and server limits, no addresses.
    if (url.pathname === `${forwarded}/bootstrap`) {evidence.order.push('bootstrap'); return route.fulfill({json: {version: 1, namespace: 'company.p1', flowId: 'p1-async', flowRevision: 2, pageIds: ['home'], apiIds: ['run'], limits: {requestTimeoutMs: 30000, pollIntervalMs: 250, pollTimeoutMs: 4000}}});}
    if (url.pathname.startsWith(`${forwarded}/assets/`)) {evidence.assets.push(url.pathname); return route.fulfill({response: await route.fetch({url: origin + url.pathname.slice(forwarded.length)})});}
    if (url.pathname === `${forwarded}/schemas/p1/home.json`) {
      evidence.schema.push(url.pathname); evidence.order.push('schema');
      assert.equal(request.headers()['x-amis-flow-revision'], '2', 'schema request must carry the published revision');
      const body = JSON.stringify(pageSchema(simpleForm));
      // The production schema route binds the bytes to the published revision and their digest.
      return route.fulfill({status: 200, headers: {'content-type': 'application/json', 'X-AMIS-Flow-Revision': '2', 'X-AMIS-Schema-SHA256': createHash('sha256').update(body).digest('hex')}, body});
    }
    // Production binds every API response to the published revision and to the declared execution URL.
    const reply = body => route.fulfill({status: 200, headers: {'content-type': 'application/json', 'X-AMIS-Flow-Revision': '2'}, body: JSON.stringify(body)});
    if (url.pathname === `${forwarded}/apis/run` && request.method() === 'POST') {evidence.writes.push(request.postDataJSON()); return reply({...ready, executionUrl: `${forwarded}/apis/run/executions/${ready.executionId}`});}
    return route.continue();
  });
  await page.goto(`${forwarded}/home`);
  await expect(page.locator('input[name="name"]')).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await submit(page);
  await expect(page.getByText('Saved: CHANGED', {exact: true})).toBeVisible();
  assert.deepEqual(evidence.schema, [`${forwarded}/schemas/p1/home.json`]);
  assert.deepEqual(evidence.order, ['bootstrap', 'schema'], 'the Flow contract must be loaded before the schema');
  // Hashed chunks vary per build; every asset must still resolve inside this Flow's asset prefix.
  for (const stable of ['runtime.js', 'runtime.css']) assert.ok(evidence.assets.includes(`${forwarded}/assets/${stable}`), stable);
  assert.ok(evidence.assets.length >= 2 && evidence.assets.every(path => path.startsWith(`${forwarded}/assets/`)), JSON.stringify(evidence.assets));
  assert.equal(evidence.writes.length, 1); assert.equal(evidence.writes[0].name, 'CHANGED');
  // The runtime loads and runs under the forwarded-page policy; a script trusted only by its same-origin URL is blocked.
  assert.equal(await page.evaluate(() => window.__namespaceFileGadget), undefined, 'a script by URL must not run');
  await expect.poll(() => evidence.csp.filter(line => line.includes(fileRouteScript)).length, {message: 'the policy reports the blocked file-route script'}).toBeGreaterThan(0);
  assert.deepEqual(evidence.csp.filter(line => !line.includes(fileRouteScript)), [], 'nothing else is blocked by the policy');
});


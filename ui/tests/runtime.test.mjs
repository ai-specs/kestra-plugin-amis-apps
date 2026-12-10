import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseBootstrap, deriveBootstrap, mergeFlowBootstrap, loadFlowBootstrap, safeUrl, validateExecutionUrl, createTransport} from '../src/runtime.mjs';
const origin = 'https://example.test';
const config = {version: 1, namespace: 'company._team', flowId: 'example.app', pageId: 'home', schemaUrl: '/company._team/example.app/schemas/home', apiBase: '/company._team/example.app/apis/', assetBase: '/company._team/example.app/assets/', limits: {requestTimeoutMs: 200, pollIntervalMs: 1, pollTimeoutMs: 50}};
const api = new URL(`${config.apiBase}save`, origin);
const ready = {status: 0, resultReady: true, executionId: 'exec-1', executionState: 'SUCCESS', data: {saved: 'hello'}};
const pending = {...ready, resultReady: false, executionState: 'RUNNING', executionUrl: `${api.pathname}/executions/exec-1`, data: {}};
const response = (body, status = 200) => new Response(JSON.stringify(body), {status, headers: {'Content-Type': 'application/json'}});
function virtualTimeouts(context) {
  context.mock.timers.enable({apis: ['setTimeout']});
  const budgets = [];
  context.mock.method(AbortSignal, 'timeout', milliseconds => {
    budgets.push(milliseconds);
    const controller = new AbortController();
    setTimeout(() => controller.abort(new DOMException('Request timed out', 'TimeoutError')), milliseconds);
    return controller.signal;
  });
  return budgets;
}

test('bootstrap V1 and safe namespace accepted', () => assert.equal(parseBootstrap(config, origin), config));
// A forwarded Flow HTML page has no embedded bootstrap: production derives it from the page URL
// and the relative <meta name="amis-schema"> declaration, then validates it like an embedded one.
const page = (pathname) => ({href: origin + pathname, origin, pathname});
const derived = (pathname, schemaUrl) => parseBootstrap(deriveBootstrap(page(pathname), schemaUrl), origin);
test('forwarded HTML page derives the same absolute Flow contract as an embedded bootstrap', () => {
  const prefix = '/company.p1/p1-async';
  assert.deepEqual(derived(prefix + '/home', './schemas/p1/home.json'), {version: 1, namespace: 'company.p1', flowId: 'p1-async', pageId: 'home',
    schemaUrl: prefix + '/schemas/p1/home.json', apiBase: prefix + '/apis/', assetBase: prefix + '/assets/', limits: {requestTimeoutMs: 30000, pollIntervalMs: 250, pollTimeoutMs: 300000}});
  assert.equal(derived(prefix + '/home').schemaUrl, prefix + '/schemas/home.json');
});
test('index page answers both the Flow root URL and /index with the root namespace schema', () => {
  for (const pathname of ['/company.p1/p1-async/', '/company.p1/p1-async/index']) {
    const value = derived(pathname); assert.equal(value.pageId, 'index'); assert.equal(value.schemaUrl, '/company.p1/p1-async/schemas/index.json');
  }
});
for (const [label, pathname, schemaUrl] of [
  ['cross-origin', '/company.p1/p1-async/home', 'https://evil.test/schemas/p1/home.json'],
  ['Flow-root absolute', '/company.p1/p1-async/home', '/schemas/p1/home.json'],
  ['parent escape', '/company.p1/p1-async/home', './../other/schemas/p1/home.json'],
  ['query', '/company.p1/p1-async/home', './schemas/p1/home.json?x=1'],
  ['fragment', '/company.p1/p1-async/home', './schemas/p1/home.json#x'],
  ['not a schema path', '/company.p1/p1-async/home', './apis/run'],
  ['page id with a path', '/company.p1/p1-async/home/', undefined],
]) test(`forwarded HTML page rejects ${label} bootstrap derivation`, () => assert.throws(() => derived(pathname, schemaUrl)));
// Production: the forwarded HTML page has no embedded bootstrap, so the URL-derived contract is
// completed from the Flow's published declarations and server limits before anything else loads.
const contract = {version: 1, namespace: 'company.p1', flowId: 'p1-async', flowRevision: 4, pageIds: ['home', 'index'], apiIds: ['run'],
  limits: {requestTimeoutMs: 30000, pollIntervalMs: 250, pollTimeoutMs: 5000}};
test('forwarded HTML page completes its URL-derived contract from the Flow bootstrap route first', async () => {
  const urlDerived = deriveBootstrap(page('/company.p1/p1-async/home'), './schemas/p1/home.json'), calls = [];
  const merged = await loadFlowBootstrap(urlDerived, origin, undefined, async (url, options) => {calls.push({url, options}); return response(contract);});
  assert.deepEqual(calls.map(call => call.url), ['/company.p1/p1-async/bootstrap']);
  assert.equal(calls[0].options.method, 'GET'); assert.equal(calls[0].options.redirect, 'error'); assert.equal(calls[0].options.credentials, 'same-origin');
  assert.deepEqual(merged, {...contract, pageId: 'home', schemaUrl: '/company.p1/p1-async/schemas/p1/home.json', apiBase: '/company.p1/p1-async/apis/', assetBase: '/company.p1/p1-async/assets/'});
  // The index alias and the Flow root URL address the same declared page.
  for (const pathname of ['/company.p1/p1-async/', '/company.p1/p1-async/index']) assert.equal(mergeFlowBootstrap(derived(pathname), contract, origin).pageId, 'index');
});
for (const [label, change] of [
  ['another Flow', {flowId: 'other'}], ['another namespace', {namespace: 'company.other'}], ['another version', {version: 2}],
  ['a page address', {pageId: 'index'}], ['a schema address', {schemaUrl: '/company.p1/p1-async/schemas/index.json'}], ['an API base', {apiBase: '/api/v1/'}],
  ['an undeclared current page', {pageIds: ['index']}], ['a duplicate declaration', {apiIds: ['run', 'run']}],
  ['missing declarations', {flowRevision: undefined, pageIds: undefined, apiIds: undefined}], ['an invalid revision', {flowRevision: 0}],
  ['a raised limit', {limits: {requestTimeoutMs: 30000, pollIntervalMs: 250, pollTimeoutMs: 300001}}],
]) test(`Flow bootstrap rejects ${label}`, () => assert.throws(() => mergeFlowBootstrap(deriveBootstrap(page('/company.p1/p1-async/home')), {...contract, ...change}, origin)));
test('Flow bootstrap HTTP failure is visible and never falls back to URL-only defaults', async () => {
  const urlDerived = deriveBootstrap(page('/company.p1/p1-async/home'));
  for (const status of [403, 404, 409, 500]) await assert.rejects(loadFlowBootstrap(urlDerived, origin, undefined, async () => response({status: 1}, status)), new RegExp(`HTTP ${status}`));
  await assert.rejects(loadFlowBootstrap(urlDerived, origin, undefined, async () => new Response('not json', {status: 200, headers: {'Content-Type': 'text/plain'}})));
});
test('custom page identifier permits leading underscore', () => assert.equal(parseBootstrap({...config, pageId: '_home', schemaUrl: '/company._team/example.app/schemas/_home'}, origin).pageId, '_home'));
for (const change of [{version: 2}, {namespace: 'Company'}, {flowId: '../a'}, {pageId: '%61'}, {pageId: 'home.json'}, {pageId: 1}, {schemaUrl: '/other/schema'}, {apiBase: '/api/v1/main/'}, {assetBase: 'https://evil.test/assets/'}, {limits: {...config.limits, pollTimeoutMs: 9999999}}]) {
  test(`reject bootstrap ${JSON.stringify(change)}`, () => assert.throws(() => parseBootstrap({...config, ...change}, origin)));
}
for (const raw of ['https://evil.test/path', '//evil.test/path', '/%2e/path', '/a/../path', '/a\\b', '/path?x=1', '/path#x', 'https://user:pass@example.test/path']) {
  test(`reject unsafe URL ${raw}`, () => assert.throws(() => safeUrl(raw, origin)));
}
for (const raw of ['https://evil.test/poll', '/api/v1/main/executions/exec-1', `${api.pathname}/executions/other`, '/company._team/other/apis/save/executions/exec-1']) {
  test(`reject polling identity ${raw}`, () => assert.throws(() => validateExecutionUrl(raw, api, 'exec-1', origin)));
}
test('poll uses initial URL and sends exact JSON with CSRF', async context => {
  const budgets = virtualTimeouts(context);
  const calls = [];
  const transport = createTransport(config, {origin, csrf: 'test-csrf', signal: new AbortController().signal, fetchImpl: async (url, options) => {calls.push({url, ...options}); return calls.length === 1 ? response(pending, 202) : response(ready);}});
  const result = transport.fetcher({url: api.pathname, method: 'post', data: {name: 'hello'}});
  await new Promise(setImmediate);
  assert.equal(calls.length, 1);
  context.mock.timers.tick(config.limits.pollIntervalMs);
  assert.deepEqual((await result).data, ready);
  assert.deepEqual(budgets, [config.limits.pollTimeoutMs, config.limits.requestTimeoutMs, config.limits.requestTimeoutMs]);
  assert.equal(calls.length, 2); assert.equal(calls[0].body, '{"name":"hello"}'); assert.equal(calls[0].headers['X-CSRF-TOKEN'], 'test-csrf');
  assert.equal(calls[0].headers['X-AMIS-Response-Budget-Ms'], '50');
  assert.equal(calls[1].headers, undefined);
  assert.equal(calls[1].url, `${origin}${pending.executionUrl}`); assert.equal(calls[1].method, 'GET'); assert.equal(calls[0].redirect, 'error');
});
for (const status of [401, 403, 404, 409, 413, 429, 503]) {
  test(`HTTP ${status} rejects visibly`, async () => {
    let visible;
    const transport = createTransport(config, {origin, csrf: 'csrf', signal: new AbortController().signal, fetchImpl: async () => response({}, status), onError: value => {visible = value;}});
    await assert.rejects(transport.fetcher({url: api.pathname, method: 'post', data: {}}), new RegExp(`HTTP ${status}`)); assert.equal(visible, `HTTP ${status}`);
  });
}
for (const [name, body, status] of [['not ready', {...pending, executionUrl: undefined}, 202], ['missing data', {...ready, data: undefined}, 200], ['failed execution', {...ready, status: 1, executionState: 'FAILED'}, 200], ['cross origin', {...pending, executionUrl: 'https://evil.test/poll'}, 202]]) {
  test(`reject ${name}`, async () => {
    const transport = createTransport(config, {origin, csrf: 'csrf', signal: new AbortController().signal, fetchImpl: async () => response(body, status)});
    await assert.rejects(transport.fetcher({url: api.pathname, method: 'post', data: {}}));
  });
}
test('native API and missing CSRF make zero network writes', async () => {
  let calls = 0;
  const transport = createTransport(config, {origin, csrf: '', signal: new AbortController().signal, fetchImpl: async () => {calls++; return response(ready);}});
  await assert.rejects(transport.fetcher({url: '/api/v1/main/flows', method: 'post', data: {}}));
  await assert.rejects(transport.fetcher({url: api.pathname, method: 'post', data: {}})); assert.equal(calls, 0);
});
test('AbortSignal cancels wait without second request', async () => {
  const controller = new AbortController(); let calls = 0;
  const transport = createTransport({...config, limits: {...config.limits, pollIntervalMs: 100}}, {origin, csrf: 'csrf', signal: controller.signal, fetchImpl: async () => {calls++; controller.abort(); return response(pending, 202);}});
  await assert.rejects(transport.fetcher({url: api.pathname, method: 'post', data: {}})); assert.equal(calls, 1);
});
test('poll total wait is bounded', async context => {
  const budgets = virtualTimeouts(context);
  let calls = 0;
  let requestSignal;
  const transport = createTransport({...config, limits: {...config.limits, pollIntervalMs: config.limits.pollTimeoutMs}}, {origin, csrf: 'csrf', signal: new AbortController().signal, fetchImpl: async (url, options) => {calls++; requestSignal = options.signal; return response(pending, 202);}});
  const rejected = assert.rejects(transport.fetcher({url: api.pathname, method: 'post', data: {}}), {name: 'TimeoutError'});
  await new Promise(setImmediate);
  context.mock.timers.tick(config.limits.pollTimeoutMs - 1);
  await new Promise(setImmediate);
  assert.equal(calls, 1);
  assert.equal(requestSignal.aborted, false);
  context.mock.timers.tick(1);
  await rejected;
  assert.equal(calls, 1);
  assert.equal(requestSignal.aborted, true);
  assert.equal(requestSignal.reason.name, 'TimeoutError');
  assert.deepEqual(budgets, [config.limits.pollTimeoutMs, config.limits.requestTimeoutMs]);
});
test('AMIS config.cancelExecutor cancels polling', async () => {
  let cancel; let calls = 0;
  const transport = createTransport(config, {origin, csrf: 'csrf', signal: new AbortController().signal, fetchImpl: async () => {calls++; cancel(); return response(pending, 202);}});
  await assert.rejects(transport.fetcher({url: api.pathname, method: 'post', data: {}, config: {cancelExecutor: executor => {cancel = executor;}}}), {name: 'AbortError'});
  assert.equal(calls, 1);
});
test('public SDK locale keys and nonempty parameter-compatible fallback messages', async () => {
  const {supportedLocales, resolveLocale} = await import('../.host-sdk/locales.mjs');
  const {localeMessages} = await import('../src/messages.mjs');
  assert.equal(supportedLocales.length, 13); assert.equal(resolveLocale('zh-CN'), 'zh_CN'); assert.equal(resolveLocale('unknown'), 'en');
  assert.deepEqual(Object.keys(localeMessages), supportedLocales);
  const english = localeMessages.en;
  for (const locale of supportedLocales) {
    const values = localeMessages[locale];
    assert.deepEqual(Object.keys(values).sort(), Object.keys(english).sort());
    for (const [key, value] of Object.entries(values)) {assert.ok(value.trim(), `${locale}.${key}`); assert.deepEqual(value.match(/\{\w+\}/g), english[key].match(/\{\w+\}/g));}
  }
});

for(const userCancel of [false,true])test('body AbortError preserves '+(userCancel?'user cancellation':'poll deadline')+' cause',async t=>{
 virtualTimeouts(t);let cancel;const errors=[];let bodyStarted=false;
 const transport=createTransport(config,{origin,csrf:'csrf',signal:new AbortController().signal,onError:e=>errors.push(e),fetchImpl:async(_url,options)=>({ok:true,status:202,headers:new Headers(),json:()=>{bodyStarted=true;return new Promise((_,reject)=>options.signal.addEventListener('abort',()=>reject(new DOMException('Body aborted','AbortError')),{once:true}));}})});
 const work=transport.fetcher({url:api.pathname,method:'post',data:{},cancelExecutor:f=>cancel=f});
 const checked=assert.rejects(work,{name:userCancel?'AbortError':'TimeoutError',message:userCancel?'Request cancelled':'Request timed out'});
 await new Promise(setImmediate);assert(bodyStarted);if(userCancel)cancel();else t.mock.timers.tick(config.limits.pollTimeoutMs);await checked;assert.deepEqual(errors,[userCancel?'Request cancelled':'Request timed out']);
});

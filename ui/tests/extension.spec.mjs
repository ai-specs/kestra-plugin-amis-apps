import {test, expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';

const root = new URL('../dist-extension/', import.meta.url);
const entry = await readFile(new URL('entry.js', root));
const stylesheet = await readFile(new URL('runtime.css', root));

const html = `<!doctype html><html><head><meta charset="utf-8"><title>AMIS extension test</title></head><body><div id="root"></div><script type="module">
import {mount} from './entry.js';
const context = {contractVersion:1, tenant:'main', path:'', locale:'en', supportedLocales:['en'], fallbackLocale:'en', theme:'light', themePreference:'light', apiBase:'/api/v1/main', assetBase:'/', styles:['/runtime.css'], signal:new AbortController().signal, navigate:async()=>{}, request:async()=>new Response(JSON.stringify({items:[{namespace:'company.team',flowId:'app',revision:1,pages:[{pageId:'home',triggerId:'page-home',path:'/company.team/app/pages/home',available:true},{pageId:'admin',triggerId:'page-admin',path:'/company.team/app/pages/admin',available:false}]}],total:1,page:1,size:25}),{status:200,headers:{'Content-Type':'application/json'}})};
window.context = context;
window.result = await mount(document.getElementById('root'), context);
</script></body></html>`;

test('AMIS Apps extension lists Flow page URLs and opens them in a new tab', async ({page}) => {
  await page.route('http://amis-extension.test/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/') return route.fulfill({contentType: 'text/html', body: html});
    if (path === '/entry.js') return route.fulfill({contentType: 'application/javascript', body: entry});
    if (path === '/runtime.css') return route.fulfill({contentType: 'text/css', body: stylesheet});
    return route.fulfill({status: 404, body: 'not found'});
  });
  await page.goto('http://amis-extension.test/');
  await expect(page.getByRole('heading', {name: 'AMIS Apps'})).toBeVisible();
  await expect(page.getByText('company.team', {exact: true})).toBeVisible();
  const link = page.getByRole('link', {name: /Open page in a new tab: home/});
  await expect(link).toHaveAttribute('href', '/company.team/app/pages/home');
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(page.getByText('Partially disabled', {exact: true})).toBeVisible();
  await page.getByPlaceholder('Search pages').fill('admin');
  await expect(page.getByText('Disabled', {exact: true})).toBeVisible();
  await expect(page.getByRole('link', {name: /Open page in a new tab: home/})).toHaveCount(0);
  await page.evaluate(async () => {
    const mounted = await window.result;
    await mounted.update({...window.context, locale: 'zh_CN', theme: 'dark'});
  });
  await expect(page.getByRole('heading', {name: 'AMIS 应用'})).toBeVisible();
  await expect(page.getByText('命名空间', {exact: true})).toBeVisible();
});

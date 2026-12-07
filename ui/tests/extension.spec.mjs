import {test, expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';

const root = new URL('../dist-extension/', import.meta.url);
const entry = await readFile(new URL('entry.js', root));
const stylesheet = await readFile(new URL('runtime.css', root));

const items = [{namespace:'company.team',flowId:'app',revision:1,pages:[
  {pageId:'index',triggerId:'page-index',path:'/company.team/app/',aliases:['/company.team/app/','/company.team/app/index'],available:true},
  {pageId:'home',triggerId:'page-home',path:'/company.team/app/home',aliases:['/company.team/app/home'],available:true},
  {pageId:'admin',triggerId:'page-admin',path:'/company.team/app/admin',aliases:['/company.team/app/admin'],available:false}
]}];
const html = `<!doctype html><html><head><meta charset="utf-8"><title>AMIS extension test</title></head><body><div id="root"></div><script type="module">
import {mount} from './entry.js';
const context = {contractVersion:1, tenant:'main', path:'', locale:'en', supportedLocales:['en'], fallbackLocale:'en', theme:'light', themePreference:'light', apiBase:'/api/v1/main', assetBase:'/', styles:['/runtime.css'], signal:new AbortController().signal, navigate:async()=>{}, request:async()=>new Response(JSON.stringify({items:${JSON.stringify(items)},total:1,page:1,size:25,catalogEmpty:false}),{status:200,headers:{'Content-Type':'application/json'}})};
window.context = context;
window.result = await mount(document.getElementById('root'), context);
</script></body></html>`;

test('AMIS Apps extension lists Flow page URLs, opens them in a new tab, and guides an empty catalog', async ({page}) => {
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
  const indexLink = page.getByRole('link', {name: /Open page in a new tab: index/});
  await expect(indexLink).toHaveAttribute('href', '/company.team/app/');
  await expect(indexLink).toHaveAttribute('target', '_blank');
  await expect(indexLink).toHaveAttribute('rel', 'noopener noreferrer');
  const link = page.getByRole('link', {name: /Open page in a new tab: home/});
  await expect(link).toHaveAttribute('href', '/company.team/app/home');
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
  await page.evaluate(async () => {
    const mounted = await window.result;
    await mounted.update({...window.context, locale: 'zh_CN', theme: 'dark', request: async () => new Response(JSON.stringify({items: [], total: 0, page: 1, size: 25, catalogEmpty: true}), {status: 200, headers: {'Content-Type': 'application/json'}})});
  });
  await page.getByRole('button', {name: '刷新'}).click();
  await expect(page.getByRole('heading', {name: '创建第一个 Flow 页面'})).toBeVisible();
  await expect(page.getByText('Flow YAML', {exact: true})).toBeVisible();
  await expect(page.getByText('/index.html', {exact: true})).toBeVisible();
  await expect(page.getByText('/index.json', {exact: true})).toBeVisible();
  await expect(page.getByRole('link', {name: '创建 Flow'})).toHaveAttribute('href', '/ui/main/flows/new');
  await expect(page.getByRole('link', {name: '管理命名空间文件'})).toHaveAttribute('href', '/ui/main/namespaces');
});

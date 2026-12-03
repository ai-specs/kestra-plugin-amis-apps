import {test,expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';

const diagnostics=new WeakMap();
test.beforeEach(async({page})=>{
  const observed={errors:[],externalRequests:[]};diagnostics.set(page,observed);
  page.on('pageerror',error=>observed.errors.push({kind:'pageerror',message:error.message}));
  page.on('console',message=>{if(message.type()==='error')observed.errors.push({kind:'console',message:message.text(),location:message.location()});});
  page.on('requestfailed',request=>observed.errors.push({kind:'requestfailed',url:request.url(),failure:request.failure()}));
  page.on('request',request=>{if(/^https?:/.test(request.url())&&new URL(request.url()).origin!=='http://127.0.0.1:4192')observed.externalRequests.push(request.url());});
});
test.afterEach(async({page},info)=>{
  const observed=diagnostics.get(page);
  await info.attach('browser-diagnostics',{body:JSON.stringify(observed),contentType:'application/json'});
  expect(observed.errors).toEqual([]);expect(observed.externalRequests).toEqual([]);
});

async function open(page,request){
  await request.post('/__test/reset');
  await page.goto('/company.team/app/editor');
  await page.getByRole('button',{name:'Reload',exact:true}).click();
  await expect(page.getByRole('heading',{name:'P3 initial',exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Save',exact:true})).toBeDisabled();
}

async function title(page,value){
  await page.getByRole('heading',{name:/^P3 /}).click();
  await page.locator('input[name="title"]').fill(value);
  await page.locator('input[name="title"]').press('Tab');
  await expect(page.getByRole('heading',{name:value,exact:true})).toBeVisible();
}

test('native component panel canvas and property panel are usable',async({page,request})=>{
  await open(page,request);
  await expect(page.locator('.ae-RendererPanel')).toBeVisible();
  await expect(page.locator('.ae-Main')).toBeVisible();
  const layout=await page.locator('.ae-Editor').evaluate(node=>({top:node.getBoundingClientRect().top,width:node.getBoundingClientRect().width,viewport:innerWidth}));
  expect(layout.top).toBeLessThanOrEqual(60);
  expect(layout.width).toBeGreaterThanOrEqual(layout.viewport-2);
  await expect(page.locator('.workspace>aside')).toBeHidden();
  await page.getByRole('button',{name:'Files',exact:true}).click();
  await expect(page.locator('.files-toggle svg')).toBeVisible();
  await expect(page.locator('[role="tree"] > [role="treeitem"]')).toHaveCount(1);
  await expect(page.getByRole('treeitem',{name:'company.team',exact:true})).toHaveAttribute('aria-level','1');
  await expect(page.getByRole('treeitem',{name:'/page.json',exact:true}).locator('[data-file-type=json]')).toBeVisible();
  await page.getByRole('searchbox',{name:'Filter files',exact:true}).fill('page.json');
  await expect(page.getByRole('treeitem',{name:'/page.json',exact:true})).toBeVisible();
  await expect(page.getByRole('treeitem',{name:'▸ /nested',exact:true})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'New file',exact:true})).toBeEnabled();
  await expect(page.getByRole('button',{name:'New folder',exact:true})).toBeEnabled();
  await page.getByRole('searchbox',{name:'Filter files',exact:true}).fill('');
  await expect(page.getByRole('treeitem',{name:'▸ /nested',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'New file',exact:true}).click();
  await page.getByRole('textbox',{name:'New path',exact:true}).fill('/created.json');
  await page.getByRole('button',{name:'Create',exact:true}).click();
  await expect(page.getByRole('treeitem',{name:'/created.json',exact:true})).toBeVisible();
  const created=await (await request.get('/__test/state')).json();
  expect(JSON.parse(created.files.find(([path])=>path==='company.team/created.json')[1]).type).toBe('page');
  await page.getByRole('button',{name:'New folder',exact:true}).click();
  await page.getByRole('textbox',{name:'New path',exact:true}).fill('/created-folder');
  await page.getByRole('button',{name:'Create',exact:true}).click();
  await expect(page.getByRole('treeitem',{name:'▸ /created-folder',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Files',exact:true}).click();
  await title(page,'P3 native property');
  await expect(page.locator('input[name="title"]')).toHaveValue('P3 native property');
  await expect(page.locator('.ae-RendererList-item').filter({hasText:'Input Text'}).first()).toBeVisible();
});

test('native component insertion and field properties persist after reload',async({page,request})=>{
  await open(page,request);
  await page.locator('.ae-RendererPanel input').fill('Input Text');
  await page.locator('.ae-RendererList-item').filter({hasText:'Input Text'}).first().click();
  await page.locator('input[name="label"]').fill('Experience field');
  await page.locator('input[name="label"]').press('Tab');
  await expect(page.locator('.ae-Main').getByText('Experience field',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Save',exact:true}).click();
  await expect(page.locator('#editor-root [role="status"]')).toHaveText('Saved and read back');
  const state=await (await request.get('/__test/state')).json();
  const nodes=[];
  function visit(value){if(Array.isArray(value))return value.forEach(visit);if(value&&typeof value==='object'){if(value.type==='input-text')nodes.push(value);Object.values(value).forEach(visit);}}
  visit(JSON.parse(state.schema));
  expect(nodes.find(node=>node.label==='Experience field')).toMatchObject({type:'input-text',name:'text',id:expect.any(String)});
  await page.reload();
  await page.getByRole('button',{name:'Reload',exact:true}).click();
  await expect(page.locator('.ae-Main').getByText('Experience field',{exact:true})).toBeVisible();
});

test('native undo redo survive the isolated preview round trip',async({page,request})=>{
  await open(page,request);
  await title(page,'P3 history change');
  await page.getByRole('button',{name:'Restricted offline preview',exact:true}).click();
  await expect(page.frameLocator('iframe').getByText('P3 history change',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Visual',exact:true}).click();
  await page.getByRole('button',{name:'Undo',exact:true}).click();
  await expect(page.getByRole('heading',{name:'P3 initial',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Redo',exact:true}).click();
  await expect(page.getByRole('heading',{name:'P3 history change',exact:true})).toBeVisible();
  const state=await (await request.get('/__test/state')).json();
  expect(state.inventory.filter(row=>row.method==='PUT')).toEqual([]);
});

test('a new draft clears the previous saved message',async({page,request})=>{
  await open(page,request);
  await title(page,'P3 first save');
  await page.getByRole('button',{name:'Save',exact:true}).click();
  await expect(page.locator('#editor-root [role="status"]')).toHaveText('Saved and read back');
  await title(page,'P3 second draft');
  await expect(page.locator('#editor-root [role="status"]')).toBeEmpty();
  const state=await (await request.get('/__test/state')).json();
  expect(JSON.parse(state.schema).title).toBe('P3 first save');
  await page.getByRole('button',{name:'Save',exact:true}).click();
  await expect.poll(async()=>JSON.parse((await (await request.get('/__test/state')).json()).schema).title).toBe('P3 second draft');
});

test('switching files resets history without undoing into another file',async({page,request})=>{
  await open(page,request);
  await title(page,'P3 previous file');
  await page.getByRole('button',{name:'Files',exact:true}).click();
  await page.getByRole('treeitem',{name:'▸ /nested',exact:true}).click();
  const parent=page.getByRole('treeitem',{name:'▸ /nested',exact:true});
  const child=page.getByRole('treeitem',{name:'/nested/child.json',exact:true});
  await expect(parent).toHaveCount(1);
  await expect(parent.locator('[data-file-type=folder]')).toBeVisible();
  await expect(child).toHaveAttribute('aria-level','3');
  expect(await child.evaluate(n=>parseFloat(getComputedStyle(n).paddingLeft))).toBeGreaterThan(await parent.evaluate(n=>parseFloat(getComputedStyle(n).paddingLeft)));
  page.once('dialog',dialog=>dialog.accept());
  await page.getByRole('treeitem',{name:'/nested/child.json',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Nested page',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Undo',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Nested page',exact:true})).toBeVisible();
  await page.getByRole('heading',{name:'Nested page',exact:true}).click();
  await page.locator('input[name="title"]').fill('Nested file saved');
  await page.locator('input[name="title"]').press('Tab');
  await expect(page.getByRole('heading',{name:'Nested file saved',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Save',exact:true}).click();
  await expect(page.locator('#editor-root [role="status"]')).toHaveText('Saved and read back');
  const state=await (await request.get('/__test/state')).json();
  expect(JSON.parse(state.schema).title).toBe('P3 initial');
  expect(JSON.parse(state.files.find(([path])=>path==='company.team/nested/child.json')[1]).title).toBe('Nested file saved');
  expect(state.inventory.filter(row=>row.method==='PUT').every(row=>row.url.includes('child.json'))).toBe(true);
});

test('unchanged files switch and reload without discard confirmation',async({page,request})=>{
  const dialogs=[];page.on('dialog',async dialog=>{dialogs.push(dialog.message());await dialog.dismiss();});
  await open(page,request);
  await page.getByRole('heading',{name:'P3 initial',exact:true}).click();
  await expect(page.locator('input[name="title"]')).toHaveValue('P3 initial');
  await expect(page.getByRole('button',{name:'Save',exact:true})).toBeDisabled();
  await page.getByRole('button',{name:'Files',exact:true}).click();
  await page.getByRole('treeitem',{name:'▸ /nested',exact:true}).click();
  await page.getByRole('treeitem',{name:'/nested/child.json',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Nested page',exact:true})).toBeVisible();
  const reloaded=page.waitForResponse(response=>response.request().method()==='GET'&&response.url().includes('/editor-api/file?'));
  await page.getByRole('button',{name:'Reload',exact:true}).click();
  await reloaded;
  await expect(page.getByRole('button',{name:'Reload',exact:true})).toBeEnabled();
  await expect(page.getByRole('button',{name:'Save',exact:true})).toBeDisabled();
  await page.reload();await expect(page.getByRole('heading',{name:'P3 initial',exact:true})).toBeVisible();
  expect(dialogs).toEqual([]);
  await title(page,'P3 actual draft');
  await page.getByRole('button',{name:'Reload',exact:true}).click();
  expect(dialogs).toEqual(['Discard unsaved changes?']);
  const form=JSON.parse(await readFile(new URL('../../examples/p3/home.json',import.meta.url)));
  await request.post('/__test/seed',{data:{schema:form}});
  page.removeAllListeners('dialog');page.on('dialog',dialog=>dialog.accept());
  await page.goto('/company.team/app/editor');
  await expect(page.locator('.ae-Editor')).toBeVisible();
  await expect(page.getByRole('button',{name:'Save',exact:true})).toBeDisabled();
});

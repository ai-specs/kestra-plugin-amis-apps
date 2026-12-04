import {test,expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';
import {readNativeCode,fillNativeCode} from './native-code.mjs';

const diagnostics=new WeakMap();
test.beforeEach(async({page})=>{
  const observed={errors:[],externalRequests:[],documents:[]};diagnostics.set(page,observed);
  let documentGeneration=0;
  const requestDocuments=new WeakMap();
  page.on('framenavigated',frame=>{if(frame===page.mainFrame())observed.documents.push({generation:++documentGeneration,url:frame.url()});});
  page.on('pageerror',error=>observed.errors.push({kind:'pageerror',message:error.message}));
  page.on('console',message=>{if(message.type()==='error')observed.errors.push({kind:'console',message:message.text(),location:message.location()});});
  page.on('requestfailed',request=>observed.errors.push({kind:'requestfailed',url:request.url(),failure:request.failure(),documentGeneration:requestDocuments.get(request)}));
  page.on('request',request=>{requestDocuments.set(request,documentGeneration);if(/^https?:/.test(request.url())&&new URL(request.url()).origin!=='http://127.0.0.1:4192')observed.externalRequests.push(request.url());});
});
test.afterEach(async({page},info)=>{
  const observed=diagnostics.get(page);
  for(const error of observed.errors){
    if(error.kind==='requestfailed'&&error.failure?.errorText==='net::ERR_ABORTED'
      &&/^http:\/\/127\.0\.0\.1:4192\/company\.team\/app\/editor-assets\/json\.worker-[A-Za-z0-9_-]+\.js$/.test(error.url)
      &&error.documentGeneration<observed.documents.at(-1)?.generation){
      error.expected='JSON worker request from an unloaded document was aborted';
    }
  }
  await info.attach('browser-diagnostics',{body:JSON.stringify(observed),contentType:'application/json'});
  expect(observed.errors.filter(error=>!error.expected)).toEqual([]);expect(observed.externalRequests).toEqual([]);
});

async function open(page,request){
  await request.post('/__test/reset');
  await page.goto('/company.team/app/editor');
  await expect(page.getByRole('heading',{name:'P3 initial',exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Save',exact:true})).toBeDisabled();
}

async function title(page,value){
  await page.getByRole('heading',{name:/^P3 /}).click();
  await page.locator('input[name="title"]').fill(value);
  await page.locator('input[name="title"]').press('Tab');
  await expect(page.getByRole('heading',{name:value,exact:true})).toBeVisible();
}

async function historyShortcut(page,shortcut){
  await page.locator('.toolbar strong').click();
  await expect.poll(()=>page.evaluate(()=>document.activeElement===document.body)).toBe(true);
  await page.keyboard.press(shortcut);
}

async function editorLanguage(page,chinese){
  await page.getByRole('heading',{name:'P3 native property',exact:true}).click();
  const componentTab=page.locator('.editor-tab-icon:has(svg.icon-editor-renderer)');
  await expect(componentTab).toHaveAttribute('editor-tooltip',chinese?'组件':'Component');
  await componentTab.click();
  await expect(page.locator('.ae-RendererPanel > .panel-header')).toHaveText(chinese?'组件':'Component');
  await expect(page.locator('.editor-right-panel').getByText(chinese?'属性':'Properties',{exact:true}).first()).toBeVisible();
  await expect(page.locator('.editor-tab-icon:has(svg.icon-editor-code)')).toHaveAttribute('editor-tooltip',chinese?'代码':'Code');
  await readNativeCode(page);
  await expect(page.locator('.ae-CodePanel > .panel-header')).toHaveText(chinese?'源码':'Source code');
  const shortcut=page.getByRole('button',{name:chinese?'点击查看当前可用快捷键':'Show available keyboard shortcuts',exact:true});
  await shortcut.focus();await shortcut.press('Enter');
  const modal=page.locator('.shortcut-list-modal');
  await expect(modal).toBeVisible();
  await expect(modal.locator('.shortcut-modal-title')).toHaveText(chinese?'当前可用快捷键':'Current shortcut key available');
  await expect(modal.locator('.shortcut-title').filter({hasText:chinese?/^撤销$/:/^Undo$/})).toBeVisible();
  await expect(modal.locator('.shortcut-title').filter({hasText:chinese?/^重做$/:/^Redo$/})).toBeVisible();
  await modal.locator('.shortcut-modal-icon').click();
  await expect(modal).toBeHidden();
}

test('native component panel canvas and property panel are usable',async({page,request})=>{
  await open(page,request);
  await expect(page.locator('.ae-RendererPanel')).toBeVisible();
  const iconCenters=async()=>page.evaluate(()=>{
    const files=document.querySelector('.files-toggle svg').getBoundingClientRect();
    const native=document.querySelector('.editor-tab-icon svg.icon-editor-renderer').getBoundingClientRect();
    return {files:files.left+files.width/2,native:native.left+native.width/2};
  });
  const initialCenters=await iconCenters();expect(Math.abs(initialCenters.files-initialCenters.native)).toBeLessThanOrEqual(1);
  await expect(page.locator('.ae-Main')).toBeVisible();
  const layout=await page.locator('.ae-Editor').evaluate(node=>({top:node.getBoundingClientRect().top,width:node.getBoundingClientRect().width,viewport:innerWidth}));
  expect(layout.top).toBeLessThanOrEqual(60);
  expect(layout.width).toBeGreaterThanOrEqual(layout.viewport-2);
  await expect(page.locator('.workspace>aside')).toBeHidden();
  const save=page.getByRole('button',{name:'Save',exact:true});
  await expect(save).toHaveText('');
  await expect(save.locator('svg')).toBeVisible();
  const devices=page.getByRole('group',{name:'Canvas device',exact:true});
  const desktop=devices.getByRole('button',{name:'Desktop',exact:true});
  const mobile=devices.getByRole('button',{name:'Mobile',exact:true});
  await expect(devices.getByRole('button')).toHaveCount(2);
  await expect(desktop).toHaveAttribute('aria-pressed','true');
  await expect(mobile).toHaveAttribute('aria-pressed','false');
  await mobile.click();
  await expect(mobile).toHaveAttribute('aria-pressed','true');
  await expect(desktop).toHaveAttribute('aria-pressed','false');
  await desktop.click();
  await expect(desktop).toHaveAttribute('aria-pressed','true');
  await expect(mobile).toHaveAttribute('aria-pressed','false');
  await desktop.click();
  await expect(desktop).toHaveAttribute('aria-pressed','true');
  await expect(mobile).toHaveAttribute('aria-pressed','false');
  const shortcuts=page.getByRole('button',{name:'Show available keyboard shortcuts',exact:true});
  await shortcuts.focus();
  await shortcuts.press('Enter');
  const shortcutModal=page.locator('.shortcut-list-modal');
  await expect(shortcutModal).toBeVisible();
  await expect(shortcutModal.locator('.shortcut-item')).not.toHaveCount(0);
  await expect(shortcutModal.locator('.shortcut-letters').filter({hasText:'z'}).first()).toBeVisible();
  await shortcutModal.locator('.shortcut-modal-icon').click();
  await expect(shortcutModal).toBeHidden();
  await page.getByRole('button',{name:'Files',exact:true}).click();
  const expandedCenters=await iconCenters();expect(Math.abs(expandedCenters.files-expandedCenters.native)).toBeLessThanOrEqual(1);
  await expect(page.locator('.files-toggle svg')).toBeVisible();
  await expect(page.locator('.related-section > h2')).toHaveText('Related resources');
  await expect(page.locator('.related-section > :not(h2)')).toHaveCount(0);
  const separator=page.getByRole('separator',{name:'Resize files and related resources',exact:true});
  await expect(separator).toHaveAttribute('aria-orientation','horizontal');
  await expect(separator).toHaveAttribute('aria-valuenow','75');
  const sectionHeights=await page.locator('.workspace>aside').evaluate(node=>({files:node.querySelector('.files-section').getBoundingClientRect().height,related:node.querySelector('.related-section').getBoundingClientRect().height}));
  expect(sectionHeights.files/(sectionHeights.files+sectionHeights.related)).toBeGreaterThan(0.65);
  expect(sectionHeights.files/(sectionHeights.files+sectionHeights.related)).toBeLessThan(0.85);
  const beforeSplit=await (await request.get('/__test/state')).json();
  await separator.focus();await separator.press('ArrowDown');await expect(separator).toHaveAttribute('aria-valuenow','80');
  await separator.press('ArrowUp');await expect(separator).toHaveAttribute('aria-valuenow','75');
  await separator.press('Home');await expect(separator).toHaveAttribute('aria-valuenow','20');
  await separator.press('End');await expect(separator).toHaveAttribute('aria-valuenow','80');
  const beforeDrag=await page.locator('.files-section').evaluate(node=>node.getBoundingClientRect().height);
  const splitBounds=await separator.boundingBox();
  await page.mouse.move(splitBounds.x+splitBounds.width/2,splitBounds.y+splitBounds.height/2);
  await page.mouse.down();await page.mouse.move(splitBounds.x+splitBounds.width/2,splitBounds.y-80,{steps:4});await page.mouse.up();
  expect(Number(await separator.getAttribute('aria-valuenow'))).toBeLessThan(80);
  expect(await page.locator('.files-section').evaluate(node=>node.getBoundingClientRect().height)).toBeLessThan(beforeDrag);
  const afterSplit=await (await request.get('/__test/state')).json();
  expect(afterSplit.inventory.filter(row=>row.url.includes('/related-file'))).toEqual([]);
  expect(afterSplit.relatedReads).toEqual([]);
  expect(afterSplit.schema).toBe(beforeSplit.schema);
  expect(afterSplit.version).toBe(beforeSplit.version);
  expect(afterSplit.files).toEqual(beforeSplit.files);
  await expect(page.locator('[role="tree"] > [role="treeitem"]')).toHaveCount(1);
  await expect(page.getByRole('treeitem',{name:'company.team',exact:true})).toHaveAttribute('aria-level','1');
  await expect(page.getByRole('treeitem',{name:'/page.json',exact:true}).locator('[data-file-type=json]')).toBeVisible();
  await page.getByRole('searchbox',{name:'Filter files',exact:true}).fill('page.json');
  await expect(page.getByRole('treeitem',{name:'/page.json',exact:true})).toBeVisible();
  await expect(page.getByRole('treeitem',{name:'▸ /nested',exact:true})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'New file',exact:true})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'New folder',exact:true})).toHaveCount(0);
  await page.getByRole('searchbox',{name:'Filter files',exact:true}).fill('');
  await expect(page.getByRole('treeitem',{name:'▸ /nested',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Files',exact:true}).click();
  await title(page,'P3 native property');
  await expect(page.locator('input[name="title"]')).toHaveValue('P3 native property');
  await expect(page.locator('.ae-RendererList-item').filter({hasText:'Input Text'}).first()).toBeVisible();
  const draftBeforeLanguage=await readNativeCode(page);
  const beforeTheme=await (await request.get('/__test/state')).json();
  await page.emulateMedia({colorScheme:'light'});
  await page.evaluate(()=>{localStorage.setItem('theme','light');window.dispatchEvent(new StorageEvent('storage',{key:'theme',newValue:'light',storageArea:localStorage}));});
  const themeButton=page.locator('button.theme-toggle');
  await expect(themeButton).toBeDisabled();
  await expect(themeButton).toHaveAttribute('title','Editor uses light theme; switch themes in preview');
  await page.getByRole('button',{name:'Restricted offline preview',exact:true}).click();
  await expect(themeButton).toBeEnabled();
  async function assertTheme(selected,dark){
    await expect.poll(()=>page.evaluate(()=>localStorage.getItem('theme'))).toBe(selected);
    await expect(page.frameLocator('iframe').locator('#preview')).toHaveAttribute('data-theme',dark?'dark':'cxd');
    if(dark)await expect(page.locator('.shell')).toHaveClass(/dark/);else await expect(page.locator('.shell')).not.toHaveClass(/dark/);
    const previewInput=page.frameLocator('iframe').locator('input[name="name"]');
    await expect(previewInput).toBeVisible();
    await expect(page.frameLocator('iframe').locator(`.${dark?'dark':'cxd'}-TextControl-input:has(input[name="name"])`)).toBeVisible();
    await expect.poll(()=>previewInput.evaluate((node,dark)=>{const channels=value=>value.match(/[\d.]+/g)?.slice(0,3).map(Number);let background;for(let parent=node;parent;parent=parent.parentElement){const color=getComputedStyle(parent).backgroundColor;if(color!=='transparent'&&color!=='rgba(0, 0, 0, 0)'){background=channels(color);break;}}const foreground=channels(getComputedStyle(node).color);return background?.length===3&&foreground?.length===3&&(dark?Math.max(...background)<100&&Math.min(...foreground)>140:Math.min(...background)>200&&Math.max(...foreground)<100);},dark)).toBe(true);
  }
  await assertTheme('light',false);
  await themeButton.click();await assertTheme('dark',true);
  await themeButton.click();await assertTheme('syncWithSystem',false);
  await page.emulateMedia({colorScheme:'dark'});await assertTheme('syncWithSystem',true);
  await page.emulateMedia({colorScheme:'light'});await assertTheme('syncWithSystem',false);
  await themeButton.click();await assertTheme('light',false);
  await page.getByRole('button',{name:'Edit',exact:true}).click();
  await expect(themeButton).toBeDisabled();
  await expect(page.locator('.shell')).not.toHaveClass(/dark/);
  expect(await readNativeCode(page)).toBe(draftBeforeLanguage);
  await expect.poll(()=>page.locator('.ae-CodePanel .monaco-editor').first().evaluate(node=>Math.min(...getComputedStyle(node).backgroundColor.match(/[\d.]+/g).slice(0,3).map(Number))>200)).toBe(true);
  await expect(save).toBeEnabled();
  const afterTheme=await (await request.get('/__test/state')).json();
  expect(afterTheme.inventory.filter(row=>row.method==='PUT')).toEqual(beforeTheme.inventory.filter(row=>row.method==='PUT'));
  expect(afterTheme.schema).toBe(beforeTheme.schema);
  const beforeLanguage=await (await request.get('/__test/state')).json();
  const englishLanguage=page.getByRole('button',{name:'Current English; switch to 中文',exact:true});
  const chineseLanguage=page.getByRole('button',{name:'当前中文，切换为 English',exact:true});
  await expect(englishLanguage.locator('svg')).toBeVisible();
  await englishLanguage.click();
  await expect(page.getByRole('main',{name:'AMIS 编辑器',exact:true})).toBeVisible();
  await expect(chineseLanguage).toBeVisible();
  await editorLanguage(page,true);
  expect(await readNativeCode(page)).toBe(draftBeforeLanguage);
  await expect(page.getByRole('button',{name:'保存',exact:true})).toBeEnabled();
  await chineseLanguage.click();
  await expect(page.getByRole('main',{name:'AMIS Editor',exact:true})).toBeVisible();
  await expect(englishLanguage).toBeVisible();
  await editorLanguage(page,false);
  expect(await readNativeCode(page)).toBe(draftBeforeLanguage);
  const afterLanguage=await (await request.get('/__test/state')).json();
  expect(afterLanguage.inventory.filter(row=>row.method==='PUT')).toEqual(beforeLanguage.inventory.filter(row=>row.method==='PUT'));
  expect(afterLanguage.schema).toBe(beforeLanguage.schema);
  await page.getByRole('button',{name:'Save',exact:true}).click();
  await expect(page.locator('#editor-root [role="status"]')).toHaveText('Saved and read back');
  await expect(page.getByRole('button',{name:'Save',exact:true})).toBeDisabled();
  const savedLanguageDraft=JSON.parse(await readNativeCode(page));
  await englishLanguage.click();
  await expect(chineseLanguage).toBeVisible();
  await page.reload();
  await expect(page.getByRole('main',{name:'AMIS 编辑器',exact:true})).toBeVisible();
  await expect(chineseLanguage).toBeVisible();
  await editorLanguage(page,true);
  expect(JSON.parse(await readNativeCode(page))).toEqual(savedLanguageDraft);
  expect(await page.evaluate(()=>localStorage.getItem('theme'))).toBe('light');
  await expect(page.locator('.shell')).not.toHaveClass(/dark/);
  await expect(page.getByRole('button',{name:'保存',exact:true})).toBeDisabled();
  await chineseLanguage.click();
  await expect(englishLanguage).toBeVisible();
  await page.reload();
  await expect(page.getByRole('main',{name:'AMIS Editor',exact:true})).toBeVisible();
  await expect(englishLanguage).toBeVisible();
  await editorLanguage(page,false);
  expect(JSON.parse(await readNativeCode(page))).toEqual(savedLanguageDraft);
  await expect(page.getByRole('button',{name:'Save',exact:true})).toBeDisabled();
});

test('native component insertion and field properties persist after reload',async({page,request})=>{
  await open(page,request);
  const initial=JSON.parse((await (await request.get('/__test/state')).json()).schema);
  const businessData={...initial.data,records:[{type:'user',id:'u:business-user',name:'Alice'},{type:'user',name:'Bob'}]};
  await request.post('/__test/seed',{data:{schema:{...initial,data:businessData}}});
  await page.reload();await expect(page.getByRole('heading',{name:'P3 initial',exact:true})).toBeVisible();
  await page.locator('.ae-RendererPanel input').fill('Input Text');
  await page.locator('.ae-RendererList-item').filter({hasText:'Input Text'}).first().click();
  await page.locator('input[name="label"]').fill('Experience field');
  await page.locator('input[name="label"]').press('Tab');
  await expect(page.locator('.ae-Main').getByText('Experience field',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Save',exact:true}).click();
  await expect(page.locator('#editor-root [role="status"]')).toHaveText('Saved and read back');
  const state=await (await request.get('/__test/state')).json();
  expect(JSON.parse(state.schema).data).toEqual(businessData);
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
  const stored=await (await request.get('/__test/state')).json();
  const responsive=JSON.parse(stored.schema);
  responsive.body.push({type:'input-number',name:'deviceNumber',label:'Number'},
    {type:'select',name:'deviceChoice',label:'Device choice',options:['Alpha','Beta']},
    {type:'tpl',tpl:'Desktop control',mobile:{tpl:'Mobile control'}});
  await request.post('/__test/seed',{data:{schema:responsive}});
  await page.reload();
  await title(page,'P3 history change');
  await page.getByRole('button',{name:'Restricted offline preview',exact:true}).click();
  await expect(page.frameLocator('iframe').getByText('P3 history change',{exact:true})).toBeVisible();
  for(const device of ['Mobile','Desktop','Mobile','Desktop']){
    const mobile=device==='Mobile';
    await page.getByRole('button',{name:device,exact:true}).click();
    await expect(page.getByRole('button',{name:device,exact:true})).toHaveAttribute('aria-pressed','true');
    const frame=page.frameLocator('iframe[title="Restricted offline preview"]');
    await expect(frame.locator('#preview')).toHaveAttribute('data-mobile',String(mobile));
    await expect(frame.getByText('P3 history change',{exact:true})).toBeVisible();
    await expect(frame.getByText(device+' control',{exact:true})).toBeVisible();
    const select=frame.locator('[data-amis-name="deviceChoice"] [role="combobox"]');
    if(mobile)await expect(select).toHaveClass(/is-mobile/);
    else await expect(select).not.toHaveClass(/is-mobile/);
    await expect.poll(()=>page.locator('iframe[title="Restricted offline preview"]').evaluate(node=>node.getBoundingClientRect().width)).toBe(mobile?355:1440);
    await expect.poll(()=>frame.locator('html').evaluate(node=>node.scrollWidth<=window.innerWidth)).toBe(true);
    const input=frame.locator('input[name="name"]');
    await input.fill(device);
    await expect(frame.getByText('Hello '+device,{exact:true})).toBeVisible();
    await expect(frame.locator('iframe')).toHaveCount(0);
    const number=frame.locator('input[name="deviceNumber"]');
    await number.fill('42');
    await expect(number).toHaveValue('42');
    if(mobile)await expect.poll(()=>number.evaluate(node=>{const rect=node.getBoundingClientRect();return rect.left>=0&&rect.right<=innerWidth;})).toBe(true);
  }
  await page.getByRole('button',{name:'Edit',exact:true}).click();
  await historyShortcut(page,'ControlOrMeta+z');
  await expect(page.getByRole('heading',{name:'P3 initial',exact:true})).toBeVisible();
  await historyShortcut(page,'ControlOrMeta+Shift+z');
  await expect(page.getByRole('heading',{name:'P3 history change',exact:true})).toBeVisible();
  await page.getByRole('heading',{name:'P3 history change',exact:true}).click();
  expect(JSON.parse(await readNativeCode(page)).title).toBe('P3 history change');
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
  await historyShortcut(page,'ControlOrMeta+z');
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
  const seeded=JSON.parse((await (await request.get('/__test/state')).json()).schema);
  await request.post('/__test/seed',{data:{schema:{...seeded,definitions:{parent:{$ref:'nsfile:///page.json'}}}}});
  await page.getByRole('button',{name:'Reload',exact:true}).click();
  await page.getByRole('button',{name:'Files',exact:true}).click();
  const relatedTree=page.getByRole('tree',{name:'Related resources',exact:true});
  await expect(relatedTree.getByRole('treeitem',{name:'company/page.json',exact:true})).toBeVisible();
  const beforeRelatedClick=await (await request.get('/__test/state')).json();
  expect(beforeRelatedClick.inventory.filter(row=>row.url.includes('/related-file'))).toEqual([]);
  expect(beforeRelatedClick.relatedReads).toEqual([]);
  await relatedTree.getByRole('treeitem',{name:'company/page.json',exact:true}).click();
  await expect(page.getByText('Parent is read-only',{exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Save',exact:true})).toBeDisabled();
  await expect(page.locator('.toolbar strong')).toHaveText('company/page.json');
  await page.getByRole('tree',{name:'Files',exact:true}).getByRole('treeitem',{name:'/page.json',exact:true}).click();
  await expect(page.locator('.toolbar strong')).toHaveText('company.team/page.json');
  await expect(page.getByRole('button',{name:'New file',exact:true})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'New folder',exact:true})).toHaveCount(0);
  const separator=page.getByRole('separator',{name:'Resize files and related resources',exact:true});
  await separator.focus();await separator.press('ArrowDown');
  await expect(separator).toHaveAttribute('aria-valuenow','80');
  await separator.press('Home');await expect(separator).toHaveAttribute('aria-valuenow','20');
  await separator.press('End');await expect(separator).toHaveAttribute('aria-valuenow','80');
  const splitBounds=await separator.boundingBox();
  await page.mouse.move(splitBounds.x+splitBounds.width/2,splitBounds.y+splitBounds.height/2);
  await page.mouse.down();await page.mouse.move(splitBounds.x+splitBounds.width/2,splitBounds.y-80,{steps:4});await page.mouse.up();
  expect(Number(await separator.getAttribute('aria-valuenow'))).toBeLessThan(80);
  await page.getByRole('button',{name:'Files',exact:true}).click();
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
  await page.getByRole('button',{name:'Files',exact:true}).click();
  await page.getByRole('treeitem',{name:'▸ /nested',exact:true}).click();
  await page.getByRole('heading',{name:'P3 actual draft',exact:true}).click();
  const validDraft=await readNativeCode(page);
  await fillNativeCode(page,JSON.stringify({...JSON.parse(validDraft),title:'P3 native Code saved'},null,2));
  await page.getByRole('button',{name:'Save',exact:true}).click();
  await expect(page.locator('#editor-root [role="status"]')).toHaveText('Saved and read back');
  await expect(page.getByRole('heading',{name:'P3 native Code saved',exact:true})).toBeVisible();
  expect(JSON.parse(await readNativeCode(page)).title).toBe('P3 native Code saved');
  await expect(page.getByRole('button',{name:'Save',exact:true})).toBeDisabled();
  const savedCode=await (await request.get('/__test/state')).json();
  expect(JSON.parse(savedCode.schema).title).toBe('P3 native Code saved');
  await page.getByRole('treeitem',{name:'/nested/child.json',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Nested page',exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Save',exact:true})).toBeDisabled();
  expect(dialogs).toEqual(['Discard unsaved changes?']);
  await page.getByRole('treeitem',{name:'/page.json',exact:true}).click();
  await page.getByRole('heading',{name:'P3 native Code saved',exact:true}).click();
  await fillNativeCode(page,validDraft);
  await expect(page.getByRole('combobox',{name:'Namespace',exact:true})).toHaveCount(0);
  const currentFile=page.locator('.toolbar strong');
  const fileRequests=state=>state.inventory.filter(row=>row.method==='PUT'||row.url.includes('/editor-api/file?')||row.url.includes('/editor-api/tree')||row.url.includes('/editor-api/related-file?'));
  async function blockedActions({modal=false}={}){
    const before=await (await request.get('/__test/state')).json();
    const originalDialogs=[...dialogs];
    const actions=[
      page.getByRole('treeitem',{name:'/nested/child.json',exact:true}),
      page.getByRole('button',{name:'Reload',exact:true}),
      page.getByRole('button',{name:'Restricted offline preview',exact:true})
    ];
    for(const control of actions){
      await control.focus();
      await control.press('Enter');
      await expect(currentFile).toContainText('company.team/page.json');
      await expect(page.getByRole('combobox',{name:'Namespace',exact:true})).toHaveCount(0);
      await expect(page.locator('iframe')).toHaveCount(0);
      if(modal)await expect(page.getByRole('dialog')).toBeVisible();
      else {const dialog=page.getByRole('dialog');if(await dialog.count()&&await dialog.isVisible())await expect(dialog).toBeVisible();else await expect(page.locator('.ae-CodePanel textarea.inputarea')).toBeFocused();}
    }
    await page.getByRole('treeitem',{name:'company/page.json',exact:true}).press('Enter');
    await expect(page.getByRole('combobox',{name:'Namespace',exact:true})).toHaveCount(0);
    await expect(currentFile).toContainText('company.team/page.json');
    if(modal)await expect(page.getByRole('dialog')).toBeVisible();
    else {const dialog=page.getByRole('dialog');if(await dialog.count()&&await dialog.isVisible())await expect(dialog).toBeVisible();else await expect(page.locator('.ae-CodePanel textarea.inputarea')).toBeFocused();}
    const after=await (await request.get('/__test/state')).json();
    expect(fileRequests(after)).toEqual(fileRequests(before));
    expect(after.schema).toBe(before.schema);
    expect(after.files).toEqual(before.files);
    expect(dialogs).toEqual(originalDialogs);
  }
  const shortcuts=page.getByRole('button',{name:'Show available keyboard shortcuts',exact:true});
  await shortcuts.focus();await shortcuts.press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  await blockedActions({modal:true});
  await page.locator('.shortcut-list-modal .shortcut-modal-icon').click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await fillNativeCode(page,JSON.stringify({...JSON.parse(validDraft),type:'form'},null,2));
  await blockedActions();
  expect(JSON.parse(await readNativeCode(page)).type).toBe('form');
  const invalidDraft='{\n  "type": "page",\n  "title":';
  await fillNativeCode(page,invalidDraft);
  await blockedActions();
  expect(await readNativeCode(page)).toBe(invalidDraft);
  const errorDialog=page.getByRole('dialog');
  await expect(async()=>{
    if(!await errorDialog.isVisible()){
      await page.locator('.ae-CodePanel textarea.inputarea').focus();
      await page.locator('.toolbar strong').click();
    }
    await expect(errorDialog).toBeVisible({timeout:500});
  }).toPass({timeout:5000});
  await blockedActions({modal:true});
  await errorDialog.getByRole('button',{name:/^(Cancel|取消)$/}).click();
  await expect(errorDialog).toBeHidden();
  expect(await readNativeCode(page)).toBe(invalidDraft);
  await fillNativeCode(page,validDraft);
  await expect(page.getByRole('heading',{name:'P3 actual draft',exact:true})).toBeVisible();
  const previewButton=page.getByRole('button',{name:'Restricted offline preview',exact:true});
  await expect(previewButton).toHaveText('Preview');
  await expect(previewButton).toHaveAttribute('aria-pressed','false');
  const eyeIcon=await previewButton.locator('svg path').getAttribute('d');
  expect(eyeIcon).toMatch(/^M12 5/);
  const previewBackground=await previewButton.evaluate(node=>getComputedStyle(node).backgroundColor);
  expect(previewBackground).not.toBe('rgba(0, 0, 0, 0)');
  expect(previewBackground).not.toBe('transparent');
  await previewButton.click();
  await expect(page.frameLocator('iframe').getByText('P3 actual draft',{exact:true})).toBeVisible();
  expect(dialogs).toEqual(['Discard unsaved changes?']);
  const editButton=page.getByRole('button',{name:'Edit',exact:true});
  await expect(editButton).toHaveText('Edit');
  await expect(editButton).toHaveAttribute('aria-pressed','true');
  await expect(editButton.locator('svg path')).toHaveAttribute('d',/^M3 17\.25/);
  await page.locator('.toolbar strong').hover();
  await expect.poll(()=>editButton.evaluate(node=>getComputedStyle(node).backgroundColor)).toBe(previewBackground);
  await editButton.click();
  await expect(page.locator('iframe')).toHaveCount(0);
  await expect(previewButton).toHaveText('Preview');
  await expect(previewButton).toHaveAttribute('aria-pressed','false');
  await expect(previewButton.locator('svg path')).toHaveAttribute('d',eyeIcon);
  expect(JSON.parse(await readNativeCode(page)).title).toBe('P3 actual draft');
  const form=JSON.parse(await readFile(new URL('../../examples/p3/home.json',import.meta.url)));
  await request.post('/__test/seed',{data:{schema:form}});
  page.removeAllListeners('dialog');page.on('dialog',dialog=>dialog.accept());
  await page.goto('/company.team/app/editor');
  await expect(page.locator('.ae-Editor')).toBeVisible();
  await expect(page.getByRole('button',{name:'Save',exact:true})).toBeDisabled();
});

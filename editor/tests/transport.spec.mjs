import {test,expect} from '@playwright/test';
import {openNativeCode,readNativeCode,fillNativeCode} from './native-code.mjs';
import {readFile} from 'node:fs/promises';
const plan=JSON.parse(await readFile(new URL('../../contracts/p3-cases.json',import.meta.url)));
const endpoint='/company.team/app/editor';
const schema={type:'page',title:'P3 changed field',data:{name:'Ada'},body:[{type:'tpl',tpl:'Hello ${name}'},{type:'input-text',name:'name',label:'Name'}]};
async function state(request){return (await request.get('/__test/state')).json();}
async function json(page){return openNativeCode(page);}
async function open(page){await page.goto(endpoint);await page.getByRole('button',{name:'Reload',exact:true}).click();}
async function draft(page,value=schema){const box=await fillNativeCode(page,typeof value==='string'?value:JSON.stringify(value,null,2));if(await page.getByText('Parent is read-only',{exact:true}).count()===0)await expect(page.getByRole('button',{name:'Save',exact:true})).toBeEnabled();if(await page.getByText('Parent is read-only',{exact:true}).count()===0)await expect.poll(()=>page.locator('.toolbar strong').textContent()).toContain(' *');await page.waitForTimeout(600);return box;}
const readonlyEvidence=new WeakMap();
const cases=[
  async({page})=>{const tree=page.getByRole('tree',{name:'Files',exact:true});await expect(tree).toBeVisible();const folder=tree.getByRole('treeitem',{name:'▸ /nested',exact:true});await folder.click();await expect(folder).toHaveAttribute('aria-expanded','true');await tree.getByRole('treeitem',{name:'/nested/child.json',exact:true}).click();await openNativeCode(page);await expect.poll(()=>readNativeCode(page)).toContain('Nested page');},
  async({page})=>{const bootstrap=await page.locator('#editor-bootstrap').evaluate(node=>JSON.parse(node.textContent));expect(Object.hasOwn(bootstrap,'namespaces')).toBe(false);await expect(page.getByRole('combobox',{name:'Namespace',exact:true})).toHaveCount(0);const pages=bootstrap.pages;expect(pages).toEqual([{pageId:'home',path:'/page.json',url:'/company.team/app/pages/home'}]);await expect(page.getByRole('heading',{name:'Declared pages'})).toHaveCount(0);await expect(page.getByRole('button',{name:'Reload',exact:true})).toHaveCount(1);await expect(page.getByRole('button',{name:'home',exact:true})).toHaveCount(0);await expect(page.getByRole('button',{name:'JSON',exact:true})).toHaveCount(0);await expect(page.getByRole('link',{name:'Run saved page',exact:true})).toHaveCount(0);await expect(page.locator('.toolbar strong')).toContainText('company.team'+pages[0].path);expect(JSON.parse(await readNativeCode(page)).title).toBe('P3 initial');await expect(page.getByRole('button',{name:'Save',exact:true})).toBeDisabled();},
  async({page})=>{await open(page);const box=await json(page);expect(JSON.parse(await readNativeCode(page)).title).toBe('P3 initial');await expect(page.getByRole('button',{name:'Save',exact:true})).toBeDisabled();},
  async({page,request},info)=>{await open(page);await page.getByRole('heading',{name:'P3 initial',exact:true}).click();const target=page.locator('input[name="title"]');await expect(target).toHaveValue('P3 initial');await target.fill('P3 visual field saved');await target.press('Tab');await expect(page.getByRole('heading',{name:'P3 visual field saved',exact:true})).toBeVisible();await info.attach('visual-field-changed',{body:await page.screenshot(),contentType:'image/png'});await page.getByRole('button',{name:'Save',exact:true}).click();await expect(page.locator('#editor-root').getByRole('status')).toHaveText('Saved and read back');expect(JSON.parse((await state(request)).schema).title).toBe('P3 visual field saved');},
  async({page,request})=>{await open(page);await page.getByRole('button',{name:'Restricted offline preview',exact:true}).click();const frame=page.frameLocator('iframe');await expect(frame.getByText('P3 initial',{exact:true})).toBeVisible();await expect(frame.getByText('Hello Ada',{exact:true})).toBeVisible();await expect(frame.getByText('Name',{exact:true})).toBeVisible();await expect(frame.locator('input[name="name"]')).toHaveValue('Ada');await frame.locator('input[name="name"]').fill('Grace');await expect(frame.getByText('Hello Grace',{exact:true})).toBeVisible();await expect(page.locator('iframe')).toHaveAttribute('sandbox','allow-scripts');const example=JSON.parse(await readFile(new URL('../../examples/p1/controls.json',import.meta.url)));await request.post('/__test/seed',{data:{schema:example}});await page.goto(endpoint);await page.getByRole('button',{name:'Restricted offline preview',exact:true}).click();await expect(page.frameLocator('iframe').getByText('P1 business application',{exact:true})).toBeVisible();await expect(page.frameLocator('iframe').locator('input[name="name"]')).toBeVisible();expect((await state(request)).inventory.filter(row=>row.method==='POST'&&row.url.includes('/apis/'))).toEqual([]);},
  async({page,request})=>{await open(page);await draft(page);await page.getByRole('button',{name:'Save',exact:true}).click();await expect(page.locator('#editor-root > .shell > .workspace > main > [role="status"]')).toHaveText('Saved and read back');const saved=await state(request);expect(JSON.parse(saved.schema).title).toBe(schema.title);expect(saved.version).toBe(2);expect(saved.inventory.filter(item=>item.method==='PUT')).toHaveLength(1);await page.getByRole('button',{name:'Reload',exact:true}).click();expect(JSON.parse(await readNativeCode(page)).title).toBe(schema.title);},
  async({page})=>{await open(page);await page.getByRole('button',{name:'Files',exact:true}).click();const box=await draft(page);page.once('dialog',dialog=>dialog.dismiss());await page.getByRole('treeitem',{name:'▸ /nested',exact:true}).click();await page.getByRole('treeitem',{name:'/nested/child.json',exact:true}).click();expect(JSON.parse(await readNativeCode(page)).title).toBe(schema.title);page.once('dialog',dialog=>dialog.accept());await page.getByRole('treeitem',{name:'/nested/child.json',exact:true}).click();await expect(page.locator('.toolbar strong')).toHaveText('company.team/nested/child.json');await expect(page.getByRole('heading',{name:'Nested page',exact:true})).toBeVisible();await openNativeCode(page);expect(JSON.parse(await readNativeCode(page)).title).toBe('Nested page');},
  async({page,request})=>{await open(page);const box=await draft(page,'{\n  "type":');await page.getByRole('button',{name:'Save',exact:true}).click();await expect(page.locator('#editor-root > .shell > .workspace > main > [role="status"]')).toContainText('Unexpected end of JSON input');const modal=page.getByRole('dialog');await expect(modal).toBeVisible();await expect(modal).toContainText('Because the data is incorrect in its format');await modal.getByRole('button',{name:'取消',exact:true}).click();await expect(modal).toBeHidden();expect(await readNativeCode(page)).toBe('{\n  "type":');expect((await state(request)).inventory.filter(item=>item.method==='PUT')).toHaveLength(0);},
  async({page,request})=>{await open(page);const box=await draft(page,{type:'form'});await page.getByRole('button',{name:'Save',exact:true}).click();await expect(page.locator('#editor-root > .shell > .workspace > main > [role="status"]')).toContainText('type=page');expect(JSON.parse(await readNativeCode(page)).type).toBe('form');expect((await state(request)).inventory.filter(item=>item.method==='PUT')).toHaveLength(0);},
  async({page,request})=>{await open(page);const box=await draft(page);await request.post('/__test/seed',{data:{schema:{type:'page',title:'Concurrent update'}}});await page.getByRole('button',{name:'Save',exact:true}).click();await expect(page.locator('#editor-root > .shell > .workspace > main > [role="status"]')).toContainText('412');expect(JSON.parse(await readNativeCode(page)).title).toBe(schema.title);expect(JSON.parse((await state(request)).schema).title).toBe('Concurrent update');},
  async({page,request})=>{await open(page);const box=await draft(page);await request.post('/__test/fault',{data:{status:503}});await page.getByRole('button',{name:'Save',exact:true}).click();await expect(page.locator('#editor-root > .shell > .workspace > main > [role="status"]')).toContainText('503');expect(JSON.parse(await readNativeCode(page)).title).toBe(schema.title);expect(JSON.parse((await state(request)).schema).title).toBe('P3 initial');},
  async({page,request})=>{await request.post('/__test/seed',{data:{schema:{type:'page',title:'P3 initial',definitions:{parent:{$ref:'nsfile:///page.json'}}}}});await page.getByRole('button',{name:'Reload',exact:true}).click();const relatedTree=page.getByRole('tree',{name:'Related resources',exact:true});await expect(relatedTree.getByRole('treeitem',{name:'company/page.json',exact:true})).toBeVisible();const beforeClick=await state(request);expect(beforeClick.inventory.filter(item=>item.url.includes('/related-file'))).toEqual([]);expect(beforeClick.relatedReads).toEqual([]);await draft(page,{type:'page',title:'Unsaved reference',definitions:{parent:{$ref:'nsfile:///page.json'},forged:{$ref:'nsfile:///draft-only.json'}}});await expect(relatedTree.getByRole('treeitem',{name:'company/draft-only.json',exact:true})).toHaveCount(0);const relatedUrl='/company.team/app/editor-api/related-file?sourcePath=%2Fpage.json&namespace=company&path=%2Fpage.json';const forgedResponse=await request.get(relatedUrl.replace('path=%2Fpage.json','path=%2Fdraft-only.json'));expect(forgedResponse.status()).toBe(403);const siblingResponse=await request.get(relatedUrl.replace('namespace=company&','namespace=company.sibling&'));expect(siblingResponse.status()).toBe(403);const rejected=await state(request);expect(rejected.relatedReads).toEqual([]);expect(rejected.schema).toBe(beforeClick.schema);expect(rejected.version).toBe(beforeClick.version);expect(rejected.files).toEqual(beforeClick.files);page.once('dialog',dialog=>dialog.accept());await relatedTree.getByRole('treeitem',{name:'company/page.json',exact:true}).click();await expect(page.getByText('Parent is read-only',{exact:true})).toBeVisible();await expect(page.getByRole('button',{name:'New file',exact:true})).toHaveCount(0);await expect(page.getByRole('button',{name:'New folder',exact:true})).toHaveCount(0);const afterClick=await state(request);expect(afterClick.relatedReads).toEqual([{namespace:'company',path:'/page.json',sourcePath:'/page.json'}]);await expect(page.getByText('Parent is read-only',{exact:true})).toBeVisible();await expect(page.locator('.ae-CodePanel.readonly-code textarea.inputarea')).toBeVisible();const box=await openNativeCode(page);await expect(page.locator('.ae-CodePanel.readonly-code')).toBeVisible();const before=await readNativeCode(page);expect(JSON.parse(before).type).toBe('page');const parentUrl='/company.team/app/editor-api/related-file?sourcePath=%2Fpage.json&namespace=company&path=%2Fpage.json';const parentBeforeResponse=await request.get(parentUrl);expect(parentBeforeResponse.status()).toBe(200);const parentBefore=await parentBeforeResponse.json();expect(parentBefore.namespace).toBe('company');expect(parentBefore.canWrite).toBe(false);const storedBefore=await state(request);await box.focus();await box.press('ControlOrMeta+A');await page.keyboard.type(JSON.stringify(schema));await box.press('Backspace');await page.waitForTimeout(600);const after=await readNativeCode(page);expect.soft(after,'parent native Code must reject keyboard edits').toBe(before);await expect(page.getByRole('button',{name:'Save',exact:true})).toBeDisabled();const parentAfterResponse=await request.get(parentUrl);expect(parentAfterResponse.status()).toBe(200);const parentAfter=await parentAfterResponse.json();expect(parentAfter.text).toBe(parentBefore.text);expect(parentAfter.etag).toBe(parentBefore.etag);readonlyEvidence.set(page,{discovery:{beforeClick,rejected,afterClick,forgedStatus:forgedResponse.status(),siblingStatus:siblingResponse.status()},before,after,attemptedText:JSON.stringify(schema),saveDisabled:await page.getByRole('button',{name:'Save',exact:true}).isDisabled(),parentBefore,parentAfter});const storedAfter=await state(request);expect(storedAfter.schema).toBe(storedBefore.schema);expect(storedAfter.version).toBe(storedBefore.version);expect(storedAfter.inventory.filter(item=>item.method==='PUT')).toHaveLength(0);},
  async({page})=>{await open(page);await draft(page,{type:'page',title:'Hostile schema',initApi:'https://evil.test/init',body:[{type:'image',src:'https://evil.test/image'},{type:'iframe',src:'https://evil.test/frame'},{type:'tpl',tpl:'<img src="https://evil.test/html" onerror="fetch(\'https://evil.test/script\')">'},{type:'button',label:'External',actionType:'url',url:'https://evil.test/link'},{type:'form',api:'https://evil.test/api',body:[{type:'input-text',name:'name',label:'Name'}],actions:[{type:'submit',label:'Submit'}]}]});await page.getByRole('button',{name:'Restricted offline preview',exact:true}).click();await expect(page.frameLocator('iframe').getByText('Hostile schema',{exact:true})).toBeVisible();const frame=page.frameLocator('iframe');const submit=frame.getByRole('button',{name:'Submit',exact:true});if(await submit.count())await submit.click();const external=frame.getByRole('button',{name:'External',exact:true});if(await external.count())await external.click();await expect(page.locator('iframe')).toHaveAttribute('sandbox','allow-scripts');},
  async({page,request},info)=>{const manifest=JSON.parse(await readFile(new URL('../../.work/p3-browser-tests/runtime-dist/runtime-manifest.json',import.meta.url)));expect(Object.keys(manifest.assets).some(name=>/editor/i.test(name))).toBe(false);const runtimeHtml=await readFile(new URL('../../.work/p3-browser-tests/runtime-dist/index.html',import.meta.url),'utf8');expect(runtimeHtml).not.toMatch(/editor-assets|amis-editor/);const before=(await state(request)).inventory.length;await page.goto('/company.team/app/pages/home');await expect(page.getByText('P3 initial',{exact:true})).toBeVisible();const requests=await state(request);expect(requests.inventory.slice(before).filter(item=>item.url.includes('editor-assets'))).toEqual([]);await info.attach('runtime-manifest',{body:JSON.stringify(manifest),contentType:'application/json'});},
  preferenceMatrix
];
async function preferenceMatrix({page},info){
  // The fixed 16 rows include preview colors/contrast and a refresh per row.
  // CI 47119840685 completed all rows at the former 120s limit before evidence collection.
  test.setTimeout(240000);
  const matrix=[];
  try{
    for(const locale of ['en','zh_CN'])for(const theme of ['light','dark','dark-2','syncWithSystem'])for(const width of [1440,390]){
      const entry={locale,theme,width,errors:[]};matrix.push(entry);
      await page.setViewportSize({width,height:900});
      await page.emulateMedia({colorScheme:'dark'});
      await page.evaluate(({locale,theme})=>{localStorage.setItem('lang',locale);localStorage.setItem('theme',theme);},{locale,theme});
      await page.goto(endpoint);
      const title=locale==='en'?'AMIS Editor':'AMIS 编辑器';
      await expect(page.getByRole('main')).toHaveAttribute('aria-label',title);await expect(page).toHaveTitle(title);
      await page.getByRole('button',{name:locale==='en'?'Reload':'重新读取',exact:true}).click();
      await page.getByRole('heading',{name:'P3 initial',exact:true}).click();
      await expect(page.locator('input[name="title"]')).toHaveValue('P3 initial');
      entry.visual=await page.locator('input[name="title"]').evaluate(node=>{const style=getComputedStyle(node);const layers=[];for(let parent=node;parent;parent=parent.parentElement){const background=getComputedStyle(parent).backgroundColor;layers.push({tag:parent.tagName,className:parent.className,background});}return {background:style.backgroundColor,color:style.color,effectiveBackground:layers.find(layer=>layer.background!=='rgba(0, 0, 0, 0)'&&layer.background!=='transparent')?.background,layers};});
      const channels=value=>value?.match(/[\d.]+/g)?.slice(0,3).map(Number);
      const backgroundChannels=channels(entry.visual.effectiveBackground),foregroundChannels=channels(entry.visual.color);
      if(!backgroundChannels||!foregroundChannels)entry.errors.push('visual input colors unavailable');
      else if(Math.min(...backgroundChannels)<200||Math.max(...foregroundChannels)>100)entry.errors.push('editing input must remain light with dark text');
      entry.editingTheme=await page.locator('.shell').evaluate(node=>!node.classList.contains('dark')&&getComputedStyle(node).backgroundColor==='rgb(245, 245, 250)'?'light':'unexpected');
      entry.themeControlDisabled=await page.locator('button.theme-toggle').isDisabled();
      await expect(page.locator('button.theme-toggle')).toBeDisabled();
      await expect(page.locator('.shell')).not.toHaveClass(/dark/);
      await info.attach(`visual-${locale}-${theme}-${width}`,{body:await page.screenshot(),contentType:'image/png'});
      await openNativeCode(page);
      const codeEditor=page.locator('.ae-CodePanel .monaco-editor').first();
      await expect.poll(()=>codeEditor.evaluate(node=>{const channels=getComputedStyle(node).backgroundColor.match(/[\d.]+/g)?.slice(0,3).map(Number);return channels?.length===3&&Math.min(...channels)>200;})).toBe(true);
      entry.codeBackground=await codeEditor.evaluate(node=>getComputedStyle(node).backgroundColor);
      const reload=page.getByRole('button',{name:locale==='en'?'Reload':'重新读取',exact:true});await reload.focus();await page.keyboard.press('Tab');
      entry.focus=await page.evaluate(()=>{const node=document.activeElement,style=getComputedStyle(node),shell=getComputedStyle(document.querySelector('.shell'));return {tag:node.tagName,text:node.textContent,outline:style.outlineStyle,outlineWidth:style.outlineWidth,background:shell.backgroundColor,overflow:document.documentElement.scrollWidth>innerWidth};});
      if(entry.focus.overflow)entry.errors.push('horizontal document overflow');
      if(entry.focus.tag!=='BUTTON'||entry.focus.outline==='none'||parseFloat(entry.focus.outlineWidth)===0)entry.errors.push('keyboard focus is not visibly outlined');
      if(entry.focus.background!=='rgb(245, 245, 250)')entry.errors.push('editing shell must remain light');
      await info.attach(`focus-${locale}-${theme}-${width}`,{body:await page.screenshot(),contentType:'image/png'});
      await page.getByRole('button',{name:locale==='en'?'Restricted offline preview':'受限离线预览',exact:true}).click();
      await expect(page.locator('button.theme-toggle')).toBeEnabled();
      const resolvedTheme=theme==='light'?'light':'dark';
      await expect(page.frameLocator('iframe').locator('#preview')).toHaveAttribute('data-theme',resolvedTheme==='light'?'cxd':'dark');
      const previewInput=page.frameLocator('iframe').locator('input[name="name"]');
      await expect(previewInput).toBeVisible();
      const inputRenderer=page.frameLocator('iframe').locator(`.${resolvedTheme==='dark'?'dark':'cxd'}-TextControl-input:has(input[name="name"])`);
      await expect(inputRenderer).toBeVisible();
      const previewPage=page.frameLocator('iframe').locator(`.${resolvedTheme==='dark'?'dark':'cxd'}-Page`);
      await expect(previewPage).toBeVisible();
      const previewTitle=previewPage.getByRole('heading',{name:'P3 initial',exact:true});
      await expect(previewTitle).toBeVisible();
      const pageColors=await previewTitle.evaluate(node=>{
        const effectiveBackground=element=>{for(let parent=element;parent;parent=parent.parentElement){const color=getComputedStyle(parent).backgroundColor;if(color!=='transparent'&&color!=='rgba(0, 0, 0, 0)')return color;}};
        const page=node.closest('.dark-Page,.cxd-Page');
        const titleBackground=effectiveBackground(node),titleColor=getComputedStyle(node).color;
        const luminance=color=>color.match(/[\d.]+/g).slice(0,3).map(Number).map(value=>{const channel=value/255;return channel<=0.04045?channel/12.92:((channel+0.055)/1.055)**2.4;}).reduce((total,channel,index)=>total+channel*[0.2126,0.7152,0.0722][index],0);
        const foreground=luminance(titleColor),background=luminance(titleBackground);
        return {pageClass:page.className,pageBackground:effectiveBackground(page),titleColor,titleBackground,titleContrast:(Math.max(foreground,background)+0.05)/(Math.min(foreground,background)+0.05)};
      });
      const previewColors=()=>previewInput.evaluate(node=>{let inputBackground;for(let parent=node;parent;parent=parent.parentElement){const background=getComputedStyle(parent).backgroundColor;if(background!=='transparent'&&background!=='rgba(0, 0, 0, 0)'){inputBackground=background;break;}}return {inputBackground,inputColor:getComputedStyle(node).color};});
      const rendererTheme=await page.frameLocator('iframe').locator('#preview').getAttribute('data-theme');
      entry.preview={resolvedTheme:rendererTheme==='cxd'?'light':rendererTheme,rendererTheme,inputRendererClass:await inputRenderer.getAttribute('class'),...await previewColors(),...pageColors,returnedEditingLight:false};
      const pageBackground=channels(pageColors.pageBackground);
      expect(pageBackground).toHaveLength(3);
      expect(resolvedTheme==='dark'?Math.max(...pageBackground)<100:Math.min(...pageBackground)>200).toBe(true);
      expect(pageColors.titleContrast).toBeGreaterThanOrEqual(4.5);
      await expect.poll(async()=>{const colors=await previewColors();Object.assign(entry.preview,colors);const background=channels(colors.inputBackground),foreground=channels(colors.inputColor);return background?.length===3&&foreground?.length===3&&(resolvedTheme==='dark'?Math.max(...background)<100&&Math.min(...foreground)>140:Math.min(...background)>200&&Math.max(...foreground)<100);}).toBe(true);
      await info.attach(`preview-${locale}-${theme}-${width}`,{body:await page.screenshot(),contentType:'image/png'});
      await page.getByRole('button',{name:locale==='en'?'Edit':'编辑',exact:true}).click();
      await expect(page.locator('button.theme-toggle')).toBeDisabled();
      await expect(page.locator('.shell')).not.toHaveClass(/dark/);
      await expect.poll(()=>codeEditor.evaluate(node=>Math.min(...getComputedStyle(node).backgroundColor.match(/[\d.]+/g).slice(0,3).map(Number))>200)).toBe(true);
      entry.preview.returnedEditingLight=await page.locator('.shell').evaluate(node=>getComputedStyle(node).backgroundColor==='rgb(245, 245, 250)');
      expect(entry.preview.returnedEditingLight).toBe(true);
      await page.reload();await expect(page.getByRole('main')).toHaveAttribute('aria-label',title);await expect(page).toHaveTitle(title);
      await page.getByRole('button',{name:locale==='en'?'Reload':'重新读取',exact:true}).click();await page.getByRole('heading',{name:'P3 initial',exact:true}).waitFor();
      entry.refreshedPreferences=await page.evaluate(()=>({theme:localStorage.getItem('theme'),locale:localStorage.getItem('lang')}));
      expect(entry.refreshedPreferences).toEqual({theme,locale});
      await expect(page.locator('button.theme-toggle')).toBeDisabled();
      await expect(page.locator('.shell')).not.toHaveClass(/dark/);
    }
    expect(matrix.flatMap(entry=>entry.errors.map(error=>({locale:entry.locale,theme:entry.theme,width:entry.width,error})))).toEqual([]);
  }finally{await info.attach('preference-matrix',{body:JSON.stringify(matrix),contentType:'application/json'});}
}
for(const [index,id] of plan.transport.entries())test(`TEST TRANSPORT ${id}`,async({page,request},info)=>{
  const requests=[],errors=[];let generation=0;
  page.on('framenavigated',frame=>{if(frame===page.mainFrame())generation++;});
  page.on('request',request=>requests.push({url:request.url(),method:request.method(),resourceType:request.resourceType(),generation,document:page.url()}));
  page.on('requestfailed',request=>errors.push({kind:'requestfailed',url:request.url(),error:request.failure(),generation,document:page.url()}));
  page.on('console',message=>{if(message.type()==='error')errors.push({kind:'console',message:message.text(),location:message.location(),generation,document:page.url()});});
  page.on('pageerror',error=>errors.push({kind:'pageerror',message:error.message,generation,document:page.url()}));
  await request.post('/__test/reset');
  if(id==='P3-T04-visual-edit'){
    const example=JSON.parse(await readFile(new URL('../../examples/p3/home.json',import.meta.url)));
    await request.post('/__test/seed',{data:{schema:{...example,title:'P3 initial'}}});
  }
  await page.goto(endpoint);
  await page.getByRole('button',{name:'Files',exact:true}).click();
  try{await cases[index]({page,request},info);expect(requests.filter(item=>/^https?:/.test(item.url)&&new URL(item.url).origin!=='http://127.0.0.1:4190'),'external network requests').toEqual([]);const expectedStatus=index===9?412:index===10?503:null;for(const error of errors)error.expected=expectedStatus!==null&&error.kind==='console'&&error.location?.url==='http://127.0.0.1:4190/company.team/app/editor-api/file?namespace=company.team&path=%2Fpage.json'&&error.message.startsWith(`Failed to load resource: the server responded with a status of ${expectedStatus} (`);expect(errors.filter(error=>!error.expected),'unexpected browser errors with document attribution').toEqual([]);}
  finally{
    const stored=await state(request);
    if(id==='P3-T04-visual-edit'){
      const example=JSON.parse(await readFile(new URL('../../examples/p3/home.json',import.meta.url)));
      const saved=JSON.parse(stored.schema),form=Array.isArray(saved.body)?saved.body.find(item=>item.id==='form-greeting'):saved.body;
      expect(form.api).toBe(example.body.api);
      expect(form.actions.map(({id,...action})=>action)).toEqual(example.body.actions);
    }
    const box=page.locator('.ae-CodePanel textarea.inputarea'),status=page.locator('#editor-root [role="status"]');const observation={readonly:readonlyEvidence.get(page),draft:await box.isVisible()?await readNativeCode(page):null,status:await status.count()?await status.textContent():null,visibleTitle:await page.getByRole('heading',{level:2}).allTextContents()};await info.attach('request-inventory',{body:JSON.stringify({scope:'TEST TRANSPORT ONLY; no production identity, authorization or persistence proof',requests,errors,observation,state:stored}),contentType:'application/json'});
  }
});

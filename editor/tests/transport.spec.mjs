import {test,expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';
const plan=JSON.parse(await readFile(new URL('../../contracts/p3-cases.json',import.meta.url)));
const endpoint='/company.team/app/editor';
const schema={type:'page',title:'P3 changed field',data:{name:'Ada'},body:[{type:'tpl',tpl:'Hello ${name}'},{type:'input-text',name:'name',label:'Name'}]};
async function state(request){return (await request.get('/__test/state')).json();}
async function json(page){await page.getByRole('button',{name:'JSON',exact:true}).click();return page.getByRole('textbox',{name:'JSON schema'});}
async function open(page){await page.goto(endpoint);await page.getByRole('button',{name:'Reload',exact:true}).click();}
async function draft(page,value=schema){const box=await json(page);await box.fill(typeof value==='string'?value:JSON.stringify(value,null,2));return box;}
const cases=[
  async({page})=>{const tree=page.getByRole('tree');await expect(tree).toBeVisible();const folder=tree.getByRole('treeitem',{name:'▸ /nested',exact:true});await folder.click();await expect(folder).toHaveAttribute('aria-expanded','true');await tree.getByRole('treeitem',{name:'/nested/child.json',exact:true}).click();await page.getByRole('button',{name:'JSON',exact:true}).click();await expect(page.getByRole('textbox',{name:'JSON schema'})).toContainText('Nested page');},
  async({page})=>{await expect(page.getByRole('heading',{name:'Declared pages'})).toHaveCount(0);await expect(page.getByRole('button',{name:'Reload',exact:true})).toHaveCount(1);await expect(page.getByRole('link',{name:'Run saved page'})).toHaveAttribute('href','/company.team/app/pages/home');await page.getByRole('button',{name:'Reload',exact:true}).click();await expect(page.locator('.toolbar strong')).toContainText('company.team/page.json');},
  async({page})=>{await open(page);const box=await json(page);expect(JSON.parse(await box.inputValue()).title).toBe('P3 initial');await expect(page.getByRole('button',{name:'Save',exact:true})).toBeDisabled();},
  async({page,request},info)=>{await open(page);await page.getByRole('heading',{name:'P3 initial',exact:true}).click();const target=page.locator('input[name="title"]');await expect(target).toHaveValue('P3 initial');await target.fill('P3 visual field saved');await target.press('Tab');await expect(page.getByRole('heading',{name:'P3 visual field saved',exact:true})).toBeVisible();await info.attach('visual-field-changed',{body:await page.screenshot(),contentType:'image/png'});await page.getByRole('button',{name:'Save',exact:true}).click();await expect(page.locator('#editor-root').getByRole('status')).toHaveText('Saved and read back');expect(JSON.parse((await state(request)).schema).title).toBe('P3 visual field saved');},
  async({page,request})=>{await open(page);await page.getByRole('button',{name:'Restricted offline preview',exact:true}).click();const frame=page.frameLocator('iframe');await expect(frame.getByText('P3 initial',{exact:true})).toBeVisible();await expect(frame.getByText('Hello Ada',{exact:true})).toBeVisible();await expect(frame.getByText('Name',{exact:true})).toBeVisible();await expect(frame.locator('input[name="name"]')).toHaveValue('Ada');await frame.locator('input[name="name"]').fill('Grace');await expect(frame.getByText('Hello Grace',{exact:true})).toBeVisible();await expect(page.locator('iframe')).toHaveAttribute('sandbox','allow-scripts');const example=JSON.parse(await readFile(new URL('../../examples/p1/controls.json',import.meta.url)));await request.post('/__test/seed',{data:{schema:example}});await page.goto(endpoint);await page.getByRole('button',{name:'Restricted offline preview',exact:true}).click();await expect(page.frameLocator('iframe').getByText('P1 business application',{exact:true})).toBeVisible();await expect(page.frameLocator('iframe').locator('input[name="name"]')).toBeVisible();expect((await state(request)).inventory.filter(row=>row.method==='POST'&&row.url.includes('/apis/'))).toEqual([]);},
  async({page,request})=>{await open(page);await draft(page);await page.getByRole('button',{name:'Save',exact:true}).click();await expect(page.getByRole('status')).toHaveText('Saved and read back');const saved=await state(request);expect(JSON.parse(saved.schema).title).toBe(schema.title);expect(saved.version).toBe(2);expect(saved.inventory.filter(item=>item.method==='PUT')).toHaveLength(1);await page.getByRole('button',{name:'Reload',exact:true}).click();expect(JSON.parse(await page.getByRole('textbox',{name:'JSON schema'}).inputValue()).title).toBe(schema.title);},
  async({page})=>{await open(page);await page.getByRole('button',{name:'Files',exact:true}).click();const box=await draft(page);page.once('dialog',dialog=>dialog.dismiss());await page.getByRole('treeitem',{name:'▸ /nested',exact:true}).click();await page.getByRole('treeitem',{name:'/nested/child.json',exact:true}).click();expect(JSON.parse(await box.inputValue()).title).toBe(schema.title);page.once('dialog',dialog=>dialog.accept());await page.getByRole('treeitem',{name:'/nested/child.json',exact:true}).click();await expect(box).toContainText('Nested page');},
  async({page,request})=>{await open(page);const box=await draft(page,'{"type":');await page.getByRole('button',{name:'Save',exact:true}).click();await expect(page.getByRole('status')).not.toBeEmpty();await expect(box).toHaveValue('{"type":');expect((await state(request)).inventory.filter(item=>item.method==='PUT')).toHaveLength(0);},
  async({page,request})=>{await open(page);const box=await draft(page,{type:'form'});await page.getByRole('button',{name:'Save',exact:true}).click();await expect(page.getByRole('status')).toContainText('type=page');expect(JSON.parse(await box.inputValue()).type).toBe('form');expect((await state(request)).inventory.filter(item=>item.method==='PUT')).toHaveLength(0);},
  async({page,request})=>{await open(page);const box=await draft(page);await request.post('/__test/seed',{data:{schema:{type:'page',title:'Concurrent update'}}});await page.getByRole('button',{name:'Save',exact:true}).click();await expect(page.getByRole('status')).toContainText('412');expect(JSON.parse(await box.inputValue()).title).toBe(schema.title);expect(JSON.parse((await state(request)).schema).title).toBe('Concurrent update');},
  async({page,request})=>{await open(page);const box=await draft(page);await request.post('/__test/fault',{data:{status:503}});await page.getByRole('button',{name:'Save',exact:true}).click();await expect(page.getByRole('status')).toContainText('503');expect(JSON.parse(await box.inputValue()).title).toBe(schema.title);expect(JSON.parse((await state(request)).schema).title).toBe('P3 initial');},
  async({page,request})=>{await page.getByRole('combobox',{name:'Namespace'}).selectOption('company');await page.getByRole('button',{name:'Reload',exact:true}).click();await expect(page.getByText('Parent is read-only',{exact:true})).toBeVisible();await draft(page);await expect(page.getByRole('button',{name:'Save',exact:true})).toBeDisabled();expect((await state(request)).inventory.filter(item=>item.method==='PUT')).toHaveLength(0);},
  async({page})=>{await open(page);await draft(page,{type:'page',title:'Hostile schema',initApi:'https://evil.test/init',body:[{type:'image',src:'https://evil.test/image'},{type:'iframe',src:'https://evil.test/frame'},{type:'tpl',tpl:'<img src="https://evil.test/html" onerror="fetch(\'https://evil.test/script\')">'},{type:'button',label:'External',actionType:'url',url:'https://evil.test/link'},{type:'form',api:'https://evil.test/api',body:[{type:'input-text',name:'name',label:'Name'}],actions:[{type:'submit',label:'Submit'}]}]});await page.getByRole('button',{name:'Restricted offline preview',exact:true}).click();await expect(page.frameLocator('iframe').getByText('Hostile schema',{exact:true})).toBeVisible();const frame=page.frameLocator('iframe');const submit=frame.getByRole('button',{name:'Submit',exact:true});if(await submit.count())await submit.click();const external=frame.getByRole('button',{name:'External',exact:true});if(await external.count())await external.click();await expect(page.locator('iframe')).toHaveAttribute('sandbox','allow-scripts');},
  async({page,request},info)=>{const manifest=JSON.parse(await readFile(new URL('../../.work/p3-browser-tests/runtime-dist/runtime-manifest.json',import.meta.url)));expect(Object.keys(manifest.assets).some(name=>/editor/i.test(name))).toBe(false);const runtimeHtml=await readFile(new URL('../../.work/p3-browser-tests/runtime-dist/index.html',import.meta.url),'utf8');expect(runtimeHtml).not.toMatch(/editor-assets|amis-editor/);const before=(await state(request)).inventory.length;await page.goto('/company.team/app/pages/home');await expect(page.getByText('P3 initial',{exact:true})).toBeVisible();const requests=await state(request);expect(requests.inventory.slice(before).filter(item=>item.url.includes('editor-assets'))).toEqual([]);await info.attach('runtime-manifest',{body:JSON.stringify(manifest),contentType:'application/json'});},
  preferenceMatrix
];
async function preferenceMatrix({page},info){
  test.setTimeout(120000);
  const matrix=[];
  try{
    for(const locale of ['en','zh_CN'])for(const theme of ['light','dark','dark-2','syncWithSystem'])for(const width of [1440,390]){
      const entry={locale,theme,width,errors:[]};matrix.push(entry);
      await page.setViewportSize({width,height:900});
      await page.emulateMedia({colorScheme:'dark'});
      await page.evaluate(({locale,theme})=>{localStorage.setItem('lang',locale);localStorage.setItem('theme',theme);},{locale,theme});
      await page.goto(endpoint);
      const title=locale==='en'?'AMIS Editor':'AMIS 编辑器';
      await expect(page.getByRole('heading',{level:1})).toHaveText(title);
      await page.getByRole('button',{name:locale==='en'?'Reload':'重新读取',exact:true}).click();
      await page.getByRole('heading',{name:'P3 initial',exact:true}).click();
      await expect(page.locator('input[name="title"]')).toHaveValue('P3 initial');
      entry.visual=await page.locator('input[name="title"]').evaluate(node=>{const style=getComputedStyle(node);const layers=[];for(let parent=node;parent;parent=parent.parentElement){const background=getComputedStyle(parent).backgroundColor;layers.push({tag:parent.tagName,className:parent.className,background});}return {background:style.backgroundColor,color:style.color,effectiveBackground:layers.find(layer=>layer.background!=='rgba(0, 0, 0, 0)'&&layer.background!=='transparent')?.background,layers};});
      const channels=value=>value?.match(/[\d.]+/g)?.slice(0,3).map(Number);
      const backgroundChannels=channels(entry.visual.effectiveBackground),foregroundChannels=channels(entry.visual.color);
      if(!backgroundChannels||!foregroundChannels)entry.errors.push('visual input colors unavailable');
      else if(theme!=='light'&&(Math.max(...backgroundChannels)>100||Math.min(...foregroundChannels)<140))entry.errors.push('dark visual input does not use dark background and light text');
      await info.attach(`visual-${locale}-${theme}-${width}`,{body:await page.screenshot(),contentType:'image/png'});
      await page.getByRole('button',{name:'JSON',exact:true}).click();
      const box=page.getByRole('textbox',{name:'JSON schema'});await box.focus();await page.keyboard.press('Shift+Tab');await page.keyboard.press('Shift+Tab');
      entry.focus=await page.evaluate(()=>{const node=document.activeElement,style=getComputedStyle(node),shell=getComputedStyle(document.querySelector('.shell'));return {tag:node.tagName,text:node.textContent,outline:style.outlineStyle,outlineWidth:style.outlineWidth,background:shell.backgroundColor,overflow:document.documentElement.scrollWidth>innerWidth};});
      if(entry.focus.overflow)entry.errors.push('horizontal document overflow');
      if(entry.focus.tag!=='BUTTON'||entry.focus.outline==='none'||parseFloat(entry.focus.outlineWidth)===0)entry.errors.push('keyboard focus is not visibly outlined');
      const background=theme==='light'?'rgb(245, 245, 250)':'rgb(24, 24, 36)';if(entry.focus.background!==background)entry.errors.push('theme background does not match selected preference');
      await info.attach(`focus-${locale}-${theme}-${width}`,{body:await page.screenshot(),contentType:'image/png'});
      await page.reload();await expect(page.getByRole('heading',{level:1})).toHaveText(title);
      await page.getByRole('button',{name:locale==='en'?'Reload':'重新读取',exact:true}).click();await page.getByRole('heading',{name:'P3 initial',exact:true}).waitFor();
      entry.refreshedPreferences=await page.evaluate(()=>({theme:localStorage.getItem('theme'),locale:localStorage.getItem('lang')}));
      expect(entry.refreshedPreferences).toEqual({theme,locale});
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
    const box=page.getByRole('textbox',{name:'JSON schema'}),status=page.locator('#editor-root [role="status"]');const observation={draft:await box.count()?await box.inputValue():null,status:await status.count()?await status.textContent():null,visibleTitle:await page.getByRole('heading',{level:2}).allTextContents()};await info.attach('request-inventory',{body:JSON.stringify({scope:'TEST TRANSPORT ONLY; no production identity, authorization or persistence proof',requests,errors,observation,state:stored}),contentType:'application/json'});
  }
});

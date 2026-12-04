import React,{useEffect,useState,useRef,useMemo} from 'react';
import ReactDOM from 'react-dom';
import {observeNativeCode,setNativeEditorTheme,retainNativeCode,releaseRetainedCode} from './monaco.mjs';
import {Editor} from 'amis-editor';
import {ShortcutKey} from 'amis-editor-core';
import {Editor as NativeSourceEditor} from 'amis-ui';
import {setDefaultLocale} from 'amis-core';
import lightSkin from 'amis/lib/themes/cxd.css?inline';
import darkSkin from 'amis/lib/themes/dark.css?inline';
import 'amis-ui/lib/themes/cxd';
import 'amis-ui/lib/themes/dark';
import 'amis-editor-core/lib/style.css';
import 'amis/lib/helper.css';
import 'amis/sdk/iconfont.css';
import './style.css';
import contract from '../../ui/.host-sdk/contract.json';
import {createPreferenceAdapter,requirePublishedPreferences} from '../../ui/src/preferences.mjs';
import {messages} from './messages.mjs';
import {visualSchema as offlineSchema,previewDocument,mergeVisual,prepareVisual} from './offline.mjs';
import {requestGeneration} from './request-generation.mjs';
import {visualDraft,saveEnabled,hasDraftChanges} from './draft-state.mjs';
import {fileTree} from './file-tree.mjs';
import {relatedResources} from './related-resources.mjs';
import {PageCodePlugin,excludeGenericCode,NativeCodeValidation} from './page-code.jsx';
import {nativeShortcuts} from './shortcuts.mjs';
import {i18n} from './i18n-adapter.mjs';
const boot=JSON.parse(document.getElementById('editor-bootstrap').textContent);
const csrf=document.querySelector('meta[name="csrf-token"]').content;
const descriptor=requirePublishedPreferences(contract);
const emptyPage={type:'page',body:[]};
function ToolButton({label,caption,icon,emphasize=false,...props}){
 return <button {...props} aria-label={label} title={label}><svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d={icon}/></svg>{emphasize&&(caption??label)}</button>;
}
async function api(kind,ns,path,options={}){
 const url=new URL(boot.apiBase+kind,location.origin);url.searchParams.set('namespace',ns);url.searchParams.set('path',path);
 const response=await fetch(url,{credentials:'same-origin',redirect:'error',...options});
 const reader=response.body?.getReader();let timer;
 try{
  const body=await Promise.race([(async()=>{let total=0,parts=[];if(reader)while(true){const part=await reader.read();if(part.done)break;total+=part.value.length;if(total>2097152)throw Error('Editor response exceeds limit');parts.push(part.value);}const bytes=new Uint8Array(total);let offset=0;for(const part of parts){bytes.set(part,offset);offset+=part.length;}return new TextDecoder('utf-8',{fatal:true}).decode(bytes);})(),new Promise((_resolve,reject)=>{timer=setTimeout(()=>{void reader?.cancel();reject(Error('Editor response timed out'));},10000);})]);
  if(!response.ok)throw Error(`HTTP ${response.status}: ${response.status===412?'File changed; reload before saving':''}`);
  return JSON.parse(body);
 }finally{clearTimeout(timer);reader?.releaseLock();}
}
function App(){
 const [preference,setPreference]=useState(null),[previewSource,setPreviewSource]=useState('');
 const text=messages(preference?.locale||'en');
 useEffect(()=>{document.title=text.title;},[text.title]);
 const zh=preference?.locale==='zh_CN';
 const preferences=useRef(null);
 useEffect(()=>{const adapter=createPreferenceAdapter(descriptor,{storage:localStorage,events:window,media:matchMedia(descriptor.theme.mediaQuery),onChange:setPreference,onError:error=>setMessage(error.message)});preferences.current=adapter;return()=>{preferences.current=null;adapter.dispose();};},[]);
 const ns=boot.namespace;
 const [tree,setTree]=useState([]),[path,setPath]=useState(''),[file,setFile]=useState(null),[draft,setDraft]=useState(''),[preview,setPreview]=useState(false),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
 const [source,setSource]=useState(null),[filesHeight,setFilesHeight]=useState(75);
 const sidebar=useRef(null);
 const relatedResult=useMemo(()=>{try{return {entries:relatedResources(ns,source?.text||''),error:false};}catch{return {entries:[],error:true};}},[ns,source]);
 const related=relatedResult.entries;
 useEffect(()=>{if(file?.namespace===ns&&!file.readonly)setSource({path:file.path,text:file.text});},[file,ns]);
 function resizeFiles(event){const bounds=sidebar.current.getBoundingClientRect();setFilesHeight(Math.max(20,Math.min(80,100*(event.clientY-bounds.top)/bounds.height)));}
 const dirty=hasDraftChanges(file,draft);
 const opening=useRef(requestGeneration()),listing=useRef(requestGeneration());
 const editorRef=useRef(null);
 const [mobile,setMobile]=useState(false),[filesOpen,setFilesOpen]=useState(false),[fileFilter,setFileFilter]=useState('');
 const firstPageOpened=useRef(false);
 const [rootOpen,setRootOpen]=useState(true);
 const busyRef=useRef(false);busyRef.current=busy;
 const previewRef=useRef(preview);previewRef.current=preview;
 const nativeCode=useRef(false);
 const nativeDraft=useRef(null);
 const [codePending,setCodePending]=useState(false);
 useEffect(()=>observeNativeCode(raw=>{nativeCode.current=true;nativeDraft.current=raw;setDraft(raw);}),[]);
 const codeParsed=parsed=>{
  if(nativeDraft.current===null)return;
  try{JSON.parse(nativeDraft.current);setCodePending(false);}catch{}
 };
 let validPage=false;try{validPage=JSON.parse(draft)?.type==='page';}catch{}
 const documentPending=codePending&&validPage;
 function returnToCode(){
  const input=document.querySelector('.ae-CodePanel textarea');
  input?.focus();
  requestAnimationFrame(()=>{
   if(![...document.querySelectorAll('[role="dialog"]')].some(node=>node.getClientRects().length))input?.focus();
  });
 }
 function allowDocumentAction(discard=true){
  if(busy)return false;
  if([...document.querySelectorAll('[role="dialog"]')].some(node=>node.getClientRects().length))return false;
  if(file?.readonly)return true;
  try{if(JSON.parse(draft)?.type!=='page')throw Error(text.root);}catch(error){setMessage(error.message);returnToCode();return false;}
  if(codePending){returnToCode();return false;}
  return !discard||!dirty||confirm(text.changed);
 }
 function beginVisualAction(event){
  if(!event.target.closest('.ae-Main,.editor-right-panel'))return;
  try{if(JSON.parse(draft)?.type==='page')nativeCode.current=false;}catch{}
 }
 function beginCodeInput(event){
  releaseRetainedCode();
  if(event.target.closest('.ae-CodePanel')&&file?.canWrite)setCodePending(true);
 }
 function switchEditorLocale(){
  if(file&&!allowDocumentAction(false))return;
  if(file){
   let next=draft,translatedValue=emptyPage;
   try{translatedValue=prepareVisual(JSON.parse(draft));next=JSON.stringify(translatedValue,null,2);}catch{if(!file.readonly)return;}
   nativeCode.current=false;nativeDraft.current=null;setCodePending(false);
   visualCache.current={draft:next,value:translatedValue};setDraft(next);
  }
  setDefaultLocale(zh?'en-US':'zh-CN');
  preferences.current?.setLocale(zh?'en':'zh_CN');
 }
 function switchEditorTheme(){
  if(!preview)return;
  if(file&&!allowDocumentAction(false))return;
  const selected=preference?.theme==='dark-2'?'dark':preference?.theme;
  const cycle=['light','dark','syncWithSystem'];
  preferences.current?.setTheme(cycle[(cycle.indexOf(selected)+1)%cycle.length]);
 }
 useEffect(()=>{if(dirty)setMessage('');},[draft,dirty]);
 useEffect(()=>()=>{opening.current.invalidate();listing.current.invalidate();},[]);
 const [expanded,setExpanded]=useState(new Set());
 async function loadTree(target='/',entry){
  if(busy)return;const request=listing.current.next();
  if(entry&&expanded.has(entry.path)){setExpanded(previous=>new Set([...previous].filter(path=>path!==entry.path)));setTree(previous=>previous.filter(item=>item.path===entry.path||!item.path.startsWith(target+'/')));return;}
  try{const children=await api('tree',ns,target,{signal:request.signal});if(!request.current())return;
   if(entry){setTree(previous=>[...previous,...children.filter(child=>!previous.some(item=>item.path===child.path))]);setExpanded(previous=>new Set([...previous,entry.path]));}
   else{setTree(children);setExpanded(new Set());}
  }catch(error){if(request.current())setMessage(error.message);}
 }
 async function expand(entry){return loadTree(entry.path.replace(/\/$/,''),entry);}
 useEffect(()=>{const report=event=>{if(event.source===document.querySelector("iframe")?.contentWindow&&event.data?.type==="amis-preview-error")setMessage(event.data.message);};window.addEventListener("message",report);return()=>window.removeEventListener("message",report);},[]);
 useEffect(()=>{const request=listing.current.next();setTree([]);setExpanded(new Set());api('tree',ns,'/',{signal:request.signal}).then(value=>{if(request.current())setTree(value);}).catch(error=>{if(request.current())setMessage(error.message);});return()=>listing.current.invalidate();},[ns]);
 useEffect(()=>{const guard=event=>{if(dirty){event.preventDefault();event.returnValue='';}};window.addEventListener('beforeunload',guard);return()=>window.removeEventListener('beforeunload',guard);},[dirty]);
 async function open(target,relatedNamespace){if(file&&!allowDocumentAction()||busy)return;const request=opening.current.next();setBusy(true);try{if(relatedNamespace&&(!source||!related.some(entry=>entry.namespace===relatedNamespace&&entry.paths.includes(target))))throw Error('Invalid related resource');const kind=relatedNamespace?'related-file?sourcePath='+encodeURIComponent(source.path):'file';const value=await api(kind,relatedNamespace||ns,target,{signal:request.signal});if(!request.current())return;if(value.namespace!==(relatedNamespace||ns)||value.path!==target||relatedNamespace&&(value.readonly!==true||value.canWrite!==false))throw Error('Editor response target mismatch');let normalized=value.text;try{normalized=JSON.stringify(prepareVisual(JSON.parse(value.text)),null,2);}catch{setMessage(text.invalid);}releaseRetainedCode();nativeCode.current=false;nativeDraft.current=null;setCodePending(false);visualCache.current=null;setFile({...value,baseline:normalized});setDraft(normalized);setPath(target);setMessage('');}catch(error){if(request.current())setMessage(error.message);}finally{if(request.current())setBusy(false);}}
 useEffect(()=>{if(preference&&!firstPageOpened.current&&boot.pages.length){firstPageOpened.current=true;void open(boot.pages[0].path);}},[preference]);
 async function save(){let submitted=draft;if(busy||!file?.canWrite||[...document.querySelectorAll('[role="dialog"]')].some(node=>node.getClientRects().length))return;const request=opening.current.next();setBusy(true);try{const value=JSON.parse(draft);if(value?.type!=='page')throw Error(text.root);const nativeValue=editorRef.current?.store?.valueWithoutHiddenProps;if(nativeCode.current&&!codePending&&nativeValue?.type==='page'){const serialized=JSON.stringify(nativeValue,null,2);if(!hasDraftChanges({text:draft},serialized)){submitted=serialized;setDraft(submitted);visualCache.current={draft:submitted,value:nativeValue};}}const saved=await api('file',ns,path,{signal:request.signal,method:'PUT',headers:{'Content-Type':'application/json','X-CSRF-TOKEN':csrf,'If-Match':file.etag},body:submitted});if(!request.current())return;if(saved.namespace!==ns||saved.path!==path)throw Error('Editor save target mismatch');releaseRetainedCode();nativeCode.current=false;nativeDraft.current=null;setCodePending(false);visualCache.current=null;setFile(saved);setDraft(JSON.stringify(prepareVisual(JSON.parse(saved.text)),null,2));setMessage(text.saved);}catch(error){if(request.current()){retainNativeCode(submitted);setDraft(submitted);setMessage(error.message);}}finally{if(request.current())setBusy(false);}}
 let value;try{value=JSON.parse(draft);}catch{}
 const currentValue=useRef(value);currentValue.current=value;
 const visualCache=useRef(null);
 const projected=useMemo(()=>{if(nativeCode.current)return visualCache.current?.value??JSON.parse(file?.baseline??'{}');const next=visualCache.current?.draft===draft?visualCache.current.value:value??null;if(next)visualCache.current={draft,value:next};return next;},[draft,file]);
 const dark=preview&&preference?.resolvedTheme!=='light';
 useEffect(()=>setNativeEditorTheme(false),[]);
 function renderFiles(entries,level=2){return entries.map(entry=><div key={entry.path} role="none">
  <button disabled={busy||documentPending} role="treeitem" aria-label={(entry.directory?'▸ ':'')+entry.path} aria-level={level} aria-selected={!entry.directory?file?.namespace===ns&&path===entry.path:undefined} aria-expanded={entry.directory?(Boolean(fileFilter)||expanded.has(entry.path)):undefined} style={{paddingLeft:12+(level-1)*16}} title={entry.path} onClick={()=>entry.directory?expand(entry):open(entry.path)}>
   <span aria-hidden="true" className="file-chevron">{entry.directory?(expanded.has(entry.path)||fileFilter?'⌄':'›'):''}</span>
   <svg viewBox="0 0 24 24" aria-hidden="true" data-file-type={entry.directory?'folder':'json'}><path fill="currentColor" d={entry.directory?'M10 4H2v16h20V6H12l-2-2Z':'M5 3H9V5H7V10L5 12L7 14V19H9V21H5V15L2 12L5 9V3M19 3V9L22 12L19 15V21H15V19H17V14L19 12L17 10V5H15V3H19Z'}/></svg>
   <span className="file-name">{entry.path.split('/').filter(Boolean).at(-1)}</span>
  </button>
  {entry.directory&&(fileFilter||expanded.has(entry.path))&&<div role="group">{renderFiles(entry.children,level+1)}</div>}
 </div>);}
 function renderRelated(entries,namespace,level=2){return entries.map(entry=><div key={entry.path} role="none">
  <div role={entry.directory?'treeitem':'none'} aria-label={entry.directory?namespace+entry.path:undefined} aria-level={entry.directory?level:undefined} aria-expanded={entry.directory?true:undefined} style={entry.directory?{display:'block',padding:0}:undefined}>
   {entry.directory?<div className="file-root" style={{display:'flex',alignItems:'center',gap:6,paddingLeft:12+(level-1)*16,minHeight:30}}>
    <span aria-hidden="true" className="file-chevron">⌄</span>
    <svg viewBox="0 0 24 24" aria-hidden="true" data-file-type="folder"><path fill="currentColor" d="M10 4H2v16h20V6H12l-2-2Z"/></svg>
    <span className="file-name">{entry.path.split('/').at(-1)}</span>
   </div>:<button role="treeitem" aria-label={namespace+entry.path} aria-level={level} aria-selected={Boolean(file?.readonly&&file.namespace===namespace&&path===entry.path)} disabled={busy||documentPending} style={{paddingLeft:12+(level-1)*16}} title={entry.path} onClick={()=>open(entry.path,namespace)}>
    <span aria-hidden="true" className="file-chevron"/>
    <svg viewBox="0 0 24 24" aria-hidden="true" data-file-type="json"><path fill="currentColor" d="M5 3H9V5H7V10L5 12L7 14V19H9V21H5V15L2 12L5 9V3M19 3V9L22 12L19 15V21H15V19H17V14L19 12L17 10V5H15V3H19Z"/></svg>
    <span className="file-name">{entry.path.split('/').at(-1)}</span>
   </button>}
   {entry.directory&&<div role="group">{renderRelated(entry.children,namespace,level+1)}</div>}
  </div>
 </div>);}
 useEffect(()=>{if(!preview)return;setPreviewSource('');let alive=true;const base=`/${boot.namespace}/${boot.flowId}/editor-assets/`;Promise.all([fetch(base+'preview.js',{redirect:'error'}).then(response=>{if(!response.ok)throw Error('Preview unavailable');return response.text();}),fetch(base+(dark?'preview-dark.css':'preview.css'),{redirect:'error'}).then(response=>{if(!response.ok)throw Error('Preview styles unavailable');return response.text();})]).then(([script,css])=>{if(alive)setPreviewSource(previewDocument(new URL(base+'preview.js',location.origin).href,css,JSON.parse(draft),crypto.randomUUID().replaceAll('-',''),location.origin,base+'preview.js',script,{theme:dark?'dark':'light',locale:preference?.locale,mobile}));}).catch(error=>{if(alive)setMessage(error.message);});return()=>{alive=false;};},[preview,dark,preference?.locale,mobile]);
 return <div className={'shell '+(dark?'dark':'')}>
  <style>{dark?darkSkin:lightSkin}</style>
  <div className="workspace">
   <aside hidden={!filesOpen} ref={sidebar}>
    <section className="files-section" style={{flexBasis:filesHeight+'%'}}>
    <div className="file-tools"><input type="search" aria-label={zh?'筛选文件':'Filter files'} placeholder={zh?'筛选文件':'Filter files'} value={fileFilter} onChange={event=>setFileFilter(event.target.value)}/></div>
    <div role="tree" aria-label={text.files}>
     <button role="treeitem" aria-level={1} aria-expanded={rootOpen} aria-label={ns} className="file-root" onClick={()=>setRootOpen(!rootOpen)}><span aria-hidden="true" className="file-chevron">{rootOpen?'⌄':'›'}</span>{ns}</button>
     {rootOpen&&<div role="group">{renderFiles(fileTree(tree,fileFilter))}</div>}
    </div>
    </section>
    <div role="separator" tabIndex={0} aria-label={zh?'调整文件与关联资源高度':'Resize files and related resources'} aria-orientation="horizontal" aria-valuemin={20} aria-valuemax={80} aria-valuenow={filesHeight} onPointerDown={event=>{event.currentTarget.setPointerCapture(event.pointerId);resizeFiles(event);}} onPointerMove={event=>{if(event.currentTarget.hasPointerCapture(event.pointerId))resizeFiles(event);}} onPointerUp={event=>event.currentTarget.releasePointerCapture(event.pointerId)} onKeyDown={event=>{const amount={ArrowUp:-5,ArrowDown:5,Home:20-filesHeight,End:80-filesHeight}[event.key];if(amount!==undefined){event.preventDefault();setFilesHeight(previous=>Math.max(20,Math.min(80,previous+amount)));}}}/>
    <section className="related-section">
     <h2>{zh?'关联资源':'Related resources'}</h2>
     {relatedResult.error?<p role="alert">{zh?'关联引用超过限制':'Related references exceed the limit'}</p>:related.length?<div role="tree" aria-label={zh?'关联资源':'Related resources'}>{related.map(entry=><div key={entry.namespace} role="treeitem" aria-label={entry.namespace} aria-level={1} aria-expanded="true" style={{display:'block',padding:0}}>{entry.namespace}<div role="group">{renderRelated(entry.tree,entry.namespace)}</div></div>)}</div>:null}
    </section>
   </aside>
   <main aria-label={text.title}>
    <div className="toolbar">
     <div className="toolbar-context">
     <button className="files-toggle" aria-expanded={filesOpen} onClick={()=>setFilesOpen(!filesOpen)}><svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M10 4H2v16h20V6H12l-2-2m10 14H4V6h5.17l2 2H20v10Z"/></svg>{text.files}</button>
     <strong title={(file?.namespace||ns)+path}>{file?.namespace||ns}{path}{dirty?' *':''}</strong>
     {file?.readonly&&<span>{text.readonly}</span>}
     <ToolButton label={text.reload} icon="M17.65 6.35A7.95 7.95 0 0 0 12 4a8 8 0 1 0 8 8h-2a6 6 0 1 1-6-6c1.66 0 3.14.69 4.22 1.78L13 11h8V3l-3.35 3.35Z" disabled={busy||documentPending} onClick={()=>open(path||boot.pages[0]?.path,file?.readonly?file.namespace:undefined)}/>
     </div>
     <div className="device-toggle" role="group" aria-label={zh?'画布设备':'Canvas device'}>
      <ToolButton label={zh?'桌面':'Desktop'} icon="M2 3h20v14h-8v2h4v2H6v-2h4v-2H2V3m2 2v10h16V5H4Z" disabled={busy||!file} aria-pressed={!mobile} onClick={()=>setMobile(false)}/>
      <ToolButton label={zh?'手机':'Mobile'} icon="M7 1h10a2 2 0 0 1 2 2v18a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V3a2 2 0 0 1 2-2m0 4v14h10V5H7Z" disabled={busy||!file} aria-pressed={mobile} onClick={()=>setMobile(true)}/>
     </div>
     <div className="toolbar-actions">
     <ShortcutKey ShortcutKeyList={nativeShortcuts(i18n,/Mac/.test(navigator.platform)?'⌘':'Ctrl')} ref={shortcut=>{if(shortcut){const node=document.querySelector('.shortcut-icon-btn');if(node){node.setAttribute('role','button');node.setAttribute('tabindex','0');node.setAttribute('aria-label',zh?'点击查看当前可用快捷键':'Show available keyboard shortcuts');node.title=zh?'点击查看当前可用快捷键':'Show available keyboard shortcuts';node.onkeydown=event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();shortcut.showShortcutKeyModal();}};}}}}/>
     <ToolButton className="language-toggle" label={zh?'当前中文，切换为 English':'Current English; switch to 中文'}
      icon={zh?'M12 3V1h-2v2H2v2h13.5a15 15 0 0 1-4.5 6.5A15 15 0 0 1 7 7H5a17 17 0 0 0 4.5 5.8L3 18l1.5 1.5 6.5-5.4 3.5 2.9 1.3-1.5-3.2-2.7A17 17 0 0 0 17.7 5H22V3H12Z':'M14 3h-4L3 21h4l1.5-4.5h7L17 21h4L14 3m-4.5 10 2.5-7 2.5 7h-5Z'}
      onClick={switchEditorLocale}/>
     <ToolButton className="theme-toggle" disabled={!preview} label={!preview?(zh?'编辑器固定浅色，预览时可切换主题':'Editor uses light theme; switch themes in preview'):zh?({light:'当前浅色主题，切换为深色',dark:'当前深色主题，切换为与系统同步','dark-2':'当前深色主题，切换为与系统同步',syncWithSystem:'当前与系统同步，切换为浅色'})[preference?.theme]:({light:'Current light theme; switch to dark',dark:'Current dark theme; switch to system','dark-2':'Current dark theme; switch to system',syncWithSystem:'Current system theme; switch to light'})[preference?.theme]||'Theme'}
      icon={preview&&preference?.theme==='syncWithSystem'?'M2 3h20v14h-8v2h4v2H6v-2h4v-2H2V3m2 2v10h16V5H4Z':dark?'M12 3a9 9 0 1 0 9 9 7 7 0 0 1-9-9Z':'M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10m-1-6h2v4h-2V1m0 18h2v4h-2v-4M1 11h4v2H1v-2m18 0h4v2h-4v-2M3.5 2.1l2.8 2.8-1.4 1.4-2.8-2.8 1.4-1.4m14.2 15.6 2.8 2.8 1.4-1.4-2.8-2.8-1.4 1.4M2.1 20.5l2.8-2.8 1.4 1.4-2.8 2.8-1.4-1.4M17.7 4.9l2.8-2.8 1.4 1.4-2.8 2.8-1.4-1.4'}
      onClick={switchEditorTheme}/>
     <ToolButton label={text.save} icon="M17 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V7l-4-4m-5 16a3 3 0 1 1 0-6 3 3 0 0 1 0 6m3-10H5V5h10v4Z" disabled={!saveEnabled(file,draft,busy)} onClick={save}/>
     <ToolButton className="preview-toggle" label={preview?(zh?'编辑':'Edit'):text.preview} caption={preview?(zh?'编辑':'Edit'):(zh?'预览':'Preview')} emphasize
      icon={preview?'M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25M20.71 7.04a1 1 0 0 0 0-1.41l-2.34-2.34a1 1 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83Z':'M12 5C7 5 2.73 8.11 1 12c1.73 3.89 6 7 11 7s9.27-3.11 11-7c-1.73-3.89-6-7-11-7m0 12a5 5 0 1 1 0-10 5 5 0 0 1 0 10m0-8a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z'}
      disabled={!file||busy||documentPending} aria-pressed={preview} onClick={()=>{if(preview||allowDocumentAction(false))setPreview(!preview);}}/>
     </div>
    </div>
    <p role="status" hidden={!message}>{message}</p>
    {file&&<>
     {preview&&previewSource&&(mobile?<div className="preview-device ae-Preview AMISCSSWrapper is-mobile-body"><div className="ae-Preview-body is-mobile"><div className="ae-Preview-inner"><iframe title={text.preview} sandbox="allow-scripts" srcDoc={previewSource}/></div></div></div>:<iframe title={text.preview} sandbox="allow-scripts" srcDoc={previewSource}/>)}
     <div hidden={preview} inert={busy?'':undefined} className={busy?'saving-editor':''} onPointerDownCapture={beginVisualAction} onFocusCapture={beginVisualAction} onBeforeInputCapture={beginCodeInput} onPasteCapture={beginCodeInput}>
      <NativeCodeValidation.Provider value={codeParsed}>
      <Editor key={file.namespace+'\\u0000'+path+'\\u0000'+preference?.locale} ref={editorRef} isMobile={mobile} appLocale={zh?'zh-CN':'en-US'} readonly={!file.canWrite}
       plugins={[PageCodePlugin]} disablePluginList={excludeGenericCode}
       onSave={()=>void save()} onPreview={()=>{if(allowDocumentAction(false))setPreview(true);}} value={projected||emptyPage} schemaFilter={offlineSchema}
       onChange={schema=>{if(!file.canWrite||busyRef.current||previewRef.current||nativeCode.current)return;try{const next=visualDraft(currentValue.current,schema);visualCache.current={draft:next,value:schema};setDraft(next);}catch(error){setMessage(error.message);}}}
       preview={false} theme="cxd" amisEnv={{theme:'cxd',fetcher:()=>Promise.reject(Error(text.offline)),jumpTo:()=>{throw Error(text.offline);},notify:(_type,msg)=>setMessage(msg),alert:msg=>setMessage(msg),confirm:()=>Promise.resolve(false)}}>
       {!file.canWrite&&<div className="editor-left-panel readonly-panel"><div className="ae-CodePanel readonly-code">
        <div className="panel-header">{zh?'源码':'Source code'}</div>
        <NativeSourceEditor disabled className="amis-code-editor" value={file.text} language="json" options={{readOnly:true,automaticLayout:true,minimap:{enabled:false}}} editorTheme="vs"/>
       </div></div>}
      </Editor>
      </NativeCodeValidation.Provider>
     </div>
    </>}
   </main>
  </div>
 </div>;
}
ReactDOM.render(<App/>,document.getElementById('editor-root'));

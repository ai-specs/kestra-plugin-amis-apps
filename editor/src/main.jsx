import React,{useEffect,useState,useRef,useMemo} from 'react';
import ReactDOM from 'react-dom';
import './monaco.mjs';
import {Editor} from 'amis-editor';
import {ShortcutKey} from 'amis-editor-core';
import {Modal} from 'amis-ui';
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
import {visualDraft,saveEnabled} from './draft-state.mjs';
import {fileTree} from './file-tree.mjs';
const boot=JSON.parse(document.getElementById('editor-bootstrap').textContent);
const csrf=document.querySelector('meta[name="csrf-token"]').content;
const descriptor=requirePublishedPreferences(contract);
function ToolButton({label,icon,emphasize=false,...props}){
 return <button {...props} aria-label={label} title={label}><svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d={icon}/></svg>{emphasize&&label}</button>;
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
 const zh=preference?.locale==='zh_CN';
 useEffect(()=>{const adapter=createPreferenceAdapter(descriptor,{storage:localStorage,events:window,media:matchMedia(descriptor.theme.mediaQuery),onChange:setPreference,onError:error=>setMessage(error.message)});return()=>adapter.dispose();},[]);
 const [ns,setNs]=useState(boot.namespace),[tree,setTree]=useState([]),[path,setPath]=useState(''),[file,setFile]=useState(null),[draft,setDraft]=useState(''),[mode,setMode]=useState('visual'),[preview,setPreview]=useState(false),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
 const dirty=file&&draft!==(file.baseline??file.text);
 const opening=useRef(requestGeneration()),listing=useRef(requestGeneration());
 const editorRef=useRef(null);
 const [mobile,setMobile]=useState(false),[filesOpen,setFilesOpen]=useState(false),[fileFilter,setFileFilter]=useState('');
 const firstPageOpened=useRef(false);
 const [rootOpen,setRootOpen]=useState(true);
 const [creation,setCreation]=useState(null),[creationPath,setCreationPath]=useState('');
 async function createEntry(){
  if(busy||!creation||ns!==boot.namespace)return;
  const target=creationPath.trim();
  if(!/^\/[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*$/.test(target)||target.split('/').some(part=>part==='.'||part==='..')||creation==='file'&&!target.endsWith('.json')){setMessage(zh?'请输入有效的绝对路径，页面文件必须以 .json 结尾':'Use an absolute path; page files must end with .json');return;}
  setBusy(true);
  try{
   await api(creation==='file'?'file':'directory',ns,target,{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-TOKEN':csrf},body:creation==='file'?JSON.stringify({type:'page',title:target.split('/').at(-1),body:[]}):'{}'});
   setCreation(null);setTree(await api('tree',ns,'/'));setExpanded(new Set());setMessage(zh?'已创建':'Created');
  }catch(error){setMessage(error.message);}finally{setBusy(false);}
 }
 const busyRef=useRef(false);busyRef.current=busy;
 const modeRef=useRef({mode,preview});modeRef.current={mode,preview};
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
 async function open(target){if(busy||dirty&&!confirm(text.changed))return;const request=opening.current.next();setBusy(true);try{const value=await api('file',ns,target,{signal:request.signal});if(!request.current())return;if(value.namespace!==ns||value.path!==target)throw Error('Editor response target mismatch');let normalized=value.text;try{normalized=JSON.stringify(prepareVisual(JSON.parse(value.text)),null,2);}catch{setMode('json');}setFile({...value,baseline:normalized});setDraft(normalized);setPath(target);setMessage('');}catch(error){if(request.current())setMessage(error.message);}finally{if(request.current())setBusy(false);}}
 useEffect(()=>{if(preference&&!firstPageOpened.current&&boot.pages.length){firstPageOpened.current=true;void open(boot.pages[0].path);}},[preference]);
 async function save(){if(busy||!file?.canWrite)return;const request=opening.current.next();setBusy(true);try{const value=JSON.parse(draft);if(value?.type!=='page')throw Error(text.root);const saved=await api('file',ns,path,{signal:request.signal,method:'PUT',headers:{'Content-Type':'application/json','X-CSRF-TOKEN':csrf,'If-Match':file.etag},body:draft});if(!request.current())return;if(saved.namespace!==ns||saved.path!==path)throw Error('Editor save target mismatch');setFile(saved);setDraft(saved.text);setMessage(text.saved);}catch(error){if(request.current())setMessage(error.message);}finally{if(request.current())setBusy(false);}}
 let value;try{value=JSON.parse(draft);}catch{}
 const currentValue=useRef(value);currentValue.current=value;
 const visualCache=useRef(null);
 const projected=useMemo(()=>visualCache.current?.draft===draft?visualCache.current.value:value??null,[draft]);
 const dark=preference?.resolvedTheme!=='light';
 function renderFiles(entries,level=2){return entries.map(entry=><div key={entry.path} role="none">
  <button disabled={busy} role="treeitem" aria-label={(entry.directory?'▸ ':'')+entry.path} aria-level={level} aria-selected={!entry.directory?path===entry.path:undefined} aria-expanded={entry.directory?(Boolean(fileFilter)||expanded.has(entry.path)):undefined} style={{paddingLeft:12+(level-1)*16}} title={entry.path} onClick={()=>entry.directory?expand(entry):open(entry.path)}>
   <span aria-hidden="true" className="file-chevron">{entry.directory?(expanded.has(entry.path)||fileFilter?'⌄':'›'):''}</span>
   <svg viewBox="0 0 24 24" aria-hidden="true" data-file-type={entry.directory?'folder':'json'}><path fill="currentColor" d={entry.directory?'M10 4H2v16h20V6H12l-2-2Z':'M5 3H9V5H7V10L5 12L7 14V19H9V21H5V15L2 12L5 9V3M19 3V9L22 12L19 15V21H15V19H17V14L19 12L17 10V5H15V3H19Z'}/></svg>
   <span className="file-name">{entry.path.split('/').filter(Boolean).at(-1)}</span>
  </button>
  {entry.directory&&(fileFilter||expanded.has(entry.path))&&<div role="group">{renderFiles(entry.children,level+1)}</div>}
 </div>);}
 useEffect(()=>{if(!preview)return;setPreviewSource('');let alive=true;const base=`/${boot.namespace}/${boot.flowId}/editor-assets/`;Promise.all([fetch(base+'preview.js',{redirect:'error'}).then(response=>{if(!response.ok)throw Error('Preview unavailable');return response.text();}),fetch(base+(dark?'preview-dark.css':'preview.css'),{redirect:'error'}).then(response=>{if(!response.ok)throw Error('Preview styles unavailable');return response.text();})]).then(([script,css])=>{if(alive)setPreviewSource(previewDocument(new URL(base+'preview.js',location.origin).href,css,JSON.parse(draft),crypto.randomUUID().replaceAll('-',''),location.origin,base+'preview.js',script,{theme:dark?'dark':'light',locale:preference?.locale}));}).catch(error=>{if(alive)setMessage(error.message);});return()=>{alive=false;};},[preview,dark,preference?.locale]);
 return <div className={'shell '+(dark?'dark':'')}>
  <style>{dark?darkSkin:lightSkin}</style>
  <div className="workspace">
   <aside hidden={!filesOpen}>
    <div className="file-tools"><input type="search" aria-label={zh?'筛选文件':'Filter files'} placeholder={zh?'筛选文件':'Filter files'} value={fileFilter} onChange={event=>setFileFilter(event.target.value)}/>{['file','directory'].map(kind=><button key={kind} disabled={busy||ns!==boot.namespace} aria-label={kind==='file'?(zh?'新建文件':'New file'):(zh?'新建文件夹':'New folder')} title={kind==='file'?(zh?'新建文件':'New file'):(zh?'新建文件夹':'New folder')} onClick={()=>{setCreation(kind);setCreationPath('/');}}><svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d={kind==='file'?'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6m-1 1.5L18.5 9H13V3.5M11 12h2v3h3v2h-3v3h-2v-3H8v-2h3v-3Z':'M10 4H2v16h20V6H12l-2-2m1 5h2v3h3v2h-3v3h-2v-3H8v-2h3V9Z'}/></svg></button>)}</div>
    <div role="tree" aria-label={text.files}>
     <button role="treeitem" aria-level={1} aria-expanded={rootOpen} aria-label={ns} className="file-root" onClick={()=>setRootOpen(!rootOpen)}><span aria-hidden="true" className="file-chevron">{rootOpen?'⌄':'›'}</span>{ns}</button>
     {rootOpen&&<div role="group">{renderFiles(fileTree(tree,fileFilter))}</div>}
    </div>
   </aside>
   <main>
    <div className="toolbar">
     <h1>{text.title}</h1>
     <button className="files-toggle" aria-expanded={filesOpen} onClick={()=>setFilesOpen(!filesOpen)}><svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M10 4H2v16h20V6H12l-2-2m10 14H4V6h5.17l2 2H20v10Z"/></svg>{text.files}</button>
     <select disabled={busy} aria-label={text.namespace} value={ns} onChange={event=>{if(dirty&&!confirm(text.changed))return;opening.current.invalidate();listing.current.invalidate();setNs(event.target.value);setFile(null);setDraft('');setPath('');setFilesOpen(true);}}>{boot.namespaces.map(item=><option key={item}>{item}</option>)}</select>
     <strong title={ns+path}>{ns}{path}{dirty?' *':''}</strong>
     {ns!==boot.namespace&&<span>{text.readonly}</span>}
     <ToolButton label={text.reload} icon="M17.65 6.35A7.95 7.95 0 0 0 12 4a8 8 0 1 0 8 8h-2a6 6 0 1 1-6-6c1.66 0 3.14.69 4.22 1.78L13 11h8V3l-3.35 3.35Z" disabled={busy} onClick={()=>open(path||boot.pages[0]?.path)}/>
     <ToolButton label={text.save} emphasize icon="M17 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V7l-4-4m-5 16a3 3 0 1 1 0-6 3 3 0 0 1 0 6m3-10H5V5h10v4Z" disabled={!saveEnabled(file,draft,busy)} onClick={save}/>
     <ToolButton label={mobile?(zh?'桌面':'Desktop'):(zh?'手机':'Mobile')} icon={mobile?'M2 3h20v14h-8v2h4v2H6v-2h4v-2H2V3m2 2v10h16V5H4Z':'M7 1h10a2 2 0 0 1 2 2v18a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V3a2 2 0 0 1 2-2m0 4v14h10V5H7Z'} disabled={busy||!file} aria-pressed={mobile} onClick={()=>setMobile(!mobile)}/>
     <ToolButton label={zh?'撤销':'Undo'} icon="M7 7V3l-7 7 7 7v-4h7a6 6 0 0 1 6 6h2A12 12 0 0 0 10 7H7Z" disabled={busy||!file} onClick={()=>editorRef.current?.undo()}/>
     <ToolButton label={zh?'重做':'Redo'} icon="M17 7V3l7 7-7 7v-4h-7a6 6 0 0 0-6 6H2A12 12 0 0 1 14 7h3Z" disabled={busy||!file} onClick={()=>editorRef.current?.redo()}/>
     <ShortcutKey/>
     <button onClick={()=>setMode(mode==='json'?'visual':'json')}>{mode==='json'?text.visual:text.json}</button>
     <ToolButton label={preview?text.visual:text.preview} emphasize icon="M12 5C7 5 2.73 8.11 1 12c1.73 3.89 6 7 11 7s9.27-3.11 11-7c-1.73-3.89-6-7-11-7m0 12a5 5 0 1 1 0-10 5 5 0 0 1 0 10m0-8a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z" disabled={!file||busy} aria-pressed={preview} onClick={()=>setPreview(!preview)}/>
     {boot.pages.filter(page=>page.path===path).map(page=><a key={page.pageId} className="run-page" href={page.url} target="_blank" rel="noopener noreferrer">{text.run}</a>)}
    </div>
    <p role="status" hidden={!message}>{message}</p>
    {file&&<>
     {preview&&previewSource&&<iframe title={text.preview} sandbox="allow-scripts" srcDoc={previewSource}/>}
     <div hidden={preview||mode!=='json'}><textarea disabled={busy} aria-label="JSON schema" value={draft} onChange={event=>setDraft(event.target.value)} /></div>
     {value?.type==='page'?<div hidden={preview||mode==='json'} inert={busy?'':undefined} className={busy?'saving-editor':''}>
      <Editor key={ns+'\\u0000'+path} ref={editorRef} isMobile={mobile} appLocale={zh?'zh-CN':'en-US'} readonly={busy||!file.canWrite}
       onSave={()=>void save()} onPreview={()=>setPreview(true)} value={projected} schemaFilter={offlineSchema}
       onChange={schema=>{if(busyRef.current||modeRef.current.preview||modeRef.current.mode!=='visual')return;try{const next=visualDraft(currentValue.current,schema);visualCache.current={draft:next,value:schema};setDraft(next);}catch(error){setMessage(error.message);setMode('json');}}}
       preview={false} theme={dark?'dark':'cxd'} amisEnv={{fetcher:()=>Promise.reject(Error(text.offline)),jumpTo:()=>{throw Error(text.offline);},notify:(_type,msg)=>setMessage(msg),alert:msg=>setMessage(msg),confirm:()=>Promise.resolve(false)}}/>
     </div>:<p role="alert">{text.invalid}</p>}
    </>}
   </main>
  </div>
  <Modal show={Boolean(creation)} onHide={()=>{if(!busy)setCreation(null);}} closeOnEsc={!busy} theme={dark?'dark':'cxd'}>
   <Modal.Header>{creation==='file'?(zh?'新建文件':'New file'):(zh?'新建文件夹':'New folder')}</Modal.Header>
   <Modal.Body><label>{zh?'路径':'Path'}<input aria-label={zh?'新建路径':'New path'} value={creationPath} disabled={busy} onChange={event=>setCreationPath(event.target.value)}/></label><p>{creation==='file'?(zh?'创建 JSON 页面，不修改 Flow 声明':'Create a JSON page without changing the Flow declaration'):''}</p></Modal.Body>
   <Modal.Footer><button disabled={busy} onClick={()=>setCreation(null)}>{zh?'取消':'Cancel'}</button><button disabled={busy} onClick={()=>void createEntry()}>{zh?'创建':'Create'}</button></Modal.Footer>
  </Modal>
 </div>;
}
ReactDOM.render(<App/>,document.getElementById('editor-root'));

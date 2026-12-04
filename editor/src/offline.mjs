export function offlineSchema(value) {
  const forbidden=new Set(['api','initApi','schemaApi','source','src','href','url','html','script','onEvent','actions','redirect','link','video','audio','poster','downloadUrl','style','css','editorSetting','component']);
  const blockedTypes=new Set(['iframe','html','custom','web-component','script','video','audio','image','service']);
  function visit(node) {
    if(Array.isArray(node))return node.map(visit);
    if(!node||typeof node!=='object')return typeof node==='string'&&(/<\/?(?:script|iframe|img|video|audio|base|meta)|javascript:/i.test(node)
      || /\$\{(?![A-Za-z_][A-Za-z0-9_.]*\})/.test(node))?'[blocked]':node;
    if(blockedTypes.has(node.type))return {type:'plain',text:'[offline]'};
    return Object.fromEntries(Object.entries(node).filter(([key])=>!forbidden.has(key)).map(([key,item])=>[key,visit(item)]));
  }
  return visit(value);
}
export function visualSchema(value) {
  const safe=offlineSchema(value);
  function visit(node){
    if(Array.isArray(node))return node.map(visit);
    if(!node||typeof node!=='object')return node;
    const result=Object.fromEntries(Object.entries(node).map(([key,item])=>[key,visit(item)]));
    if(result.type==='form')result.actions=[];
    return result;
  }
  const result=visit(safe);
  function restoreIds(original,projected){
    if(Array.isArray(original)){original.forEach((item,index)=>restoreIds(item,projected?.[index]));return;}
    if(!original||typeof original!=='object'||!projected||typeof projected!=='object')return;
    if(projected.type==='plain'&&projected.text==='[offline]'&&original.type!=='plain'){
      projected.id=original.id;
      return;
    }
    for(const key of Object.keys(projected))restoreIds(original[key],projected[key]);
  }
  restoreIds(value,result);
  return result;
}
export function previewDocument(script,css,schema,nonce,origin,assetPath,scriptBytes,preferences={}) {
  const escaped=JSON.stringify(offlineSchema(schema)).replaceAll('<','\\u003c');
  const policy=`default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; frame-src 'none'; media-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'`;
  if(!/^[a-f0-9]{32}$/.test(nonce))throw Error('Invalid preview nonce');
  const target=new URL(script);
  const expected=new URL(assetPath,origin);
  if(!['http:','https:'].includes(target.protocol)||target.origin!==origin||target.href!==expected.href
    ||target.username||target.password||target.search||target.hash
    ||!/^\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/editor-assets\/preview\.js$/.test(assetPath))throw Error('Invalid preview script');
  if(typeof scriptBytes!=='string'||/<\/script/i.test(scriptBytes))throw Error('Unsafe preview script bytes');
  const theme=preferences.theme==='dark'?'dark':'cxd';
  const locale=preferences.locale==='zh_CN'?'zh-CN':'en-US';
  return `<!doctype html><html lang="${locale}"><meta http-equiv="Content-Security-Policy" content="${policy}"><style>${css.replace(/<\/style/gi,'< /style')}</style><div id="preview" data-theme="${theme}" data-mobile="${preferences.mobile===true}"></div><script id="preview-schema" type="application/json">${escaped}</script><script nonce="${nonce}" src="${target.href}"></script></html>`;
}
export function mergeVisual(original,edited) {
  const originals=new Map(),seen=new Set();
  function index(node){
    if(Array.isArray(node))return node.forEach(index);
    if(!node||typeof node!=='object')return;
    if(typeof node.type==='string'){
      if(typeof node.id!=='string'||originals.has(node.id))throw Error('Visual editing requires unique stable node IDs; use JSON mode');
      originals.set(node.id,node);
    }
    Object.values(node).forEach(index);
  }
  index(original);
  function merge(node){
    if(Array.isArray(node))return node.map(merge);
    if(!node||typeof node!=='object')return node;
    const before=typeof node.id==='string'?originals.get(node.id):undefined;
    if(before&&node.type==='plain'&&node.text==='[offline]'&&offlineSchema(before).type==='plain'&&before.type!=='plain')return structuredClone(before);
    const safe=before?offlineSchema(before):undefined;
    const protectedKey=key=>before&&Object.hasOwn(before,key)&&(!(key in safe)||safe[key]==='[blocked]'
      ||before[key]&&typeof before[key]==='object'&&!Array.isArray(before[key])&&!before[key].type
        &&JSON.stringify(before[key])!==JSON.stringify(safe[key]));
    const result=Object.fromEntries(Object.entries(node).map(([key,value])=>[key,protectedKey(key)?before[key]:merge(value)]));
    if(typeof node.type==='string'){
      if(typeof node.id!=='string'||seen.has(node.id))throw Error('Visual editing requires unique stable node IDs; use JSON mode');
      seen.add(node.id);
      if(before){
        if(before.type!==node.type)throw Error('Change component type in JSON mode to review preserved behavior');
        for(const [key,value] of Object.entries(before)) {
          if(!(key in safe)||safe[key]==='[blocked]')result[key]=value;
          else if(value&&typeof value==='object'&&!Array.isArray(value)&&!value.type
            &&JSON.stringify(value)!==JSON.stringify(safe[key]))result[key]=value;
        }
        if(before.type==='form'&&!Object.hasOwn(before,'actions'))delete result.actions;
      }
    }
    return result;
  }
  return merge(edited);
}
export function prepareVisual(node,schema=true) {
  if(Array.isArray(node))return node.map(value=>prepareVisual(value,schema));
  if(!node||typeof node!=='object')return node;
  const result=Object.fromEntries(Object.entries(node).map(([key,value])=>[key,prepareVisual(value,schema&&key!=='data')]));
  if(schema&&result.type==='page'&&result.body&&typeof result.body==='object'&&!Array.isArray(result.body))result.body=[result.body];
  if(schema&&result.type==='page'){
    if(result.asideResizor===undefined)result.asideResizor=false;
    if(result.pullRefresh===undefined)result.pullRefresh={disabled:true};
  }
  if(schema&&typeof result.type==='string'&&!result.id)result.id='u:'+crypto.randomUUID().replaceAll('-','').slice(0,12);
  return result;
}

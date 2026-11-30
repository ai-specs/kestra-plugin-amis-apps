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
export function previewDocument(script,css,schema,nonce,origin,assetPath,scriptBytes) {
  const escaped=JSON.stringify(offlineSchema(schema)).replaceAll('<','\\u003c');
  const policy=`default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; frame-src 'none'; media-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'`;
  if(!/^[a-f0-9]{32}$/.test(nonce))throw Error('Invalid preview nonce');
  const target=new URL(script);
  const expected=new URL(assetPath,origin);
  if(!['http:','https:'].includes(target.protocol)||target.origin!==origin||target.href!==expected.href
    ||target.username||target.password||target.search||target.hash
    ||!/^\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/editor-assets\/preview\.js$/.test(assetPath))throw Error('Invalid preview script');
  if(typeof scriptBytes!=='string'||/<\/script/i.test(scriptBytes))throw Error('Unsafe preview script bytes');
  return `<!doctype html><meta http-equiv="Content-Security-Policy" content="${policy}"><style>${css.replace(/<\/style/gi,'< /style')}</style><div id="preview"></div><script id="preview-schema" type="application/json">${escaped}</script><script nonce="${nonce}">${scriptBytes}</script>`;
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
    const result=Object.fromEntries(Object.entries(node).map(([key,value])=>[key,merge(value)]));
    if(typeof node.type==='string'){
      if(typeof node.id!=='string'||seen.has(node.id))throw Error('Visual editing requires unique stable node IDs; use JSON mode');
      seen.add(node.id);
      const before=originals.get(node.id);
      if(before){
        if(before.type!==node.type)throw Error('Change component type in JSON mode to review preserved behavior');
        const safe=offlineSchema(before);
        for(const [key,value] of Object.entries(before)) {
          if(!(key in safe)||safe[key]==='[blocked]')result[key]=value;
          else if(value&&typeof value==='object'&&!Array.isArray(value)&&!value.type
            &&JSON.stringify(value)!==JSON.stringify(safe[key]))result[key]=value;
        }
      }
    }
    return result;
  }
  return merge(edited);
}
export function prepareVisual(node) {
  if(Array.isArray(node))return node.map(prepareVisual);
  if(!node||typeof node!=='object')return node;
  const result=Object.fromEntries(Object.entries(node).map(([key,value])=>[key,prepareVisual(value)]));
  if(typeof result.type==='string'&&!result.id)result.id='u:'+crypto.randomUUID().replaceAll('-','').slice(0,12);
  return result;
}

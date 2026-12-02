import {prepareVisual} from './offline.mjs';
export function visualDraft(original,edited){
  if(!original||!edited)throw Error('Missing editor document');
  const value=prepareVisual(edited),seen=new Set();
  function visit(node){
    if(Array.isArray(node))return node.forEach(visit);
    if(!node||typeof node!=='object')return;
    if(typeof node.type==='string'){
      if(seen.has(node.id))throw Error('Visual editing requires unique stable node IDs; use JSON mode');
      seen.add(node.id);
    }
    Object.values(node).forEach(visit);
  }
  visit(value);
  return JSON.stringify(value,null,2);
}
export function saveEnabled(file,draft,busy){return !!file?.canWrite&&!busy&&draft!==(file.baseline??file.text);}

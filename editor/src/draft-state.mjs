import {prepareVisual} from './offline.mjs';
export function visualDraft(original,edited){
  if(!original||!edited)throw Error('Missing editor document');
  const value=prepareVisual(edited),seen=new Set();
  function visit(node,schema=true){
    if(Array.isArray(node))return node.forEach(value=>visit(value,schema));
    if(!node||typeof node!=='object')return;
    if(schema&&typeof node.type==='string'){
      if(seen.has(node.id))throw Error('Visual editing requires unique stable node IDs; use JSON mode');
      seen.add(node.id);
    }
    Object.entries(node).forEach(([key,value])=>visit(value,schema&&key!=='data'));
  }
  visit(value);
  return JSON.stringify(value,null,2);
}
export function hasDraftChanges(file,draft){
 if(!file)return false;
 try{
  const before=JSON.parse(file.text),after=JSON.parse(draft);
  function comparable(value,other,schema=true){
   if(Array.isArray(value))return value.map((item,index)=>comparable(item,other?.[index],schema));
   if(!value||typeof value!=='object')return value;
   if(schema&&value.type==='page'&&value.body&&typeof value.body==='object'&&!Array.isArray(value.body))value={...value,body:[value.body]};
   if(schema&&other?.type==='page'&&other.body&&typeof other.body==='object'&&!Array.isArray(other.body))other={...other,body:[other.body]};
   const result={};
   for(const key of Object.keys(value).sort()){
    const item=value[key];
    if(schema&&typeof value.type==='string'&&key==='id'&&typeof item==='string'&&item.startsWith('u:')&&!other?.id)continue;
    if(schema&&value.type==='form'&&key==='feat'&&item==='Insert'&&other?.feat===undefined)continue;
    if(schema&&value.type==='page'&&key==='asideResizor'&&item===false&&other?.asideResizor===undefined)continue;
    if(schema&&value.type==='page'&&key==='pullRefresh'&&item?.disabled===true&&Object.keys(item).length===1&&other?.pullRefresh===undefined)continue;
    result[key]=comparable(item,other?.[key],schema&&key!=='data');
   }
   return result;
  }
  return JSON.stringify(comparable(before,after))!==JSON.stringify(comparable(after,before));
 }catch{return draft!==(file.baseline??file.text);}
}
export function saveEnabled(file,draft,busy){return !!file?.canWrite&&!busy&&hasDraftChanges(file,draft);}

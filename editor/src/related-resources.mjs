import {fileTree} from './file-tree.mjs';
export function referencePaths(text){
 let value;try{value=JSON.parse(text);}catch{return [];}
 const paths=new Set();
 function visit(node,depth){
  if(!node||typeof node!=='object')return;
  if(depth>64)throw new RangeError('关联引用超过限制');
  if(!Array.isArray(node)&&typeof node.$ref==='string'&&/^nsfile:\/\/\/(?:[A-Za-z0-9_.-]+\/)*[A-Za-z0-9_.-]+\.json$/.test(node.$ref)){
   const path=node.$ref.slice('nsfile://'.length);
   if(path.length<=1024&&path.slice(1).split('/').every(part=>/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/.test(part)))paths.add(path);
   if(paths.size>128)throw new RangeError('关联引用超过限制');
  }
  for(const child of Object.values(node))visit(child,depth+1);
 }
 visit(value,1);return [...paths].sort();
}
export function relatedResources(namespace,text){
 const parts=namespace.split('.'),paths=referencePaths(text),result=[];
 const entries=new Map();
 for(const path of paths){
  entries.set(path,{path,directory:false});
  let parent=path.slice(0,path.lastIndexOf('/'));
  while(parent){entries.set(parent,{path:parent,directory:true});parent=parent.slice(0,parent.lastIndexOf('/'));}
  if((parts.length-1)*(entries.size+1)>500)throw new RangeError('关联引用超过限制');
 }
 const tree=fileTree([...entries.values()]);
 while(parts.length>1){parts.pop();result.push({namespace:parts.join('.'),paths,tree});}
 return result.filter(entry=>entry.paths.length);
}

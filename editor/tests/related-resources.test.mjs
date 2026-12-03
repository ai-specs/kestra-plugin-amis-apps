import {test} from 'node:test';
import assert from 'node:assert/strict';
import {referencePaths,relatedResources} from '../src/related-resources.mjs';
test('only explicit nested refs yield unique canonical JSON paths',()=>{
 const text=JSON.stringify({title:'nsfile:///ordinary.json',body:[{$ref:'nsfile:///shared/page.json'},{$ref:'nsfile:///shared/page.json'},{nested:{$ref:'nsfile:///other.json'}}]});
 assert.deepEqual(referencePaths(text),['/other.json','/shared/page.json']);
 assert.deepEqual(relatedResources('company.team.child',text).map(entry=>entry.namespace),['company.team','company']);
 assert.deepEqual(relatedResources('company',text),[]);
});
test('invalid and noncanonical references never become candidates',()=>{
 for(const ref of ['nsfile:///../page.json','nsfile:///./page.json','nsfile:///x/../page.json','nsfile://company/page.json','nsfile:////page.json','nsfile:///page%2ejson','nsfile:///page.json?x=1','nsfile:///page.json#x','nsfile:///page.yaml','nsfile:///x//page.json','nsfile:///.hidden.json','nsfile:///-page.json','nsfile:///'+('a'.repeat(129))+'.json',null,42])assert.deepEqual(referencePaths(JSON.stringify({$ref:ref})),[],String(ref));
 assert.deepEqual(referencePaths('{'),[]);
 assert.deepEqual(relatedResources('company.team',JSON.stringify({title:'nsfile:///page.json'})),[]);
});
function nested(depth){
 let value={$ref:'nsfile:///page.json'};
 for(let level=1;level<depth;level++)value={child:value};
 return JSON.stringify(value);
}
function references(count){return JSON.stringify({body:Array.from({length:count},(_,index)=>({$ref:`nsfile:///page${index}.json`}))});}
test('64 container levels pass and deeper sources fail closed without partial results',()=>{
 assert.deepEqual(referencePaths(nested(64)),['/page.json']);
 for(const depth of [65,1000])assert.throws(()=>referencePaths(nested(depth)),{name:'RangeError',message:'关联引用超过限制'});
 assert.throws(()=>referencePaths(JSON.stringify({$ref:'nsfile:///valid.json',body:JSON.parse(nested(64))})),/关联引用超过限制/);
 let arrays={$ref:'nsfile:///page.json'};
 for(let level=1;level<65;level++)arrays=[arrays];
 assert.throws(()=>referencePaths(JSON.stringify(arrays)),/关联引用超过限制/);
});
test('128 unique paths pass, duplicates do not consume the limit and 129 fail closed',()=>{
 assert.equal(referencePaths(references(128)).length,128);
 assert.throws(()=>referencePaths(references(129)),{name:'RangeError',message:'关联引用超过限制'});
 const duplicates=JSON.stringify(Array.from({length:1000},()=>({$ref:'nsfile:///same.json'})));
 assert.deepEqual(referencePaths(duplicates),['/same.json']);
 assert.throws(()=>relatedResources('company.team',references(129)),/关联引用超过限制/);
});
test('500 total rows include ancestor headings and all file candidates',()=>{
 const namespace='company.team.group.child.leaf';
 const accepted=relatedResources(namespace,references(124));
 assert.equal(accepted.reduce((total,entry)=>total+1+entry.paths.length,0),500);
 assert.throws(()=>relatedResources(namespace,references(125)),{name:'RangeError',message:'关联引用超过限制'});
 assert.equal(relatedResources('company.team.group.child',references(128)).length,3);
 assert.deepEqual(relatedResources(namespace,'{"type":"page"}'),[]);
});
test('related tree synthesizes unique folders with nested JSON children',()=>{
 const text=JSON.stringify({body:[{$ref:'nsfile:///layouts/a.json'},{$ref:'nsfile:///layouts/b.json'},{$ref:'nsfile:///layouts/nested/c.json'},{$ref:'nsfile:///layouts/a.json'}]});
 const [entry]=relatedResources('company.team',text);
 assert.deepEqual(entry.paths,['/layouts/a.json','/layouts/b.json','/layouts/nested/c.json']);
 assert.equal(entry.tree.length,1);
 const folder=entry.tree[0];assert.equal(folder.path,'/layouts');assert.equal(folder.directory,true);
 assert.deepEqual(folder.children.map(child=>[child.path,child.directory]),[['/layouts/nested',true],['/layouts/a.json',false],['/layouts/b.json',false]]);
 assert.equal(folder.children[0].children[0].path,'/layouts/nested/c.json');
});
test('synthesized directory rows also consume the 500 row budget',()=>{
 const source=count=>JSON.stringify({body:Array.from({length:count},(_,index)=>({$ref:`nsfile:///folder${index}/page.json`}))});
 assert.equal(relatedResources('company.team.child',source(124)).length,2);
 assert.throws(()=>relatedResources('company.team.child',source(125)),/关联引用超过限制/);
});

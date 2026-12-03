import {test} from 'node:test';
import assert from 'node:assert/strict';
import {hasDraftChanges,saveEnabled} from '../src/draft-state.mjs';
const file={canWrite:true,text:JSON.stringify({type:'page',title:'Saved',body:[]})};
test('native initialization and formatting do not dirty a saved document',()=>{
 const draft=JSON.stringify({body:[],title:'Saved',type:'page',id:'u:generated',asideResizor:false,pullRefresh:{disabled:true}},null,2);
 assert.equal(hasDraftChanges(file,draft),false);
 assert.equal(saveEnabled(file,draft,false),false);
});
test('real fields and existing IDs remain meaningful changes',()=>{
 for(const update of [{title:'changed'},{api:'post:run'},{body:[{type:'tpl',tpl:'new'}]},{id:'user-defined'},{pullRefresh:{disabled:false}}]){
  assert.equal(hasDraftChanges(file,JSON.stringify({...JSON.parse(file.text),...update})),true);
 }
 const identified={text:'{"type":"page","id":"u:original"}'};
 assert.equal(hasDraftChanges(identified,'{"type":"page","id":"u:changed"}'),true);
 assert.equal(hasDraftChanges(file,'{"type":'),true);
});
test('native form defaults and singleton-body normalization do not create a false draft',()=>{
 const file={text:JSON.stringify({type:'page',body:{type:'form',id:'user-form',api:'post:run',body:[]}})};
 const displayed={type:'page',body:[{type:'form',id:'user-form',api:'post:run',body:[],feat:'Insert'}]};
 assert.equal(hasDraftChanges(file,JSON.stringify(displayed)),false);
 displayed.body[0].api='post:other';assert.equal(hasDraftChanges(file,JSON.stringify(displayed)),true);
});
test('singleton normalization preserves existing generated-looking user IDs as real content',()=>{
 const file={text:'{"type":"page","body":{"type":"form","id":"u:existing-user-id"}}'};
 assert.equal(hasDraftChanges(file,'{"type":"page","body":[{"type":"form","id":"u:changed-user-id"}]}'),true);
});
test('business data IDs and native-looking business fields remain meaningful changes',()=>{
 assert.equal(hasDraftChanges({text:'{"type":"page","data":{}}'},'{"type":"page","data":{"id":"u:new-user"}}'),true);
 assert.equal(hasDraftChanges({text:'{"type":"page","data":{"type":"form"}}'},'{"type":"page","data":{"type":"form","feat":"Insert"}}'),true);
});

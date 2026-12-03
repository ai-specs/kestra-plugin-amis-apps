import {test} from 'node:test';
import assert from 'node:assert/strict';
import {assertNativeSchemaPreserved} from './native-schema.mjs';

const requested={type:'page',title:'Requested',body:{type:'form',id:'user-form',api:'post:run',body:[{type:'input-text',name:'name'}],actions:[{type:'submit',label:'Submit'}]}};
function native(){const value=structuredClone(requested);value.id='u:page';value.asideResizor=false;value.pullRefresh={disabled:true};value.body.feat='Insert';value.body.body[0].id='u:field';value.body=[value.body];return value;}
test('native generated IDs and exact defaults can normalize without changing requested content',()=>{
 assertNativeSchemaPreserved(JSON.stringify(native(),null,2),JSON.stringify(requested));
});
test('native normalization cannot hide user IDs APIs actions fields or arbitrary metadata changes',()=>{
 for(const change of [value=>value.body[0].id='changed',value=>value.body[0].api='post:other',
  value=>delete value.body[0].api,value=>value.body[0].actions=[],value=>value.body[0].body[0].name='other',
  value=>value.id='arbitrary-id',value=>value.pullRefresh.disabled=false,value=>value.extra='unexpected']){
  const value=native();change(value);assert.throws(()=>assertNativeSchemaPreserved(JSON.stringify(value),JSON.stringify(requested)));
 }
});
test('native normalization cannot discard added business data IDs',()=>{
 assert.throws(()=>assertNativeSchemaPreserved('{"type":"page","data":{"id":"u:business"}}','{"type":"page","data":{}}'));
});

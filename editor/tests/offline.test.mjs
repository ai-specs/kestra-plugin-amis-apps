import {test} from 'node:test';
import assert from 'node:assert/strict';
import {offlineSchema,visualSchema,previewDocument,mergeVisual,prepareVisual} from '../src/offline.mjs';
import {requestGeneration} from '../src/request-generation.mjs';
import {visualDraft,saveEnabled} from '../src/draft-state.mjs';
test('visual preparation and validation preserve typed business data without adding component IDs',()=>{
 const source={type:'page',data:{records:[{type:'user',name:'Alice'},{type:'user',name:'Bob'}]},body:[]};
 const prepared=prepareVisual(source);assert.deepEqual(prepared.data,source.data);
 assert.deepEqual(JSON.parse(visualDraft(prepared,prepared)).data,source.data);
});
test('offline retains simple expressions and controls, removes network and code',()=>{
  const original={id:'page',type:'page',body:[{id:'text',type:'tpl',tpl:'Hello ${name}'},{id:'input',type:'input-text',name:'name'}],api:'https://invalid.example',onEvent:{click:{script:'alert(1)'}}};
  const safe=offlineSchema(original);
  assert.equal(safe.body[0].tpl,'Hello ${name}');assert.equal(safe.body[1].type,'input-text');assert.equal(safe.api,undefined);
  const changed=mergeVisual(original,{...safe,title:'Changed'});
  assert.equal(changed.api,original.api);assert.deepEqual(changed.onEvent,original.onEvent);assert.equal(changed.title,'Changed');
  const document=previewDocument('http://127.0.0.1:4189/company/app/editor-assets/preview.js','body{}',original,'a'.repeat(32),'http://127.0.0.1:4189','/company/app/editor-assets/preview.js','window.ready=true;');
  assert.match(document,/connect-src 'none'/);assert.match(document,/frame-src 'none'/);
  assert.doesNotMatch(document,/https:\/\/invalid/);
});
test('preview escapes closing tags and rejects invalid nonce',()=>{
  const document=previewDocument('http://127.0.0.1:4189/company/app/editor-assets/preview.js','</STYLE><img>',{type:'page',body:'</script>'},'b'.repeat(32),'http://127.0.0.1:4189','/company/app/editor-assets/preview.js','window.ready=true;');
  assert.equal((document.match(/<\/script>/gi)||[]).length,2);
  assert.throws(()=>previewDocument('','',{},'bad'));
});
test('preview document carries explicit mobile selection without changing isolation',()=>{
  for(const mobile of [true,false]){
    const document=previewDocument('http://127.0.0.1:4189/company/app/editor-assets/preview.js','body{}',{type:'page'},'a'.repeat(32),'http://127.0.0.1:4189','/company/app/editor-assets/preview.js','window.ready=true;',{mobile});
    assert.ok(document.includes(`data-mobile="${mobile}"`));
    assert.match(document,/connect-src 'none'/);
  }
});
test('visual reorder, removal and insertion never transfer hidden behavior by index',()=>{
  const original={id:'root',type:'page',body:[{id:'A',type:'form',api:'post:alpha'},{id:'B',type:'form',api:'post:beta'}]};
  const reordered=mergeVisual(original,{id:'root',type:'page',body:[{id:'B',type:'form'},{id:'A',type:'form'}]});
  assert.equal(reordered.body[0].api,'post:beta');assert.equal(reordered.body[1].api,'post:alpha');
  const removed=mergeVisual(original,{id:'root',type:'page',body:[{id:'B',type:'form'}]});
  assert.equal(removed.body.length,1);assert.equal(removed.body[0].api,'post:beta');
  const inserted=mergeVisual(original,{id:'root',type:'page',body:[{id:'new',type:'form'},{id:'B',type:'form'}]});
  assert.equal(inserted.body[0].api,undefined);assert.equal(inserted.body[1].api,'post:beta');
  assert.throws(()=>mergeVisual(original,{id:'root',type:'page',body:[{id:'A',type:'form'},{id:'A',type:'form'}]}));
  const data={id:'data',type:'page',data:{computed:'${window.fetch("/api")}'}};
  assert.deepEqual(mergeVisual(data,{...offlineSchema(data),title:'changed'}).data,data.data);
});
test('visual form defaults cannot replace protected API actions or require IDs for discarded defaults',()=>{
  const original={id:'page',type:'page',body:{id:'form',type:'form',api:'post:run',actions:[{id:'submit',type:'submit',label:'Submit'}],body:[{id:'name',type:'input-text',name:'name'}]}};
  const edited={...offlineSchema(original),title:'Changed'};
  edited.body.actions=[{type:'submit',label:'Generated default'}];
  const saved=mergeVisual(original,edited);
  assert.equal(saved.title,'Changed');assert.equal(saved.body.api,'post:run');
  assert.deepEqual(saved.body.actions,original.body.actions);
  assert.deepEqual(visualSchema(original).body.actions,[]);
  const implicit={id:'page',type:'page',body:{id:'form',type:'form',api:'post:run'}};
  assert.equal(Object.hasOwn(mergeVisual(implicit,visualSchema(implicit)).body,'actions'),false);
  assert.throws(()=>mergeVisual(original,{...edited,body:{...edited.body,body:[{type:'input-text',name:'unknown'}]}}));
});
test('visual page normalizes singleton body before editor selection without dropping form behavior',()=>{
  const source={type:'page',body:{type:'form',api:'post:run',actions:[{type:'submit',label:'Submit'}]}};
  const value=prepareVisual(source);
  assert.equal(value.body.length,1);assert.equal(value.body[0].api,'post:run');
  assert.equal(source.body.type,'form');assert.equal(value.body[0].actions[0].label,'Submit');
});
test('blocked visual nodes retain stable identity and restore original behavior only on save',()=>{
  const source=prepareVisual({type:'page',body:[{type:'image',src:'https://blocked.invalid/image.png'},{type:'service',api:'post:run',body:[]}]});
  const projected=visualSchema(source);
  assert.equal(projected.body[0].id,source.body[0].id);
  assert.equal(projected.body[0].type,'plain');assert.equal(projected.body[0].src,undefined);
  const saved=mergeVisual(source,{...projected,title:'Changed'});
  assert.deepEqual(saved.body,source.body);assert.equal(saved.title,'Changed');
});
test('preview script must match origin and precise asset path',()=>{
  for(const source of ['https://evil.invalid/company/app/editor-assets/preview.js','http://127.0.0.1:4189/other.js','http://127.0.0.1:4189/company/app/editor-assets/preview.js?q=1'])
    assert.throws(()=>previewDocument(source,'',{type:'page'},'a'.repeat(32),'http://127.0.0.1:4189','/company/app/editor-assets/preview.js'));
});
test('late file and tree responses cannot publish after supersession or namespace switch',()=>{
  const requests=requestGeneration();const oldRoot=requests.next();const expanded=requests.next();
  assert.equal(oldRoot.current(),false);assert.equal(oldRoot.signal.aborted,true);
  const newerExpansion=requests.next();assert.equal(expanded.current(),false);assert.equal(newerExpansion.current(),true);
  requests.invalidate();assert.equal(newerExpansion.current(),false);assert.equal(newerExpansion.signal.aborted,true);
});
test('AMIS visual callback changes draft and enables Save after load busy ends',()=>{
  const schema={id:'page',type:'page',title:'before'};const baseline=JSON.stringify(schema,null,2);
  const file={canWrite:true,text:baseline,baseline};
  assert.equal(saveEnabled(file,baseline,false),false);
  const draft=visualDraft(schema,{...schema,title:'changed'});
  assert.equal(JSON.parse(draft).title,'changed');assert.equal(saveEnabled(file,draft,false),true);
  assert.equal(saveEnabled(file,draft,true),false);assert.equal(saveEnabled({...file,canWrite:false},draft,false),false);
});
test('native inserted components without IDs receive identity without losing protected APIs',()=>{
  const original=prepareVisual({type:'page',body:[{type:'form',api:'post:run',body:[]}]});
  const edited=structuredClone(original);
  edited.body.push({type:'input-text',name:'newField',label:'New field'});
  const saved=JSON.parse(visualDraft(original,edited));
  assert.equal(saved.body[0].api,'post:run');
  assert.equal(saved.body[1].label,'New field');
  assert.match(saved.body[1].id,/^u:/);
  const duplicate={...edited,body:[edited.body[0],edited.body[0]]};
  assert.throws(()=>visualDraft(original,duplicate));
});

import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
test('test transport confines ordinary endpoints and validates saved source references',async()=>{
 const server=spawn(process.execPath,[new URL('./server.mjs',import.meta.url).pathname],{env:{...process.env,P3_TEST_PORT:'4198'},stdio:['ignore','pipe','pipe']});
 try{
  await Promise.race([once(server.stdout,'data'),once(server,'exit').then(()=>{throw Error('Test server exited');}),new Promise((_,reject)=>{const timer=setTimeout(()=>reject(Error('Test server startup timeout')),5000);timer.unref();})]);
  const base='http://127.0.0.1:4198';
  const related='/company.team/app/editor-api/related-file?sourcePath=%2Fpage.json&namespace=company&path=%2Fshared.json';
  for(const kind of ['tree','file','directory'])assert.equal((await fetch(base+'/company.team/app/editor-api/'+kind+'?namespace=company&path=%2Fpage.json')).status,403);
  assert.equal((await fetch(base+related)).status,403);
  await fetch(base+'/__test/seed',{method:'POST',body:JSON.stringify({schema:{type:'page',title:'nsfile:///shared.json'}})});
  assert.equal((await fetch(base+related)).status,403);
  await fetch(base+'/__test/seed',{method:'POST',body:JSON.stringify({schema:{type:'page',definitions:{parent:{$ref:'nsfile:///shared.json'}}}})});
  const before=await (await fetch(base+'/__test/state')).json();
  assert.deepEqual(before.relatedReads,[]);
  const response=await fetch(base+related);assert.equal(response.status,200);
  const file=await response.json();assert.equal(file.readonly,true);assert.equal(file.canWrite,false);assert.equal(file.namespace,'company');assert.equal(file.path,'/shared.json');
  for(const url of [related.replace('namespace=company&','namespace=company.team&'),related.replace('namespace=company&','namespace=company.sibling&'),related.replace('namespace=company&','namespace=other&'),related.replace('sourcePath=%2Fpage.json','sourcePath=%2Fmissing.json'),related.replace('path=%2Fshared.json','path=%2Funreferenced.json')])assert.equal((await fetch(base+url)).status,403);
  assert.equal((await fetch(base+related,{method:'PUT',body:'{}'})).status,403);
  const after=await (await fetch(base+'/__test/state')).json();assert.equal(after.schema,before.schema);assert.equal(after.version,before.version);assert.deepEqual(after.files,before.files);
  assert.deepEqual(after.relatedReads,[{namespace:'company',path:'/shared.json',sourcePath:'/page.json'}]);
 }finally{server.kill();await once(server,'exit');}
});

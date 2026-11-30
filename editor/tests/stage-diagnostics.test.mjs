import {test} from 'node:test';
import assert from 'node:assert/strict';
import {safeInputs} from '../scripts/stage-diagnostics.mjs';
test('diagnostic inputs retain hashes while excluding personal and credential fields',()=>{
 const digest='a'.repeat(64);
 const result=safeInputs({sourceSHA:'b'.repeat(40),sourceSha256:digest,manifestSha256:digest,casesSha256:digest,
   source:{'main.jsx':digest},assets:{'assets/app.js':digest},runtimeAssets:{'index.html':digest},
   jar:{path:'/Users/person/private.jar',sha256:digest},dirty:' M /Users/person/file',password:'secret'});
 assert.equal(result.assets['assets/app.js'],digest);assert.deepEqual(result.jar,{sha256:digest});
 assert.ok(!JSON.stringify(result).includes('/Users/'));assert.equal(result.dirty,undefined);assert.equal(result.password,undefined);
 assert.deepEqual(safeInputs(),{status:'missing'});
});
test('diagnostic inventory rejects absolute traversal and non-hash values',()=>{
 for(const path of ['/Users/person/file','../private','C:\\private'])assert.throws(()=>safeInputs({source:{[path]:'a'.repeat(64)}}));
 assert.throws(()=>safeInputs({assets:{'app.js':'not-a-hash'}}));
});

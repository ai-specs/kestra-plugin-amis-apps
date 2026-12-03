import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {checkProductionCase} from './p3-semantics.mjs';
const sha=value=>createHash('sha256').update(value).digest('hex');
const identity={subject:'test',issuer:'http://localhost',audience:'kestra-ui',expiresAt:2000000000,algorithm:'RS256',signatureVerified:true,
  signedProjection:{subject:'test',issuer:'http://localhost',audience:'kestra-ui',expiresAt:2000000000},privateProofSha256:'a'.repeat(64)};
const creationDenied=()=>({responses:['file','directory'].map(kind=>({method:'POST',kind,status:403})),sideEffects:{windowMs:5000,before:{hash:'same'},after:{hash:'same'},observations:[{sources:{hash:'same'}},{sources:{hash:'same'}}]}});
test('concurrency evidence must bind both statuses and actual winner bytes',()=>{
  const text='{"type":"page"}';const value={caseId:'P3-P10-same-version-two-jvms',identity,
    responses:[{status:200,ifMatch:'version',requestBody:text,beforeClickCode:text,body:{sha256:sha(text)}},{status:412,ifMatch:'version',requestBody:'{"type":"page","title":"loser"}',beforeClickCode:'{"type":"page","title":"loser"}',body:{status:412}}],loserDraft:'{"type":"page","title":"loser"}',savedBytes:{text},jvmContainerIds:['one','two']};
  for(const response of value.responses)response.bodySha256=sha(JSON.stringify(response.body));
  assert.equal(checkProductionCase(value),true);
  for(const change of [copy=>copy.responses[1].status=200,copy=>copy.savedBytes.text='changed',copy=>copy.jvmContainerIds=['one','one'],copy=>copy.responses[1].ifMatch='other',copy=>copy.loserDraft='discarded']){
    const copy=structuredClone(value);change(copy);assert.throws(()=>checkProductionCase(copy));
  }
});
test('refresh requires fresh bearer denial and signature projection binding',()=>{
  const value={caseId:'P3-P12-revoke-refresh-logout',identity,beforeRevoke:{status:200},afterRevoke:{status:403},
    refresh:{status:200,afterStatus:403,afterTransport:'independent-fetch-bearer-no-cookie',tokenSha256:'b'.repeat(64),signedProjection:{...identity.signedProjection,algorithm:'RS256',signatureVerified:true}},
    switchedIdentity:{...identity,subject:'p3-reader',signedProjection:{...identity.signedProjection,subject:'p3-reader'}},logoutAndCredentialSwitch:true,switchedRead:{status:200}};
  assert.equal(checkProductionCase(value),true);
  for(const change of [copy=>delete copy.refresh,copy=>copy.refresh.afterTransport='old-cookie',copy=>copy.refresh.afterStatus=200,copy=>copy.logoutAndCredentialSwitch=false]){
    const copy=structuredClone(value);change(copy);assert.throws(()=>checkProductionCase(copy));
  }
});
test('denial requires full observation window and unchanged inventory',()=>{
  const value={caseId:'P3-P08-csrf-denial',identity,responses:[{status:403},{status:403}],sideEffects:{windowMs:5000,before:{hash:'same'},after:{hash:'same'},observations:[{sources:{hash:'same'}},{sources:{hash:'same'}}]}};
  value.creationMissingCsrf=creationDenied();value.creationInvalidCsrf=creationDenied();
  assert.equal(checkProductionCase(value),true);
  for(const change of [copy=>copy.sideEffects.windowMs=0,copy=>copy.sideEffects.after.hash='changed',copy=>copy.responses[0].status=200]){
    const copy=structuredClone(value);change(copy);assert.throws(()=>checkProductionCase(copy));
  }
});
test('POST file and directory CSRF denials require independent unchanged storage evidence',()=>{
  const value={caseId:'P3-P08-csrf-denial',identity,responses:[{status:403},{status:403}],sideEffects:creationDenied().sideEffects,creationMissingCsrf:creationDenied(),creationInvalidCsrf:creationDenied()};
  assert.equal(checkProductionCase(value),true);
  for(const change of [copy=>delete copy.creationMissingCsrf,copy=>copy.creationInvalidCsrf.responses.pop(),copy=>copy.creationMissingCsrf.sideEffects.after.hash='mutated']){
    const copy=structuredClone(value);change(copy);assert.throws(()=>checkProductionCase(copy));
  }
});
test('parent file evidence requires saved-reference access and rejects legacy directory browsing',()=>{
 const value={caseId:'P3-P06-parent-write-denial',identity,responses:[{status:403}],sideEffects:creationDenied().sideEffects,
  creationParentDenied:creationDenied(),relatedWriteStatus:404,
  relatedWriteDenied:{responses:[{method:'PUT',status:404}],sideEffects:creationDenied().sideEffects},
  parentBoundary:{directRead:403,parentTree:403,unreferenced:403,relatedRead:200,readonlyCodeUnchanged:true,
   sourcePath:'/page.json',targetNamespace:'company',targetPath:'/layout.json',readonlyCodeBefore:'parent',readonlyCodeAfter:'parent',
   sourceDocument:{text:'{"type":"page","definitions":{"editorParent":{"$ref":"nsfile:///layout.json"}}}',sha256:sha('{"type":"page","definitions":{"editorParent":{"$ref":"nsfile:///layout.json"}}}')}}};
 assert.equal(checkProductionCase(value),true);
 for(const change of [copy=>delete copy.parentBoundary,copy=>copy.parentBoundary.directRead=200,
  copy=>copy.parentBoundary.parentTree=200,copy=>copy.parentBoundary.unreferenced=200,
  copy=>copy.parentBoundary.readonlyCodeUnchanged=false,copy=>copy.relatedWriteStatus=200,
  copy=>copy.relatedWriteDenied.sideEffects.after.hash='changed']){
  const copy=structuredClone(value);change(copy);assert.throws(()=>checkProductionCase(copy));
 }
});
test('unknown case, transient mutation and wrong denial cardinality are rejected',()=>{
  assert.throws(()=>checkProductionCase({caseId:'unknown',identity}));
  const value={caseId:'P3-P08-csrf-denial',identity,responses:[{status:403},{status:403}],sideEffects:{windowMs:5000,before:{hash:'same'},after:{hash:'same'},observations:[{sources:{hash:'same'}},{sources:{hash:'changed'}}]}};
  assert.throws(()=>checkProductionCase(value));value.sideEffects.observations[1].sources.hash='same';value.responses.pop();assert.throws(()=>checkProductionCase(value));
});

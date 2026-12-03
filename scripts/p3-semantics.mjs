import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {assertNativeSchemaPreserved} from '../editor/tests/native-schema.mjs';
const known=JSON.parse(readFileSync(new URL('../contracts/p3-cases.json',import.meta.url))).production;
const hash=value=>createHash('sha256').update(value).digest('hex');
export function checkProductionCase(value){
  assert.ok(value.identity?.signedProjection);assert.equal(value.identity.subject,value.identity.signedProjection.subject);
  assert.match(value.identity.privateProofSha256,/^[a-f0-9]{64}$/);
  const id=value.caseId;
  const creationDenials={
    'P3-P04-readonly-denial':['creationPermissionDenied'],
    'P3-P06-parent-write-denial':['creationParentDenied'],
    'P3-P08-csrf-denial':['creationMissingCsrf','creationInvalidCsrf']
  }[id]||[];
  for(const key of creationDenials){
    const denied=value[key];assert.ok(denied,'Missing POST creation denial: '+key);
    assert.deepEqual(denied.responses.map(row=>[row.method,row.kind,row.status]),[['POST','file',403],['POST','directory',403]]);
    assert.ok(denied.sideEffects.windowMs>=5000);assert.deepEqual(denied.sideEffects.before,denied.sideEffects.after);
    assert.ok(denied.sideEffects.observations.length>=2);
    for(const row of denied.sideEffects.observations)assert.deepEqual(row.sources,denied.sideEffects.before);
  }
  assert.ok(known.includes(id),'Unknown production case ID');
  const signed=value.identity.signedProjection;
  assert.equal(value.identity.issuer,signed.issuer);assert.deepEqual(value.identity.audience,signed.audience);
  assert.equal(value.identity.expiresAt,signed.expiresAt);assert.equal(value.identity.algorithm,'RS256');
  assert.ok(Number.isSafeInteger(signed.expiresAt)&&signed.expiresAt>0);
  if(id==='P3-P01-login-direct-refresh'){assert.ok(value.finalPath.endsWith('/editor'));assert.equal(value.refreshed,true);}
  if(id==='P3-P02-tree-management-scope'){
    assert.equal(value.listScope,'complete-namespace-all-ids');assert.ok(value.seededPaths.length>=3);
    assert.deepEqual(value.responses[0].body.map(item=>item.path),value.readIds);
    assert.ok(value.rootTree.includes('pages'));assert.ok(value.expandedTree.includes('home.json'));
    assert.equal(value.treeNavigation.opened,value.readIds[0]);assert.ok(value.actualOpen?.title);
    assert.equal(value.noList.status,403);assert.equal(value.noList.auditReceipt.readSucceeded,true);
    assert.ok(value.noList.auditReceipt.end>value.noList.auditReceipt.start);
    assert.ok(value.noList.audit.some(item=>item.operation.startsWith('NAMESPACE_FILE:LIST')));
    assert.ok(!value.noList.audit.some(item=>item.kind==='namespace'));
    const listing=value.audit.findIndex(item=>item.operation.startsWith('NAMESPACE_FILE:LIST'));
    const enumeration=value.audit.findIndex(item=>item.kind==='namespace'&&item.operation.endsWith(':children'));
    assert.ok(listing>=0&&enumeration>listing);
  }
  if(id==='P3-P03-save-render-readback'){
    assert.deepEqual(value.created.map(row=>[row.kind,row.status,row.duplicateStatus]),[['file',201,409],['directory',201,409]]);
    assert.match(value.created[0].readbackSha256,/^[a-f0-9]{64}$/);assert.equal(value.created[1].treeVisible,true);
    const response=value.responses.find(item=>item.status===200&&item.method==='PUT');assert.ok(response);
    assert.equal(hash(value.savedBytes.text),value.savedBytes.sha256);assert.equal(response.body.sha256,value.savedBytes.sha256);
    assert.equal(JSON.parse(value.savedBytes.text).title,value.renderedTitle);
  }
  if(id==='P3-P06-parent-write-denial'){
    assert.deepEqual(Object.fromEntries(['directRead','parentTree','unreferenced','relatedRead','readonlyCodeUnchanged'].map(key=>[key,value.parentBoundary?.[key]])),
      {directRead:403,parentTree:403,unreferenced:403,relatedRead:200,readonlyCodeUnchanged:true});
    assert(value.parentBoundary.sourcePath&&value.parentBoundary.targetPath);
    assert.equal(hash(value.parentBoundary.sourceDocument.text),value.parentBoundary.sourceDocument.sha256);
    assert.equal(JSON.parse(value.parentBoundary.sourceDocument.text).definitions.editorParent.$ref,'nsfile://'+value.parentBoundary.targetPath);
    assert.equal(value.parentBoundary.readonlyCodeBefore,value.parentBoundary.readonlyCodeAfter);
    assert.ok([403,404,405].includes(value.relatedWriteStatus));
    const denied=value.relatedWriteDenied;assert.ok(denied);
    assert.deepEqual(denied.responses.map(row=>[row.method,row.status]),[['PUT',value.relatedWriteStatus]]);
    assert.ok(denied.sideEffects.windowMs>=5000);assert.deepEqual(denied.sideEffects.before,denied.sideEffects.after);
    assert.ok(denied.sideEffects.observations.length>=2);
    for(const row of denied.sideEffects.observations)assert.deepEqual(row.sources,denied.sideEffects.before);
  }
  if(id==='P3-P04-readonly-denial'){
    const denied=value.relatedPermissionDenied;assert.ok(denied);
    assert.deepEqual(denied.responses.map(row=>[row.method,row.status]),[['GET',403]]);
    assert.ok(denied.sideEffects.windowMs>=5000);assert.deepEqual(denied.sideEffects.before,denied.sideEffects.after);
    assert.ok(denied.sideEffects.observations.length>=2);
    for(const row of denied.sideEffects.observations)assert.deepEqual(row.sources,denied.sideEffects.before);
  }
  if(/P0[4678]-|P13-/.test(id)){
    const expected={
      'P3-P04-readonly-denial':[403],'P3-P06-parent-write-denial':[403],
      'P3-P07-target-substitution-denial':[403,400],'P3-P08-csrf-denial':[403,403],
      'P3-P13-invalid-save-no-effects':[400,400,400,428,400]
    }[id];
    assert.deepEqual(value.responses.map(item=>item.status),expected);
    assert.ok(value.sideEffects.windowMs>=5000);assert.deepEqual(value.sideEffects.before,value.sideEffects.after);
    assert.ok(value.sideEffects.observations.length>=2);
    for(const observation of value.sideEffects.observations)assert.deepEqual(observation.sources,value.sideEffects.before);
  }
  if(id==='P3-P05-runtime-only-denial'){
    assert.equal(value.runtimePositive.visible,true);assert.equal(value.responses[0].status,403);
    assert.ok(value.auditReceipt.readSucceeded);assert.ok(!value.audit.some(item=>item.kind==='namespace'));
    assert.equal(value.responses.length,1);assert.ok(value.sideEffects.windowMs>=5000);
    assert.deepEqual(value.sideEffects.before,value.sideEffects.after);assert.ok(value.sideEffects.observations.length>=2);
    for(const observation of value.sideEffects.observations)assert.deepEqual(observation.sources,value.sideEffects.before);
  }
  if(id==='P3-P09-same-version-two-sessions'||id==='P3-P10-same-version-two-jvms'){
    assert.deepEqual(value.responses.map(item=>item.status).sort((a,b)=>a-b),[200,412]);
    const winner=value.responses.find(item=>item.status===200);assert.equal(value.responses[0].ifMatch,value.responses[1].ifMatch);
    assert.equal(value.savedBytes.text,winner.requestBody);assert.equal(hash(value.savedBytes.text),winner.body.sha256);
    const loser=value.responses.find(item=>item.status===412);
    assert.equal(value.loserDraft,loser.requestBody);
    for(const response of value.responses){assertNativeSchemaPreserved(response.requestBody,response.beforeClickCode);assert.ok(response.body&&typeof response.body==='object');assert.equal(hash(JSON.stringify(response.body)),response.bodySha256);}
    if(id.includes('P10'))assert.equal(new Set(value.jvmContainerIds).size,2);
  }
  if(id==='P3-P11-external-change-before-save'){
    assert.equal(value.responses.length,1);assert.equal(value.responses[0].status,412);assert.equal(hash(value.external.bytes),value.external.sha256);
    assert.ok(value.sideEffects.windowMs>=5000);assert.deepEqual(value.sideEffects.before,value.sideEffects.after);
    assert.ok(value.sideEffects.observations.length>=2);for(const observation of value.sideEffects.observations)assert.deepEqual(observation.sources,value.sideEffects.before);
  }
  if(id==='P3-P12-revoke-refresh-logout'){
    assert.equal(value.beforeRevoke.status,200);assert.equal(value.afterRevoke.status,403);
    assert.equal(value.refresh.status,200);assert.equal(value.refresh.afterStatus,403);assert.equal(value.refresh.afterTransport,'independent-fetch-bearer-no-cookie');
    assert.match(value.refresh.tokenSha256,/^[a-f0-9]{64}$/);assert.equal(value.refresh.signedProjection.subject,value.identity.subject);
    assert.equal(value.refresh.signedProjection.issuer,value.identity.issuer);assert.deepEqual(value.refresh.signedProjection.audience,value.identity.audience);
    assert.equal(value.refresh.signedProjection.algorithm,'RS256');assert.equal(value.refresh.signedProjection.signatureVerified,true);
    assert.equal(value.logoutAndCredentialSwitch,true);assert.equal(value.switchedRead.status,200);
    assert.notEqual(value.switchedIdentity.subject,value.identity.subject);assert.equal(value.switchedIdentity.subject,'p3-reader');
    assert.equal(value.switchedIdentity.signedProjection.subject,value.switchedIdentity.subject);
    assert.equal(value.switchedIdentity.issuer,value.identity.issuer);assert.equal(value.switchedIdentity.signatureVerified,true);
  }
  if(id==='P3-P14-lock-timeout-release'){
    assert.equal(value.locked.status,423);assert.ok(value.locked.elapsedMs>=4500&&value.locked.elapsedMs<12000);
    assert.equal(value.released.status,200);assert.equal(hash(value.released.bytes),value.released.body.sha256);
    assert.equal(JSON.parse(value.released.bytes).title,'P3 released');
  }
  return true;
}

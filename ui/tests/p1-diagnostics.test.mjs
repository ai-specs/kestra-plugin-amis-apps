import {test} from 'node:test';
import assert from 'node:assert/strict';
import {expectedDiagnostic,createCaseObservation,drainResponses} from '../scripts/p1-diagnostics.mjs';
const id='P1 PRODUCTION lost POST response outcome unknown';
const fault={source:'response-json',message:'Response JSON deadline exceeded',faultId:'p1-drop-one-response',faultRequestId:'real-network-1',requestIdentity:{caseId:id,method:'POST',path:'/company.p1/p1-async/apis/run'}};
test('P1 diagnostics keep late response errors in originating case sink', async () => {
  const old=createCaseObservation('old',[],[],[]);const next=createCaseObservation('next',[],[],[]);
  await Promise.resolve().then(()=>old.errors.push({message:'late failure'}));
  assert.equal(old.errors.length,1);assert.deepEqual(next.errors,[]);
});
test('P1 only bound one-response-drop can classify a response deadline as expected', () => {
  assert.equal(Boolean(expectedDiagnostic(fault,id)),true);
  for(const change of [{faultRequestId:undefined},{faultId:undefined},{requestIdentity:{...fault.requestIdentity,method:'GET'}},{requestIdentity:{...fault.requestIdentity,caseId:'other'}},{requestIdentity:{...fault.requestIdentity,path:'/api/v1/native'}}]) assert.equal(Boolean(expectedDiagnostic({...fault,...change},id)),false);
  assert.equal(Boolean(expectedDiagnostic(fault,'other case')),false);
});
test('P1 unexpected console and JSON errors remain failures', () => {
  for(const value of [{source:'console',message:'unexpected JS failure'},{source:'response-json',message:'invalid JSON'},{source:'response-json',message:'Response JSON deadline exceeded'},{source:'console',expectedHttp:401,message:'status of 503 (Service Unavailable)'}]) assert.equal(Boolean(expectedDiagnostic(value,id)),false);
});

test('P1 drain includes collectors added while an earlier response settles', async () => {
  const pending=new Set();let finishFirst;let finishLate;let drained=false;
  const first=new Promise(resolve=>{finishFirst=resolve});pending.add(first);
  first.then(()=>{
    pending.delete(first);
    const late=new Promise(resolve=>{finishLate=resolve});pending.add(late);
    late.then(()=>pending.delete(late));
  });
  const work=drainResponses(pending).then(value=>{drained=true;return value});
  finishFirst();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(drained,false,'A one-time snapshot would incorrectly finish here');
  finishLate();assert.deepEqual(await work,{batches:2,remaining:0});
});
test('P1 drain does not hide unexpected collector failures', async () => {
  await assert.rejects(drainResponses(new Set([Promise.reject(new Error('unknown body failure'))])),/unknown body failure/);
});

test('P1 drain has a deadline for a collector that never settles', async () => {
  await assert.rejects(drainResponses(new Set([new Promise(()=>{})]),10),/Response drain deadline exceeded/);
});

import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve,relative,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {root,sha256,sourceEvidence} from '../editor/scripts/p3-report.mjs';
import {checkProductionCase} from './p3-semantics.mjs';
import {createPublicKey,verify} from 'node:crypto';
export async function verifyPrivateIdentity(identity,directory){
  const proof=JSON.parse(await readFile(resolve(directory,'identity-'+identity.privateProofSha256+'-private.json')));
  assert.equal(sha256(JSON.stringify(proof)),identity.privateProofSha256);
  const header=JSON.parse(Buffer.from(proof.headerPart,'base64url')),claims=JSON.parse(Buffer.from(proof.payloadPart,'base64url'));
  assert.equal(header.alg,'RS256');assert.equal(verify('RSA-SHA256',Buffer.from(proof.headerPart+'.'+proof.payloadPart),
    createPublicKey({key:proof.key,format:'jwk'}),Buffer.from(proof.signature,'base64url')),true);
  assert.deepEqual({subject:claims.sub,issuer:claims.iss,audience:claims.aud,expiresAt:claims.exp},identity.signedProjection);
}
export async function checkP3(kind,jarSha256,base=resolve(root,'editor/reports')) {
  const manifestBytes=await readFile(resolve(root,'contracts/p3-cases.json'));
  const expected=JSON.parse(manifestBytes)[kind];
  const report=JSON.parse(await readFile(resolve(base,`p3-${kind}.json`)));
  assert.equal(report.schemaVersion,1);assert.equal(report.stage,'P3');assert.equal(report.passed,true);
  assert.match(report.runId,/^amis-p3-[a-f0-9]{10}$/);assert.notEqual(report.interrupted,true);
  assert.deepEqual(report.identityVerification,{method:'local-rs256-proof-reverification',runId:report.runId,caseCount:14});
  assert.equal(report.manifestSha256,sha256(manifestBytes));
  assert.equal(report.scope,kind==='transport'?'test-transport':'production-auth-storage-with-explicit-test-policy-cases');
  assert.deepEqual(report.stats,{expected:expected.length,passed:expected.length,failed:0,skipped:0,notRun:0});
  assert.deepEqual(report.cases.map(item=>item.id),expected);
  const source=await sourceEvidence();assert.equal(report.sourceCommit,source.sourceCommit);assert.equal(report.sourceSha256,source.sourceSha256);
  const host=JSON.parse(await readFile(resolve(root,'.integration/host-provenance.json')));
  assert.equal(report.hostImage,host.image);assert.equal(report.hostExecutableSha256,host.sha256);
  if(kind==='production') {
    assert.equal(report.jarSha256,jarSha256);assert.equal(report.sourceStable,true);
    assert.deepEqual(report.sourceAtStart,source);assert.deepEqual(report.sourceAtEnd,source);
    assert.equal(report.cleanup?.ownerVerified,true);assert.deepEqual(report.cleanup?.remaining,{containers:0,networks:0,volumes:0});
  } else assert.ok(report.jarSha256===null||report.jarSha256===jarSha256);
  for(const item of report.cases){
    assert.equal(item.status,'passed');assert.ok(item.evidence?.length);
    for(const entry of item.evidence){
      assert.ok(!isAbsolute(entry.path));const path=resolve(base,entry.path);const rel=relative(base,path);
      assert.ok(!rel.startsWith('..')&&!isAbsolute(rel));assert.equal(sha256(await readFile(path)),entry.sha256);
    }
    if(kind==='production'){
      const evidence=JSON.parse(await readFile(resolve(base,item.evidence[0].path)));
      assert.equal(evidence.runId,report.runId);
      checkProductionCase(evidence);
      assert.equal(evidence.caseId,item.id);assert.ok(evidence.identity?.signatureVerified);
      const testPolicy=['P3-P02-tree-management-scope','P3-P04-readonly-denial','P3-P05-runtime-only-denial','P3-P12-revoke-refresh-logout'].includes(item.id);
      assert.equal(evidence.authorizationMode,testPolicy?'explicit-test-policy':'A');
      if(testPolicy){assert.match(evidence.testPolicyJarSha256,/^[a-f0-9]{64}$/);assert.equal(evidence.realRbac,false);}
      if(/P0[4678]-|P13-/.test(item.id)){
        assert.ok(evidence.sideEffects?.observations?.length>=2);assert.ok(evidence.sideEffects.windowMs>=5000);
        assert.deepEqual(evidence.sideEffects.before,evidence.sideEffects.after);
      }
      if(item.id==='P3-P10-same-version-two-jvms')assert.equal(new Set(evidence.jvmContainerIds).size,2);
    }
  }
  return report;
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
  assert.match(process.argv[2],/^[a-f0-9]{64}$/);
  await checkP3('production',process.argv[2]);
  console.log('P3 exact production report verified; transport uses its independent frozen checker');
}

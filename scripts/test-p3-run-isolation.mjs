import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,readdir,rm,realpath} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {archiveReferenced} from './run-p3-production.mjs';
import {sha256} from '../editor/scripts/p3-report.mjs';
import {configureRun,writeP3Report} from '../editor/scripts/p3-report.mjs';
import {verifyPrivateIdentity} from './check-p3-report.mjs';
import {generateKeyPairSync,sign} from 'node:crypto';
test('archive copies only current run referenced evidence and rejects stale run/hash',async()=>{
 const root=await realpath(await mkdtemp(join(tmpdir(),'p3-isolation-')));
 try{
  const source=join(root,'source');await mkdir(source);const bytes=JSON.stringify({runId:'amis-p3-0123456789'});
  await writeFile(join(source,'current.json'),bytes);await writeFile(join(source,'old.json'),'old');
  const report={runId:'amis-p3-0123456789',cases:[{evidence:[{path:'current.json',sha256:sha256(bytes)}]}]};
  await archiveReferenced(report,source,join(root,'output'));assert.deepEqual((await readdir(join(root,'output'))).sort(),['current.json','p3-production.json']);
  await assert.rejects(archiveReferenced({...report,runId:'amis-p3-aaaaaaaaaa'},source,join(root,'stale')));
  await writeFile(join(source,'current.json'),'tampered');await assert.rejects(archiveReferenced(report,source,join(root,'tamper')));
 }finally{await rm(root,{recursive:true,force:true});}
});
test('interruption writes all fourteen statuses to the owned run directory',async()=>{
 const directory=await realpath(await mkdtemp(join(tmpdir(),'p3-interrupted-')));
 try{
  configureRun(directory);
  const report=await writeP3Report('production',[],{runId:'amis-p3-0123456789',interrupted:true});
  assert.equal(report.cases.length,14);assert.equal(report.stats.notRun,14);assert.equal(report.passed,false);
  assert.equal(JSON.parse(await readFile(join(directory,'p3-production.json'))).runId,'amis-p3-0123456789');
 }finally{await rm(directory,{recursive:true,force:true});}
});
test('local signature proof is cryptographically checked and bound to projected subject',async()=>{
 const directory=await realpath(await mkdtemp(join(tmpdir(),'p3-proof-')));
 try{
  const keys=generateKeyPairSync('rsa',{modulusLength:2048});
  const headerPart=Buffer.from(JSON.stringify({alg:'RS256'})).toString('base64url');
  const payloadPart=Buffer.from(JSON.stringify({sub:'reader',iss:'http://local',aud:'kestra-ui',exp:2000000000})).toString('base64url');
  const signature=sign('RSA-SHA256',Buffer.from(headerPart+'.'+payloadPart),keys.privateKey).toString('base64url');
  const proof={headerPart,payloadPart,signature,key:keys.publicKey.export({format:'jwk'})};
  const identity={privateProofSha256:sha256(JSON.stringify(proof)),signedProjection:{subject:'reader',issuer:'http://local',audience:'kestra-ui',expiresAt:2000000000}};
  await writeFile(join(directory,'identity-'+identity.privateProofSha256+'-private.json'),JSON.stringify(proof));
  await verifyPrivateIdentity(identity,directory);
  await assert.rejects(verifyPrivateIdentity({...identity,signedProjection:{...identity.signedProjection,subject:'forged'}},directory));
 }finally{await rm(directory,{recursive:true,force:true});}
});

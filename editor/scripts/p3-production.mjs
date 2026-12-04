import assert from 'node:assert/strict';
import {openNativeCode,readNativeCode,fillNativeCode} from '../tests/native-code.mjs';
import {assertNativeSchemaPreserved} from '../tests/native-schema.mjs';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {execFileSync} from 'node:child_process';
import {createPublicKey,verify,randomBytes,createHash} from 'node:crypto';
import {chromium,expect} from '@playwright/test';
import {root,sha256,sourceEvidence,writeP3Report,evidenceFile,configureRun} from './p3-report.mjs';
import {tableDigest,digest,queuePredicate} from '../../ui/scripts/side-effects.mjs';
import {holdDocumentLock} from './hold-lock.mjs';

const options=JSON.parse(await readFile(process.argv[2]));
assert.match(options.runId,/^amis-p3-[a-f0-9]{10}$/);configureRun(options.reportDirectory);
const sourceAtStart=await sourceEvidence();
const results=[];
async function jsonResponse(response){let timer;try{return await Promise.race([response.json(),new Promise((_done,reject)=>{timer=setTimeout(()=>reject(Error('HTTP response body exceeded 10 seconds')),10000);})]);}finally{clearTimeout(timer);}}
let browser,context,page,identity;
let stopping=false;
let savedRuntimeTitle;
let terminationReport;
process.on('SIGTERM',()=>{
  stopping=true;
  terminationReport=(async()=>{
    const sourceAtEnd=await sourceEvidence();
    await writeP3Report('production',[...results],{runId:options.runId,interrupted:true,jarSha256:options.jarSha256,
      sourceAtStart,sourceAtEnd,sourceStable:JSON.stringify(sourceAtStart)===JSON.stringify(sourceAtEnd)});
    await browser?.close();
  })();
});
const namespace='company.p3.team',flowId='editor-app',filePath='/pages/home.json';
const editorPath=`/${namespace}/${flowId}/editor`;
const fileUrl=(ns=namespace,path=filePath)=>`${options.baseUrl}/${namespace}/${flowId}/editor-api/file?${new URLSearchParams({namespace:ns,path})}`;
const relatedFileUrl=(targetNamespace='company.p3',path=filePath)=>`${options.baseUrl}/${namespace}/${flowId}/editor-api/related-file?${new URLSearchParams({sourcePath:filePath,namespace:targetNamespace,path})}`;
const original={...JSON.parse(await readFile(resolve(root,'examples/p3/home.json'))),title:'P3 production initial',
  definitions:{editorParent:{$ref:'nsfile://'+filePath}}};
const compose=args=>execFileSync('docker',['compose','-p',options.project,'-f',options.composePath,...args],{encoding:'utf8',maxBuffer:32*1024*1024});
const rows=sql=>JSON.parse(compose(['exec','-T','postgres','psql','-U','amis_p1','-d','amis_p1','-At','-c',sql]).trim());
async function ready(){
  const end=Date.now()+180000;
  while(Date.now()<end){try{if((await fetch(options.baseUrl+'/ping')).ok)return;}catch{}await new Promise(done=>setTimeout(done,500));}
  throw Error('Primary host readiness deadline exceeded');
}
async function verifySessionIdentity(username){
  const discovery=await jsonResponse(await page.request.get(options.baseUrl+'/.well-known/openid-configuration'));
  assert.equal(discovery.issuer,options.baseUrl);
  const jwks=await jsonResponse(await page.request.get(discovery.jwks_uri));
  for(const cookie of await context.cookies(options.baseUrl)){
    if(cookie.value.split('.').length!==3)continue;
    const [headerPart,payloadPart,signature]=cookie.value.split('.');
    let header,claims;try{header=JSON.parse(Buffer.from(headerPart,'base64url'));claims=JSON.parse(Buffer.from(payloadPart,'base64url'));}catch{continue;}
    if(header.alg!=='RS256'||claims.iss!==options.baseUrl||claims.sub!==username)continue;
    const key=jwks.keys.find(key=>key.kid===header.kid);assert.ok(key);
    assert.equal(verify('RSA-SHA256',Buffer.from(headerPart+'.'+payloadPart),createPublicKey({key,format:'jwk'}),Buffer.from(signature,'base64url')),true);
    assert.deepEqual(Array.isArray(claims.aud)?claims.aud:[claims.aud],['kestra-ui']);assert.ok(claims.exp*1000>Date.now());
    const proof={headerPart,payloadPart,signature,key};const proofHash=sha256(JSON.stringify(proof));
    await writeFile(resolve(options.directory,'identity-'+proofHash+'-private.json'),JSON.stringify(proof),{mode:0o600});
    return {subject:claims.sub,issuer:claims.iss,audience:claims.aud,expiresAt:claims.exp,algorithm:header.alg,signatureVerified:true,
      signedProjection:{subject:claims.sub,issuer:claims.iss,audience:claims.aud,expiresAt:claims.exp},privateProofSha256:proofHash};
  }
  throw Error('No verified production identity for expected subject');
}
async function signIn(target=editorPath,username=options.username){
  await context?.close();context=await browser.newContext({viewport:{width:1440,height:1000},locale:'en-US'});page=await context.newPage();
  page.setDefaultTimeout(15000);page.setDefaultNavigationTimeout(45000);
  await page.goto(options.baseUrl+target);
  await page.locator('input[name="username"]').fill(username);
  await page.locator('input[name="password"]').fill(options.password);
  await page.locator('button[type="submit"]').click();
  await page.waitForURL(url=>url.pathname===target,{timeout:45000});
  const discovery=await (await page.request.get(options.baseUrl+'/.well-known/openid-configuration')).json();
  assert.equal(discovery.issuer,options.baseUrl);
  const jwks=await (await page.request.get(discovery.jwks_uri)).json();
  for(const cookie of await context.cookies(options.baseUrl)){
    if(cookie.value.split('.').length!==3)continue;
    try{
      const [headerPart,payloadPart,signature]=cookie.value.split('.');
      const header=JSON.parse(Buffer.from(headerPart,'base64url')),claims=JSON.parse(Buffer.from(payloadPart,'base64url'));
      if(header.alg!=='RS256'||claims.iss!==options.baseUrl||claims.sub!==username)continue;
      const key=jwks.keys.find(key=>key.kid===header.kid);assert.ok(key);
      assert.equal(verify('RSA-SHA256',Buffer.from(headerPart+'.'+payloadPart),createPublicKey({key,format:'jwk'}),Buffer.from(signature,'base64url')),true);
      assert.ok((Array.isArray(claims.aud)?claims.aud:[claims.aud]).includes('kestra-ui'));
      assert.ok(claims.exp*1000>Date.now());
      const proof={headerPart,payloadPart,signature,key};
      const proofPath=resolve(options.directory,'identity-'+sha256(JSON.stringify(proof))+'-private.json');
      await writeFile(proofPath,JSON.stringify(proof),{mode:0o600});
      identity={subject:claims.sub,issuer:claims.iss,audience:claims.aud,expiresAt:claims.exp,algorithm:header.alg,
        signatureVerified:true,signedProjection:{subject:claims.sub,issuer:claims.iss,audience:claims.aud,expiresAt:claims.exp},
        privateProofSha256:sha256(JSON.stringify(proof))};
      return;
    }catch(error){if(error.code==='ERR_ASSERTION')throw error;}
  }
  throw Error('No independently verified production ID token');
}
async function csrf(){
  const token=await page.locator('meta[name="csrf-token"]').getAttribute('content');assert.ok(token);return token;
}
async function extraSession(){
  const previous={context,page,identity};context=undefined;
  try{await signIn();return {context,page,identity};}
  finally{context=previous.context;page=previous.page;identity=previous.identity;}
}
async function raceEditors(evidence,secondOrigin){
  const other=await extraSession();
  try{
    await page.goto(options.baseUrl+editorPath);
    if(secondOrigin){
      await other.page.goto(secondOrigin+editorPath);
      if(await other.page.locator('input[name="username"]').isVisible()){
        await other.page.locator('input[name="username"]').fill(options.username);await other.page.locator('input[name="password"]').fill(options.password);
        await other.page.locator('button[type="submit"]').click();await other.page.waitForURL(url=>url.pathname===editorPath,{timeout:45000});
        await other.page.goto(secondOrigin+editorPath);
      }
      await expect(other.page).toHaveTitle('AMIS Editor');
    }
    const receipts=[];
    for(const target of [page,other.page]){
      const cdp=await target.context().newCDPSession(target);await cdp.send('Network.enable');
      const events=[];cdp.on('Network.responseReceived',event=>{if(event.response.url.includes('/editor-api/file'))events.push({kind:'response',...event});});
      cdp.on('Network.loadingFinished',event=>events.push({kind:'finished',...event}));
      cdp.on('Network.loadingFailed',event=>events.push({kind:'failed',...event}));
      receipts.push({cdp,events});
    }
    const opened=[];
    for(const target of [page,other.page]){
      await target.getByRole('button',{name:'Reload',exact:true}).click();
      await expect(target.locator('input[name="title"]')).toBeVisible();
      await openNativeCode(target);
      const content=await target.request.get((target===page?options.baseUrl:(secondOrigin||options.baseUrl))+new URL(fileUrl()).pathname+new URL(fileUrl()).search);
      assert.equal(content.status(),200);opened.push(await content.json());
    }
    assert.equal(opened[0].etag,opened[1].etag);
    const phase=secondOrigin?'two-jvms':'two-sessions';
    const submitted=opened.map((file,index)=>{const title='P3 '+phase+' winner '+index;assert.notEqual(JSON.parse(file.text).title,title);return JSON.stringify({...JSON.parse(file.text),title});});
    for(const [index,target] of [page,other.page].entries())await fillNativeCode(target,submitted[index]);
    for(const [index,target] of [page,other.page].entries()){
      await expect(target.getByRole('button',{name:'Reload',exact:true})).toBeEnabled();
      submitted[index]=await readNativeCode(target);
      assert.equal(JSON.parse(submitted[index]).title,'P3 '+phase+' winner '+index);
    }
    for(const target of [page,other.page])await expect(target.getByRole('button',{name:'Save',exact:true})).toBeEnabled();
    const responses=await Promise.all([page,other.page].map(async target=>{
      const [response]=await Promise.all([
        target.waitForResponse(response=>response.request().method()==='PUT'&&new URL(response.url()).pathname.endsWith('/editor-api/file'),{timeout:15000}),
        target.getByRole('button',{name:'Save',exact:true}).click()
      ]);return response;
    }));
    const values=[];
    for(const [index,response]of responses.entries()){
      const headers=await response.allHeaders();
      const value={index,method:'PUT',url:response.url(),status:response.status(),headers:Object.fromEntries(Object.entries(headers)
        .filter(([key])=>['content-type','content-length','transfer-encoding','connection'].includes(key))),
        ifMatch:response.request().headers()['if-match'],requestBody:response.request().postData()};
      value.beforeClickCode=submitted[index];assertNativeSchemaPreserved(value.requestBody,submitted[index]);
      values.push(value);evidence.responses=values;
      console.log('P3 concurrent response index='+index+' status='+value.status+' length='+headers['content-length']);
      try{value.body=await jsonResponse(response);value.bodySource='playwright-response';}
      catch(error){
        value.bodyReadError=error.message;
        const receipt=receipts[index].events.findLast(event=>event.kind==='response'&&event.response.status===value.status);
        assert.ok(receipt,'Missing exact CDP response receipt');
        value.cdpReceipt={requestId:receipt.requestId,status:receipt.response.status,url:receipt.response.url,
          terminal:receipts[index].events.filter(event=>event.requestId===receipt.requestId&&event.kind!=='response')};
        const raw=await receipts[index].cdp.send('Network.getResponseBody',{requestId:receipt.requestId});
        value.body=JSON.parse(raw.base64Encoded?Buffer.from(raw.body,'base64').toString():raw.body);value.bodySource='cdp-exact-request-id';
      }
      value.bodySha256=sha256(JSON.stringify(value.body));
    }
    assert.deepEqual(values.map(item=>item.status).sort((a,b)=>a-b),[200,412]);
    assert.equal(values[0].ifMatch,values[1].ifMatch);
    const winner=values.find(item=>item.status===200),loser=values.find(item=>item.status===412);
    const bytes=await nativeBytes();assert.equal(bytes.toString(),winner.requestBody);assert.equal(sha256(bytes),winner.body.sha256);
    assert.equal(await readNativeCode([page,other.page][loser.index]),loser.requestBody);
    evidence.loserDraft=await readNativeCode([page,other.page][loser.index]);
    evidence.responses=values;evidence.winnerIndex=winner.index;evidence.savedBytes={text:bytes.toString(),sha256:sha256(bytes)};
    evidence.identities=[identity,other.identity];evidence.sameOpenedVersion=opened[0].etag;
  }finally{await other.context.close();}
}
async function nativeBytes(){
  const response=await page.request.get(options.baseUrl+`/api/v1/main/namespaces/${namespace}/files?${new URLSearchParams({path:filePath})}`);
  assert.equal(response.status(),200);return response.body();
}
async function snapshot(){
  const tables=['flows','executions','execution_queued','namespace_file_metadata','kv_metadata','execution_outputs','queues'];
  const database={};
  for(const table of tables)database[table]=tableDigest(rows(`SELECT COALESCE(json_agg(row_to_json(t)),'[]'::json) FROM ${table} t${table==='queues'?' WHERE '+queuePredicate:''}`));
  const storage=compose(['exec','-T','kestra','sh','-c','find /app/storage -type f -exec sha256sum {} +']).trim().split('\n').filter(Boolean).sort();
  return {database,storageSha256:digest(storage)};
}
async function deniedEffects(operation){
  let before=await snapshot();
  await new Promise(done=>setTimeout(done,300));
  let stable=await snapshot();
  for(let index=0;index<10&&JSON.stringify(before)!==JSON.stringify(stable);index++){
    before=stable;await new Promise(done=>setTimeout(done,300));stable=await snapshot();
  }
  assert.deepEqual(stable,before,'Business inventory did not stabilize before denial');
  const responses=await operation();
  const start=Date.now(),observations=[];
  do{
    const after=await snapshot();assert.deepEqual(after,before,'Denied operation changed business state');
    observations.push({elapsedMs:Date.now()-start,sources:after});
    if(Date.now()-start>=5000)break;
    await new Promise(done=>setTimeout(done,500));
  }while(true);
  return {responses,sideEffects:{before,after:observations.at(-1).sources,observations,windowMs:observations.at(-1).elapsedMs,
    coverage:{database:'six-full-business-tables-and-queue-content-offset',storage:'whole-test-volume-hashes',queue:'all-except-exact-identity-free-vnode-coordination'}}};
}
async function deniedCreation(targetNamespace,token){
  return deniedEffects(async()=>{
    const responses=[];
    for(const kind of ['file','directory']){
      const path=kind==='file'?'/denied-create.json':'/denied-folder';
      const url=`${options.baseUrl}/${namespace}/${flowId}/editor-api/${kind}?`+new URLSearchParams({namespace:targetNamespace,path});
      const response=await page.request.post(url,{headers:{'Content-Type':'application/json',...(token?{'X-CSRF-TOKEN':token}:{})},data:JSON.stringify({type:'page',body:[]})});
      assert.equal(response.status(),403);
      responses.push({method:'POST',kind,targetNamespace,path,status:response.status()});
    }
    return responses;
  });
}
async function run(id,operation){
  if(stopping||options.caseIds&&!options.caseIds.includes(id))return;
  const evidence={runId:options.runId,caseId:id,authorizationMode:'A',realRbac:false,identity,requests:[],responses:[]};
  let status='passed',error;
  try{await operation(evidence);}catch(failure){status='failed';error=failure.message;console.error(id+': '+failure.message);
    if(page&&!page.isClosed()){
      const current=new URL(page.url());evidence.failureDocument={origin:current.origin,path:current.pathname};
      await mkdir(resolve(options.directory,'private'),{recursive:true});
      await writeFile(resolve(options.directory,'private',id+'-failure.html'),await page.content(),{mode:0o600});
    }
  }
  const attachment=await evidenceFile(id,{...evidence,...(error?{error}:{})});
  results.push({id,status,evidence:[attachment],...(error?{error}:{})});
  console.log(id+': '+status);
}
async function policyPhase(){
  savedRuntimeTitle=JSON.parse(await nativeBytes()).title;
  await context?.close();
  compose(['stop','secondary','kestra']);
  const configuration=JSON.parse(await readFile(options.composePath));
  const host=configuration.services.kestra,settings=JSON.parse(host.environment.KESTRA_CONFIGURATION);
  settings.kestra.rbac={enabled:true,typed:{enabled:true},evaluation:{enabled:true},'application-groups':{enabled:false}};
  settings.amis={p3:{'test-policy':true,'test-password':options.password}};
  host.environment.KESTRA_CONFIGURATION=JSON.stringify(settings);
  host.volumes.push(`${options.probe.jar}:/app/libs/kestra-rbac-authorizer.jar:ro`);
  await writeFile(options.composePath,JSON.stringify(configuration),{mode:0o600});
  compose(['up','-d','--force-recreate','kestra']);await ready();
  const accounts=rows("SELECT COALESCE(json_agg(username ORDER BY username),'[]'::json) FROM oidc_user WHERE username IN ('p3-reader','p3-runtime','p3-revoked')");
  assert.deepEqual(accounts,['p3-reader','p3-revoked','p3-runtime'],'Explicit test policy users were not created by loaded startup bean');
  console.log('P3 explicit test policy loaded in registered classpath slot; three production test accounts exist');
  await signIn();
}
function audit(){
  return compose(['exec','-T','kestra','cat','/tmp/p3-policy-audit.ndjson']).trim().split('\n').filter(Boolean).map(line=>JSON.parse(line));
}
function policyEvidence(evidence){evidence.authorizationMode='explicit-test-policy';evidence.testPolicyJarSha256=options.probe.sha256;evidence.realRbac=false;evidence.identity=identity;
 evidence.storageBackend='formal NamespaceFactory/NamespaceFileBackend; probe decorator only logs method invocation and delegates unchanged';
 evidence.auditReceipt={readSucceeded:true,totalEnd:audit().length,observed:evidence.audit?.length??null};}
try{
  await ready();console.log('P3 primary production host is responding');
  browser=await chromium.launch({channel:'chromium'});
  await signIn('/ui/main/dashboards');
  const headers={'X-CSRF-TOKEN':(await context.cookies()).find(cookie=>['csrfToken','__Host-csrfToken'].includes(cookie.name))?.value};
  assert.ok(headers['X-CSRF-TOKEN']);
  const flow={id:flowId,namespace,tasks:[{id:'value',type:'io.kestra.plugin.core.debug.Return',format:'P3'}],triggers:[
    {id:'page',type:'io.kestra.plugin.amis.apps.PageTrigger',pageId:'home',schema:'nsfile:///pages/home.json'},
    {id:'api',type:'io.kestra.plugin.amis.apps.ApiTrigger',apiId:'run'}]};
  const created=await page.request.post(options.baseUrl+'/api/v1/main/flows',{headers:{...headers,'Content-Type':'application/x-yaml'},data:JSON.stringify(flow)});
  assert.equal(created.status(),200,'Flow preparation failed');
  const saved=await page.request.post(options.baseUrl+`/api/v1/main/namespaces/${namespace}/files?${new URLSearchParams({path:filePath})}`,{
    headers,multipart:{fileContent:{name:'home.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(original))}}});
  assert.equal(saved.status(),200,'Namespace file preparation failed');
  assert.deepEqual(await nativeBytes(),Buffer.from(JSON.stringify(original)),'Seed file bytes differ from uploaded JSON');
  const parentSeed=await page.request.post(options.baseUrl+'/api/v1/main/namespaces/company.p3/files?'+new URLSearchParams({path:filePath}),{
    headers,multipart:{fileContent:{name:'home.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({...original,title:'P3 parent original'}))}}});
  assert.equal(parentSeed.status(),200);
  for(const name of ['other','outside']){
    const seeded=await page.request.post(options.baseUrl+`/api/v1/main/namespaces/${namespace}/files?`+new URLSearchParams({path:`/pages/${name}.json`}),{
      headers,multipart:{fileContent:{name:name+'.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({...original,title:name}))}}});assert.equal(seeded.status(),200);
  }
  await run('P3-P01-login-direct-refresh',async evidence=>{
    await signIn();evidence.identity=identity;
    await expect(page).toHaveTitle('AMIS Editor');
    await page.reload();await expect(page.getByRole('button',{name:'Reload',exact:true})).toBeVisible();
    assert.equal(new URL(page.url()).pathname,editorPath);
    evidence.finalPath=editorPath;evidence.refreshed=true;
  });
  await run('P3-P03-save-render-readback',async evidence=>{
    await page.goto(options.baseUrl+editorPath);await page.getByRole('button',{name:'Reload',exact:true}).click();
    const current=await jsonResponse(await page.request.get(fileUrl(),{timeout:10000}));
    const diagnostic=await page.request.put(fileUrl(),{timeout:10000,headers:{'Content-Type':'application/json',
      'X-CSRF-TOKEN':await csrf(),'If-Match':current.etag},data:JSON.stringify({...original,title:'P3 direct HTTP diagnostic'})});
    let bodyTimer;
    const diagnosticText=await Promise.race([diagnostic.text(),new Promise((_done,reject)=>{bodyTimer=setTimeout(()=>reject(Error('Diagnostic HTTP entity exceeded 10 seconds')),10000);})]).finally(()=>clearTimeout(bodyTimer));
    evidence.directDiagnostic={status:diagnostic.status(),body:diagnosticText};
    console.log('P3 direct PUT diagnostic status='+diagnostic.status()+' body='+diagnosticText);
    assert.equal(diagnostic.status(),200,'Direct authenticated conditional save failed before UI test');
    await page.reload();await page.getByRole('button',{name:'Reload',exact:true}).click();
    await page.getByRole('heading',{name:'P3 direct HTTP diagnostic',exact:true}).click();
    await expect(page.locator('input[name="title"]')).toBeVisible();
    await page.locator('input[name="title"]').fill('P3 production UI saved');await page.locator('input[name="title"]').press('Tab');
    await expect(page.getByRole('heading',{name:'P3 production UI saved',exact:true})).toBeVisible();
    await expect(page.getByRole('button',{name:'Save',exact:true})).toBeEnabled();
    const [response]=await Promise.all([
      page.waitForResponse(response=>response.request().method()==='PUT'&&new URL(response.url()).pathname===new URL(fileUrl()).pathname,{timeout:15000}),
      page.getByRole('button',{name:'Save',exact:true}).click()
    ]);
    evidence.responseStatus=response.status();const responseHeaders=await response.allHeaders();
    evidence.responseHeaders=Object.fromEntries(Object.entries(responseHeaders).filter(([key])=>['content-type','content-length','transfer-encoding','x-amis-error-code'].includes(key)));
    const body=await jsonResponse(response);evidence.responses=[{method:'PUT',path:new URL(response.url()).pathname,status:response.status(),body}];
    assert.equal(response.status(),200);
    const bytes=await nativeBytes();assert.equal(sha256(bytes),body.sha256);assert.equal(JSON.parse(bytes).title,'P3 production UI saved');
    const savedSchema=JSON.parse(bytes),savedForm=Array.isArray(savedSchema.body)?savedSchema.body.find(item=>item.id==='form-greeting'):savedSchema.body;
    assert.equal(savedForm.api,original.body.api);
    assert.deepEqual(savedForm.actions.map(({id,...action})=>action),original.body.actions);
    evidence.responses=[{method:'PUT',path:new URL(response.url()).pathname,status:200,body}];
    evidence.savedBytes={sha256:sha256(bytes),text:bytes.toString('utf8')};
    await page.goto(options.baseUrl+`/${namespace}/${flowId}/pages/home`);
    await expect(page.getByRole('heading',{name:'P3 production UI saved',exact:true})).toBeVisible();
    evidence.renderedTitle='P3 production UI saved';evidence.identity=identity;
    await page.goto(options.baseUrl+editorPath);
    await page.getByRole('button',{name:'Files',exact:true}).click();
    await expect(page.getByRole('button',{name:'New file',exact:true})).toHaveCount(0);
    await expect(page.getByRole('button',{name:'New folder',exact:true})).toHaveCount(0);
    const created=[];
    for(const [kind,target] of [['file','/created-page.json'],['directory','/created-folder']]){
      const response=await page.request.post(`${options.baseUrl}/${namespace}/${flowId}/editor-api/${kind}?`+new URLSearchParams({namespace,path:target}),{headers:{'Content-Type':'application/json','X-CSRF-TOKEN':await csrf()},data:JSON.stringify({type:'page',body:[]})});
      assert.equal(response.status(),201);
      await page.reload();await page.getByRole('button',{name:'Files',exact:true}).click();
      await expect(page.getByRole('treeitem',{name:(kind==='directory'?'▸ ':'')+target,exact:true})).toBeVisible();
      if(kind==='file'){
        const read=await page.request.get(fileUrl(namespace,target));assert.equal(read.status(),200);
        const actual=await read.json();assert.equal(JSON.parse(actual.text).type,'page');
        const native=await page.request.get(options.baseUrl+`/api/v1/main/namespaces/${namespace}/files?`+new URLSearchParams({path:target}));
        assert.equal(native.status(),200);assert.equal(sha256(await native.body()),actual.sha256);
        created.push({kind,path:target,status:201,readbackSha256:actual.sha256,transport:'authenticated-http-api'});
      }else created.push({kind,path:target,status:201,treeVisible:true,transport:'authenticated-http-api'});
      const duplicate=await page.request.post(`${options.baseUrl}/${namespace}/${flowId}/editor-api/${kind}?`+new URLSearchParams({namespace,path:target}),{headers:{'Content-Type':'application/json','X-CSRF-TOKEN':await csrf()},data:JSON.stringify({type:'page',body:[]})});
      assert.equal(duplicate.status(),409);created.at(-1).duplicateStatus=409;
    }
    evidence.created=created;
  });
  await run('P3-P08-csrf-denial',async evidence=>{
    await page.goto(options.baseUrl+editorPath);
    const opened=await page.request.get(fileUrl());assert.equal(opened.status(),200);const file=await opened.json();
    const observed=await deniedEffects(async()=>{
      const results=[];
      for(const token of [null,'invalid-p3-token']){
        const response=await page.request.put(fileUrl(),{headers:{'Content-Type':'application/json','If-Match':file.etag,...(token?{'X-CSRF-TOKEN':token}:{})},data:JSON.stringify({...original,title:'must-not-save'})});
        assert.equal(response.status(),403);results.push({method:'PUT',path:new URL(fileUrl()).pathname,status:response.status(),csrf:token?'invalid':'missing'});
      }
      return results;
    });
    Object.assign(evidence,observed);evidence.identity=identity;
    evidence.creationMissingCsrf=await deniedCreation(namespace,null);
    evidence.creationInvalidCsrf=await deniedCreation(namespace,'invalid-p3-token');
  });
  await run('P3-P06-parent-write-denial',async evidence=>{
    await page.goto(options.baseUrl+editorPath);
    const savedSource=await nativeBytes();assert.equal(JSON.parse(savedSource).definitions.editorParent.$ref,'nsfile://'+filePath);
    const direct=await page.request.get(fileUrl('company.p3'));assert.equal(direct.status(),403);
    const parentTree=await page.request.get(options.baseUrl+`/${namespace}/${flowId}/editor-api/tree?`+new URLSearchParams({namespace:'company.p3',path:'/'}));assert.equal(parentTree.status(),403);
    const relatedUrl=relatedFileUrl();
    const unreferencedUrl=new URL(relatedUrl);unreferencedUrl.searchParams.set('path','/unreferenced.json');
    const unreferenced=await page.request.get(unreferencedUrl.href);
    assert.equal(unreferenced.status(),403);
    if(await page.getByRole('button',{name:'Files',exact:true}).getAttribute('aria-expanded')==='false')await page.getByRole('button',{name:'Files',exact:true}).click();
    const related=page.getByRole('tree',{name:'Related resources',exact:true}).getByRole('treeitem',{name:'company.p3'+filePath,exact:true});
    const pending=page.waitForResponse(response=>response.request().method()==='GET'&&response.url()===relatedUrl);
    await related.click();const opened=await pending;assert.equal(opened.status(),200);const parent=await opened.json();
    assert.equal(parent.readonly,true);assert.equal(parent.canWrite,false);
    await expect(page.locator('.ae-CodePanel.readonly-code textarea.inputarea')).toBeVisible();
    const sourceBefore=await readNativeCode(page);
    await page.locator('.ae-CodePanel textarea.inputarea').focus();await page.keyboard.type('not allowed');
    const sourceAfter=await readNativeCode(page);assert.equal(sourceAfter,sourceBefore);await expect(page.getByRole('button',{name:'Save',exact:true})).toBeDisabled();
    evidence.parentBoundary={directRead:403,parentTree:403,unreferenced:403,relatedRead:200,sourcePath:filePath,targetNamespace:'company.p3',targetPath:filePath,
      sourceDocument:{text:savedSource.toString(),sha256:sha256(savedSource)},readonlyCodeBefore:sourceBefore,readonlyCodeAfter:sourceAfter,readonlyCodeUnchanged:true};
    const token=await csrf();
    Object.assign(evidence,await deniedEffects(async()=>{
      const response=await page.request.put(fileUrl('company.p3'),{headers:{'Content-Type':'application/json','X-CSRF-TOKEN':token,'If-Match':parent.etag},data:JSON.stringify({...original,title:'must-not-overwrite-parent'})});
      const body=await jsonResponse(response);assert.equal(response.status(),403);
      return [{method:'PUT',targetNamespace:'company.p3',path:filePath,status:response.status(),body}];
    }));evidence.identity=identity;evidence.openedParent=parent;
    evidence.creationParentDenied=await deniedCreation('company.p3',token);
    evidence.relatedWriteDenied=await deniedEffects(async()=>{
      const response=await page.request.put(relatedUrl,{headers:{'X-CSRF-TOKEN':token,'Content-Type':'application/json'},data:'{}'});
      assert.ok([403,404,405].includes(response.status()));return [{method:'PUT',path:new URL(relatedUrl).pathname,status:response.status()}];
    });
    evidence.relatedWriteStatus=evidence.relatedWriteDenied.responses[0].status;
  });
  await run('P3-P07-target-substitution-denial',async evidence=>{
    const token=await csrf();
    Object.assign(evidence,await deniedEffects(async()=>{
      const observed=[];
      for(const [ns,path,status] of [['other.p3',filePath,403],[namespace,'/../outside.json',400]]){
        const response=await page.request.put(fileUrl(ns,path),{headers:{'Content-Type':'application/json','X-CSRF-TOKEN':token,'If-Match':'"'+'0'.repeat(64)+'"'},data:JSON.stringify(original)});
        const body=await jsonResponse(response);assert.equal(response.status(),status);observed.push({method:'PUT',targetNamespace:ns,path,status:response.status(),body});
      }
      return observed;
    }));evidence.identity=identity;
  });
  await run('P3-P13-invalid-save-no-effects',async evidence=>{
    const opened=await (await page.request.get(fileUrl())).json(),token=await csrf();
    Object.assign(evidence,await deniedEffects(async()=>{
      const observed=[];
      for(const [body,version,status] of [['{"type":',opened.etag,400],['{"type":"form"}',opened.etag,400],['{"type":"page","type":"page"}',opened.etag,400],
        [JSON.stringify(original),null,428],[JSON.stringify(original),'*',400]]){
        const response=await page.request.put(fileUrl(),{headers:{'Content-Type':'application/json','X-CSRF-TOKEN':token,...(version?{'If-Match':version}:{})},data:body});
        const raw=await jsonResponse(response);assert.equal(response.status(),status);observed.push({method:'PUT',path:filePath,status:response.status(),requestBody:body,body:raw});
      }
      return observed;
    }));evidence.identity=identity;
  });
  await run('P3-P11-external-change-before-save',async evidence=>{
    const old=await (await page.request.get(fileUrl())).json(),token=await csrf();
    const external=JSON.stringify({...original,title:'P3 external native change'});
    const replaced=await page.request.post(options.baseUrl+`/api/v1/main/namespaces/${namespace}/files?${new URLSearchParams({path:filePath})}`,{
      headers:{'X-CSRF-TOKEN':token},multipart:{fileContent:{name:'home.json',mimeType:'application/json',buffer:Buffer.from(external)}}});
    assert.equal(replaced.status(),200);assert.equal((await nativeBytes()).toString(),external);
    Object.assign(evidence,await deniedEffects(async()=>{
      const response=await page.request.put(fileUrl(),{headers:{'Content-Type':'application/json','X-CSRF-TOKEN':token,'If-Match':old.etag},data:JSON.stringify({...original,title:'stale-editor-must-not-save'})});
      const body=await jsonResponse(response);assert.equal(response.status(),412);return [{method:'PUT',path:filePath,status:412,body}];
    }));evidence.external={status:200,bytes:external,sha256:sha256(external)};evidence.staleVersion=old.etag;evidence.identity=identity;
  });
  await run('P3-P09-same-version-two-sessions',async evidence=>{await raceEditors(evidence);evidence.identity=identity;});
  await run('P3-P10-same-version-two-jvms',async evidence=>{
    compose(['up','-d','secondary']);
    const deadline=Date.now()+90000;let responded=false;
    while(Date.now()<deadline){try{if((await fetch(options.secondaryUrl+'/ping')).ok){responded=true;break;}}catch{}await new Promise(done=>setTimeout(done,500));}
    assert.equal(responded,true,'Secondary JVM readiness deadline exceeded');
    evidence.jvmContainerIds=['kestra','secondary'].map(service=>compose(['ps','-q',service]).trim());
    assert.equal(new Set(evidence.jvmContainerIds).size,2);
    await raceEditors(evidence,options.secondaryUrl);evidence.identity=identity;
  });
  await run('P3-P14-lock-timeout-release',async evidence=>{
    await page.goto(options.baseUrl+editorPath);const opened=await jsonResponse(await page.request.get(fileUrl()));
    const token=await csrf();const release=await holdDocumentLock(options);
    try{
      const started=Date.now();const response=await page.request.put(fileUrl(),{timeout:15000,headers:{'Content-Type':'application/json','X-CSRF-TOKEN':token,'If-Match':opened.etag},data:JSON.stringify({...original,title:'P3 locked'})});
      const body=await jsonResponse(response);assert.equal(response.status(),423);evidence.locked={status:423,body,elapsedMs:Date.now()-started};
      assert.ok(evidence.locked.elapsedMs>=4500&&evidence.locked.elapsedMs<12000);
    }finally{await release();}
    const response=await page.request.put(fileUrl(),{timeout:15000,headers:{'Content-Type':'application/json','X-CSRF-TOKEN':token,'If-Match':opened.etag},data:JSON.stringify({...original,title:'P3 released'})});
    const body=await jsonResponse(response);assert.equal(response.status(),200);assert.equal(JSON.parse(await nativeBytes()).title,'P3 released');
    evidence.released={status:200,body,bytes:(await nativeBytes()).toString()};evidence.identity=identity;
  });
  if(!options.caseIds||options.caseIds.some(id=>['P3-P02-tree-management-scope','P3-P04-readonly-denial','P3-P05-runtime-only-denial','P3-P12-revoke-refresh-logout'].includes(id))){
    await policyPhase();
    await run('P3-P02-tree-management-scope',async evidence=>{
      await signIn(editorPath,'p3-reader');const before=audit().length;
      await page.getByRole('button',{name:'Files',exact:true}).click();
      const url=options.baseUrl+`/${namespace}/${flowId}/editor-api/tree?`+new URLSearchParams({namespace,path:'/pages'});
      const response=await page.request.get(url);const body=await jsonResponse(response);
      evidence.responses=[{method:'GET',path:new URL(url).pathname,status:response.status(),body}];
      evidence.audit=audit().slice(before);
      assert.equal(response.status(),200);
      assert.deepEqual(body.map(item=>item.path),['/pages/home.json']);
      evidence.responses=[{method:'GET',path:new URL(url).pathname,status:200,body}];
      evidence.seededPaths=['/pages/home.json','/pages/other.json','/pages/outside.json'];
      evidence.readIds=['/pages/home.json'];evidence.listScope='complete-namespace-all-ids';
      evidence.audit=audit().slice(before);assert.ok(evidence.audit.some(item=>item.operation.startsWith('NAMESPACE_FILE:READ')));
      assert.ok(evidence.audit.some(item=>item.operation.startsWith('NAMESPACE_FILE:LIST')));
      evidence.rootTree=await page.getByRole('tree',{name:'Files',exact:true}).innerText();
      evidence.rootResponse=await jsonResponse(await page.request.get(options.baseUrl+`/${namespace}/${flowId}/editor-api/tree?`+new URLSearchParams({namespace,path:'/'})));
      evidence.metadata=rows("SELECT COALESCE(json_agg(row_to_json(t)),'[]'::json) FROM namespace_file_metadata t WHERE value->>'namespace'='company.p3.team'");
      await page.getByRole('tree',{name:'Files',exact:true}).getByRole('treeitem',{name:'▸ '+filePath.slice(0,filePath.lastIndexOf('/')),exact:true}).click();
      await expect(page.getByRole('tree',{name:'Files',exact:true}).getByRole('treeitem',{name:filePath,exact:true})).toBeVisible();
      evidence.expandedTree=await page.getByRole('tree',{name:'Files',exact:true}).innerText();
      await page.getByRole('tree',{name:'Files',exact:true}).getByRole('treeitem',{name:filePath,exact:true}).click();
      await expect(page.locator('input[name="title"]')).toBeVisible();evidence.treeNavigation={expanded:'/pages',opened:filePath};
      const openedFile=await jsonResponse(await page.request.get(fileUrl()));
      evidence.actualOpen={path:filePath,title:await page.locator('input[name="title"]').inputValue(),canWrite:openedFile.canWrite};
      assert.ok(evidence.rootResponse.some(entry=>entry.directory&&entry.path==='/pages'));
      policyEvidence(evidence);
      await signIn(editorPath,'p3-runtime');
      const auditBefore=audit().length;
      const deniedList=await page.request.get(url);const deniedBody=await jsonResponse(deniedList);
      assert.equal(deniedList.status(),403);const afterAudit=audit();const deniedAudit=afterAudit.slice(auditBefore);
      assert.ok(!deniedAudit.some(item=>item.kind==='namespace'));
      evidence.noList={identity, status:403,body:deniedBody,audit:deniedAudit,auditReceipt:{readSucceeded:true,start:auditBefore,end:afterAudit.length}};
    });
    await run('P3-P04-readonly-denial',async evidence=>{
      await signIn(editorPath,'p3-reader');const response=await page.request.get(fileUrl());const opened=await jsonResponse(response);
      assert.equal(response.status(),200);assert.equal(opened.canWrite,false);
      await page.getByRole('button',{name:'Reload',exact:true}).click();await expect(page.getByRole('button',{name:'Save',exact:true})).toBeDisabled();
      const before=audit().length;const token=await csrf();
      Object.assign(evidence,await deniedEffects(async()=>{
        const denied=await page.request.put(fileUrl(),{headers:{'Content-Type':'application/json','X-CSRF-TOKEN':token,'If-Match':opened.etag},data:JSON.stringify({...original,title:'reader-must-not-save'})});
        const body=await jsonResponse(denied);assert.equal(denied.status(),403);return [{method:'PUT',path:filePath,status:403,body}];
      }));evidence.creationPermissionDenied=await deniedCreation(namespace,token);
      evidence.relatedPermissionDenied=await deniedEffects(async()=>{
        const response=await page.request.get(relatedFileUrl());assert.equal(response.status(),403);
        return [{method:'GET',path:new URL(relatedFileUrl()).pathname,status:403}];
      });
      evidence.audit=audit().slice(before);assert.ok(!evidence.audit.some(item=>item.kind==='namespace'&&item.operation.includes('putFile')));policyEvidence(evidence);
    });
    await run('P3-P05-runtime-only-denial',async evidence=>{
      await signIn(editorPath,'p3-runtime');
      await page.goto(options.baseUrl+`/${namespace}/${flowId}/pages/home`);
      const currentTitle=savedRuntimeTitle;
      await expect(page.getByRole('heading',{name:currentTitle,exact:true})).toBeVisible();
      evidence.runtimePositive={path:new URL(page.url()).pathname,title:currentTitle,visible:true};
      await page.goto(options.baseUrl+editorPath);
      const before=audit().length;evidence.auditStart=before;
      Object.assign(evidence,await deniedEffects(async()=>{
        const response=await page.request.get(fileUrl());const body=await jsonResponse(response);assert.equal(response.status(),403);
        return [{method:'GET',path:filePath,status:403,body}];
      }));evidence.audit=audit().slice(before);
      assert.ok(!evidence.audit.some(item=>item.kind==='namespace'));policyEvidence(evidence);
    });
    await run('P3-P12-revoke-refresh-logout',async evidence=>{
      await signIn(editorPath,'p3-revoked');let response=await page.request.get(fileUrl());assert.equal(response.status(),200);
      evidence.beforeRevoke={status:200,body:await jsonResponse(response)};
      compose(['exec','-T','kestra','touch','/tmp/p3-policy-revoked']);
      await page.reload();response=await page.request.get(fileUrl());assert.equal(response.status(),403);
      evidence.afterRevoke={status:403,body:await jsonResponse(response)};const revokedIdentity=identity;
      const client=JSON.parse(JSON.parse(await readFile(options.composePath)).services.kestra.environment.KESTRA_CONFIGURATION).micronaut.security.oauth2.clients.kestra;
      const verifier=randomBytes(32).toString('base64url'),state=randomBytes(24).toString('hex'),redirect=options.baseUrl+'/oauth/callback/kestra';
      const authorize=new URL(options.baseUrl+'/oidc/authorize');
      authorize.search=new URLSearchParams({response_type:'code',client_id:'kestra-ui',redirect_uri:redirect,scope:'openid profile email',state,
        nonce:randomBytes(24).toString('hex'),code_challenge:createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256'}).toString();
      let authorization=await page.request.get(authorize.href,{maxRedirects:0,timeout:10000});
      const authorizationLocation=authorization.headers().location;
      evidence.authorizationReceipt={status:authorization.status(),locationPath:authorizationLocation?new URL(authorizationLocation,options.baseUrl).pathname:null,stateSha256:sha256(state)};
      console.log('P3 authorization receipt '+JSON.stringify(evidence.authorizationReceipt));
      if(![200,302,303,307].includes(authorization.status())){
        const errorText=await authorization.text();await writeFile(resolve(options.directory,'private/authorization-error.txt'),errorText,{mode:0o600});
      }
      if(authorization.status()===200){
        const html=await authorization.text();await writeFile(resolve(options.directory,'private/consent.html'),html,{mode:0o600});
        evidence.authorizationConsent={status:200,form:html.includes('/oidc/consent')};
        const inputs=[...html.matchAll(/<input[^>]*name="([^"]+)"[^>]*value="([^"]*)"[^>]*>/g)];
        const form={};for(const match of inputs)if(!/type="checkbox"/.test(match[0]))form[match[1]]=match[2];
        form.decision='approve';
        authorization=await page.request.post(options.baseUrl+'/oidc/consent',{form,maxRedirects:0,timeout:10000});
      }
      assert.ok([302,303,307].includes(authorization.status()));
      const callback=new URL(authorization.headers().location);assert.equal(callback.origin,options.baseUrl);assert.equal(callback.searchParams.get('state'),state);
      const code=callback.searchParams.get('code');assert.ok(code);
      const exchanged=await page.request.post(options.baseUrl+'/oidc/token',{timeout:10000,headers:{Authorization:'Basic '+Buffer.from('kestra-ui:'+client['client-secret']).toString('base64')},
        form:{grant_type:'authorization_code',code,redirect_uri:redirect,code_verifier:verifier}});
      const tokens=await jsonResponse(exchanged);assert.equal(exchanged.status(),200);assert.ok(tokens.refresh_token);
      const refreshed=await page.request.post(options.baseUrl+'/oidc/token',{timeout:10000,headers:{Authorization:'Basic '+Buffer.from('kestra-ui:'+client['client-secret']).toString('base64')},
        form:{grant_type:'refresh_token',refresh_token:tokens.refresh_token}});
      const refreshedBody=await jsonResponse(refreshed);assert.equal(refreshed.status(),200);assert.ok(refreshedBody.access_token);
      const [encodedHeader,encodedClaims,encodedSignature]=refreshedBody.access_token.split('.');
      const tokenHeader=JSON.parse(Buffer.from(encodedHeader,'base64url')),claims=JSON.parse(Buffer.from(encodedClaims,'base64url'));
      const jwks=await jsonResponse(await page.request.get(options.baseUrl+'/oidc/jwks'));const key=jwks.keys.find(key=>key.kid===tokenHeader.kid);
      assert.equal(tokenHeader.alg,'RS256');assert.ok(key);assert.equal(verify('RSA-SHA256',Buffer.from(encodedHeader+'.'+encodedClaims),
        createPublicKey({key,format:'jwk'}),Buffer.from(encodedSignature,'base64url')),true);
      assert.equal(claims.iss,options.baseUrl);assert.equal(claims.sub,'p3-revoked');
      assert.deepEqual(Array.isArray(claims.aud)?claims.aud:[claims.aud],['kestra-ui']);
      const bearer=await fetch(fileUrl(),{headers:{Authorization:'Bearer '+refreshedBody.access_token},redirect:'manual',signal:AbortSignal.timeout(10000)});
      const bearerBody=await bearer.text();assert.equal(bearer.status,403);
      evidence.refresh={method:'POST',path:'/oidc/token',status:200,credentialSource:'production-authorization-code-pkce',afterStatus:403,
        afterTransport:'independent-fetch-bearer-no-cookie',body:bearerBody,tokenSha256:sha256(refreshedBody.access_token),
        signedProjection:{issuer:claims.iss,subject:claims.sub,audience:claims.aud,expiresAt:claims.exp,algorithm:tokenHeader.alg,signatureVerified:true}};
      await page.goto(options.baseUrl+'/oidc/logout');await page.goto(options.baseUrl+editorPath);
      await expect(page.locator('input[name="username"]')).toBeVisible();
      await page.locator('input[name="username"]').fill('p3-reader');await page.locator('input[name="password"]').fill(options.password);
      await page.locator('button[type="submit"]').click();await page.waitForURL(url=>url.pathname===editorPath,{timeout:45000});
      response=await page.request.get(fileUrl());assert.equal(response.status(),200);evidence.switchedRead={status:200,body:await jsonResponse(response)};
      evidence.switchedIdentity=await verifySessionIdentity('p3-reader');assert.notEqual(evidence.switchedIdentity.subject,revokedIdentity.subject);
      evidence.logoutAndCredentialSwitch=true;policyEvidence(evidence);evidence.identity=revokedIdentity;
    });
  }
}catch(error){
  console.error('P3 production setup failed: '+error.message);
  await mkdir(resolve(options.directory,'private'),{recursive:true});
  if(page)await writeFile(resolve(options.directory,'private/setup-page.html'),await page.content(),{mode:0o600});
  await evidenceFile('setup-failure',{error:error.message});
}finally{
  await terminationReport;
  await browser?.close();
  const sourceAtEnd=await sourceEvidence();
  const report=await writeP3Report('production',results,{jarSha256:options.jarSha256,sourceAtStart,sourceAtEnd,
    runId:options.runId,interrupted:stopping,sourceStable:JSON.stringify(sourceAtStart)===JSON.stringify(sourceAtEnd),testPolicyJarSha256:options.probe.sha256});
  process.exitCode=report.passed?0:1;
}

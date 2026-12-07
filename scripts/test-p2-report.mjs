import {test}from'node:test';import assert from'node:assert/strict';import{mkdtempSync,writeFileSync,rmSync,symlinkSync}from'node:fs';import{tmpdir}from'node:os';import{join}from'node:path';import{sha256,regularReference,validateP2ProductionEvidence}from'./p2-report.mjs';
function synthetic(){const fixed={triggerId:'invokeAlpha',resultOutput:'alphaResponse',expectedNewExecutions:1,expectedInputs:{apiId:'alpha'},expectedOutput:{marker:'P2-ALPHA'}};const plan={namespace:'company.p2',flowId:'multi-app',apis:{alpha:fixed}};const api={apiId:'alpha',...fixed,caller:'synthetic-subject',beforeExecutionIds:[],afterExecutionIds:['synthetic1'],executionIds:['synthetic1'],requests:[{requestId:'r1',documentId:'d1',revision:'1',frameId:'synthetic-frame',loaderId:'synthetic-loader',method:'POST',path:'/company.p2/multi-app/apis/alpha'}],responses:[{requestId:'r1',documentId:'d1',httpStatus:202,method:'POST',executionId:'synthetic1'}],executions:[{id:'synthetic1',namespace:'company.p2',flowId:'multi-app',flowRevision:1,trigger:{id:'invokeAlpha',type:'io.kestra.plugin.amis.apps.ApiTrigger',variables:{apiId:'alpha',caller:'synthetic-subject',declarationRevision:1}},inputs:fixed.expectedInputs,selectedOutput:fixed.expectedOutput,persistedOutput:fixed.expectedOutput,outputApi:fixed.expectedOutput}]};const evidence={schemaVersion:1,scope:'production-execution',synthetic:false,identity:{signatureVerified:true,subject:'synthetic-subject'},caseId:'synthetic-case',caller:'synthetic-subject',consoleErrors:[],executionIds:['synthetic1'],flows:[{namespace:'company.p2',expectedFlowId:'multi-app',apis:[api],executionIds:['synthetic1']}]};evidence.diagnostics={errors:[],requests:api.requests,responses:api.responses};evidence.diagnosticClassifications=[];return {plan,evidence};}
test('synthetic schema sample validates; does not represent actual production',()=>{const{plan,evidence}=synthetic();assert.equal(validateP2ProductionEvidence('synthetic-case',evidence,plan).executions,1);});
for(const [name,mutate]of [['cross API trigger',e=>e.flows[0].apis[0].executions[0].trigger.variables.apiId='beta'],['wrong output',e=>e.flows[0].apis[0].executions[0].outputApi={marker:'wrong'}],['inventory drift',e=>e.flows[0].apis[0].afterExecutionIds.push('unexplained')],['missing request response',e=>e.flows[0].apis[0].responses=[]],['wrong caller',e=>e.caller='other'],['wrong input',e=>e.flows[0].apis[0].executions[0].inputs={apiId:'beta'}]])test('reject '+name,()=>{const{plan,evidence}=synthetic();mutate(evidence);assert.throws(()=>validateP2ProductionEvidence('synthetic-case',evidence,plan));});
test('references require actual bytes, safe path and no symlink',()=>{const dir=mkdtempSync(join(tmpdir(),'amis-p2-synthetic-'));try{writeFileSync(join(dir,'a.json'),'{}');const ref={path:'a.json',sha256:sha256('{}')};assert.equal(regularReference(dir,ref).toString(),'{}');assert.throws(()=>regularReference(dir,{...ref,sha256:'0'.repeat(64)}));assert.throws(()=>regularReference(dir,{...ref,path:'../a.json'}));symlinkSync(join(dir,'a.json'),join(dir,'link.json'));assert.throws(()=>regularReference(dir,{...ref,path:'link.json'}));}finally{rmSync(dir,{recursive:true,force:true});}});
import{validateP2Report}from'./p2-report.mjs';
function reportFixture(){const {plan,evidence}=synthetic();const dir=mkdtempSync(join(tmpdir(),'amis-p2-report-synthetic-'));const bytes=JSON.stringify(evidence);const collector={schemaVersion:1,caseId:'synthetic-case',source:'chromium-cdp',integrity:[],events:[{id:'doc',kind:'document',documentId:'d1',frameId:'synthetic-frame',loaderId:'synthetic-loader'},{id:'1',kind:'request',...evidence.diagnostics.requests[0],sourceUrl:'http://synthetic/company.p2/multi-app/pages/home',url:'http://synthetic/company.p2/multi-app/apis/alpha'},{id:'2',kind:'response',requestId:'r1',documentId:'d1',url:'http://synthetic/company.p2/multi-app/apis/alpha',status:202},{id:'body',kind:'response-body',requestId:'r1',documentId:'d1',bodySha256:'a'.repeat(64),body:{executionId:'synthetic1'}}]};const responseRaw=JSON.stringify({executionId:'synthetic1'});writeFileSync(join(dir,'raw.json'),responseRaw);const rawRef={path:'raw.json',sha256:sha256(responseRaw)};const bodyEvent=collector.events.find(x=>x.kind==='response-body');bodyEvent.reference=rawRef;bodyEvent.bodySha256=sha256(responseRaw);collector.events.push({id:'entity',kind:'http-entity',requestId:'r1',documentId:'d1',method:'POST',url:'http://synthetic/company.p2/multi-app/apis/alpha',status:202,reference:rawRef,bodySha256:sha256(responseRaw)});evidence.collectorEvents=collector.events;const cb=JSON.stringify(collector);writeFileSync(join(dir,'collector.json'),cb);evidence.immutableDiagnostics={path:'collector.json',sha256:sha256(cb)};const finalBytes=JSON.stringify(evidence);writeFileSync(join(dir,'evidence.json'),finalBytes);const manifestBytes=JSON.stringify({schemaVersion:1,stage:'P2',production:['synthetic-case'],productionPlan:{'synthetic-case':plan}});const expected={sourceCommit:'a'.repeat(40),sourceSha256:'b'.repeat(64),hostImage:'synthetic-host',hostExecutableSha256:'c'.repeat(64),jarSha256:'d'.repeat(64)};const boundary={sourceCommit:expected.sourceCommit,sourceSha256:expected.sourceSha256};const report={schemaVersion:1,stage:'P2',scope:'production-execution',manifestSha256:sha256(manifestBytes),...expected,sourceStable:true,sourceAtStart:boundary,sourceAtEnd:boundary,passed:true,stats:{expected:1,passed:1,failed:0,skipped:0,notRun:0},cases:[{id:'synthetic-case',status:'passed',evidence:[{path:'evidence.json',sha256:sha256(finalBytes)}]}]};return {dir,report,options:{kind:'production',manifestBytes,expected,directory:dir}};}
test('synthetic report validates real temporary file closure',()=>{const f=reportFixture();try{assert.equal(validateP2Report(f.report,f.options).passed,1);}finally{rmSync(f.dir,{recursive:true,force:true});}});
for(const[name,change]of [['wrong stage',r=>r.stage='P1'],['missing ID',r=>r.cases=[]],['duplicate ID',r=>r.cases.push(r.cases[0])],['skipped row',r=>r.cases[0].status='skipped'],['missing freeze',r=>delete r.sourceStable],['false freeze',r=>r.sourceStable=false],['source drift',r=>r.sourceAtEnd={sourceCommit:'e'.repeat(40),sourceSha256:'f'.repeat(64)}],['no evidence',r=>r.cases[0].evidence=[]],['bad hash',r=>r.cases[0].evidence[0].sha256='0'.repeat(64)],['wrong manifest',r=>r.manifestSha256='0'.repeat(64)]])test('report rejects '+name,()=>{const f=reportFixture();try{change(f.report);assert.throws(()=>validateP2Report(f.report,f.options));}finally{rmSync(f.dir,{recursive:true,force:true});}});
import{validateP2SchemaBytes}from'./p2-report.mjs';
test('raw schema UTF8 whitespace and final LF survive; reencoding/hash/revision mismatch fail',()=>{const dir=mkdtempSync(join(tmpdir(),'amis-p2-raw-synthetic-'));try{const raw=Buffer.from('  {"type": "page", "title": "中文"}\n');writeFileSync(join(dir,'uploaded.json'),raw);writeFileSync(join(dir,'response.json'),raw);const ref=name=>({path:name,sha256:sha256(readFileSyncForTest(join(dir,name)))});const binding={uploaded:ref('uploaded.json'),response:ref('response.json'),headerSha256:sha256(raw),beforeSha256:'0'.repeat(64),flowRevisionBefore:'1',flowRevisionAfter:'1'};assert.equal(validateP2SchemaBytes(binding,dir).bytes,raw.length);assert.throws(()=>validateP2SchemaBytes({...binding,headerSha256:'1'.repeat(64)},dir));assert.throws(()=>validateP2SchemaBytes({...binding,flowRevisionAfter:'2'},dir));writeFileSync(join(dir,'response.json'),JSON.stringify(JSON.parse(raw)));assert.throws(()=>validateP2SchemaBytes({...binding,response:ref('response.json'),headerSha256:ref('response.json').sha256},dir));}finally{rmSync(dir,{recursive:true,force:true});}});
import{readFileSync as readFileSyncForTest}from'node:fs';

function crossApiFixture(){const {plan,evidence}=synthetic();evidence.caseId='P2-P04-cross-api-poll-denied';plan.apis.beta={triggerId:'invokeBeta',resultOutput:'betaResponse',expectedNewExecutions:0};const path='/company.p2/multi-app/apis/beta/executions/synthetic1';const request={requestId:'attack',documentId:'d1',source:'browser-cookie-request-client',method:'GET',path};evidence.flows[0].apis.push({apiId:'beta',...plan.apis.beta,caller:evidence.caller,beforeExecutionIds:[],afterExecutionIds:[],executionIds:[],executions:[],requests:[request],responses:[{...request,httpStatus:404}]});const sources={database:'a'.repeat(64),queue:'b'.repeat(64),storage:'c'.repeat(64)};evidence.refusalWindows=[{refusal:{method:'GET',path,status:404},before:sources,after:sources,samples:[{elapsedMs:0,sources},{elapsedMs:5000,sources}],windowMs:5000}];return {plan,evidence};}
test('synthetic P04 explicit attack has paired404 and unchanged five-second sources',()=>{const {plan,evidence}=crossApiFixture();assert.equal(validateP2ProductionEvidence(evidence.caseId,evidence,plan).executions,1);});
for(const[name,change]of [['wrong API',e=>e.flows[0].apis[1].requests[0].path=e.flows[0].apis[1].requests[0].path.replace('/beta/','/gamma/')],['wrong original execution',e=>e.flows[0].apis[1].requests[0].path=e.flows[0].apis[1].requests[0].path.replace('synthetic1','other')],['wrong status',e=>e.flows[0].apis[1].responses[0].httpStatus=200],['wrong document',e=>e.flows[0].apis[1].responses[0].documentId='other'],['missing response',e=>e.flows[0].apis[1].responses=[]],['missing window',e=>e.refusalWindows=[]],['short window',e=>e.refusalWindows[0].samples[1].elapsedMs=4999],['queue changed',e=>e.refusalWindows[0].samples[1].sources={...e.refusalWindows[0].before,queue:'d'.repeat(64)}],['wrong case',e=>e.caseId='P2-other']])test('P04 attack rejects '+name,()=>{const{plan,evidence}=crossApiFixture();change(evidence);assert.throws(()=>validateP2ProductionEvidence(evidence.caseId,evidence,plan));});

const p16Id='P2-P16-relogin-recovery-authorization';
function p16Fixture(){
 const plan=JSON.parse(readFileSyncForTest(new URL('../contracts/p2-cases.json',import.meta.url))).productionPlan[p16Id];
 const {evidence}=synthetic(),api=evidence.flows[0].apis[0],fixed=plan.apis.alpha;
 Object.assign(api,{triggerId:fixed.triggerId,resultOutput:fixed.resultOutput,expectedNewExecutions:fixed.expectedNewExecutions});
 const execution=api.executions[0];execution.inputs=structuredClone(fixed.expectedInputs);
 for(const key of ['selectedOutput','persistedOutput','outputApi'])execution[key]=structuredClone(fixed.expectedOutput);
 evidence.caseId=p16Id;evidence.browserResults=[{apiId:'alpha',documentId:'relogged-document',marker:fixed.expectedOutput.marker,mode:'explicit-original-id-resume'}];
 evidence.authorizationLayer='plugin-mode-A-session-loss-recovery';evidence.logout={path:'/oidc/logout',loginFormVisible:true};
 evidence.sessionLoss={executionId:execution.id,deniedStatus:401,recoverySubject:evidence.caller};
 attachP16Recovery(evidence);
 attachP16CancelledPoll(evidence);
 return {plan,evidence};
}
function attachP16CancelledPoll(evidence){
 const api=evidence.flows[0].apis[0],id=api.executionIds[0],path='/company.p2/multi-app/apis/alpha/executions/'+id;
 const request={requestId:'cancelled-poll',documentId:'d1',revision:String(api.executions[0].flowRevision),frameId:'synthetic-frame',loaderId:'synthetic-loader',method:'GET',path,at:115};
 api.requests.push(request);
 const failure={source:'requestfailed',requestId:'cancelled-poll',documentId:'d1',failure:'net::ERR_ABORTED',method:'GET',path,at:125};
 evidence.diagnostics.errors.push(failure);
 evidence.diagnosticClassifications=[{error:structuredClone(failure),reason:'exact-P16-user-cancel-original-alpha-poll',requestId:'cancelled-poll',executionId:id,status:'aborted',failure:'net::ERR_ABORTED'}];
}
test('synthetic P16 checker accepts fixed slow plan and typed original execution (not production evidence)',()=>{const {plan,evidence}=p16Fixture();assert.equal(plan.apis.alpha.expectedInputs.action,'slow');assert.equal(validateP2ProductionEvidence(p16Id,evidence,plan).executions,1);});
for(const [name,mutate]of [
 ['old save inputs',e=>e.flows[0].apis[0].executions[0].inputs.action='save'],
 ['second accepted POST',e=>e.flows[0].apis[0].responses.push({...e.flows[0].apis[0].responses[0]})],
 ['replacement recovery ID',e=>e.sessionLoss.executionId='replacement'],
 ['unauthenticated read allowed',e=>e.sessionLoss.deniedStatus=200],
 ['other subject',e=>e.sessionLoss.recoverySubject='other'],
 ['string quantity',e=>e.flows[0].apis[0].executions[0].persistedOutput.quantity='3'],
 ['string boolean',e=>e.flows[0].apis[0].executions[0].outputApi.enabled='true'],
 ['sibling output',e=>e.flows[0].apis[0].executions[0].selectedOutput.api='beta'],
 ['wrong trigger source',e=>e.flows[0].apis[0].executions[0].trigger.variables.apiId='beta'],
 ['wrong declaration revision',e=>e.flows[0].apis[0].executions[0].trigger.variables.declarationRevision=2],
 ['missing browser result',e=>e.browserResults=[]],
 ['unclassified cancelled poll',e=>e.diagnosticClassifications=[]]
])test('P16 checker rejects '+name,()=>{const {plan,evidence}=p16Fixture();mutate(evidence);assert.throws(()=>validateP2ProductionEvidence(p16Id,evidence,plan));});
test('P16 accepts the classified user-cancelled original poll without pairing it to a response',()=>{const {plan,evidence}=p16Fixture();const api=evidence.flows[0].apis[0];assert(api.requests.some(r=>r.requestId==='cancelled-poll'));assert(!api.responses.some(r=>r.requestId==='cancelled-poll'));assert.equal(validateP2ProductionEvidence(p16Id,evidence,plan).executions,1);});

function attachP16Recovery(e){
 const id=e.sessionLoss.executionId,base='/company.p2/multi-app/apis/alpha',target=base+'/executions/'+id;
 const region=buttons=>[{apiId:'alpha',text:id+' P2-ALPHA',buttons:buttons.map(text=>({text,disabled:false}))}];
 const dom=(name,at,documentId,buttons)=>({id:name,kind:'dom-observation',at,documentId,timeOrigin:documentId==='d1'?1:2,apis:region(buttons)});
 e.pendingBeforeLogout=dom('before',100,'d1',['Cancel request']);
 e.cancelledBeforeLogout=dom('after',140,'d1',['Resume result query']);
 e.reloginCancelAction={id:'cancel',kind:'user-action',action:'cancel-alpha-request',apiId:'alpha',executionId:id,documentId:'d1',button:'Cancel request',before:'before',after:'after',at:120};
 const recovery={version:2,phase:'pending',apiUrl:base,executionId:id,executionUrl:target};
 e.recoveryBeforeLogout={id:'stored',kind:'recovery-observation',at:150,documentId:'d1',recovery:structuredClone(recovery)};
 e.logout.at=160;
 e.recoveryAfterLogin={id:'login',kind:'recovery-observation',at:200,documentId:'d2',recovery:structuredClone(recovery)};
 e.reloginResumeAction={id:'resume',kind:'user-action',action:'resume-alpha-query',apiId:'alpha',executionId:id,documentId:'d2',at:210};
 e.reloginRecovered=dom('done',250,'d2',[]);
 e.collectorEvents=[e.pendingBeforeLogout,e.cancelledBeforeLogout,e.reloginCancelAction,e.recoveryBeforeLogout,e.recoveryAfterLogin,e.reloginResumeAction,e.reloginRecovered].map(x=>structuredClone(x));
 const api=e.flows[0].apis[0],post=api.requests[0];post.at=50;api.responses[0]={...post,httpStatus:202,executionId:id,resultReady:false,at:60};
 const denied={requestId:'denied',documentId:'logout',method:'GET',path:target,source:'browser-cookie-request-client',at:170};
 const get={requestId:'resumed',documentId:'d2',method:'GET',path:target,at:220};
 api.requests.push(denied,get);api.responses.push({...denied,httpStatus:401,at:180},{...get,httpStatus:200,executionId:id,resultReady:true,data:structuredClone(api.executions[0].selectedOutput),at:240});
}

for(const [name,mutate]of [
 ['missing pending observation',e=>delete e.pendingBeforeLogout],
 ['forged recovery record',e=>e.recoveryBeforeLogout.recovery.executionId='other'],
 ['missing immutable action',e=>e.collectorEvents=e.collectorEvents.filter(x=>x.id!=='cancel')],
 ['wrong API cancel',e=>e.reloginCancelAction.apiId='beta'],
 ['wrong document cancel',e=>e.reloginCancelAction.documentId='other'],
 ['wrong action time',e=>e.reloginCancelAction.at=99],
 ['no recovery GET',e=>e.flows[0].apis[0].requests.pop()],
 ['no recovery success',e=>e.flows[0].apis[0].responses.pop()],
 ['wrong recovered output',e=>e.flows[0].apis[0].responses.at(-1).data.quantity='3'],
 ['wrong logged-out status',e=>e.flows[0].apis[0].responses.at(-2).httpStatus=200],
 ['extra unconfirmed POST',e=>e.flows[0].apis[0].requests.push({...e.flows[0].apis[0].requests[0],requestId:'extra'})]
])test('P16 report requires bound recovery: '+name,()=>{const {plan,evidence}=p16Fixture();mutate(evidence);assert.throws(()=>validateP2ProductionEvidence(p16Id,evidence,plan));});

for(const [name,mutate]of [
 ['wrong pending ID',e=>e.recoveryBeforeLogout.recovery.executionId='other'],
 ['wrong post-login ID',e=>e.recoveryAfterLogin.recovery.executionId='other'],
 ['wrong cancel API',e=>e.reloginCancelAction.apiId='beta'],
 ['wrong cancel document',e=>e.reloginCancelAction.documentId='d2'],
 ['cancel before pending',e=>e.reloginCancelAction.at=99],
 ['cancel exceeds window',e=>e.cancelledBeforeLogout.at=30121],
 ['resume in old document',e=>{e.recoveryAfterLogin.documentId='d1';e.reloginResumeAction.documentId='d1';e.reloginRecovered.documentId='d1';}],
 ['no visible Resume',e=>e.cancelledBeforeLogout.apis[0].buttons=[]],
 ['no original pending text',e=>e.pendingBeforeLogout.apis[0].text='other'],
 ['result already consumed before cancel',e=>e.flows[0].apis[0].responses.push({...e.flows[0].apis[0].responses.at(-1),documentId:'d1',at:110})]
])test('P16 report rejects semantically invalid resealed sample: '+name,()=>{
 const {plan,evidence}=p16Fixture();mutate(evidence);
 const refs=['pendingBeforeLogout','cancelledBeforeLogout','reloginCancelAction','recoveryBeforeLogout','recoveryAfterLogin','reloginResumeAction','reloginRecovered'];
 evidence.collectorEvents=refs.map(key=>structuredClone(evidence[key]));
 assert.throws(()=>validateP2ProductionEvidence(p16Id,evidence,plan));
});

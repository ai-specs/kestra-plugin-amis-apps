import{test}from'node:test';import assert from'node:assert/strict';import{classifyP2Diagnostics}from'./p2-diagnostics.mjs';
function fixture(){const req={requestId:'synthetic-r',documentId:'synthetic-doc',method:'POST',path:'/company.p2/multi-app/apis/alpha'};const failure={source:'requestfailed',...req,failure:'net::ERR_FAILED',at:100};const console={source:'console',requestId:req.requestId,documentId:req.documentId,sourcePath:req.path,at:101};return {caseId:'P2-P15-unknown-post-one-response-drop',requests:[req],responses:[],errors:[failure,console],expectedTransportFailure:{type:'one-response-drop-after-real-submit',...req,executionId:'synthetic-id'}};}
test('synthetic exact P15 drop preserves two classified errors',()=>{const f=fixture();assert.equal(classifyP2Diagnostics(f).classifications.length,2);assert.deepEqual(classifyP2Diagnostics(f).errors,[]);});
for(const[name,mutate]of [['wrong case',x=>x.caseId='P2-P01-alpha'],['wrong request',x=>x.expectedTransportFailure.requestId='other'],['GET write substitution',x=>x.requests[0].method='GET'],['wrong document',x=>x.expectedTransportFailure.documentId='other'],['unknown failure',x=>x.errors[0].failure='net::ERR_CONNECTION_RESET'],['missing confirmed ID',x=>x.expectedTransportFailure.executionId='']])test('unknown error remains: '+name,()=>{const f=fixture();mutate(f);assert.equal(classifyP2Diagnostics(f).errors.length,2);});
test('console without same request failed timestamp binding is not classified',()=>{const f=fixture();f.errors[1].at=2000;assert.equal(classifyP2Diagnostics(f).errors.length,1);});
test('GET abort without exact navigation evidence remains error',()=>{const f=fixture();f.errors=[{...f.errors[0],method:'GET',failure:'net::ERR_ABORTED'}];assert.equal(classifyP2Diagnostics(f).errors.length,1);});
test('named HTTP console needs original POST request and response pair',()=>{const f=fixture();f.caseId='P2-P03-apiid-forgery-zero-execution';f.errors=[f.errors[1]];f.responses=[{...f.requests[0],httpStatus:400}];assert.equal(classifyP2Diagnostics(f).errors.length,0);f.responses[0].documentId='other';assert.equal(classifyP2Diagnostics(f).errors.length,1);});
function pollFixture(){const post={requestId:'post',documentId:'doc',method:'POST',path:'/company.p2/multi-app/apis/alpha'},poll={requestId:'poll',documentId:'doc',method:'GET',path:post.path+'/executions/confirmed-id'};return {caseId:'P2-P07-declared-invalid-output',requests:[post,poll],responses:[{...post,httpStatus:202,executionId:'confirmed-id'},{...poll,httpStatus:409}],errors:[{source:'console',requestId:'poll',documentId:'doc',sourcePath:poll.path}]};}
function revisionFixture(){const f=pollFixture();f.caseId='P2-P09-revision-change-poll-conflict';f.requests[0].revision='4';f.requests[1].at=110;Object.assign(f.responses[1],{at:130,errorCode:'FLOW_REVISION_CONFLICT',bodyCode:'FLOW_REVISION_CONFLICT',entityStatus:'complete',reference:{sha256:'a'.repeat(64)}});f.errors[0].category='network-console-error';f.evidence={resultUnavailableAfterRevision:['confirmed-id'],flows:[{apis:[{executions:[{id:'confirmed-id',flowRevision:4}]}]}],updateObservation:{startedAt:100,savedAt:120,windowMs:30000,elapsedMs:30,firstNew:{status:200,revision:'5'}}};return f;}
function pauseFixture(){const alphaId='paused-alpha',betaId='beta-id';const post={requestId:'post-a',documentId:'doc',method:'POST',path:'/company.p2/multi-app/apis/alpha'},beta={requestId:'post-b',documentId:'doc',method:'POST',path:'/company.p2/multi-app/apis/beta'},poll={requestId:'poll-a',documentId:'doc',method:'GET',path:post.path+'/executions/'+alphaId};const error={source:'requestfailed',requestId:poll.requestId,documentId:poll.documentId,path:poll.path,method:'GET',at:150,failure:'net::ERR_ABORTED'};return {caseId:'P2-P14-pause-one-api-other-completes',requests:[post,beta,poll],responses:[{...post,httpStatus:202,executionId:alphaId},{...beta,httpStatus:202,executionId:betaId},{...poll,httpStatus:200,executionId:alphaId,resultReady:true}],errors:[error],evidence:{pauseObserved:{id:alphaId,state:'PAUSED',receipt:{histories:[{state:'PAUSED'}]}},pauseIsolation:{beforeCancel:{id:'before',at:100},cancelAction:{kind:'user-action',action:'cancel-alpha-request',documentId:'doc',executionId:alphaId,button:'Cancel request',before:'before',after:'after',at:120},afterCancel:{id:'after',at:130},betaComplete:{id:'beta',at:170},resume:{id:'resume',at:200},executionIds:{alpha:alphaId,beta:betaId}}}};}
test('synthetic P14 exact user-cancel of original alpha poll is classified',()=>{const result=classifyP2Diagnostics(pauseFixture());assert.deepEqual(result.errors,[]);assert.equal(result.classifications[0].reason,'exact-P14-user-cancel-original-alpha-poll');assert.equal(result.classifications[0].executionId,'paused-alpha');});
for(const [name,change] of [
 ['wrong case',f=>f.caseId='P2-P13-two-api-refresh-recovery'],
 ['no cancel operation',f=>delete f.evidence.pauseIsolation.cancelAction],
 ['mismatched after receipt',f=>f.evidence.pauseIsolation.cancelAction.after='other'],
 ['wrong document',f=>f.errors[0].documentId='other'],
 ['wrong original ID',f=>f.requests[2].path=f.requests[2].path.replace('paused-alpha','other')],
 ['not aborted',f=>f.errors[0].failure='net::ERR_CONNECTION_RESET'],
 ['missing beta',f=>f.requests.splice(1,1)],
 ['extra POST',f=>f.requests.push({...f.requests[0],requestId:'extra'})],
 ['no recovery200',f=>f.responses.pop()],
 ['missing paused history',f=>f.evidence.pauseObserved.receipt.histories=[]],
 ['error before action',f=>f.errors[0].at=99],
 ['no pause state',f=>f.evidence.pauseObserved.state='RUNNING']
]) test('P14 rejects '+name,()=>{const f=pauseFixture();change(f);assert.equal(classifyP2Diagnostics(f).errors.length,1);});
test('synthetic P09 exact original execution header/body revision conflict',()=>{const r=classifyP2Diagnostics(revisionFixture());assert.deepEqual(r.errors,[]);assert.equal(r.classifications[0].reason,'exact-P09-original-execution-revision-conflict');assert.equal(r.classifications[0].oldRevision,4);assert.equal(r.classifications[0].newRevision,5);});
for(const[name,change]of [['wrong case',f=>f.caseId='P2-other'],['missing header',f=>delete f.responses[1].errorCode],['wrong body code',f=>f.responses[1].bodyCode='OTHER'],['wrong original ID',f=>f.evidence.resultUnavailableAfterRevision=['other']],['old document',f=>f.requests[0].documentId='old'],['before mutation',f=>f.requests[1].at=99],['before save response',f=>f.responses[1].at=119],['no newer revision',f=>f.evidence.updateObservation.firstNew.revision='4'],['no entity',f=>delete f.responses[1].reference],['other request',f=>f.errors[0].requestId='other']])test('P09 rejects '+name,()=>{const f=revisionFixture();change(f);assert.equal(classifyP2Diagnostics(f).errors.length,1);});
test('P07 exact confirmed alpha GET409 network console classified',()=>assert.deepEqual(classifyP2Diagnostics(pollFixture()).errors,[]));
for(const[name,change]of [['old document',f=>f.errors[0].documentId='old'],['wrong request',f=>f.errors[0].requestId='unrelated'],['unconfirmed execution',f=>f.responses[0].executionId='other'],['other API',f=>f.errors[0].sourcePath=f.errors[0].sourcePath.replace('/alpha/','/beta/')],['wrong case',f=>f.caseId='P2-P09-revision-change-poll-conflict']])test('P07 rejects '+name,()=>{const f=pollFixture();change(f);assert.equal(classifyP2Diagnostics(f).errors.length,1);});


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

function reloginFixture(){
 const id='original-id',selectedOutput={marker:'P2-ALPHA',quantity:3,enabled:true};
 const post={requestId:'post',documentId:'d1',method:'POST',path:'/company.p2/multi-app/apis/alpha'};
 const api={requests:[post],responses:[],executions:[{id,selectedOutput}]};
 const evidence={sessionLoss:{executionId:id},logout:{},flows:[{apis:[{apiId:'alpha',...api}]}]};
 attachP16Recovery(evidence);evidence.caseId='P2-P16-relogin-recovery-authorization';
 const poll={requestId:'poll',documentId:'d1',method:'GET',path:post.path+'/executions/'+id,at:110};api.requests.push(poll);
 return {caseId:evidence.caseId,evidence,requests:api.requests,responses:api.responses,errors:[{source:'requestfailed',...poll,at:130,failure:'net::ERR_ABORTED'}]};
}
test('synthetic P16 exact cancellation with immutable action and original-ID recovery classified',()=>{const r=classifyP2Diagnostics(reloginFixture());assert.deepEqual(r.errors,[]);assert.equal(r.classifications[0].reason,'exact-P16-user-cancel-original-alpha-poll');});
function scheduledP16(){
 const f=reloginFixture(),r=f.requests.find(row=>row.requestId==='poll');
 Object.assign(r,{at:125,frameId:'frame',loaderId:'loader',cdpTimestamp:1,cdpWallTime:2});
 Object.assign(f.evidence.reloginCancelAction,{startedAt:120,completedAt:128});
 f.evidence.collectorEvents=f.evidence.collectorEvents.map(row=>row.id==='cancel'?structuredClone(f.evidence.reloginCancelAction):row);
 f.evidence.collectorEvents.push({id:'poll',kind:'request',...r,url:'http://local'+r.path},
  {id:'failed',kind:'failed',requestId:r.requestId,documentId:r.documentId,at:130,cdpTimestamp:1.5,errorText:'net::ERR_ABORTED',cancelled:true},
  {id:'terminal',kind:'playwright-terminal',requestId:r.requestId,documentId:r.documentId,at:131,terminal:'failed',errorText:'net::ERR_ABORTED'});
 return f;
}
test('P16 request observed during bounded click scheduling interval is classified',()=>assert.deepEqual(classifyP2Diagnostics(scheduledP16()).errors,[]));
for(const [name,change]of Object.entries({afterClick:f=>f.requests.find(row=>row.requestId==='poll').at=129,missingEnd:f=>delete f.evidence.reloginCancelAction.completedAt,
 negative:f=>f.evidence.reloginCancelAction.startedAt=-1,infinite:f=>f.evidence.reloginCancelAction.completedAt=Infinity,
 wrongDoc:f=>f.errors[0].documentId='other',wrongID:f=>f.errors[0].path+='other',response:f=>f.evidence.collectorEvents.push({kind:'response',requestId:'poll',documentId:'d1'}),
 rawClock:f=>f.evidence.collectorEvents.find(row=>row.id==='poll').cdpTimestamp=-1,
 rawURL:f=>f.evidence.collectorEvents.find(row=>row.id==='poll').url='http://local/other'}))
 test('modern P16 scheduling refuses '+name,()=>{const f=scheduledP16();change(f);assert.equal(classifyP2Diagnostics(f).errors.length,1)});
for(const [name,change]of [
 ['wrong case',f=>f.caseId='P2-P01-alpha'],
 ['missing cancel',f=>delete f.evidence.reloginCancelAction],
 ['other request',f=>f.errors[0].requestId='other'],
 ['other document',f=>f.errors[0].documentId='other'],
 ['other API',f=>f.errors[0].path=f.errors[0].path.replace('/alpha/','/beta/')],
 ['other execution',f=>f.errors[0].path+='other'],
 ['POST cancellation',f=>f.errors[0].method='POST'],
 ['before cancel',f=>f.errors[0].at=119],
 ['after cancel window',f=>f.errors[0].at=141],
 ['other failure',f=>f.errors[0].failure='net::ERR_CONNECTION_RESET'],
 ['no resumed success',f=>f.responses.pop()],
 ['extra POST',f=>f.requests.push({...f.requests[0],requestId:'extra'})],
 ['forged immutable action',f=>f.evidence.reloginCancelAction.at=121]
])test('P16 diagnostic rejects '+name,()=>{const f=reloginFixture();change(f);assert.equal(classifyP2Diagnostics(f).errors.length,1);});

import assert from'node:assert/strict';
export function classifyP2Diagnostics({caseId,errors,requests,responses,expectedTransportFailure,evidence}){
 const classifications=[],unclassified=[];
 const status=caseId.startsWith('P2-P03-')?400:caseId.startsWith('P2-P10-')?409:null;
 for(const error of errors){let proof;
  if(caseId==='P2-P16-relogin-recovery-authorization'&&error.source==='requestfailed'&&error.failure==='net::ERR_ABORTED'){
   try{
    const p=validateP16Recovery(evidence,requests,responses);
    const matches=requests.filter(r=>r.requestId===error.requestId&&r.documentId===error.documentId);
    const r=matches.length===1?matches[0]:null;
    if(r&&r.method==='GET'&&r.path===p.target&&r.documentId===p.cancel.documentId&&r.source!=='browser-cookie-request-client'&&error.method==='GET'&&error.path===p.target){
     const modern=Object.hasOwn(p.cancel,'startedAt')||Object.hasOwn(p.cancel,'completedAt');
     const start=modern?p.cancel.startedAt:p.cancel.at,end=modern?p.cancel.completedAt:p.cancel.at;
     assert(Number.isFinite(start)&&Number.isFinite(end)&&start>=0&&end>=0&&p.before.at<=start&&start<=end&&end<=p.after.at&&end-start<=30000);
     if(modern)assert.equal(p.cancel.at,start);
     assert(r.at<=end&&start-r.at<=30000&&error.at>=start&&error.at<=p.after.at);
     if(modern){
      assert(Number.isFinite(r.cdpTimestamp)&&Number.isFinite(r.cdpWallTime));
      const raw=evidence.collectorEvents.filter(event=>event.kind==='request'&&event.requestId===r.requestId&&event.documentId===r.documentId);assert.equal(raw.length,1);assert.equal(raw[0].at,r.at);
      assert.equal(raw[0].method,r.method);assert.equal(new URL(raw[0].url).pathname,r.path);assert.equal(raw[0].frameId,r.frameId);assert.equal(raw[0].loaderId,r.loaderId);assert(r.frameId&&r.loaderId);
      assert.equal(raw[0].cdpTimestamp,r.cdpTimestamp);assert.equal(raw[0].cdpWallTime,r.cdpWallTime);assert(r.cdpTimestamp>=0&&r.cdpWallTime>=0);
      const failed=evidence.collectorEvents.filter(event=>event.kind==='failed'&&event.requestId===r.requestId&&event.documentId===r.documentId);assert.equal(failed.length,1);
      const terminal=evidence.collectorEvents.filter(event=>event.kind==='playwright-terminal'&&event.requestId===r.requestId&&event.documentId===r.documentId);assert.equal(terminal.length,1);
      assert.equal(failed[0].errorText,'net::ERR_ABORTED');assert.equal(failed[0].cancelled,true);assert(Number.isFinite(failed[0].cdpTimestamp));
      assert(failed[0].cdpTimestamp>=r.cdpTimestamp);assert(failed[0].at>=start&&failed[0].at<=p.after.at);
      assert.equal(terminal[0].terminal,'failed');assert.equal(terminal[0].errorText,'net::ERR_ABORTED');assert(terminal[0].at>=failed[0].at&&terminal[0].at<=p.after.at);
      assert(!evidence.collectorEvents.some(event=>event.kind==='response'&&event.requestId===r.requestId&&event.documentId===r.documentId));
     }
     assert(!responses.some(event=>event.requestId===r.requestId&&event.documentId===r.documentId));
     proof={reason:'exact-P16-user-cancel-original-alpha-poll',requestId:r.requestId,executionId:p.id,status:'aborted',failure:'net::ERR_ABORTED'};
    }
   }catch{}
  }

  if(caseId==='P2-P14-pause-one-api-other-completes'&&error.source==='requestfailed'&&error.failure==='net::ERR_ABORTED'){
   const pause=evidence?.pauseObserved,phases=evidence?.pauseIsolation,ids=phases?.executionIds,target=ids&&'/company.p2/multi-app/apis/alpha/executions/'+ids.alpha;
   const request=requests.find(r=>r.requestId===error.requestId&&r.documentId===error.documentId&&r.path===target&&r.method==='GET'&&r.source!=='browser-cookie-request-client');
   const post=request&&requests.find(r=>r.method==='POST'&&r.path==='/company.p2/multi-app/apis/alpha'&&r.documentId===request.documentId&&responses.some(s=>s.requestId===r.requestId&&s.documentId===r.documentId&&[200,202].includes(s.httpStatus)&&s.executionId===ids.alpha));
   const betaPost=request&&requests.find(r=>r.method==='POST'&&r.path==='/company.p2/multi-app/apis/beta'&&responses.some(s=>s.requestId===r.requestId&&s.documentId===r.documentId&&[200,202].includes(s.httpStatus)&&s.executionId===ids.beta));
   const recovered=responses.some(r=>r.method==='GET'&&r.path===target&&r.httpStatus===200&&r.executionId===ids.alpha&&r.resultReady===true);
   const action=phases?.cancelAction;
   if(request&&post&&betaPost&&recovered&&pause?.state==='PAUSED'&&pause.receipt?.histories?.some(h=>h.state==='PAUSED')&&action?.kind==='user-action'&&action.action==='cancel-alpha-request'&&action.executionId===ids.alpha&&action.documentId===request.documentId&&action.before===phases.beforeCancel.id&&action.after===phases.afterCancel.id&&phases.beforeCancel.at<=action.at&&action.at<=phases.afterCancel.at&&phases.beforeCancel.at<=error.at&&error.at<=phases.betaComplete.at&&phases.betaComplete.at<=phases.resume.at&&requests.filter(r=>r.method==='POST').length===2)proof={reason:'exact-P14-user-cancel-original-alpha-poll',requestId:request.requestId,executionId:ids.alpha,status:'aborted',failure:'net::ERR_ABORTED'};
  }
  if(caseId==='P2-P09-revision-change-poll-conflict'&&error.source==='console'&&error.category==='network-console-error'){
   const update=evidence?.updateObservation,execution=evidence?.flows?.flatMap(f=>f.apis.flatMap(a=>a.executions)).find(x=>evidence.resultUnavailableAfterRevision?.includes(x.id));
   const oldRevision=execution?.flowRevision,newRevision=Number(update?.firstNew?.revision),target=execution&&'/company.p2/multi-app/apis/alpha/executions/'+execution.id;
   const request=requests.find(r=>r.requestId===error.requestId&&r.documentId===error.documentId&&r.path===error.sourcePath&&r.path===target&&r.method==='GET'&&r.source!=='browser-cookie-request-client');
   const response=request&&responses.find(r=>r.requestId===request.requestId&&r.documentId===request.documentId&&r.path===target&&r.method==='GET'&&r.httpStatus===409&&r.errorCode==='FLOW_REVISION_CONFLICT'&&r.bodyCode==='FLOW_REVISION_CONFLICT'&&r.reference?.sha256&&r.entityStatus==='complete');
   const post=request&&requests.find(r=>r.method==='POST'&&r.path==='/company.p2/multi-app/apis/alpha'&&r.documentId===request.documentId&&Number(r.revision)===oldRevision&&responses.some(s=>s.requestId===r.requestId&&s.documentId===r.documentId&&[200,202].includes(s.httpStatus)&&s.executionId===execution.id));
   if(post&&response&&Number.isInteger(oldRevision)&&newRevision>oldRevision&&update.firstNew.status===200&&update.windowMs===30000&&update.elapsedMs<=30000&&Number.isFinite(update.startedAt)&&update.savedAt>=update.startedAt&&request.at>=update.startedAt&&response.at>=update.savedAt)proof={reason:'exact-P09-original-execution-revision-conflict',requestId:request.requestId,executionId:execution.id,status:409,oldRevision,newRevision};
  }
  if(error.source==='console'&&status){const response=responses.find(r=>r.requestId===error.requestId&&r.documentId===error.documentId&&r.path===error.sourcePath&&r.httpStatus===status&&r.method==='POST'&&r.path==='/company.p2/multi-app/apis/alpha');const request=response&&requests.find(r=>r.requestId===response.requestId&&r.documentId===response.documentId&&r.method==='POST'&&r.path===response.path);if(request)proof={reason:'exact-case-post-refusal-console',requestId:request.requestId,status};}
  if(error.source==='console'&&caseId.startsWith('P2-P07-')){
   const candidates=responses.filter(r=>r.requestId===error.requestId&&r.method==='GET'&&r.httpStatus===409&&r.documentId===error.documentId&&r.path===error.sourcePath&&/^\/company\.p2\/multi-app\/apis\/alpha\/executions\/[A-Za-z0-9_-]+$/.test(r.path));
   const response=candidates.length===1?candidates[0]:null;const request=response&&requests.find(r=>r.requestId===response.requestId&&r.documentId===response.documentId&&r.method==='GET'&&r.path===response.path);
   const executionId=response?.path.split('/').at(-1);const post=requests.find(r=>r.method==='POST'&&r.path==='/company.p2/multi-app/apis/alpha'&&responses.some(s=>s.requestId===r.requestId&&s.documentId===r.documentId&&[200,202].includes(s.httpStatus)&&s.executionId===executionId));
   if(request&&post&&request.source!=='browser-cookie-request-client')proof={reason:'exact-P07-alpha-confirmed-execution-poll-409',requestId:request.requestId,executionId,status:409};
  }
  if(caseId.startsWith('P2-P15-')&&expectedTransportFailure?.type==='one-response-drop-after-real-submit'){
   const fault=expectedTransportFailure;const request=requests.find(r=>r.requestId===fault.requestId&&r.documentId===fault.documentId&&r.method==='POST'&&r.path===fault.path&&r.path==='/company.p2/multi-app/apis/alpha');
   const failed=errors.find(e=>e.source==='requestfailed'&&e.requestId===fault.requestId&&e.documentId===fault.documentId&&e.failure==='net::ERR_FAILED');
   if(request&&failed&&/^[A-Za-z0-9_-]+$/.test(fault.executionId)){
    if(error===failed)proof={reason:'exact-confirmation-response-drop',requestId:fault.requestId};
    if(error.source==='console'&&error.requestId===fault.requestId&&error.documentId===fault.documentId&&error.sourcePath===fault.path&&Number.isFinite(error.at)&&Number.isFinite(failed.at)&&Math.abs(error.at-failed.at)<=1000)proof={reason:'exact-confirmation-response-drop-console',requestId:fault.requestId};
   }
  }
  if(proof)classifications.push({error,...proof});else unclassified.push(error);
 }
 return {classifications,errors:unclassified};
}

// Shared by the production report reader and the narrowly scoped abort classifier.
export function validateP16Recovery(e,requests=e.diagnostics.requests,responses=e.diagnostics.responses){
 assert.equal(e.caseId,'P2-P16-relogin-recovery-authorization');
 const events=e.collectorEvents;
 const actual=value=>{assert(value?.id);assert.equal(events.filter(x=>x.id===value.id).length,1);assert.deepEqual(events.find(x=>x.id===value.id),value);return value;};
 const before=actual(e.pendingBeforeLogout),after=actual(e.cancelledBeforeLogout),cancel=actual(e.reloginCancelAction);
 const stored=actual(e.recoveryBeforeLogout),login=actual(e.recoveryAfterLogin),resume=actual(e.reloginResumeAction),done=actual(e.reloginRecovered);
 const id=e.sessionLoss.executionId,target='/company.p2/multi-app/apis/alpha/executions/'+id;
 assert.match(id,/^[A-Za-z0-9_-]+$/);
 const expected={version:2,phase:'pending',apiUrl:'/company.p2/multi-app/apis/alpha',executionId:id,executionUrl:target};
 for(const value of [stored,login]){assert.equal(value.kind,'recovery-observation');assert.deepEqual(value.recovery,expected);}
 for(const value of [before,after,done]){assert.equal(value.kind,'dom-observation');assert(Number.isFinite(value.timeOrigin));}
 for(const value of [cancel,resume]){assert.equal(value.kind,'user-action');assert.equal(value.apiId,'alpha');assert.equal(value.executionId,id);}
 assert.equal(cancel.action,'cancel-alpha-request');assert.equal(cancel.button,'Cancel request');assert.equal(cancel.before,before.id);assert.equal(cancel.after,after.id);
 assert.equal(resume.action,'resume-alpha-query');
 assert(before.documentId&&before.documentId===cancel.documentId&&before.documentId===after.documentId&&before.documentId===stored.documentId);
 assert(login.documentId&&login.documentId===resume.documentId&&login.documentId===done.documentId);assert.notEqual(login.documentId,before.documentId);
 assert(before.at<=cancel.at&&cancel.at<=after.at&&after.at<=stored.at&&stored.at<=e.logout.at&&e.logout.at<=login.at&&login.at<=resume.at&&resume.at<=done.at);
 assert(after.at-cancel.at<=30000&&done.at-resume.at<=30000);
 const region=value=>{const rows=value.apis.filter(x=>x.apiId==='alpha');assert.equal(rows.length,1);return rows[0];};
 assert(region(before).text.includes(id));assert(region(before).buttons.some(b=>b.text==='Cancel request'&&!b.disabled));
 assert(region(after).text.includes(id));assert(region(after).buttons.some(b=>b.text==='Resume result query'&&!b.disabled));assert(!region(after).buttons.some(b=>b.text==='Cancel request'));
 const posts=requests.filter(r=>r.method==='POST');assert.equal(posts.length,1);const post=posts[0];assert.equal(post.path,expected.apiUrl);assert.equal(post.documentId,before.documentId);
 const pair=(r,s)=>r.requestId===s.requestId&&r.documentId===s.documentId&&r.path===s.path&&r.method===s.method;
 assert(!responses.some(s=>s.method==='GET'&&s.path===target&&s.executionId===id&&s.resultReady===true&&s.at<=cancel.at));
 assert(responses.some(s=>pair(post,s)&&s.httpStatus===202&&s.executionId===id&&s.resultReady===false&&s.at<=before.at));
 const denied=requests.filter(r=>r.method==='GET'&&r.path===target&&r.source==='browser-cookie-request-client'&&r.at>=e.logout.at&&r.at<=login.at);
 assert.equal(denied.length,1);assert(responses.some(s=>pair(denied[0],s)&&s.httpStatus===401&&s.at<=login.at));
 const gets=requests.filter(r=>r.documentId===resume.documentId&&r.at>=resume.at&&r.at<=done.at);
 assert(gets.length>0);assert(gets.every(r=>r.method==='GET'&&r.path===target&&r.source!=='browser-cookie-request-client'));
 const success=responses.filter(s=>gets.some(r=>pair(r,s))&&s.httpStatus===200&&s.executionId===id&&s.resultReady===true&&s.at<=done.at);
 assert.equal(success.length,1);assert.deepEqual(success[0].data,e.flows[0].apis.find(a=>a.apiId==='alpha').executions.find(x=>x.id===id).selectedOutput);
 assert(region(done).text.includes(success[0].data.marker));
 return {id,target,before,after,cancel,stored,login,resume,done,post};
}

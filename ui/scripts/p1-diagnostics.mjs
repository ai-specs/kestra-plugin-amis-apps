export function expectedDiagnostic(value, caseId) {
  if (value.source === 'console' && [401, 403].includes(value.expectedHttp) &&
      new RegExp(`status of ${value.expectedHttp} \\(`).test(value.message)) return true;
  return caseId === 'P1 PRODUCTION lost POST response outcome unknown' &&
    value.faultId === 'p1-drop-one-response' && value.faultRequestId &&
    value.requestIdentity?.caseId === caseId && value.requestIdentity?.method === 'POST' &&
    value.requestIdentity?.path === '/company.p1/p1-async/apis/run' &&
    (value.source === 'response-json' || /net::ERR_ABORTED|net::ERR_FAILED/.test(value.message));
}
export function createCaseObservation(caseId, requests, responses, errors) {
  // References are captured once. A late event cannot be pushed into the next case's arrays.
  return {caseId, requests, responses, errors, drop: null, http: null};
}

// The caller must first stop the producer (HTTP polling). A snapshot alone can
// miss response collectors added while an earlier collector is settling.
export async function drainResponses(pending, timeoutMs = 5000) {
  const deadline=Date.now()+timeoutMs;
  let batches = 0;
  while (pending.size) {
    const remaining=deadline-Date.now();
    if(remaining<=0) throw new Error('Response drain deadline exceeded');
    let timer;
    try {
      await Promise.race([Promise.all([...pending]),new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('Response drain deadline exceeded')),remaining);})]);
    } finally {clearTimeout(timer);}
    batches++;
  }
  return {batches, remaining: pending.size};
}

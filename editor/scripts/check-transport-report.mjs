import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
export function checkSemantics(id,evidence,matrix){
  assert.ok(Array.isArray(evidence.requests)&&evidence.requests.length>0,id+' browser requests');
  assert.equal(evidence.requests.filter(item=>/^https?:/.test(item.url)&&new URL(item.url).origin!=='http://127.0.0.1:4190').length,0,id+' external requests');
  for(const error of evidence.errors){const status=id==='P3-T10-conflict-preserves-draft'?412:id==='P3-T11-save-failure'?503:null;assert.ok(status&&error.kind==='console'&&error.location?.url==='http://127.0.0.1:4190/company.team/app/editor-api/file?namespace=company.team&path=%2Fpage.json'&&error.message.startsWith(`Failed to load resource: the server responded with a status of ${status} (`),id+' unexpected browser error');}
  const writes=evidence.state.inventory.filter(item=>item.method==='PUT');
  if(id==='P3-T04-visual-edit'){
    assert.equal(writes.length,1);assert.equal(writes[0].status,200);
    assert.equal(JSON.parse(writes[0].body).title,'P3 visual field saved');
    assert.equal(JSON.parse(evidence.state.schema).title,'P3 visual field saved');assert.equal(evidence.state.version,3);
    assert.equal(evidence.observation.status,'Saved and read back');
  }
  if(id==='P3-T10-conflict-preserves-draft'){
    assert.equal(writes.length,1);assert.equal(writes[0].status,412);
    assert.equal(JSON.parse(evidence.observation.draft).title,'P3 changed field');
    assert.match(evidence.observation.status,/412/);
    assert.equal(JSON.parse(evidence.state.schema).title,'Concurrent update');assert.equal(evidence.state.version,2);
  }
  if(id==='P3-T13-no-external-network')assert.ok(evidence.requests.some(item=>item.url.endsWith('/editor-assets/preview.js')),'hostile schema preview must load');
  if(id==='P3-T15-theme-locale-width-focus'){
    const expected=[];for(const locale of ['en','zh_CN'])for(const theme of ['light','dark','dark-2','syncWithSystem'])for(const width of [1440,390])expected.push([locale,theme,width]);
    assert.deepEqual(matrix.map(item=>[item.locale,item.theme,item.width]),expected,'exact 16 matrix rows');
    for(const row of matrix){assert.deepEqual(row.errors,[]);assert.deepEqual(row.refreshedPreferences,{theme:row.theme,locale:row.locale});assert.equal(row.focus.overflow,false);assert.equal(row.focus.tag,'BUTTON');assert.equal(row.focus.outline,'solid');assert.equal(row.focus.outlineWidth,'3px');assert.equal(row.focus.background,row.theme==='light'?'rgb(245, 245, 250)':'rgb(24, 24, 36)');assert.equal(row.visual.effectiveBackground,row.theme==='light'?'rgb(255, 255, 255)':'rgb(7, 13, 20)');assert.equal(row.visual.color,row.theme==='light'?'rgb(21, 27, 38)':'rgb(247, 248, 250)');}
  }
}
export function checkReport(report,expected){
  assert.equal(report.schemaVersion,1);
  assert.match(report.scope,/TEST TRANSPORT ONLY/);
  assert.match(report.sourceSHA,/^[a-f0-9]{40}$/);
  assert.equal(report.sourceSHA,report.inputs.sourceSHA);
  assert.match(report.inputs.sourceSha256,/^[a-f0-9]{64}$/);
  assert.match(report.inputs.manifestSha256,/^[a-f0-9]{64}$/);
  assert.equal(report.operatorInvalidation,false,'operatorInvalidation: core inputs changed during browser run');
  assert.deepEqual(report.unknownOrDuplicate||[],[]);
  assert.deepEqual(report.cases.map(item=>item.id),expected,'fixed case IDs must be unique and in contract order');
  assert.equal(new Set(report.cases.map(item=>item.id)).size,15);
  for(const item of report.cases){assert.equal(item.status,'passed',item.id);assert.deepEqual(item.errors,[],item.id);assert.ok(item.attachments.some(value=>value.name==='screenshot'&&/^[a-f0-9]{64}$/.test(value.sha256)),item.id+' screenshot');assert.ok(item.attachments.some(value=>value.name==='request-inventory'&&/^[a-f0-9]{64}$/.test(value.sha256)),item.id+' inventory');}
  assert.equal(report.runnerStatus,'passed');
  assert.equal(report.acceptancePassed,true);
  return true;
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const plugin=resolve(import.meta.dirname,'../..');
  const report=JSON.parse(await readFile(process.argv[2]||resolve(plugin,'.work/p3-browser-tests/transport-summary.json')));
  const plan=JSON.parse(await readFile(resolve(plugin,'contracts/p3-cases.json')));
  checkReport(report,plan.transport);
  assert.equal(hash(JSON.stringify(report.inputs.source)),report.inputs.sourceSha256);
  assert.equal(report.inputs.assets['runtime-manifest.json'],report.inputs.manifestSha256);
  for(const item of report.cases)for(const attachment of item.attachments){assert.ok(attachment.path,'retained evidence path is required');assert.equal(hash(await readFile(attachment.path)),attachment.sha256,'evidence hash mismatch');}
  for(const item of report.cases){const evidence=JSON.parse(await readFile(item.attachments.find(value=>value.name==='request-inventory').path));const attachment=item.attachments.find(value=>value.name==='preference-matrix');checkSemantics(item.id,evidence,attachment?JSON.parse(await readFile(attachment.path)):undefined);}
  for(const [name,expected] of Object.entries(report.inputs.assets))assert.equal(hash(await readFile(resolve(plugin,'.work/p3-browser-tests/dist',name))),expected,'snapshot asset mismatch: '+name);
  console.log('15 fixed TEST TRANSPORT Chromium cases passed; production is outside this report');
}

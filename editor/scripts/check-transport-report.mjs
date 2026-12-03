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
  if(id==='P3-T12-parent-readonly'){
    const readonly=evidence.observation.readonly;
    assert.ok(readonly,'readonly keyboard and storage evidence required');
    const discovery=readonly.discovery;
    assert.ok(discovery,'saved reference discovery and click evidence required');
    assert.deepEqual(discovery.beforeClick.relatedReads,[]);
    assert.equal(discovery.beforeClick.inventory.filter(item=>item.url.includes('/related-file')).length,0,'no target prefetch');
    assert.equal(discovery.forgedStatus,403);
    assert.equal(discovery.siblingStatus,403);
    assert.deepEqual(discovery.rejected.relatedReads,[]);
    assert.equal(discovery.rejected.schema,discovery.beforeClick.schema);
    assert.equal(discovery.rejected.version,discovery.beforeClick.version);
    assert.deepEqual(discovery.rejected.files,discovery.beforeClick.files);
    assert.deepEqual(discovery.afterClick.relatedReads,[{namespace:'company',path:'/page.json',sourcePath:'/page.json'}]);
    assert.equal(writes.length,0);
    assert.notEqual(readonly.attemptedText,readonly.before);
    assert.equal(JSON.parse(readonly.attemptedText).title,'P3 changed field');
    assert.equal(JSON.parse(readonly.before).title,'Parent original');
    assert.equal(readonly.after,readonly.before);
    assert.equal(evidence.observation.draft,readonly.before);
    assert.equal(readonly.saveDisabled,true);
    assert.equal(readonly.parentBefore.namespace,'company');
    assert.equal(readonly.parentBefore.path,'/page.json');
    assert.equal(readonly.parentBefore.canWrite,false);
    assert.equal(readonly.parentBefore.readonly,true);
    const related=evidence.requests.filter(item=>item.method==='GET'&&new URL(item.url).pathname.endsWith('/editor-api/related-file'));
    assert.ok(related.some(item=>{const query=new URL(item.url).searchParams;return query.get('sourcePath')==='/page.json'&&query.get('namespace')==='company'&&query.get('path')==='/page.json';}),'browser must click the saved reference');
    for(const item of evidence.state.inventory){const url=new URL(item.url,'http://127.0.0.1:4190');if(/\/editor-api\/(tree|file|directory)$/.test(url.pathname))assert.equal(url.searchParams.get('namespace'),'company.team','ordinary endpoints stay in current namespace');}
    assert.equal(JSON.parse(readonly.parentBefore.text).title,'Parent original');
    assert.deepEqual(readonly.parentAfter,readonly.parentBefore);
  }
  if(id==='P3-T08-invalid-json'){
    assert.equal(writes.length,0,'invalid native Code must not issue PUT');
    assert.equal(evidence.observation.draft,'{\n  "type":');
    assert.match(evidence.observation.status,/Unexpected end of JSON input/);
  }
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
    for(const row of matrix){
      assert.equal(row.editingTheme,'light');assert.equal(row.themeControlDisabled,true);
      assert.equal(row.preview?.resolvedTheme,row.theme==='light'?'light':'dark');
      assert.equal(row.preview.rendererTheme,row.preview.resolvedTheme==='light'?'cxd':'dark');
      const inputClasses=row.preview.inputRendererClass?.split(/\s+/)||[];
      assert.ok(inputClasses.includes(`${row.preview.rendererTheme}-TextControl-input`),'actual input renderer class must match preview theme');
      assert.ok(!inputClasses.includes(`${row.preview.rendererTheme==='dark'?'cxd':'dark'}-TextControl-input`),'opposite input renderer theme must not remain');
      assert.equal(row.preview.returnedEditingLight,true);
      const channels=value=>{const values=typeof value==='string'?value.match(/^rgb\((\d+), (\d+), (\d+)\)$/)?.slice(1).map(Number):undefined;assert.ok(values?.length===3&&values.every(channel=>channel>=0&&channel<=255),'valid computed RGB required');return values;};
      const pageClasses=row.preview.pageClass?.split(/\s+/)||[];
      assert.ok(pageClasses.includes(`${row.preview.rendererTheme}-Page`),'actual Page class required');
      assert.ok(!pageClasses.includes(`${row.preview.rendererTheme==='dark'?'cxd':'dark'}-Page`),'opposite Page theme must not remain');
      const pageBackground=channels(row.preview.pageBackground),titleBackground=channels(row.preview.titleBackground),titleColor=channels(row.preview.titleColor);
      assert.ok(row.preview.resolvedTheme==='dark'?Math.max(...pageBackground)<100:Math.min(...pageBackground)>200,'Page background must match preview theme');
      const luminance=values=>values.map(value=>{const channel=value/255;return channel<=0.04045?channel/12.92:((channel+0.055)/1.055)**2.4;}).reduce((total,channel,index)=>total+channel*[0.2126,0.7152,0.0722][index],0);
      const foregroundLuminance=luminance(titleColor),backgroundLuminance=luminance(titleBackground);
      const contrast=(Math.max(foregroundLuminance,backgroundLuminance)+0.05)/(Math.min(foregroundLuminance,backgroundLuminance)+0.05);
      assert.ok(contrast>=4.5,'title contrast recomputed from RGB must be at least 4.5');
      assert.ok(Number.isFinite(row.preview.titleContrast)&&Math.abs(row.preview.titleContrast-contrast)<=1e-6,'reported title contrast must match recomputed RGB contrast');
      const background=channels(row.preview.inputBackground),foreground=channels(row.preview.inputColor);
      assert.equal(background?.length,3,'preview computed input background required');assert.equal(foreground?.length,3,'preview computed input color required');
      assert.ok(row.preview.resolvedTheme==='dark'?Math.max(...background)<100&&Math.min(...foreground)>140:Math.min(...background)>200&&Math.max(...foreground)<100,'preview input colors must match preferred theme');
    }
    for(const row of matrix){const channels=row.codeBackground?.match(/[\d.]+/g)?.slice(0,3).map(Number);assert.equal(channels?.length,3,'native Code background must be recorded');assert.ok(Math.min(...channels)>200,'editing native Code background must remain light');}
    for(const row of matrix){assert.deepEqual(row.errors,[]);assert.deepEqual(row.refreshedPreferences,{theme:row.theme,locale:row.locale});assert.equal(row.focus.overflow,false);assert.equal(row.focus.tag,'BUTTON');assert.equal(row.focus.outline,'solid');assert.equal(row.focus.outlineWidth,'3px');assert.equal(row.focus.background,'rgb(245, 245, 250)');assert.equal(row.visual.effectiveBackground,'rgb(255, 255, 255)');assert.equal(row.visual.color,'rgb(21, 27, 38)');}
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

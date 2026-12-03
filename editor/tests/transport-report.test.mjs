import {test} from 'node:test';
import assert from 'node:assert/strict';
import {checkReport,checkSemantics} from '../scripts/check-transport-report.mjs';
const ids=Array.from({length:15},(_,index)=>`case-${index}`);
function valid(){return {schemaVersion:1,scope:'TEST TRANSPORT ONLY',sourceSHA:'a'.repeat(40),inputs:{sourceSHA:'a'.repeat(40),sourceSha256:'b'.repeat(64),manifestSha256:'c'.repeat(64)},operatorInvalidation:false,cases:ids.map(id=>({id,status:'passed',errors:[],attachments:[{name:'screenshot',sha256:'d'.repeat(64)},{name:'request-inventory',sha256:'e'.repeat(64)}]})),runnerStatus:'passed',acceptancePassed:true};}
test('accepts complete ordered transport report',()=>assert.equal(checkReport(valid(),ids),true));
for(const [name,mutate] of [
  ['duplicate ID',value=>{value.cases[1].id=value.cases[0].id;}],
  ['reordered cases',value=>{value.cases.reverse();}],
  ['missing case',value=>{value.cases.pop();}],
  ['notRun',value=>{value.cases[2].status='notRun';}],
  ['failure',value=>{value.cases[2].status='failed';}],
  ['operator invalidation',value=>{value.operatorInvalidation=true;}],
  ['missing screenshot',value=>{value.cases[2].attachments.shift();}],
  ['missing inventory',value=>{value.cases[2].attachments.pop();}],
  ['unbound source',value=>{value.sourceSHA='f'.repeat(40);}]
])test(`rejects ${name}`,()=>{const report=valid();mutate(report);assert.throws(()=>checkReport(report,ids));});
function observation(){return {errors:[],requests:[{url:'http://127.0.0.1:4190/company.team/app/editor-assets/preview.js'}],state:{schema:JSON.stringify({title:'P3 visual field saved'}),version:3,inventory:[{method:'PUT',status:200,body:JSON.stringify({title:'P3 visual field saved'})}]},observation:{status:'Saved and read back'}};}
test('T12 requires unchanged copied draft, disabled Save, zero PUT and unchanged parent readback',()=>{
  const value=observation();value.state.inventory=[];
  const before=JSON.stringify({type:'page',title:'Parent original'});
  const parentBefore={namespace:'company',path:'/page.json',text:before,etag:'parent-version',canWrite:false,readonly:true};
  value.requests.push({method:'GET',url:'http://127.0.0.1:4190/company.team/app/editor-api/related-file?sourcePath=%2Fpage.json&namespace=company&path=%2Fpage.json'});
  const baseline={relatedReads:[],inventory:[],schema:'saved source',version:1,files:[]};
  value.observation={draft:before,readonly:{before,after:before,attemptedText:JSON.stringify({type:'page',title:'P3 changed field'}),saveDisabled:true,parentBefore,parentAfter:{...parentBefore}}};
  value.observation.readonly.discovery={beforeClick:structuredClone(baseline),rejected:structuredClone(baseline),afterClick:{relatedReads:[{namespace:'company',path:'/page.json',sourcePath:'/page.json'}]},forgedStatus:403,siblingStatus:403};
  checkSemantics('P3-T12-parent-readonly',value);
  for(const mutate of [entry=>{delete entry.observation.readonly.discovery;},entry=>{entry.observation.readonly.discovery.beforeClick.relatedReads.push({});},entry=>{entry.observation.readonly.discovery.forgedStatus=200;},entry=>{entry.observation.readonly.discovery.siblingStatus=200;},entry=>{entry.observation.readonly.discovery.rejected.schema='changed';},entry=>{entry.observation.readonly.discovery.afterClick.relatedReads=[];}]){
    const changed=structuredClone(value);mutate(changed);assert.throws(()=>checkSemantics('P3-T12-parent-readonly',changed));
  }
  for(const mutate of [entry=>{entry.requests.pop();},entry=>{entry.requests[1].url=entry.requests[1].url.replace('sourcePath=%2Fpage.json','sourcePath=%2Fdraft.json');},entry=>{entry.state.inventory.push({method:'GET',url:'/company.team/app/editor-api/tree?namespace=company&path=%2F'});},entry=>{entry.observation.readonly.parentBefore.readonly=false;}]){
    const changed=structuredClone(value);mutate(changed);assert.throws(()=>checkSemantics('P3-T12-parent-readonly',changed));
  }
  for(const mutate of [entry=>{delete entry.observation.readonly;},entry=>{entry.observation.readonly.after='changed';},entry=>{entry.observation.readonly.saveDisabled=false;},entry=>{entry.state.inventory.push({method:'PUT',status:403});},entry=>{entry.observation.readonly.parentAfter.text='changed';},entry=>{entry.observation.readonly.parentAfter.etag='changed';}]){
    const changed=structuredClone(value);mutate(changed);assert.throws(()=>checkSemantics('P3-T12-parent-readonly',changed));
  }
});
test('T08 requires invalid draft, parse error and zero PUT',()=>{const value=observation();value.state.inventory=[];value.observation={draft:'{\n  "type":',status:'Unexpected end of JSON input'};checkSemantics('P3-T08-invalid-json',value);value.state.inventory.push({method:'PUT',status:400});assert.throws(()=>checkSemantics('P3-T08-invalid-json',value));value.state.inventory=[];value.observation.draft='{}';assert.throws(()=>checkSemantics('P3-T08-invalid-json',value));value.observation.draft='{\n  "type":';value.observation.status='Saved and read back';assert.throws(()=>checkSemantics('P3-T08-invalid-json',value));});
test('T04 rejects unchanged PUT title and forged saved state',()=>{const value=observation();checkSemantics('P3-T04-visual-edit',value);value.state.inventory[0].body=JSON.stringify({title:'P3 initial'});assert.throws(()=>checkSemantics('P3-T04-visual-edit',value));});
test('T04 requires actual PUT',()=>{const value=observation();value.state.inventory=[];assert.throws(()=>checkSemantics('P3-T04-visual-edit',value));});
test('T04 rejects readback differing from PUT',()=>{const value=observation();value.state.schema=JSON.stringify({title:'P3 initial'});assert.throws(()=>checkSemantics('P3-T04-visual-edit',value));});
test('rejects browser error relabeled expected',()=>{const value=observation();value.errors=[{kind:'requestfailed',expected:true,url:'http://127.0.0.1:4190/pkg/editor.worker.js'}];assert.throws(()=>checkSemantics('P3-T04-visual-edit',value));});
test('T10 requires 412, preserved draft and concurrent storage',()=>{const value=observation();value.state.version=2;value.state.inventory[0].status=412;value.state.schema=JSON.stringify({title:'Concurrent update'});value.observation={status:'HTTP 412',draft:JSON.stringify({title:'P3 changed field'})};checkSemantics('P3-T10-conflict-preserves-draft',value);value.observation.draft=JSON.stringify({title:'Concurrent update'});assert.throws(()=>checkSemantics('P3-T10-conflict-preserves-draft',value));value.observation.draft=JSON.stringify({title:'P3 changed field'});value.state.inventory[0].status=200;assert.throws(()=>checkSemantics('P3-T10-conflict-preserves-draft',value));});
test('T13 rejects external request and absent preview',()=>{const value=observation();checkSemantics('P3-T13-no-external-network',value);value.requests.push({url:'https://evil.test/api'});assert.throws(()=>checkSemantics('P3-T13-no-external-network',value));value.requests=[{url:'http://127.0.0.1:4190/'}];assert.throws(()=>checkSemantics('P3-T13-no-external-network',value));});
function matrix(){const rows=[];for(const locale of ['en','zh_CN'])for(const theme of ['light','dark','dark-2','syncWithSystem'])for(const width of [1440,390])rows.push({locale,theme,width,editingTheme:'light',themeControlDisabled:true,codeBackground:'rgb(255, 255, 255)',preview:{resolvedTheme:theme==='light'?'light':'dark',rendererTheme:theme==='light'?'cxd':'dark',inputRendererClass:theme==='light'?'cxd-TextControl-input':'dark-TextControl-input',inputBackground:theme==='light'?'rgb(255, 255, 255)':'rgb(7, 13, 20)',inputColor:theme==='light'?'rgb(21, 27, 38)':'rgb(247, 248, 250)',pageClass:theme==='light'?'cxd-Page':'dark-Page',pageBackground:theme==='light'?'rgb(255, 255, 255)':'rgb(7, 13, 20)',titleBackground:theme==='light'?'rgb(255, 255, 255)':'rgb(7, 13, 20)',titleColor:theme==='light'?'rgb(21, 27, 38)':'rgb(247, 248, 250)',titleContrast:theme==='light'?17.26055016781519:18.354345,returnedEditingLight:true},errors:[],refreshedPreferences:{theme,locale},focus:{overflow:false,tag:'BUTTON',outline:'solid',outlineWidth:'3px',background:'rgb(245, 245, 250)'},visual:{effectiveBackground:'rgb(255, 255, 255)',color:'rgb(21, 27, 38)'}});return rows;}
for(const [name,mutate] of [
 ['missing preview',rows=>{delete rows[0].preview;}],
 ['missing Page class',rows=>{delete rows[2].preview.pageClass;}],
 ['wrong Page class',rows=>{rows[2].preview.pageClass='cxd-Page';}],
 ['mixed Page classes',rows=>{rows[2].preview.pageClass='dark-Page cxd-Page';}],
 ['dark Page white background',rows=>{rows[2].preview.pageBackground='rgb(255, 255, 255)';}],
 ['missing title color',rows=>{delete rows[2].preview.titleColor;}],
 ['missing title background',rows=>{delete rows[2].preview.titleBackground;}],
 ['forged readable contrast on white title background',rows=>{rows[2].preview.titleBackground='rgb(255, 255, 255)';}],
 ['forged contrast number',rows=>{rows[2].preview.titleContrast=99;}],
 ['missing contrast number',rows=>{delete rows[2].preview.titleContrast;}],
 ['invalid RGB channels',rows=>{rows[2].preview.titleColor='rgb(999, 999, 999)';}],
 ['missing actual input renderer class',rows=>{delete rows[2].preview.inputRendererClass;}],
 ['dark preview still cxd renderer',rows=>{rows[2].preview.inputRendererClass='cxd-TextControl-input';}],
 ['mixed input renderer classes',rows=>{rows[2].preview.inputRendererClass='dark-TextControl-input cxd-TextControl-input';}],
 ['missing renderer marker',rows=>{delete rows[0].preview.rendererTheme;}],
 ['light renderer marker not cxd',rows=>{rows[0].preview.rendererTheme='light';}],
 ['dark renderer marker not dark',rows=>{rows[2].preview.rendererTheme='cxd';}],
 ['editing theme enabled',rows=>{rows[0].themeControlDisabled=false;}],
 ['editing theme not light',rows=>{rows[0].editingTheme='dark';}],
 ['system preview ignores dark media',rows=>{rows.find(row=>row.theme==='syncWithSystem').preview.resolvedTheme='light';}],
 ['dark2 preview not dark',rows=>{rows.find(row=>row.theme==='dark-2').preview.resolvedTheme='light';}],
 ['dark preview white input',rows=>{rows[2].preview.inputBackground='rgb(255, 255, 255)';}],
 ['dark preview dark text',rows=>{rows[2].preview.inputColor='rgb(21, 27, 38)';}],
 ['light preview dark input',rows=>{rows[0].preview.inputBackground='rgb(7, 13, 20)';}],
 ['return does not restore light',rows=>{rows[2].preview.returnedEditingLight=false;}],
 ['preferred theme overwritten',rows=>{rows[2].refreshedPreferences.theme='light';}]
])test(`T15 rejects ${name}`,()=>{const rows=matrix();checkSemantics('P3-T15-theme-locale-width-focus',observation(),rows);mutate(rows);assert.throws(()=>checkSemantics('P3-T15-theme-locale-width-focus',observation(),rows));});
for(const [name,mutate] of [['missing Code background',rows=>{delete rows[0].codeBackground;}],['editing dark Code background',rows=>{rows[2].codeBackground='rgb(30, 30, 30)';}],['missing row',rows=>rows.pop()],['duplicate row',rows=>{rows[1]=rows[0];}],['editing dark input background',rows=>{rows[2].visual.effectiveBackground='rgb(7, 13, 20)';}],['invisible focus',rows=>{rows[0].focus.outline='none';}]])test(`T15 rejects ${name}`,()=>{const rows=matrix();checkSemantics('P3-T15-theme-locale-width-focus',observation(),rows);mutate(rows);assert.throws(()=>checkSemantics('P3-T15-theme-locale-width-focus',observation(),rows));});

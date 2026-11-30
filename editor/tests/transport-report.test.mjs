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
test('T04 rejects unchanged PUT title and forged saved state',()=>{const value=observation();checkSemantics('P3-T04-visual-edit',value);value.state.inventory[0].body=JSON.stringify({title:'P3 initial'});assert.throws(()=>checkSemantics('P3-T04-visual-edit',value));});
test('T04 requires actual PUT',()=>{const value=observation();value.state.inventory=[];assert.throws(()=>checkSemantics('P3-T04-visual-edit',value));});
test('T04 rejects readback differing from PUT',()=>{const value=observation();value.state.schema=JSON.stringify({title:'P3 initial'});assert.throws(()=>checkSemantics('P3-T04-visual-edit',value));});
test('rejects browser error relabeled expected',()=>{const value=observation();value.errors=[{kind:'requestfailed',expected:true,url:'http://127.0.0.1:4190/pkg/editor.worker.js'}];assert.throws(()=>checkSemantics('P3-T04-visual-edit',value));});
test('T10 requires 412, preserved draft and concurrent storage',()=>{const value=observation();value.state.version=2;value.state.inventory[0].status=412;value.state.schema=JSON.stringify({title:'Concurrent update'});value.observation={status:'HTTP 412',draft:JSON.stringify({title:'P3 changed field'})};checkSemantics('P3-T10-conflict-preserves-draft',value);value.observation.draft=JSON.stringify({title:'Concurrent update'});assert.throws(()=>checkSemantics('P3-T10-conflict-preserves-draft',value));value.observation.draft=JSON.stringify({title:'P3 changed field'});value.state.inventory[0].status=200;assert.throws(()=>checkSemantics('P3-T10-conflict-preserves-draft',value));});
test('T13 rejects external request and absent preview',()=>{const value=observation();checkSemantics('P3-T13-no-external-network',value);value.requests.push({url:'https://evil.test/api'});assert.throws(()=>checkSemantics('P3-T13-no-external-network',value));value.requests=[{url:'http://127.0.0.1:4190/'}];assert.throws(()=>checkSemantics('P3-T13-no-external-network',value));});
function matrix(){const rows=[];for(const locale of ['en','zh_CN'])for(const theme of ['light','dark','dark-2','syncWithSystem'])for(const width of [1440,390])rows.push({locale,theme,width,errors:[],refreshedPreferences:{theme,locale},focus:{overflow:false,tag:'BUTTON',outline:'solid',outlineWidth:'3px',background:theme==='light'?'rgb(245, 245, 250)':'rgb(24, 24, 36)'},visual:{effectiveBackground:theme==='light'?'rgb(255, 255, 255)':'rgb(7, 13, 20)',color:theme==='light'?'rgb(21, 27, 38)':'rgb(247, 248, 250)'}});return rows;}
for(const [name,mutate] of [['missing row',rows=>rows.pop()],['duplicate row',rows=>{rows[1]=rows[0];}],['dark white background',rows=>{rows[2].visual.effectiveBackground='rgb(255, 255, 255)';}],['invisible focus',rows=>{rows[0].focus.outline='none';}]])test(`T15 rejects ${name}`,()=>{const rows=matrix();checkSemantics('P3-T15-theme-locale-width-focus',observation(),rows);mutate(rows);assert.throws(()=>checkSemantics('P3-T15-theme-locale-width-focus',observation(),rows));});

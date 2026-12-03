import assert from 'node:assert/strict';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {inventory,plugin,hash} from '../tests/freeze-inputs.mjs';

const directory=resolve(plugin,'.work/editor-experience');
const inputs=JSON.parse(await readFile(resolve(directory,'inputs.json')));
assert.deepEqual(await inventory(resolve(plugin,'editor/src')),inputs.source,'Editor source changed during experience tests');
assert.deepEqual(await inventory(resolve(plugin,'editor/dist')),inputs.assets,'Editor assets changed during experience tests');
const raw=await readFile(resolve(directory,'playwright.json'));
const report=JSON.parse(raw),specs=[];
function visit(suite){specs.push(...suite.specs||[]);for(const child of suite.suites||[])visit(child);}
for(const suite of report.suites)visit(suite);
const expected=['native component panel canvas and property panel are usable',
  'native component insertion and field properties persist after reload',
  'native undo redo survive the isolated preview round trip',
  'a new draft clears the previous saved message',
  'switching files resets history without undoing into another file',
  'unchanged files switch and reload without discard confirmation'];
assert.deepEqual(specs.map(spec=>spec.title),expected);
assert.equal(report.stats.expected,6);assert.equal(report.stats.unexpected,0);assert.equal(report.stats.skipped,0);assert.equal(report.stats.flaky,0);
const stage=resolve(directory,'stage');await mkdir(stage,{recursive:true});
const cases=[];
for(const [index,spec] of specs.entries()){
  assert.equal(spec.tests.length,1);const test=spec.tests[0];
  assert.equal(test.results.length,1);const result=test.results[0];assert.equal(result.status,'passed');
  assert.deepEqual(result.errors,[]);
  const screenshots=result.attachments.filter(attachment=>attachment.contentType==='image/png');
  assert.ok(screenshots.length>0);
  const attachments=[];
  for(const [number,screenshot] of screenshots.entries()){
    const bytes=await readFile(screenshot.path),path=`case-${index+1}-${number}.png`;
    await writeFile(resolve(stage,path),bytes);attachments.push({path,sha256:hash(bytes)});
  }
  cases.push({name:spec.title,status:'passed',attachments});
}
await writeFile(resolve(stage,'report.json'),JSON.stringify({schemaVersion:1,
  scope:'TEST TRANSPORT ONLY; no production identity, authorization or storage proof',
  inputs,originalReportSha256:hash(raw),cases,passed:6,failed:0,skipped:0,notRun:0},null,2)+'\n');
console.log('Native editor experience: 6 passed, 0 failed/skipped/notRun; source and assets unchanged');

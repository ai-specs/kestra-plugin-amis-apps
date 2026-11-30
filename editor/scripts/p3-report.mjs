import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,relative} from 'node:path';
import {root,sha256,sourceEvidence} from '../../ui/scripts/p1-report.mjs';
export {root,sha256,sourceEvidence};
export let reportDirectory=resolve(root,'editor/reports');
export function configureRun(directory){reportDirectory=resolve(directory);}
export async function writeP3Report(kind,results,metadata={}) {
  assert.ok(['transport','production'].includes(kind));
  const bytes=await readFile(resolve(root,'contracts/p3-cases.json'));
  const expected=JSON.parse(bytes)[kind];
  assert.equal(new Set(expected).size,expected.length);
  const cases=expected.map(id=>{
    const matches=results.filter(item=>item.id===id);
    return matches.length===1?matches[0]:{id,status:matches.length?'failed':'not-run',evidence:[],error:matches.length?'Duplicate case ID':'Not executed'};
  });
  const stats={expected:expected.length,passed:0,failed:0,skipped:0,notRun:0};
  for(const item of cases){assert.ok(['passed','failed','skipped','not-run'].includes(item.status));stats[item.status==='not-run'?'notRun':item.status]++;}
  const host=JSON.parse(await readFile(resolve(root,'.integration/host-provenance.json')));
  const report={schemaVersion:1,stage:'P3',scope:kind==='transport'?'test-transport':'production-auth-storage-with-explicit-test-policy-cases',
    manifestSha256:sha256(bytes),...await sourceEvidence(),hostImage:host.image,hostExecutableSha256:host.sha256,
    jarSha256:metadata.jarSha256??null,...metadata,cases,stats,
    passed:stats.passed===expected.length&&results.every(item=>expected.includes(item.id))&&metadata.interrupted!==true};
  await mkdir(reportDirectory,{recursive:true});
  await writeFile(resolve(reportDirectory,`p3-${kind}.json`),JSON.stringify(report,null,2)+'\n');
  return report;
}
export async function evidenceFile(id,value) {
  const path=resolve(reportDirectory,'p3-production-evidence',id+'.json');
  await mkdir(resolve(reportDirectory,'p3-production-evidence'),{recursive:true});
  await writeFile(path,JSON.stringify(value,null,2)+'\n');
  return {path:relative(reportDirectory,path),sha256:sha256(await readFile(path))};
}

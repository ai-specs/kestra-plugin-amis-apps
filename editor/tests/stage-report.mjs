import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,dirname} from 'node:path';
import {createHash} from 'node:crypto';
import {checkReport,checkSemantics} from '../scripts/check-transport-report.mjs';
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const plugin=resolve(import.meta.dirname,'../..');
const [mode,input,output]=process.argv.slice(2);
function safe(root,path){assert.match(path,/^[A-Za-z0-9_.\/-]+$/);assert.ok(!path.startsWith('/')&&!path.split('/').includes('..'));return resolve(root,path);}
async function verify(root){
  const binding=JSON.parse(await readFile(resolve(root,'artifact-manifest.json')));
  for(const [path,expected] of Object.entries(binding.files))assert.equal(hash(await readFile(safe(root,path))),expected,path);
  const report=JSON.parse(await readFile(resolve(root,'transport-summary.json')));
  const plan=JSON.parse(await readFile(resolve(root,'p3-cases.json')));
  checkReport(report,plan.transport);
  assert.equal(hash(JSON.stringify(report.inputs.source)),report.inputs.sourceSha256);
  assert.equal(report.inputs.manifestSha256,report.inputs.assets['runtime-manifest.json']);
  for(const item of report.cases){
    for(const attachment of item.attachments)assert.equal(hash(await readFile(safe(root,attachment.path))),attachment.sha256);
    const evidence=JSON.parse(await readFile(safe(root,item.attachments.find(value=>value.name==='request-inventory').path)));
    const matrix=item.attachments.find(value=>value.name==='preference-matrix');
    checkSemantics(item.id,evidence,matrix?JSON.parse(await readFile(safe(root,matrix.path))):undefined);
  }
  for(const [path,expected] of Object.entries(report.inputs.assets))assert.equal(hash(await readFile(safe(root,'snapshot/dist/'+path))),expected);
  assert.match(binding.originalReportSha256,/^[a-f0-9]{64}$/);
  console.log('Portable P3 artifact: hashes, 15 cases and critical semantics verified');
}
if(mode==='stage'){
  assert.ok(input&&output,'stage requires original report and new output directory');
  const raw=await readFile(resolve(input));const report=JSON.parse(raw);
  checkReport(report,JSON.parse(await readFile(resolve(plugin,'contracts/p3-cases.json'))).transport);
  const root=resolve(output);await mkdir(root,{recursive:false});
  const files={};
  async function put(path,bytes){await mkdir(dirname(safe(root,path)),{recursive:true});await writeFile(safe(root,path),bytes);files[path]=hash(bytes);}
  delete report.inputs.jar.path;
  for(const item of report.cases)for(const [index,attachment] of item.attachments.entries()){
    assert.ok(['image/png','application/json','text/plain'].includes(attachment.contentType),'unsafe attachment type: '+attachment.contentType);
    const bytes=await readFile(attachment.path);assert.equal(hash(bytes),attachment.sha256);
    const path=`evidence/${item.id}/${index}-${attachment.name}.${attachment.contentType==='image/png'?'png':'json'}`;
    await put(path,bytes);attachment.path=path;
  }
  const snapshot=resolve(plugin,'.work/p3-browser-tests/dist');
  for(const [path,expected] of Object.entries(report.inputs.assets)){const bytes=await readFile(safe(snapshot,path));assert.equal(hash(bytes),expected);await put('snapshot/dist/'+path,bytes);}
  await put('p3-cases.json',await readFile(resolve(plugin,'contracts/p3-cases.json')));
  await put('transport-summary.json',Buffer.from(JSON.stringify(report,null,2)));
  await writeFile(resolve(root,'artifact-manifest.json'),JSON.stringify({schemaVersion:1,scope:report.scope,originalReportSha256:hash(raw),files},null,2));
  await verify(root);
}else if(mode==='verify')await verify(resolve(input));
else throw Error('Use stage <original-report> <new-directory> or verify <artifact-directory>');

import {readFile,writeFile,mkdir,cp,readdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {resolve} from 'node:path';
export const plugin=resolve(import.meta.dirname,'../..');
export const evidence=resolve(plugin,'.work/p3-browser-tests');
export const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
export async function inventory(directory){const values={};async function visit(path,prefix=''){for(const entry of await readdir(path,{withFileTypes:true})){if(entry.isDirectory())await visit(resolve(path,entry.name),prefix+entry.name+'/');else values[prefix+entry.name]=hash(await readFile(resolve(path,entry.name)));}}await visit(directory);return values;}
export default async function freeze(){
  await mkdir(evidence,{recursive:true});
  const source=await inventory(resolve(plugin,'editor/src'));
  const before=await inventory(resolve(plugin,'editor/dist'));
  const snapshot=resolve(evidence,'snapshots',new Date().toISOString().replaceAll(/[^0-9A-Za-z]/g,'-'));
  await mkdir(snapshot,{recursive:true});
  await cp(resolve(plugin,'editor/dist'),resolve(snapshot,'dist'),{recursive:true});
  await cp(resolve(plugin,'ui/dist'),resolve(snapshot,'runtime-dist'),{recursive:true});
  const {rm}=await import('node:fs/promises');
  await rm(resolve(evidence,'dist'),{recursive:true,force:true});
  await rm(resolve(evidence,'runtime-dist'),{recursive:true,force:true});
  await cp(resolve(snapshot,'dist'),resolve(evidence,'dist'),{recursive:true});
  await cp(resolve(snapshot,'runtime-dist'),resolve(evidence,'runtime-dist'),{recursive:true});
  const assets=await inventory(resolve(evidence,'dist'));
  const runtimeAssets=await inventory(resolve(evidence,'runtime-dist'));
  const jar=resolve(plugin,'build/libs/kestra-plugin-amis-apps-0.0.1-SNAPSHOT.jar');
  let jarEvidence;try{jarEvidence={path:jar,sha256:hash(await readFile(jar)),status:'local candidate; release and source correspondence not verified'};}catch{jarEvidence={status:'not available; not verified'};}
  const inputs={scope:'TEST TRANSPORT ONLY; no production identity, authorization or persistence proof',sourceSHA:execFileSync('git',['rev-parse','HEAD'],{cwd:plugin,encoding:'utf8'}).trim(),dirty:execFileSync('git',['status','--short'],{cwd:plugin,encoding:'utf8'}),source,sourceSha256:hash(JSON.stringify(source)),assets,runtimeAssets,manifestSha256:assets['runtime-manifest.json'],buildSourceCorrespondence:'not verified: core owns build; source and dist independently frozen, no build attestation',casesSha256:hash(await readFile(resolve(plugin,'contracts/p3-cases.json'))),jar:jarEvidence,operatorInvalidation:JSON.stringify(before)!==JSON.stringify(assets),startedAt:new Date().toISOString()};
  await writeFile(resolve(evidence,'inputs.json'),JSON.stringify(inputs,null,2));
}

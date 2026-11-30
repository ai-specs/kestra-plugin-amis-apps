import {readFile,writeFile,mkdir,lstat,realpath} from 'node:fs/promises';
import {resolve,relative,isAbsolute} from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
export function safeInputs(inputs){
  if(!inputs)return {status:'missing'};
  const result={};
  for(const key of ['sourceSHA','sourceSha256','manifestSha256','casesSha256']){
    if(inputs[key]!==undefined){if(!/^[a-f0-9]{40,64}$/.test(inputs[key]))throw Error('Unsafe diagnostic input digest');result[key]=inputs[key];}
  }
  for(const key of ['source','assets','runtimeAssets'])if(inputs[key]!==undefined){
    result[key]={};for(const [path,digest]of Object.entries(inputs[key])){
      if(!/^[A-Za-z0-9_.\/-]+$/.test(path)||path.startsWith('/')||path.split('/').includes('..')||!/^[a-f0-9]{64}$/.test(digest))throw Error('Unsafe diagnostic input inventory');
      result[key][path]=digest;
    }
  }
  if(inputs.jar?.sha256!==undefined){if(!/^[a-f0-9]{64}$/.test(inputs.jar.sha256))throw Error('Unsafe diagnostic jar digest');result.jar={sha256:inputs.jar.sha256};}
  return result;
}
async function stage(){
const plugin=resolve(import.meta.dirname,'../..');
const report=JSON.parse(await readFile(resolve(plugin,'.work/p3-browser-tests/transport-summary.json')));
const destination=resolve(plugin,'.work/p3-browser-tests/diagnostic-stage');await mkdir(destination,{recursive:true});
const attachments=[];
const owner=resolve(plugin,'.work/p3-browser-tests');
const expected=JSON.parse(await readFile(resolve(plugin,'contracts/p3-cases.json'))).transport;
for(const item of report.cases||[])for(const [index,entry]of (item.attachments||[]).entries()){
  if(!expected.includes(item.id)||!/^[A-Za-z0-9_-]+$/.test(entry.name||''))throw Error('Unsafe diagnostic attachment identity');
  if(!['image/png','application/json','text/plain'].includes(entry.contentType))continue;
  const source=resolve(entry.path),within=relative(owner,source);
  if(within.startsWith('..')||isAbsolute(within)||(await lstat(source)).isSymbolicLink()||await realpath(source)!==source)throw Error('Diagnostic attachment escapes owned evidence');
  const bytes=await readFile(source);const actual=createHash('sha256').update(bytes).digest('hex');
  if(actual!==entry.sha256)throw Error('Diagnostic attachment hash mismatch');
  const name=item.id+'-'+index+'-'+entry.name+(entry.contentType==='image/png'?'.png':'.json');
  if(entry.contentType!=='image/png'&&/(?:"cookie"|"authorization"|"password"|"access_token"|"refresh_token")\s*:/i.test(bytes.toString()))continue;
  await writeFile(resolve(destination,name),bytes);attachments.push({caseId:item.id,name,sha256:actual});
}
const safeErrors=value=>JSON.stringify(value??[]).replaceAll(plugin,'[plugin]').replaceAll(process.env.HOME||'__no_home__','[home]');
await writeFile(resolve(destination,'diagnostic-summary.json'),JSON.stringify({scope:'DIAGNOSTIC ONLY; failed transport evidence',startedAt:report.startedAt??'missing',
  stats:report.stats??{status:'missing'},inputs:safeInputs(report.inputs),cases:report.cases?.map(item=>({id:item.id,status:item.status,errors:JSON.parse(safeErrors(item.errors))})),attachments},null,2));
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))await stage();

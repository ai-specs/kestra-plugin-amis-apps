import {readFile,writeFile,mkdir,cp} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import {inventory,plugin,evidence,hash} from './freeze-inputs.mjs';
export default class Reporter{
  results=[];
  onTestEnd(test,result){this.results.push({id:test.title.replace('TEST TRANSPORT ',''),status:result.status,errors:result.errors,attachments:result.attachments});}
  async onEnd(result){
    const plan=JSON.parse(await readFile(resolve(plugin,'contracts/p3-cases.json')));
    const inputs=JSON.parse(await readFile(resolve(evidence,'inputs.json')));
    const currentSource=await inventory(resolve(plugin,'editor/src'));
    const currentAssets=await inventory(resolve(plugin,'editor/dist'));
    const currentRuntime=await inventory(resolve(plugin,'ui/dist'));
    const operatorInvalidation=inputs.operatorInvalidation||JSON.stringify(currentSource)!==JSON.stringify(inputs.source)||JSON.stringify(currentAssets)!==JSON.stringify(inputs.assets)||JSON.stringify(currentRuntime)!==JSON.stringify(inputs.runtimeAssets);
    const cases=plan.transport.map(id=>this.results.find(item=>item.id===id)||{id,status:'notRun',errors:[],attachments:[]});
    const unknownOrDuplicate=this.results.filter((item,index)=>!plan.transport.includes(item.id)||this.results.findIndex(other=>other.id===item.id)!==index);
    const archive=resolve(evidence,'history',inputs.startedAt.replaceAll(/[^0-9A-Za-z]/g,'-'));
    await mkdir(archive,{recursive:true});
    for(const item of cases){
      const directory=resolve(archive,item.id);await mkdir(directory,{recursive:true});
      for(const [index,attachment] of item.attachments.entries()){
        const extension=attachment.path?extname(attachment.path):attachment.contentType==='image/png'?'.png':'.json';
        const target=resolve(directory,`${String(index).padStart(2,'0')}-${attachment.name.replaceAll(/[^A-Za-z0-9_-]/g,'-')}${extension}`);
        try{const bytes=attachment.path?await readFile(attachment.path):attachment.body;await writeFile(target,bytes);attachment.path=target;attachment.sha256=hash(bytes);}catch(error){attachment.retentionError=error.message;}
        delete attachment.body;
      }
    }
    const summary={schemaVersion:1,scope:inputs.scope,sourceSHA:inputs.sourceSHA,inputs,operatorInvalidation,unknownOrDuplicate,runnerStatus:result.status,cases,acceptancePassed:!operatorInvalidation&&unknownOrDuplicate.length===0&&cases.every(item=>item.status==='passed'),finishedAt:new Date().toISOString()};
    await writeFile(resolve(evidence,'transport-summary.json'),JSON.stringify(summary,null,2));
    await writeFile(resolve(archive,'transport-summary.json'),JSON.stringify(summary,null,2));
    await cp(resolve(evidence,'inputs.json'),resolve(archive,'inputs.json'));
  }
}

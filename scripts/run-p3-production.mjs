import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir,copyFile,chmod,lstat,realpath,rm} from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
import {execFileSync,spawn} from 'node:child_process';
import {resolve,isAbsolute,relative,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {checkedOptions,composeConfiguration as p2Configuration} from './run-p2-production.mjs';
import {root,sha256,sourceEvidence,configureRun,writeP3Report} from '../editor/scripts/p3-report.mjs';
import {verifyPrivateIdentity} from './check-p3-report.mjs';
export async function archiveReferenced(report,source,destination){
  await mkdir(destination,{recursive:true});const selected=new Set();
  for(const item of report.cases)for(const entry of item.evidence){
    const path=resolve(source,entry.path),rel=relative(source,path);
    assert.ok(!isAbsolute(entry.path)&&!rel.startsWith('..')&&!isAbsolute(rel));
    assert.equal(await realpath(path),path);assert.equal((await lstat(path)).isSymbolicLink(),false);
    const bytes=await readFile(path);assert.equal(sha256(bytes),entry.sha256);
    assert.equal(JSON.parse(bytes).runId,report.runId,'Attachment belongs to another run');
    if(!selected.has(rel)){await mkdir(dirname(resolve(destination,rel)),{recursive:true});await writeFile(resolve(destination,rel),bytes);selected.add(rel);}
  }
  await writeFile(resolve(destination,'p3-production.json'),JSON.stringify(report,null,2)+'\n');
}
export function composeConfiguration(options,secrets){
  const config=p2Configuration({...options,owner:options.owner},secrets);
  const host=config.services.kestra;
  const primary=JSON.parse(host.environment.KESTRA_CONFIGURATION);
  primary.kestra.oidc.registration={enabled:true};
  primary.kestra.rbac={enabled:false,typed:{enabled:true},evaluation:{enabled:false},'application-groups':{enabled:false}};
  host.environment.KESTRA_CONFIGURATION=JSON.stringify(primary);
  host.environment.KESTRA_OIDC_BOOTSTRAP_USERNAME='p3-admin';
  host.environment.KESTRA_OIDC_BOOTSTRAP_EMAIL='p3-admin@example.invalid';
  const secondary=structuredClone(host);
  const secondaryConfig=structuredClone(primary);
  secondaryConfig.micronaut.server.port=options.port+1;
  secondaryConfig.micronaut.security.oauth2.clients.kestra.openid['jwks-uri']=`http://kestra:${options.port}/oidc/jwks`;
  secondary.command=['server','webserver'];secondary.ports=[`127.0.0.1:${options.port+1}:${options.port+1}`];
  secondary.environment.KESTRA_CONFIGURATION=JSON.stringify(secondaryConfig);
  delete secondary.environment.KESTRA_OIDC_BOOTSTRAP_USERNAME;
  delete secondary.environment.KESTRA_OIDC_BOOTSTRAP_PASSWORD;
  delete secondary.environment.KESTRA_OIDC_BOOTSTRAP_EMAIL;
  config.services.secondary=secondary;
  return config;
}
async function compileProbe(directory){
  execFileSync('bash',[resolve(root,'scripts/gradle.sh'),'p3PolicyJar'],{cwd:root,stdio:'pipe'});
  const jar=resolve(directory,'p3-explicit-test-policy.jar');
  await copyFile(resolve(root,process.env.AMIS_BUILD_DIR||'build','p3-test-policy/p3-explicit-test-policy.jar'),jar);
  return {jar,sha256:sha256(await readFile(jar))};
}
export async function run(optionsPath){
  const options=checkedOptions(JSON.parse(await readFile(optionsPath)));
  assert.ok(options.port<65535);
  const images=execFileSync('docker',['ps','--format','{{.Image}}'],{encoding:'utf8'}).trim().split('\n');
  assert.ok(!images.some(image=>/(?:^|\/)postgres(?::|@|$)/.test(image)),'Existing PostgreSQL detected; stop and report to controller');
  assert.equal(sha256(await readFile(options.jar)),options.jarSha256);
  const hostImage=(await readFile(resolve(root,'host-contract.properties'),'utf8')).trim().replace(/^overlay.image=/,'');
  await mkdir(options.directory);
  const runtimeJar=resolve(options.directory,'kestra-amis-apps.jar');await copyFile(options.jar,runtimeJar);await chmod(runtimeJar,0o444);
  const probe=await compileProbe(options.directory);
  const project='amis-p3-'+randomBytes(5).toString('hex');
  const reportDirectory=resolve(options.directory,'reports');await mkdir(reportDirectory);configureRun(reportDirectory);
  const sourceAtStart=await sourceEvidence();
  const secrets=Object.fromEntries(['database','client','password'].map(key=>[key,randomBytes(24).toString('hex')]));
  const composePath=resolve(options.directory,'compose.json');
  await writeFile(composePath,JSON.stringify(composeConfiguration({...options,jar:runtimeJar,hostImage,owner:project},secrets)),{mode:0o600});
  const browserPath=resolve(options.directory,'browser-options.json');
  await writeFile(browserPath,JSON.stringify({...options,runId:project,reportDirectory,jar:runtimeJar,hostImage,probe,project,composePath,
    baseUrl:`http://localhost:${options.port}`,secondaryUrl:`http://localhost:${options.port+1}`,username:'p3-admin',password:secrets.password}),{mode:0o600});
  const compose=args=>execFileSync('docker',['compose','-p',project,'-f',composePath,...args],{stdio:'pipe',maxBuffer:32*1024*1024});
  const owners=()=>{for(const id of compose(['ps','-aq']).toString().trim().split('\n').filter(Boolean))assert.equal(execFileSync('docker',['inspect','--format','{{index .Config.Labels "owner"}}',id],{encoding:'utf8'}).trim(),project);};
  let result;
  try{
    compose(['up','-d','postgres','kestra']);owners();
    result=await new Promise((done,reject)=>{
      const child=spawn(process.execPath,[resolve(root,'editor/scripts/p3-production.mjs'),browserPath],{cwd:root,stdio:'inherit'});
      let force;
      const timer=setTimeout(()=>{console.error('P3 owned browser subprocess exceeded overall deadline');child.kill('SIGTERM');force=setTimeout(()=>child.kill('SIGKILL'),5000);},options.caseIds?180000:600000);
      child.once('error',error=>{clearTimeout(timer);clearTimeout(force);reject(error);});
      child.once('exit',code=>{clearTimeout(timer);clearTimeout(force);done(code);});
    });
  }finally{
    try{await writeFile(resolve(options.directory,'test-policy-audit.ndjson'),compose(['exec','-T','kestra','cat','/tmp/p3-policy-audit.ndjson']));}catch{}
    try{await writeFile(resolve(options.directory,'host-private.log'),compose(['logs','--no-color']),{mode:0o600});}
    finally{
      owners();compose(['down','-v','--remove-orphans']);
      const remaining={containers:execFileSync('docker',['ps','-aq','--filter',`label=owner=${project}`],{encoding:'utf8'}).trim()?1:0,
        networks:execFileSync('docker',['network','ls','-q','--filter',`label=owner=${project}`],{encoding:'utf8'}).trim()?1:0,
        volumes:execFileSync('docker',['volume','ls','-q','--filter',`label=owner=${project}`],{encoding:'utf8'}).trim()?1:0};
      const path=resolve(reportDirectory,'p3-production.json');
      let report;
      try{report=JSON.parse(await readFile(path));assert.equal(report.runId,project);}
      catch{const sourceAtEnd=await sourceEvidence();report=await writeP3Report('production',[],{runId:project,interrupted:true,
        failure:'Owned browser subprocess exited without a valid report',jarSha256:options.jarSha256,sourceAtStart,sourceAtEnd,
        sourceStable:JSON.stringify(sourceAtStart)===JSON.stringify(sourceAtEnd)});}
      if(result!==0){report.passed=false;report.interrupted=report.interrupted||result===null;}
      report.cleanup={owner:project,ownerVerified:true,remaining};
      if(report.passed){
        try{
          for(const item of report.cases){
            const evidence=JSON.parse(await readFile(resolve(reportDirectory,item.evidence[0].path)));
            for(const identity of [evidence.identity,evidence.switchedIdentity,evidence.noList?.identity,...(evidence.identities||[])].filter(Boolean))
              await verifyPrivateIdentity(identity,options.directory);
          }
          report.identityVerification={method:'local-rs256-proof-reverification',runId:project,caseCount:report.cases.length};
        }catch(error){
          report.passed=false;report.verificationFailure='Local identity proof verification failed';result=1;
          report.cases[0]={...report.cases[0],status:'failed',error:'Local identity proof verification failed'};
          report.stats.passed--;report.stats.failed++;
        }
      }
      await writeFile(path,JSON.stringify(report,null,2)+'\n');assert.deepEqual(remaining,{containers:0,networks:0,volumes:0});
      await archiveReferenced(report,reportDirectory,resolve(options.directory,'public-evidence'));
      if(result===0&&report.passed){
        const publishedEvidence=resolve(root,'editor/reports/p3-production-evidence');
        try{assert.equal((await lstat(publishedEvidence)).isSymbolicLink(),false);}catch(error){if(error.code!=='ENOENT')throw error;}
        await rm(publishedEvidence,{recursive:true,force:true});
        await archiveReferenced(report,reportDirectory,resolve(root,'editor/reports'));
      }
    }
  }
  assert.equal(result,0,'P3 production checks failed; inspect exact case report');
}
if(process.argv[1]===fileURLToPath(import.meta.url))await run(process.argv[2]);

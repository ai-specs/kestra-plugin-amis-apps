import {execFileSync,spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
export async function holdDocumentLock(options){
  const key=createHash('sha256').update('amis-editor-v1\0main\0company.p3.team\0/pages/home.json').digest().readBigInt64BE();
  const child=spawn('docker',['compose','-p',options.project,'-f',options.composePath,'exec','-T','postgres','psql','-U','amis_p1','-d','amis_p1','-At'],{stdio:['pipe','pipe','pipe']});
  let output='';child.stdout.on('data',bytes=>{output+=bytes;});
  child.stdin.write(`BEGIN; SELECT pg_advisory_xact_lock(${key}); SELECT 'P3_LOCK_HELD';\n`);
  const end=Date.now()+10000;
  while(!output.includes('P3_LOCK_HELD')&&Date.now()<end)await new Promise(done=>setTimeout(done,20));
  if(!output.includes('P3_LOCK_HELD')){child.kill();throw Error('Dedicated PG lock connection did not acquire lock');}
  return async()=>{
    child.stdin.end('ROLLBACK;\n');
    await new Promise((done,reject)=>{const timer=setTimeout(()=>{child.kill();reject(Error('PG lock release deadline'));},5000);child.once('exit',()=>{clearTimeout(timer);done();});});
  };
}

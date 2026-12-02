import {mkdir,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {execFileSync} from 'node:child_process';
import {inventory,plugin} from './freeze-inputs.mjs';

export default async function setup(){
  const directory=resolve(plugin,'.work/editor-experience');
  await mkdir(directory,{recursive:true});
  const inputs={commit:execFileSync('git',['rev-parse','HEAD'],{cwd:plugin,encoding:'utf8'}).trim(),
    source:await inventory(resolve(plugin,'editor/src')),assets:await inventory(resolve(plugin,'editor/dist'))};
  await writeFile(resolve(directory,'inputs.json'),JSON.stringify(inputs,null,2)+'\n');
}

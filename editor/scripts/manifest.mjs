import {readFile,readdir,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {extname} from 'node:path';
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json; charset=utf-8','.woff':'font/woff','.woff2':'font/woff2','.ttf':'font/ttf','.eot':'font/vnd.ms-fontobject','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.gif':'image/gif','.webp':'image/webp','.ico':'image/x-icon'};
const assets={};
const previewScript=await readFile('dist/assets/preview.js','utf8');
await writeFile('dist/assets/preview.js',previewScript.replace(/<\/script/gi,'<\\/script'));
async function inlineCss(sourcePath){
  const source=new URL('../'+sourcePath,import.meta.url);
  let css=await readFile(source,'utf8');
  const urls=[...new Set([...css.matchAll(/url\(([^)]+)\)/g)].map(match=>match[1].replace(/^["']|["']$/g,'')))];
  for(const url of urls){
    if(url.startsWith('data:')||url.startsWith('#'))continue;
    if(/^(https?:|\/\/)/.test(url))throw Error('External preview CSS asset');
    const file=new URL(url.split(/[?#]/)[0],source);
    const bytes=await readFile(file);
    css=css.replaceAll(url,`data:${types[extname(file.pathname)]||'application/octet-stream'};base64,${bytes.toString('base64')}`);
  }
  return css;
}
const previewFrameCss=await readFile('src/preview-frame.css','utf8');
const previewCss=(await Promise.all(['node_modules/amis/lib/themes/cxd.css','node_modules/amis-editor-core/lib/style.css'].map(inlineCss))).join('\n')+'\n'+previewFrameCss;
await writeFile('dist/assets/preview.css',previewCss);
const previewDarkCss=(await Promise.all(['node_modules/amis/lib/themes/dark.css','node_modules/amis-editor-core/lib/style.css'].map(inlineCss))).join('\n')+'\n'+previewFrameCss;
await writeFile('dist/assets/preview-dark.css',previewDarkCss);
async function visit(dir,prefix=''){for(const entry of await readdir(dir,{withFileTypes:true})){const path=prefix+entry.name;if(entry.isDirectory())await visit(dir+'/'+entry.name,path+'/');else if(path!=='runtime-manifest.json'){const bytes=await readFile(dir+'/'+entry.name);const contentType=types[extname(path)];if(!contentType)throw Error('Unknown editor asset '+path);assets[path]={sha256:createHash('sha256').update(bytes).digest('hex'),contentType};}}}
await visit('dist');
let html=await readFile('dist/index.html','utf8');
html=html.replaceAll('./assets/','./editor-assets/');
await writeFile('dist/index.html',html);
assets['index.html'].sha256=createHash('sha256').update(html).digest('hex');
await writeFile('dist/runtime-manifest.json',JSON.stringify({version:1,entry:'index.html',assets},null,2)+'\n');

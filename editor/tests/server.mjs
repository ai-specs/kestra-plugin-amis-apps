import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import {createHash} from 'node:crypto';
import {referencePaths} from '../src/related-resources.mjs';
const root=process.env.P3_TEST_DIST?resolve(process.env.P3_TEST_DIST):resolve(import.meta.dirname,'../dist');
const port=Number(process.env.P3_TEST_PORT||4190);
let inventory=[];
let relatedReads=[];
let fault;
const original=JSON.stringify({type:'page',title:'P3 initial',data:{name:'Ada'},body:[{type:'tpl',tpl:'Hello ${name}'},{type:'input-text',name:'name',label:'Name'}]});
const files=new Map();
const runtimeRoot=process.env.P3_TEST_RUNTIME_DIST?resolve(process.env.P3_TEST_RUNTIME_DIST):resolve(import.meta.dirname,'../../ui/dist');
let schema=JSON.stringify({type:'page',title:'P3 initial',data:{name:'Ada'},body:[{type:'tpl',tpl:'Hello ${name}'},{type:'input-text',name:'name',label:'Name'}]});
let version=1;
const content=()=>({namespace:'company.team',path:'/page.json',text:schema,revision:version,etag:'"'+String(version).padStart(64,'0')+'"',readonly:false,canWrite:true});
createServer(async(request,response)=>{
  try {
    response.setHeader('Cache-Control','no-store');
    const url=new URL(request.url,'http://localhost');
    if(url.pathname==='/health'){response.end('ok');return;}
    if(url.pathname==='/favicon.ico'){response.statusCode=204;response.end();return;}
    const send=value=>{response.setHeader('Content-Type','application/json');response.end(JSON.stringify(value));};
    if(url.pathname==='/__test/reset'&&request.method==='POST'){schema=original;version=1;inventory=[];relatedReads=[];fault=null;files.clear();send({scope:'TEST TRANSPORT ONLY'});return;}
    if(url.pathname==='/__test/state'){send({schema,version,inventory,relatedReads,files:[...files]});return;}
    if(url.pathname==='/__test/fault'&&request.method==='POST'){let raw='';for await(const chunk of request)raw+=chunk;fault=JSON.parse(raw);send({fault});return;}
    if(url.pathname==='/__test/seed'&&request.method==='POST'){let raw='';for await(const chunk of request)raw+=chunk;const value=JSON.parse(raw);schema=JSON.stringify(value.schema);version++;send({version});return;}
    const entry={method:request.method,url:url.pathname+url.search,status:null};inventory.push(entry);response.on('finish',()=>{entry.status=response.statusCode;});
    if(url.pathname.endsWith('/editor-api/related-file')){
      const namespace=url.searchParams.get('namespace'),target=url.searchParams.get('path'),sourcePath=url.searchParams.get('sourcePath');
      const saved=sourcePath==='/page.json'?schema:files.get('company.team'+sourcePath);
      if(request.method!=='GET'||namespace!=='company'||!saved||!referencePaths(saved).includes(target)){response.statusCode=403;send({});return;}
      relatedReads.push({namespace,path:target,sourcePath});
      send({...content(),namespace,path:target,text:JSON.stringify({type:'page',title:'Parent original',body:[]}),readonly:true,canWrite:false});return;
    }
    if(/\/editor-api\/(tree|file|directory)$/.test(url.pathname)&&url.searchParams.get('namespace')!=='company.team'){response.statusCode=403;send({});return;}
    if(url.pathname.endsWith('/editor-api/directory')&&request.method==='POST'){
      const namespace=url.searchParams.get('namespace'),path=url.searchParams.get('path');
      if(namespace!=='company.team'){response.statusCode=403;send({});return;}
      if(files.has(namespace+path)){response.statusCode=409;send({});return;}
      files.set(namespace+path,null);response.statusCode=201;send({path,directory:true});return;
    }
    if(url.pathname.endsWith('/editor-api/tree')){response.setHeader('Content-Type','application/json');response.end(JSON.stringify(url.searchParams.get('path')==='/nested'?[{path:'/nested/child.json',directory:false}]:[{path:'/page.json',directory:false},{path:'/nested',directory:true},...[...files].filter(([key])=>key.startsWith('company.team/')&&key.slice('company.team/'.length).indexOf('/')===-1).map(([key,value])=>({path:key.slice('company.team'.length),directory:value===null}))]));return;}
    if(url.pathname.endsWith('/editor-api/file')){
      response.setHeader('Content-Type','application/json');
      if(request.method==='POST'){
        const namespace=url.searchParams.get('namespace'),path=url.searchParams.get('path');
        let body='';for await(const chunk of request)body+=chunk;entry.body=body;
        if(namespace!=='company.team'){response.statusCode=403;send({});return;}
        if(path==='/page.json'||files.has(namespace+path)){response.statusCode=409;send({});return;}
        if(JSON.parse(body).type!=='page'){response.statusCode=400;send({});return;}
        files.set(namespace+path,body);response.statusCode=201;send({...content(),namespace,path,text:body});return;
      }
      if(request.method==='PUT'){
        if(url.searchParams.get('namespace')!=='company.team'){response.statusCode=403;response.end('{}');return;}
        if(fault){response.statusCode=fault.status;fault=null;response.end('{}');return;}
        if(request.headers['if-match']!==content().etag){response.statusCode=412;response.end('{}');return;}
        let body='';for await(const chunk of request)body+=chunk;entry.body=body;entry.ifMatch=request.headers['if-match'];
        const parsed=JSON.parse(body);if(parsed.type!=='page'){response.statusCode=400;response.end('{}');return;}
        const target=url.searchParams.get('path');
        if(target==='/page.json'){schema=body;version++;}else{files.set('company.team'+target,body);version++;}
      }
      const namespace=url.searchParams.get('namespace'),target=url.searchParams.get('path');
      if(namespace!=='company.team'||target!=='/page.json'){
        const key=namespace+target;if(!files.has(key))files.set(key,JSON.stringify({type:'page',title:namespace==='company'?'Parent original':'Nested page',body:[]}));
        response.end(JSON.stringify({...content(),namespace,path:target,text:files.get(key),canWrite:namespace==='company.team',readonly:namespace!=='company.team'}));return;
      }
      response.end(JSON.stringify(content()));return;
    }
    if(url.pathname==='/company.team/app/schemas/home'){response.setHeader('Content-Type','application/json');response.end(schema);return;}
    let path,assetRoot=root;
    if(url.pathname.endsWith('/editor'))path='index.html';
    else if(url.pathname.includes('/editor-assets/'))path='assets/'+url.pathname.split('/editor-assets/')[1];
    else if(url.pathname==='/company.team/app/pages/home'){path='index.html';assetRoot=runtimeRoot;}
    else if(url.pathname.includes('/assets/')){path='assets/'+url.pathname.split('/assets/')[1];assetRoot=runtimeRoot;}
    else {response.statusCode=404;response.end();return;}
    if(path.includes('..')||path.includes('%'))throw Error('Unsafe path');
    let bytes=await readFile(resolve(assetRoot,path));
    if(path==='index.html'&&assetRoot===runtimeRoot){const bootstrap={version:1,namespace:'company.team',flowId:'app',pageId:'home',schemaUrl:'/company.team/app/schemas/home',apiBase:'/company.team/app/apis/',assetBase:'/company.team/app/assets/',limits:{requestTimeoutMs:3000,pollIntervalMs:100,pollTimeoutMs:1000}};bytes=bytes.toString().replace('__AMIS_BASE__','/company.team/app/').replace('__AMIS_CSRF__','test-transport-csrf').replace('__AMIS_BOOTSTRAP__',JSON.stringify(bootstrap));}
    if(path==='index.html'&&assetRoot===root){
      const bootstrap={version:1,namespace:'company.team',flowId:'app',pages:[{pageId:'home',path:'/page.json',url:'/company.team/app/pages/home'}],apiBase:'/company.team/app/editor-api/'};
      bytes=bytes.toString().replace('__AMIS_BASE__','/company.team/app/').replace('__AMIS_CSRF__','test-transport-csrf').replace('__AMIS_BOOTSTRAP__',JSON.stringify(bootstrap));
      const previewHash=createHash('sha256').update(await readFile(resolve(root,'assets/preview.js'))).digest('base64');
      const imageAssets=`http://${request.headers.host}/company.team/app/editor-assets/`;
      response.setHeader('Content-Security-Policy',[`default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self'`,`default-src 'none'; script-src 'self' 'sha256-${previewHash}'; style-src 'self' 'unsafe-inline'; img-src data: ${imageAssets}; font-src 'self' data:; worker-src 'self'; connect-src 'self'; frame-src 'self'; media-src 'none'; object-src 'none'; base-uri 'self'; form-action 'none'; frame-ancestors 'self'`]);
    }
    response.setHeader('Content-Type',({'.html':'text/html','.js':'text/javascript','.css':'text/css','.woff':'font/woff','.woff2':'font/woff2','.ttf':'font/ttf'})[extname(path)]||'application/octet-stream');response.end(bytes);
  }catch(error){response.statusCode=500;response.end(error.message);}
}).listen(port,'127.0.0.1',()=>console.log(`P3 TEST TRANSPORT ONLY: http://127.0.0.1:${port}/company.team/app/editor; in-memory, no production identity/permissions/persistence`));

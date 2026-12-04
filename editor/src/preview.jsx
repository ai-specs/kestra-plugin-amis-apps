import React from 'react';
import ReactDOM from 'react-dom';
import {Editor} from 'amis-editor';
const reject=()=>Promise.reject(Error('Offline preview'));
const blocked=()=>{let status=document.getElementById('preview-status');if(!status){status=document.createElement('p');status.id='preview-status';status.setAttribute('role','status');document.body.append(status);}status.textContent='Network requests and navigation are disabled in draft preview';};
const schema=JSON.parse(document.getElementById('preview-schema').textContent);
const container=document.getElementById('preview');
ReactDOM.render(<Editor value={schema} onChange={()=>{}} preview readonly theme={container.dataset.theme} appLocale={document.documentElement.lang} amisEnv={{theme:container.dataset.theme,enableAMISDebug:false,isMobile:()=>container.dataset.mobile==='true',fetcher:reject,jumpTo:blocked,notify:(_type,message)=>{blocked();document.getElementById('preview-status').textContent=String(message);},alert:blocked,confirm:()=>Promise.resolve(false)}}/>,container);

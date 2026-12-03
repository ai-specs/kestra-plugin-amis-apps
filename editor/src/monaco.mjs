import EditorWorker from 'monaco-editor/esm/vs/editor/editor.worker?worker';
import JsonWorker from 'monaco-editor/esm/vs/language/json/json.worker?worker';
import CssWorker from 'monaco-editor/esm/vs/language/css/css.worker?worker';
import HtmlWorker from 'monaco-editor/esm/vs/language/html/html.worker?worker';
import TypeScriptWorker from 'monaco-editor/esm/vs/language/typescript/ts.worker?worker';
import {editor} from 'monaco-editor';
export function setNativeEditorTheme(dark){editor.setTheme(dark?'vs-dark':'vs');}
let activeCodeModel,retainedCode=null;
export function releaseRetainedCode(){retainedCode=null;}
export function retainNativeCode(text){
 retainedCode=text;
 if(activeCodeModel&&!activeCodeModel.isDisposed()&&activeCodeModel.getValue()!==text)activeCodeModel.setValue(text);
}
export function observeNativeCode(onChange){
 const subscriptions=new Map();
 let activeModel;
 const attach=model=>{
  if(model.uri.scheme!=='isuda'||model.uri.authority!=='schema')return;
  subscriptions.set(model,model.onDidChangeContent(event=>{
   if(document.activeElement?.closest('.ae-CodePanel'))activeModel=model;
   if(model===activeModel)activeCodeModel=model;
   if(model===activeCodeModel&&retainedCode!==null&&model.getValue()!==retainedCode){model.setValue(retainedCode);return;}
   if(model===activeModel)onChange(model.getValue(),{programmatic:event.isFlush});
  }));
 };
 editor.getModels().forEach(attach);
 const created=editor.onDidCreateModel(attach);
 const editorCreated=editor.onDidCreateEditor(()=>queueMicrotask(()=>setNativeEditorTheme(false)));
 return()=>{created.dispose();editorCreated.dispose();subscriptions.forEach(subscription=>subscription.dispose());};
}
window.MonacoEnvironment={getWorker(_module,label){
  if(label==='json')return new JsonWorker();
  if(['css','scss','less'].includes(label))return new CssWorker();
  if(['html','handlebars','razor'].includes(label))return new HtmlWorker();
  if(['typescript','javascript'].includes(label))return new TypeScriptWorker();
  return new EditorWorker();
}};

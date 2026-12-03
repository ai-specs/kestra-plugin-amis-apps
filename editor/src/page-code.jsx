import React,{useContext} from 'react';
import {CodePlugin,CodeEditor,WidthDraggableContainer} from 'amis-editor-core';

export const NativeCodeValidation=React.createContext(()=>{});

function PageCodePanel({store,manager,onChange}){
 const onParsed=useContext(NativeCodeValidation);
 const chinese=manager.config.appLocale==='zh-CN';
 return <div className="ae-CodePanel" data-code-provider="page">
  <div className="panel-header">{chinese?'源码':'Source code'}</div>
  <div className="ae-CodePanel-content"><CodeEditor value={store.valueWithoutHiddenProps}
   $schema={store.jsonSchemaUri} $schemaUrl={manager.config.$schemaUrl}
   onChange={value=>{if(value?.type==='page')onChange(value);onParsed?.(value);}}/></div>
 </div>;
}

export class PageCodePlugin extends CodePlugin{
 constructor(manager){
  super(manager);
  this.component=WidthDraggableContainer(PageCodePanel);
 }
 buildEditorPanel(context,panels){
  super.buildEditorPanel(context,panels);
  const panel=panels.find(item=>item.key==='code');
  if(panel)panel.component=this.component;
 }
}

export const excludeGenericCode=(_id,plugin)=>plugin===CodePlugin;

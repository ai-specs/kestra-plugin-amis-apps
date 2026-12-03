import assert from 'node:assert/strict';

function normalized(value,reference,schema=true){
 if(Array.isArray(value))return value.map((entry,index)=>normalized(entry,reference?.[index],schema));
 if(!value||typeof value!=='object')return value;
 const current=schema&&value.type==='page'&&value.body&&typeof value.body==='object'&&!Array.isArray(value.body)?{...value,body:[value.body]}:value;
 const expected=schema&&reference?.type==='page'&&reference.body&&typeof reference.body==='object'&&!Array.isArray(reference.body)?{...reference,body:[reference.body]}:reference;
 const result={};
 for(const key of Object.keys(current).sort()){
  const entry=current[key];
  if(schema&&typeof current.type==='string'&&key==='id'&&typeof entry==='string'&&entry.startsWith('u:')&&expected?.id===undefined)continue;
  if(schema&&current.type==='form'&&key==='feat'&&entry==='Insert'&&expected?.feat===undefined)continue;
  if(schema&&current.type==='page'&&key==='asideResizor'&&entry===false&&expected?.asideResizor===undefined)continue;
  if(schema&&current.type==='page'&&key==='pullRefresh'&&entry?.disabled===true&&Object.keys(entry).length===1&&expected?.pullRefresh===undefined)continue;
  result[key]=normalized(entry,expected?.[key],schema&&key!=='data');
 }
 return result;
}

export function assertNativeSchemaPreserved(actualText,requestedText){
 const requested=JSON.parse(requestedText);
 assert.deepEqual(normalized(JSON.parse(actualText),requested),normalized(requested,requested),'Native editor changed requested schema content');
}

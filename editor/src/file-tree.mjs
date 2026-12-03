// Loaded entries form one tree, rather than a flat list of absolute paths.
export function fileTree(entries, filter='') {
 const unique=new Map(entries.map(entry=>[entry.path,entry]));
 const query=filter.trim().toLocaleLowerCase();
 const included=new Set();
 for(const entry of unique.values()){
  if(query&&!entry.path.toLocaleLowerCase().includes(query))continue;
  let path=entry.path;
  while(path&&path!=='/'){included.add(path);path=path.slice(0,path.lastIndexOf('/'));}
 }
 const children=parent=>[...unique.values()]
  .filter(entry=>included.has(entry.path)&&entry.path.slice(0,entry.path.lastIndexOf('/'))===parent)
  .sort((a,b)=>Number(b.directory)-Number(a.directory)||a.path.localeCompare(b.path))
  .map(entry=>({...entry,children:entry.directory?children(entry.path):[]}));
 return children('');
}

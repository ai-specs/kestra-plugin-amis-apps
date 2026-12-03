const commands=[
 ['79d3abe929f67f0644a78bf32adb3a89',['⌘','c'],'b7d817611230d382f6ef92b41848a342'],
 ['eafbece1016a6af76cce466e55ad9f00',['⌘','v'],'e0b9bb8e41eccd3ce6b282664643d7f8'],
 ['43fc77886b7fbcd658f0ccdba36bd5a0',['⌘','x'],'a6be4ad12e9612811963c44466af3218'],
 ['bd9fcf46b4e5993f97fe04ee9ebcd7ed',['⌘','z'],'58887132871b71b015c3a391e7755815'],
 ['c3c873d33f1c6482c79b0ffd862786cd',['⌘','Shift','z'],'58887132871b71b015c3a391e7755815'],
 ['be5fbbe34ce9979bfb6576d9eddc5612',['⌘','s'],'1f81fd4598e9151538f29c41b8aa0020'],
 ['34d240d1ded259c32f7fee21e99c5671',['⌘','p'],'6722089d251c1e4aabe9d58c26a2208a'],
 ['2f4aaddde33c9b93c36fd2503f3d122b',['Delete'],'426cd14ebd62a4922186527d07ba37f3'],
 ['2f4aaddde33c9b93c36fd2503f3d122b',['Backspace'],'426cd14ebd62a4922186527d07ba37f3'],
 ['499e58e764420aeed2d1476a56d8fa34',['⌘','↑'],'d040485f0e3887f0b297f8f772db03e4'],
 ['08ad565f066d30572d1f8e2ee17cbe12',['⌘','↓'],'6348dc0e83d6ab391a8816f67d0e5ceb']
];
export function nativeShortcuts(translate,modifier='⌘'){
 return commands.map(([title,letters,tooltip])=>({title:translate(title),letters:letters.map(key=>key==='⌘'?modifier:key),tooltip:translate(tooltip)}));
}

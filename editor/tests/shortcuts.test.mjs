import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {nativeShortcuts} from '../src/shortcuts.mjs';

test('localized shortcut list retains the pinned native command identities and order',()=>{
 const source=readFileSync(new URL('../node_modules/amis-editor-core/esm/index.js',import.meta.url),'utf8');
 const start=source.indexOf('ShortcutKeyList=['),end=source.indexOf('],ShortcutKey=function',start);
 assert(start>=0&&end>start);
 const titles=[...source.slice(start,end).matchAll(/title:i18n\('([^']+)'\)/g)].map(match=>match[1]);
 assert.equal(titles.length,11);
 assert.deepEqual(nativeShortcuts(value=>value).map(command=>command.title),titles);
});

test('shortcut labels resolve on every language switch and use the platform modifier',()=>{
 const english=nativeShortcuts(key=>'en:'+key,'Ctrl');
 const chinese=nativeShortcuts(key=>'zh:'+key);
 assert(english.every(command=>command.title.startsWith('en:')&&command.tooltip.startsWith('en:')));
 assert(chinese.every(command=>command.title.startsWith('zh:')&&command.tooltip.startsWith('zh:')));
 assert.deepEqual(english[3].letters,['Ctrl','z']);
 assert.deepEqual(chinese[3].letters,['⌘','z']);
});

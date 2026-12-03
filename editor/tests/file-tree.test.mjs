import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fileTree} from '../src/file-tree.mjs';
const entries=[{path:'/pages',directory:true},{path:'/pages/nested',directory:true},{path:'/pages/nested/home.json',directory:false},{path:'/pages/other.json',directory:false},{path:'/top.json',directory:false}];
test('one directory node contains nested children without duplicated parents',()=>{
 const tree=fileTree([...entries,entries[0]]);
 assert.deepEqual(tree.map(n=>n.path),['/pages','/top.json']);
 assert.deepEqual(tree[0].children.map(n=>n.path),['/pages/nested','/pages/other.json']);
 assert.equal(tree[0].children[0].children[0].path,'/pages/nested/home.json');
});
test('filter keeps matching descendants and their parent chain only',()=>{
 const tree=fileTree(entries,'HOME.JSON');
 assert.equal(tree.length,1);assert.equal(tree[0].children.length,1);
 assert.equal(tree[0].children[0].children[0].path,'/pages/nested/home.json');
 assert.deepEqual(fileTree(entries,'missing'),[]);
});

import {copyFile, readFile} from 'node:fs/promises';
import {resolve} from 'node:path';

const root = resolve(import.meta.dirname, '..');
const html = await readFile(resolve(root, 'dist/index.html'), 'utf8');
const script = html.match(/<script[^>]+src="\.\/(assets\/[^"]+\.js)"/);
const stylesheet = html.match(/<link[^>]+rel="stylesheet"[^>]+href="\.\/(assets\/[^"]+\.css)"/);
if (!script || !stylesheet) throw new Error('Runtime entry assets not found');
await copyFile(resolve(root, 'dist', script[1]), resolve(root, 'dist/assets/runtime.js'));
await copyFile(resolve(root, 'dist', stylesheet[1]), resolve(root, 'dist/assets/runtime.css'));
console.log(JSON.stringify({script: script[1], stylesheet: stylesheet[1]}));

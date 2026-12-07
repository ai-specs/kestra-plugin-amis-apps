import {createHash} from 'node:crypto';
import {readdir, readFile, writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';

const root = resolve(import.meta.dirname, '..');
const output = resolve(root, 'dist-extension');
const contract = JSON.parse(await readFile(resolve(root, '.host-sdk/contract.json'), 'utf8'));
const mime = {js: 'application/javascript', mjs: 'application/javascript', css: 'text/css', json: 'application/json', png: 'image/png', svg: 'image/svg+xml', woff2: 'font/woff2', jpg: 'image/jpeg', webp: 'image/webp'};
const names = (await readdir(output)).filter(name => name !== 'manifest.json').sort();
if (!names.includes('entry.js')) throw new Error('Extension entry missing');
const files = {};
for (const name of names) {
  const bytes = await readFile(resolve(output, name));
  const type = mime[name.slice(name.lastIndexOf('.') + 1)];
  if (!type) throw new Error('Unsupported extension asset: ' + name);
  files[name] = {sha256: createHash('sha256').update(bytes).digest('hex'), mime: type};
}
const styles = names.filter(name => name.endsWith('.css'));
if (!styles.length) throw new Error('Extension stylesheet missing');
const titles = Object.fromEntries(contract.supportedLocales.map(locale => [locale, locale === 'zh_CN' ? 'AMIS 应用' : 'AMIS Apps']));
const manifest = {
  contractVersion: 1,
  id: 'amis-apps',
  resourceRoot: 'ui-extensions/amis-apps',
  entry: 'entry.js',
  styles,
  files,
  titles,
  capabilityPath: '/api/v1/main/extensions/amis-apps/capabilities'
};
await writeFile(resolve(output, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');

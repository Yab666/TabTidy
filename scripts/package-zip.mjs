import { createWriteStream, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { finished } from 'node:stream/promises';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { join, posix, relative, resolve } from 'node:path';

const pkg = JSON.parse(readFileSync(resolve(process.cwd(), 'package.json'), 'utf8'));
const distDir = resolve(process.cwd(), 'dist');
const releaseDir = resolve(process.cwd(), 'release');
mkdirSync(releaseDir, { recursive: true });

const zipPath = resolve(releaseDir, `tabtidy-v${pkg.version}-chromium.zip`);

const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  crcTable[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function walkFiles(dir) {
  const results = [];
  // Vite writes assets in parallel. Keep archive order independent of directory enumeration.
  for (const entry of readdirSync(dir).sort()) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      results.push(...walkFiles(full));
    } else {
      results.push(full);
    }
  }
  return results;
}

const files = walkFiles(distDir);
const manifest = JSON.parse(readFileSync(join(distDir, 'manifest.json'), 'utf8'));
if (manifest.version !== pkg.version || manifest.side_panel?.default_path !== 'sidepanel.html' ||
    manifest.background?.service_worker !== 'background.js' || !['bookmarks','tabs','sidePanel','tabGroups','storage','scripting','alarms','favicon','contextMenus'].every(p => manifest.permissions.includes(p))) {
  throw new Error('The manifest version or entry points do not match the release.');
}
const names = new Set(files.map(file => relative(distDir, file).replace(/\\/g, '/')));
const required = ['index.html', 'sidepanel.html', 'offscreen.html', 'recall.js', 'wasm/tabtidy_engine.wasm', 'background.js', 'manifest.json', 'icons/icon.svg',
  ...Object.values(manifest.icons), '_locales/zh_CN/messages.json', '_locales/en/messages.json'];
for (const file of required) {
  if (!names.has(file) || !statSync(join(distDir, file)).size) throw new Error('Missing release file ' + file);
}
const wasm = readFileSync(join(distDir, 'wasm/tabtidy_engine.wasm'))
if (!WebAssembly.validate(wasm) || !wasm.equals(readFileSync('public/wasm/tabtidy_engine.wasm')) ||
    !manifest.permissions.includes('offscreen') || !manifest.permissions.includes('webRequest') ||
    !manifest.content_security_policy?.extension_pages.includes("'wasm-unsafe-eval'") ||
    !manifest.content_scripts?.some(s => s.js.includes('recall.js'))) throw new Error('Incomplete engine integration')
for (const html of ['index.html', 'sidepanel.html', 'offscreen.html']) {
  const source = readFileSync(join(distDir, html), 'utf8');
  for (const [, asset] of source.matchAll(/(?:src|href)=["']\.\/([^"']+)/g)) {
    if (!names.has(asset)) throw new Error('Missing entry asset ' + asset);
  }
}
for (const name of names) {
  if (!statSync(join(distDir,name)).size || !/^(?:assets\/[\w.-]+\.(?:js|css)|icons\/[\w.-]+\.(?:png|svg)|_locales\/\w+\/messages\.json|(?:index|sidepanel|offscreen)\.html|manifest\.json|(?:background|recall)\.js|wasm\/tabtidy_engine\.wasm)$/.test(name)) {
    throw new Error('Unexpected or empty release file ' + name);
  }
  if (!name.endsWith('.js')) continue;
  const code = readFileSync(join(distDir,name),'utf8');
  for (const [, path] of code.matchAll(/["'](\.\/(?:assets\/)?[\w.-]+\.(?:js|css))["']/g)) {
    const asset = posix.join(posix.dirname(name),path);
    if (!names.has(asset)) throw new Error('Missing dependency ' + path + ' in ' + name);
  }
}
const localChunks = [];
const centralChunks = [];
let offset = 0;

for (const file of files) {
  const relName = relative(distDir, file).replace(/\\/g, '/');
  const nameBuf = Buffer.from(relName, 'utf8');
  const raw = readFileSync(file);
  const compressed = deflateRawSync(raw, { level: 9 });
  const crc = crc32(raw);

  const localHeader = Buffer.alloc(30);
  localHeader.writeUInt32LE(0x04034b50, 0);
  localHeader.writeUInt16LE(20, 4);
  localHeader.writeUInt16LE(0x0800, 6);
  localHeader.writeUInt16LE(8, 8);
  localHeader.writeUInt16LE(0, 10);
  localHeader.writeUInt16LE(33, 12); // 1980-01-01 is the first valid DOS date.
  localHeader.writeUInt32LE(crc, 14);
  localHeader.writeUInt32LE(compressed.length, 18);
  localHeader.writeUInt32LE(raw.length, 22);
  localHeader.writeUInt16LE(nameBuf.length, 26);
  localHeader.writeUInt16LE(0, 28);

  localChunks.push(localHeader, nameBuf, compressed);

  const centralHeader = Buffer.alloc(46);
  centralHeader.writeUInt32LE(0x02014b50, 0);
  centralHeader.writeUInt16LE(20, 4);
  centralHeader.writeUInt16LE(20, 6);
  centralHeader.writeUInt16LE(0x0800, 8);
  centralHeader.writeUInt16LE(8, 10);
  centralHeader.writeUInt16LE(0, 12);
  centralHeader.writeUInt16LE(33, 14);
  centralHeader.writeUInt32LE(crc, 16);
  centralHeader.writeUInt32LE(compressed.length, 20);
  centralHeader.writeUInt32LE(raw.length, 24);
  centralHeader.writeUInt16LE(nameBuf.length, 28);
  centralHeader.writeUInt16LE(0, 30);
  centralHeader.writeUInt16LE(0, 32);
  centralHeader.writeUInt16LE(0, 34);
  centralHeader.writeUInt16LE(0, 36);
  centralHeader.writeUInt32LE(0, 38);
  centralHeader.writeUInt32LE(offset, 42);

  centralChunks.push(centralHeader, nameBuf);
  offset += localHeader.length + nameBuf.length + compressed.length;
}

const centralSize = centralChunks.reduce((sum, b) => sum + b.length, 0);
const eocd = Buffer.alloc(22);
eocd.writeUInt32LE(0x06054b50, 0);
eocd.writeUInt16LE(0, 4);
eocd.writeUInt16LE(0, 6);
eocd.writeUInt16LE(files.length, 8);
eocd.writeUInt16LE(files.length, 10);
eocd.writeUInt32LE(centralSize, 12);
eocd.writeUInt32LE(offset, 16);
eocd.writeUInt16LE(0, 20);

const out = createWriteStream(zipPath);
for (const chunk of [...localChunks, ...centralChunks, eocd]) {
  out.write(chunk);
}
out.end();
await finished(out);

// Verify the archive actually written to disk using its central directory.
const archive = readFileSync(zipPath);
const end = archive.length - 22;
if (archive.readUInt32LE(end) !== 0x06054b50 || archive.readUInt16LE(end+10) !== names.size) {
  throw new Error('Invalid ZIP directory');
}
const remaining = new Set(names);
let cursor = archive.readUInt32LE(end+16);
while (cursor < end) {
  const local = archive.readUInt32LE(cursor+42);
  const length = archive.readUInt16LE(cursor+28);
  const name = archive.toString('utf8',cursor+46,cursor+46+length);
  const start = local+30+length;
  if (!remaining.delete(name) || archive.readUInt32LE(cursor) !== 0x02014b50 || archive.readUInt32LE(local) !== 0x04034b50 ||
      archive.readUInt16LE(local+26) !== length || archive.toString('utf8',local+30,start) !== name) {
    throw new Error('Invalid ZIP entry ' + name);
  }
  const data = inflateRawSync(archive.subarray(start,start+archive.readUInt32LE(cursor+20)));
  if (data.length !== archive.readUInt32LE(cursor+24) || crc32(data) !== archive.readUInt32LE(cursor+16) ||
      !data.equals(readFileSync(join(distDir,name)))) throw new Error('Content mismatch in ' + name);
  cursor += 46 + length;
}
if (cursor !== end || remaining.size) throw new Error('Incomplete ZIP directory');
console.log(`Packaged and verified ${files.length} files -> ${zipPath}`);

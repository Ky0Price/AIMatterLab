import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

function builderRequire() {
  const localRequire = createRequire(import.meta.url);
  return createRequire(localRequire.resolve('electron-builder/package.json'));
}

// Standalone 7-Zip 24.09 from electron-builder's checksum-verified 7zip@1.0.0 Windows x64 toolset.
export const workspace7zipSha256 = '223b873c50380fe9a39f1a22b6abf8d46db506e1c08d08312902f6f3cd1f7ac3';

export async function workspace7zip() {
  const {getPath7za} = builderRequire()('app-builder-lib/out/toolsets/7zip.js');
  const executable = await getPath7za();
  if (createHash('sha256').update(fs.readFileSync(executable)).digest('hex') !== workspace7zipSha256) {
    throw Error('Expected 7-Zip 24.09 from electron-builder’s Windows toolset for the workspace setup.');
  }
  const root = path.dirname(path.dirname(executable));
  return {executable, license: path.join(root, 'LICENSE.txt'), copying: path.join(root, 'COPYING')};
}

// Verify what the compiler will actually embed. Signing can change file lengths after afterPack.
export function archiveWorkspaceSizes(output, ownership) {
  const expected = new Set(ownership.trimEnd().split(/\r?\n/));
  const sizes = [];
  for (const block of output.replace(/(?:\r?\n)+$/, '').split(/\r?\n\r?\n/)) {
    const entry = Object.fromEntries(block.split(/\r?\n/).map(line => {
      const separator = line.indexOf(' = ');
      if (separator < 1) throw Error('Unrecognized 7-Zip program entry: ' + line);
      return [line.slice(0, separator), line.slice(separator + 3)];
    }));
    const type = entry.Attributes?.startsWith('D') ? 'D' : 'F';
    const name = entry.Path;
    if (!name || !expected.delete(type + '|' + name)) throw Error('Unexpected installer archive entry: ' + name);
    if (type === 'F') {
      if (!/^\d+$/.test(entry.Size) || !Number.isSafeInteger(Number(entry.Size))) throw Error('Invalid installer archive file size: ' + name);
      sizes.push(entry.Size + '|' + name);
    }
  }
  if (expected.size) throw Error('Missing installer archive entry: ' + expected.values().next().value);
  return sizes.join('\n') + '\n';
}

async function prepare(projectDir, version, archive, sizeFile, includes) {
  const {executable} = await workspace7zip();
  const {nsisTemplatesDir} = builderRequire()('app-builder-lib/out/targets/nsis/nsisUtil.js');
  const ownership = fs.readFileSync(path.join(projectDir, '.studio', 'installer', version + '-win.files'), 'utf8');
  const listing = execFileSync(executable, ['l', '-slt', '-ba', '-sccUTF-8', '--', archive], {
    encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, windowsHide: true
  });
  fs.writeFileSync(sizeFile, archiveWorkspaceSizes(listing, ownership));
  fs.writeFileSync(includes, `!define AIMLAB_BUILDER_TEMPLATES "${nsisTemplatesDir}"\n!define AIMLAB_7ZA "${executable}"\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await prepare(...process.argv.slice(2));
}

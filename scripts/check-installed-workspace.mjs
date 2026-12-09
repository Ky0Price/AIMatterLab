import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {fileDigest} from '../desktop/platform/update-release.mjs';
import {workspaceManifest} from './workspace-installer-files.mjs';

// Compare only installer-owned files. User projects, settings and installation
// metadata can legitimately coexist with this payload in the destination.
export async function checkInstalledWorkspace(manifestFile, packageDir, installDir) {
  const packaged = await fs.realpath(packageDir);
  const installed = await fs.realpath(installDir);
  if (!path.relative(packaged, installed)) throw Error('Select a separate installation directory.');
  const marker = await fs.readFile(path.join(installed, '.aimatterlab-workspace'), 'utf8');
  if (marker.trimEnd() !== 'AIMatterLab workspace v1') throw Error('Unrecognized installed workspace.');

  const manifest = await fs.readFile(manifestFile);
  const lines = manifest.toString('utf8').replaceAll('\r\n', '\n').trimEnd().split('\n');
  const generated = workspaceManifest(packaged).trimEnd().split('\n');
  const expected = new Set(generated);
  if (lines.length !== expected.size || new Set(lines).size !== expected.size || lines.some(line => !expected.has(line))) {
    throw Error('The manifest does not match the complete packaged file and directory list.');
  }

  const entries = [];
  const unavailableDirs = new Set();
  let files = 0, directories = 0, matchedFiles = 0, matchedDirectories = 0;
  // workspaceManifest lists each directory before its children.
  for (const line of generated) {
    const directory = line.startsWith('D|');
    const name = line.slice(2).replaceAll('\\', '/');
    const target = path.join(installed, name);
    const entry = {type: directory ? 'directory' : 'file', path: name};
    if (directory) directories++;
    else {
      files++;
      entry.expectedSha256 = await fileDigest(path.join(packaged, name), 'sha256', 'hex');
    }
    if (unavailableDirs.has(path.posix.dirname(name))) {
      entry.status = 'parent_unavailable';
    } else {
      try {
        const stat = await fs.lstat(target);
        if (directory && stat.isDirectory()) entry.status = 'matched';
        else if (!directory && stat.isFile()) {
          entry.installedSha256 = await fileDigest(target, 'sha256', 'hex');
          entry.status = entry.installedSha256 === entry.expectedSha256 ? 'matched' : 'different';
        } else entry.status = 'wrong_type';
      } catch (error) {
        entry.status = error.code === 'ENOENT' ? 'missing' : 'unreadable';
        entry.error = error.code || error.message;
      }
    }
    if (directory) {
      if (entry.status === 'matched') matchedDirectories++;
      else unavailableDirs.add(name);
    } else if (entry.status === 'matched') matchedFiles++;
    entries.push(entry);
  }
  return {manifestSha256: createHash('sha256').update(manifest).digest('hex'), files, matchedFiles,
    directories, matchedDirectories, passed: matchedFiles === files && matchedDirectories === directories, entries};
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const [manifest, packaged, installed, option, report, ...extra] = process.argv.slice(2);
    if (!installed || extra.length || (option !== undefined && (option !== '--report' || !report))) {
      throw Error('Usage: node scripts/check-installed-workspace.mjs <program.files> <win-unpacked> <installed-workspace> [--report <new.json>]');
    }
    const result = await checkInstalledWorkspace(manifest, packaged, installed);
    if (report) await fs.writeFile(report, JSON.stringify(result, null, 2) + '\n', {flag: 'wx'});
    const {entries, ...summary} = result;
    console.log(JSON.stringify({...summary, mismatches: entries.filter(row => row.status !== 'matched')}));
    if (!result.passed) process.exitCode = 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

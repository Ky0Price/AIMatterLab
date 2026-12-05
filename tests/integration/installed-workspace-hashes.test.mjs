import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {checkInstalledWorkspace} from '../../scripts/check-installed-workspace.mjs';
import {workspaceManifest} from '../../scripts/workspace-installer-files.mjs';

test('installed bytes must match the complete build, including both ARM64 ConPTY files', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'aimlab-installed-hashes-'));
  t.after(() => fs.rm(root, {recursive: true, force: true}));
  const packaged = path.join(root, 'win-unpacked');
  const installed = path.join(root, 'installed');
  const manifest = path.join(root, 'program.files');
  const component = 'resources/agent-runtimes/dsh/node_modules/node-pty/third_party/conpty/1.25.260303002/win10-arm64';
  const dll = component + '/conpty.dll', consoleExe = component + '/OpenConsole.exe';
  for (const file of ['AIMatterLab.exe', 'resources/app.asar', dll, consoleExe]) {
    const target = path.join(packaged, file);
    await fs.mkdir(path.dirname(target), {recursive: true});
    await fs.writeFile(target, 'ABCD');
  }
  await fs.cp(packaged, installed, {recursive: true});
  await fs.writeFile(path.join(installed, '.aimatterlab-workspace'), 'AIMatterLab workspace v1');
  await fs.writeFile(path.join(installed, 'AGENTS.md'), 'Personal notes.');
  const frozen = workspaceManifest(packaged);
  await fs.writeFile(manifest, frozen);
  const verify = () => checkInstalledWorkspace(manifest, packaged, installed);
  const good = await verify();
  assert(good.passed);
  assert.equal(good.files, 4);
  assert.equal(good.directories, good.matchedDirectories);

  await fs.writeFile(path.join(installed, dll), 'WXYZ');
  await fs.unlink(path.join(installed, consoleExe));
  const bad = await verify();
  assert.equal(bad.passed, false);
  const byPath = new Map(bad.entries.map(row => [row.path, row]));
  assert.equal(byPath.get(dll).status, 'different');
  assert.notEqual(byPath.get(dll).installedSha256, byPath.get(dll).expectedSha256);
  assert.equal(byPath.get(consoleExe).status, 'missing');
  assert.equal(bad.matchedFiles, 2);

  await fs.writeFile(manifest, frozen.split('\n').filter(row => !row.endsWith('OpenConsole.exe')).join('\n'));
  await assert.rejects(verify, /complete packaged file and directory list/);
  assert.equal(await fs.readFile(path.join(installed, 'AGENTS.md'), 'utf8'), 'Personal notes.');
});

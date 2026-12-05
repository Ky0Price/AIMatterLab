import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync, spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const checker = fileURLToPath(new URL('../../scripts/check-doc-links.mjs', import.meta.url));

test('a developer guide links to real source files while examples and historical receipts stay optional', t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'aimlab-doc-links-'));
  t.after(() => fs.rmSync(directory, {recursive: true, force: true}));
  execFileSync('git', ['init', '--quiet', directory]);
  fs.mkdirSync(path.join(directory, 'docs', 'releases'), {recursive: true});
  fs.writeFileSync(path.join(directory, 'docs', 'releases', 'sample.md'), '[private receipt](old.png)');
  const guide = path.join(directory, 'AGENTS.md');
  fs.writeFileSync(guide, [
    '[implementation](<source file.py>)', '~~~text', '[example](sample.py)', '~~~',
    '[link in inline code is an example] `[ignore](inline.py)`',
  ].join('\n'));
  const run = () => spawnSync(process.execPath, [checker], {cwd: directory, encoding: 'utf8'});
  const missing = run();
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /AGENTS.md -> source file\.py/);
  assert.doesNotMatch(missing.stderr, /sample\.py|inline\.py|old\.png/);
  fs.writeFileSync(path.join(directory, 'source file.py'), '');
  assert.equal(run().status, 0);
});

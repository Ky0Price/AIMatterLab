import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { checkRepositoryPolicy } from '../../scripts/check-repository-policy.mjs';

const ignoreFile = new URL('../../.gitignore', import.meta.url);
const version = '0.9.1-rc.2';
const tag = 'v' + version;

function repository(t) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'aimatterlab-repository-policy-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd: root, windowsHide: true });
  const write = (relative, content) => {
    const file = path.join(root, relative);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, content);
  };
  git('init', '-q');
  write('.gitignore', readFileSync(ignoreFile));
  return { root, git, write };
}

function writeReleaseMetadata(write) {
  write('package.json', JSON.stringify({ version, build: { directories: { output: 'release/' + tag } } }));
  const manifest = { version, release_revision: tag, source_ref: 'refs/tags/' + tag };
  write('installation/manifest.json', JSON.stringify(manifest));
  return manifest;
}

test('normal source checks permit ignored runtime files and a tracked public example', t => {
  const { root, git, write } = repository(t);
  write('.studio/synthetic/runtime.json', '{}');
  write('backend/worker/.env.example', 'EXAMPLE=placeholder');
  write('docs/releases/aimatterlab-test.md', '# Synthetic report');
  git('add', '--', 'backend/worker/.env.example', 'docs/releases/aimatterlab-test.md');
  checkRepositoryPolicy(root);
});

test('remove an ignore rule and the probe catches it before private files exist', t => {
  const { root, write } = repository(t);
  write('.gitignore', readFileSync(ignoreFile, 'utf8').replace(/^validation\/local\/\r?\n/m, ''));
  assert.throws(() => checkRepositoryPolicy(root), /must ignore private runtime paths: validation\/local\//);
});

test('ignoring only the old synthetic filename does not protect the runtime directory', t => {
  const { root, write } = repository(t);
  const ignores = readFileSync(ignoreFile, 'utf8').replace(/^\.studio\/$/m, '.studio/repository-policy.probe');
  write('.gitignore', ignores);
  assert.throws(() => checkRepositoryPolicy(root), /must ignore private runtime paths: \.studio\//);
  write('.git/info/exclude', '.studio/\n');
  assert.throws(() => checkRepositoryPolicy(root), /must ignore private runtime paths: \.studio\//);
});

test('ignoring a named dotenv file does not replace the rule for every suffix and depth', t => {
  const { root, write } = repository(t);
  const ignores = readFileSync(ignoreFile, 'utf8').replace(/^\.env\.\*$/m, '.env.local');
  write('.gitignore', ignores);
  assert.throws(() => checkRepositoryPolicy(root), /Declare a Git ignore rule for \.env\.\* at every directory depth/);
});

test('anchored directories and recursive dotenv rules preserve the same protection', t => {
  const { root, write } = repository(t);
  const ignores = readFileSync(ignoreFile, 'utf8')
    .replace(/^\.studio\/$/m, '/.studio/')
    .replace(/^\.env$/m, '**/.env')
    .replace(/^\.env\.\*$/m, '/**/[.]env.**')
    .replace(/^!\.env\.example$/m, '!**/.env.example');
  write('.gitignore', ignores + '\n!/.studio/.env.synthetic-other\n!docs/README.md\n');
  checkRepositoryPolicy(root);
});

test('a conflicting dotenv exception is caught in root and nested ignore files', t => {
  const { root, write } = repository(t);
  const ignores = readFileSync(ignoreFile, 'utf8');
  write('.gitignore', ignores + '\n!.env.synthetic-other\n');
  assert.throws(() => checkRepositoryPolicy(root), /exception can expose \.env\.\*/);
  write('.gitignore', ignores);
  write('backend/worker/.gitignore', '!*.synthetic-other\n');
  assert.throws(() => checkRepositoryPolicy(root), /exception can expose \.env\.\*/);
  write('backend/worker/.gitignore', '');
  write('.gitignore', ignores + '\n!**/synthetic/.env.other\n/synthetic/.env.other\n');
  assert.throws(() => checkRepositoryPolicy(root), /exception can expose \.env\.\*/);
});

test('the general dotenv ignore keeps the public example available', t => {
  const { root, write } = repository(t);
  write('.gitignore', readFileSync(ignoreFile, 'utf8').replace(/^!\.env\.example$/m, ''));
  assert.throws(() => checkRepositoryPolicy(root), /Keep \.env\.example available/);
});

test('a forced private path in the index is rejected without reporting its filename', t => {
  const { root, git, write } = repository(t);
  for (const file of ['validation/local/synthetic-receipt.json', 'backend/worker/.env.local', '.env.retired/receipt']) {
    write(file, 'SYNTHETIC PRIVATE DATA');
    git('add', '--force', '--', file);
  }
  assert.throws(() => checkRepositoryPolicy(root), /^Error: Git indexes 3 private runtime path\(s\)\./);
});

test('release metadata checks are opt-in and accept matching prerelease records', t => {
  const { root, write } = repository(t);
  checkRepositoryPolicy(root);
  const manifest = writeReleaseMetadata(write);
  assert.throws(() => checkRepositoryPolicy(root, { tag: 'v0.9.1' }), /must match package\.json/);
  write('CHANGELOG.md', '## 0.9.1-rc.1\n');
  assert.throws(() => checkRepositoryPolicy(root, { tag }), /CHANGELOG\.md needs a section/);
  write('CHANGELOG.md', '## ' + version + '\n');
  assert.throws(() => checkRepositoryPolicy(root, { tag }), /Write the release record/);
  write('CHANGELOG.md', `## ${tag}\n\n[Validation](./docs/releases/${tag}.md#validation)\n`);
  write(`docs/releases/${tag}.md`, `# ${tag}：Release validation\n`);
  checkRepositoryPolicy(root, { tag });
  write('CHANGELOG.md', '## ' + version + '\n');
  write(`docs/releases/aimatterlab-${version}.md`, '# Synthetic release record\n');
  checkRepositoryPolicy(root, { tag });
  write('installation/manifest.json', JSON.stringify({ ...manifest, source_ref: 'refs/heads/main' }));
  assert.throws(() => checkRepositoryPolicy(root, { tag }), /Align the package output directory and installation manifest/);
});

test('a linked report must identify the release it verifies', t => {
  const { root, write } = repository(t);
  writeReleaseMetadata(write);
  const report = 'docs/releases/setup-guide-unreleased.md';
  write('CHANGELOG.md', `## ${tag}\n\n[Validation](${report})\n`);
  write(report, `# Release 0.9.1-rc.1\n\nThe next candidate is ${tag}.\n`);
  assert.throws(() => checkRepositoryPolicy(root, { tag }), /Write the release record/);

  write(report, `# Setup guide\n\n| passed | 本机 Windows x64 安装版 \`${version}0\`（源码） |\n`);
  assert.throws(() => checkRepositoryPolicy(root, { tag }), /Write the release record/);

  write(report, `# Setup guide\n\n| passed | 本机 Windows x64 安装版 \`${version}\`（源码） |\n`);
  checkRepositoryPolicy(root, { tag });
});

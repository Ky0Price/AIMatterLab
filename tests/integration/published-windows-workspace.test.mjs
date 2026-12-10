import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {comparePayload, completedDesktopUpdate, downloadReleaseAsset, parseArguments, requireAssetUrl, requireHostedRun, requiredChecksums, uiExpectation} from '../../scripts/verify-published-windows-workspace.mjs';
import {readDesktopCompatibility} from '../../scripts/worker-compatibility-notice.mjs';
import {workspaceManifest} from '../../scripts/workspace-installer-files.mjs';

const repo = 'tensor4627/AIMatterLab';
const prefix = `https://github.com/${repo}/releases/`;
const hosted = {GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REPOSITORY: repo,
  GITHUB_REF: 'refs/heads/main', GITHUB_WORKFLOW_REF: `${repo}/.github/workflows/verify-windows-release.yml@refs/heads/main`,
  RUNNER_OS: 'Windows', RUNNER_ARCH: 'X64', RUNNER_ENVIRONMENT: 'github-hosted', RUNNER_TEMP: 'D:\\a\\_temp'};

test('release verifier accepts only increasing stable versions and a known operation', () => {
  assert.deepEqual(parseArguments(['upgrade', '0.3.7', '0.3.8']), {mode: 'upgrade', from: '0.3.7', to: '0.3.8'});
  assert.deepEqual(parseArguments(['in-app', '0.3.7', '0.3.8']), {mode: 'in-app', from: '0.3.7', to: '0.3.8'});
  assert.equal(parseArguments(['fresh', '0.9.0', '0.10.0']).mode, 'fresh');
  for (const invalid of ['v0.3.8', '00.3.8', '0.3.8-rc.1', '0.3.8+build', '0.3.8\n', ' 0.3.8', '../0.3.8', '0.3.８', '0.3.1000000', '', undefined]) {
    assert.throws(() => parseArguments(['upgrade', '0.3.7', invalid]), /stable/);
  }
  for (const args of [['upgrade', '0.3.8', '0.3.8'], ['upgrade', '0.4.0', '0.3.8'], ['fresh'],
    ['other', '0.3.7', '0.3.8'], ['fresh', '0.3.7', '0.3.8', 'C:\\existing']]) {
    assert.throws(() => parseArguments(args), /stable/);
  }
});

test('local, fork, PR, self-hosted and non-canonical temp contexts fail before native actions', () => {
  const validate = (env, platform = 'win32', arch = 'x64') => requireHostedRun(env, platform, arch);
  assert.equal(validate(hosted), hosted.RUNNER_TEMP);
  assert.throws(() => validate({}, 'win32'), /official/);
  assert.throws(() => validate(hosted, 'linux'), /official/);
  assert.throws(() => validate(hosted, 'win32', 'arm64'), /official/);
  for (const [key, value] of Object.entries({GITHUB_EVENT_NAME: 'push', GITHUB_REPOSITORY: 'other/AIMatterLab',
    GITHUB_REF: 'refs/tags/v0.3.8', GITHUB_WORKFLOW_REF: `${repo}/.github/workflows/other.yml@refs/heads/main`,
    RUNNER_OS: 'Linux', RUNNER_ARCH: 'ARM64', RUNNER_ENVIRONMENT: 'self-hosted'})) {
    assert.throws(() => validate({...hosted, [key]: value}), /official/);
  }
  for (const value of [undefined, 'C:\\', 'C:\\temp\\..\\Users', '\\\\server\\share', 'C:\\temp\nentry', 'C:temp', 'relative']) {
    assert.throws(() => validate({...hosted, RUNNER_TEMP: value}), /RUNNER_TEMP/);
  }
});

test('only fixed official release assets and their GitHub CDN redirects are allowed', () => {
  const check = url => requireAssetUrl(url, ['0.3.7', '0.3.8']);
  check(prefix + 'latest/download/latest.yml');
  check(prefix + 'download/v0.3.7/AIMatterLab-0.3.7-win-x64-setup.exe');
  check(prefix + 'download/v0.3.8/SHA256SUMS.txt');
  check('https://release-assets.githubusercontent.com/github-production-release-asset-123/test?sp=r');
  check('https://release-assets.githubusercontent.com/github-production-release-asset/1456420091/asset-id?sp=r');
  for (const url of [prefix + 'download/v0.3.9/latest.yml', prefix + 'download/v0.3.8/AIMatterLab-0.3.7-win-x64-setup.exe',
    prefix + 'latest/download/latest.yml?x=1', prefix + 'latest/download/latest.yml#anchor',
    prefix.replace('https:', 'http:') + 'latest/download/latest.yml', prefix.replace(repo, 'other/AIMatterLab') + 'latest/download/latest.yml',
    'https://user@github.com/' + repo + '/releases/latest/download/latest.yml',
    'https://release-assets.githubusercontent.com.example.test/github-production-release-asset-123/test',
    'https://release-assets.githubusercontent.com/another-path', 'https://git.nju.edu.cn/']) {
    assert.throws(() => check(url), /Unexpected GitHub release URL/);
  }
});

test('checksum ledger rejects missing or ambiguous asset hashes without treating it as a signature', () => {
  const hash = 'a'.repeat(64);
  const row = `${hash}  AIMatterLab-0.3.8-win-x64.zip`;
  const names = ['AIMatterLab-0.3.8-win-x64.zip'];
  assert.equal(requiredChecksums(Buffer.from(`${row}\r\n${hash}  win-unpacked/AIMatterLab.exe\r\n`), names).get(names[0]), hash);
  assert.throws(() => requiredChecksums(Buffer.from(`${row}\n${row}\n`), names), /duplicate/);
  assert.throws(() => requiredChecksums(Buffer.from(`${row.slice(1)}\n`), names), /Invalid/);
  assert.throws(() => requiredChecksums(Buffer.from(''), names), /Missing/);
});

test('a complete download needs HTTP 200, the exact signed byte count, and both digests', async t => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'published-windows-download-')));
  t.after(() => fs.rm(root, {recursive: true, force: true}));
  const bytes = 'installer fixture';
  const size = Buffer.byteLength(bytes);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const sha512 = createHash('sha512').update(bytes).digest('base64');
  const file = path.join(root, 'verified.exe');
  assert.deepEqual(await downloadReleaseAsset(file, new Response(bytes), size, sha256, {size, sha512}),
    {size, sha256, sha512, httpStatus: 200, transfer: 'full'});
  assert.equal(await fs.readFile(file, 'utf8'), bytes);
  await assert.rejects(downloadReleaseAsset(path.join(root, 'partial.exe'), new Response(bytes, {status: 206}), size, sha256, {size, sha512}), /HTTP 200/);
  await assert.rejects(downloadReleaseAsset(path.join(root, 'short.exe'), new Response(bytes), size + 1, sha256, {size: size + 1, sha512}), /mismatch/);
  await assert.rejects(downloadReleaseAsset(path.join(root, 'over.exe'), new Response(bytes + '!'), size, sha256, {size, sha512}), /Oversized/);
  await assert.rejects(downloadReleaseAsset(path.join(root, 'digest.exe'), new Response(bytes), size, sha256, {size, sha512: 'wrong'}), /mismatch/);
  await assert.rejects(downloadReleaseAsset(path.join(root, 'ledger.exe'), new Response(bytes), size, 'wrong', {size, sha512}), /mismatch/);
});

test('installed program requires the full ZIP tree and bytes, not just the ASAR or a zero installer exit', async t => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'published-windows-fixture-')));
  t.after(() => fs.rm(root, {recursive: true, force: true}));
  const zip = path.join(root, 'portable'), install = path.join(root, 'installed');
  await fs.mkdir(path.join(zip, 'resources', 'empty'), {recursive: true});
  await fs.writeFile(path.join(zip, 'AIMatterLab.exe'), 'shell fixture');
  await fs.writeFile(path.join(zip, 'resources', 'app.asar'), 'app fixture');
  await fs.cp(zip, install, {recursive: true});
  await fs.writeFile(path.join(install, '.aimatterlab-workspace'), 'AIMatterLab workspace v1');
  await fs.writeFile(path.join(install, 'Uninstall AIMatterLab.exe'), 'installer-owned extra');
  await fs.mkdir(path.join(install, '.config'));
  await fs.writeFile(path.join(install, '.config', 'preferences.json'), '{}');
  const manifest = path.join(root, 'program.files');
  await fs.writeFile(manifest, workspaceManifest(zip));
  const compare = () => comparePayload(manifest, zip, install);
  const good = await compare();
  assert(good.passed);
  assert.equal(good.matchedFiles, 2);
  assert.equal(good.matchedDirectories, 2);
  await fs.rmdir(path.join(install, 'resources', 'empty'));
  await fs.writeFile(path.join(install, 'resources', 'app.asar'), 'bad fixture');
  await fs.writeFile(path.join(install, 'resources', 'old.dll'), 'obsolete program file');
  await fs.mkdir(path.join(install, 'wrong-root-directory'));
  const bad = await compare();
  assert.equal(bad.passed, false);
  const entries = new Map(bad.entries.map(row => [row.path, row]));
  assert.equal(entries.get('resources/empty').status, 'missing');
  assert.equal(entries.get('resources/old.dll').status, 'unexpected');
  assert.equal(entries.get('wrong-root-directory').status, 'unexpected');
  assert.notEqual(entries.get('resources/app.asar').installedSha256, entries.get('resources/app.asar').expectedSha256);
  await fs.writeFile(path.join(install, '.aimatterlab-workspace'), 'different workspace');
  await assert.rejects(compare, /Unrecognized installed workspace/);
});

test('application-layer comparison proves all target app bytes and the retained baseline runtime, but not a full target ZIP install', async t => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'published-windows-layer-')));
  t.after(() => fs.rm(root, {recursive: true, force: true}));
  const old = path.join(root, 'old'), next = path.join(root, 'new'), installed = path.join(root, 'workspace');
  for (const [directory, version] of [[old, 'old'], [next, 'new']]) {
    await fs.mkdir(path.join(directory, 'resources', 'studio-updater'), {recursive: true});
    await fs.writeFile(path.join(directory, 'AIMatterLab.exe'), version + ' shell');
    await fs.writeFile(path.join(directory, 'runtime.dll'), 'same ABI');
    await fs.writeFile(path.join(directory, 'resources', 'app.asar'), version + ' ASAR');
    await fs.writeFile(path.join(directory, 'resources', 'studio-updater', 'runtime-abi.json'), version + ' installed version');
    await fs.writeFile(path.join(directory, 'resources', 'studio-updater', 'app-files.txt'), version + ' ownership list');
  }
  await fs.cp(old, installed, {recursive: true});
  await fs.writeFile(path.join(installed, '.aimatterlab-workspace'), 'AIMatterLab workspace v1');
  for (const name of ['resources/app.asar', 'resources/studio-updater/app-files.txt']) {
    await fs.copyFile(path.join(next, name), path.join(installed, name));
  }
  const manifestFile = path.join(root, 'old.files'), nextManifest = path.join(root, 'new.files');
  await fs.writeFile(manifestFile, workspaceManifest(old));
  await fs.writeFile(nextManifest, workspaceManifest(next));
  const compare = () => comparePayload(nextManifest, next, installed, {manifestFile, packaged: old});
  assert.equal((await compare()).passed, true);
  assert.equal((await comparePayload(nextManifest, next, installed)).passed, false);
  for (const name of ['runtime.dll', 'resources/app.asar', 'resources/studio-updater/app-files.txt']) {
    const file = path.join(installed, name), saved = await fs.readFile(file);
    await fs.writeFile(file, 'different bytes');
    assert.equal((await compare()).entries.find(row => row.path === name).status, 'different');
    assert.equal((await compare()).passed, false);
    await fs.writeFile(file, saved);
  }
  await fs.writeFile(path.join(installed, 'resources', 'obsolete.dll'), 'leftover');
  assert.equal((await compare()).passed, false);
});

test('desktop approval requires the signed applicable notices to equal the registered release range', () => {
  const registered = readDesktopCompatibility('0.3.8');
  const info = {version: '0.3.8', desktopCompatibility: registered};
  assert.deepEqual(uiExpectation(info, '0.3.7'), []);
  assert.deepEqual(uiExpectation(info, '0.3.6'), [registered.at(-1)]);
  assert.throws(() => uiExpectation({version: '0.3.8'}, '0.3.6'), /impact/);
  assert.throws(() => uiExpectation({...info, workerCompatibility: 'Legacy unversioned warning'}, '0.3.7'), /impact/);
  const futureNotice = {...registered.at(-1), id: 'unregistered', introducedIn: '0.3.8'};
  assert.throws(() => uiExpectation({...info, desktopCompatibility: [...registered, futureNotice]}, '0.3.7'), /impact/);
});

const uiExpected = {
  from: '0.3.7', to: '0.3.8', executable: 'D:\\a\\_temp\\aml-release-fixture\\workspace\\AIMatterLab.exe',
  oldSha256: 'a'.repeat(64), targetSha256: 'b'.repeat(64), hasAppPayload: true,
};
const timestamp = second => `2026-12-08T00:00:${String(second).padStart(2, '0')}.0000000Z`;
const uiLabel = (mode, at, amount) => ({current: '0.3.7', target: '0.3.8', source: 'GitHub', mode, at: timestamp(at),
  label: {app: 'Application update', delta: 'Differential download', full: 'Full installer'}[mode], amount, notices: []});
const observedUi = () => ({status: 'observed', language: 'en', observer: 'Windows UI Automation', session: 1,
  setup: 'Skip setup', entry: 'Software update',
  baseline: {pid: 123, window: 111, path: uiExpected.executable, session: 1, version: '0.3.7', sha256: uiExpected.oldSha256, startedAt: timestamp(1)},
  offer: uiLabel('delta', 2, '8.0 MiB'), click: {at: timestamp(3), attempts: 1, label: 'Download and restart to install'},
  transfer: uiLabel('delta', 4, '1.0 MiB / 8.0 MiB'), installerFileIdentity: '00000001:0000000000000001:0000000000000001',
  oldExit: {pid: 123, at: timestamp(5), code: 0},
  restart: {pid: 456, window: 222, path: uiExpected.executable, session: 1, version: '0.3.8',
    sha256: uiExpected.targetSha256, startedAt: timestamp(6), surface: 'AIMatterLab 0.3.8 is installed'}});

test('desktop receipt distinguishes the observed transfer from the initial offer', () => {
  const ui = observedUi();
  assert.deepEqual(completedDesktopUpdate(ui, uiExpected), {mode: 'delta', layered: false});
  ui.transfer = uiLabel('full', 4, '2.0 MiB / 120.0 MiB');
  assert.deepEqual(completedDesktopUpdate(ui, uiExpected), {mode: 'full', layered: false});
  ui.offer = uiLabel('app', 2, '6.0 MiB');
  ui.transfer = uiLabel('app', 4, '2.0 MiB / 6.0 MiB');
  ui.restart.sha256 = uiExpected.oldSha256;
  delete ui.installerFileIdentity;
  assert.deepEqual(completedDesktopUpdate(ui, uiExpected), {mode: 'app', layered: true});
  assert.throws(() => completedDesktopUpdate(ui, {...uiExpected, hasAppPayload: false}), /method/);
});

test('an ambiguous or incomplete UI observation never authorizes a passing receipt', () => {
  for (const change of [
    ui => { ui.status = 'unknown'; }, ui => { ui.status = 'blocked'; }, ui => { ui.click.attempts = 2; },
    ui => { ui.click.label = 'Update'; }, ui => { ui.entry = 'Update'; }, ui => { delete ui.observer; },
    ui => { delete ui.oldExit; }, ui => { ui.oldExit.code = 1; },
    ui => { ui.restart.pid = ui.baseline.pid; }, ui => { ui.restart.session += 1; },
    ui => { ui.restart.path = ui.restart.path.replace('workspace', 'other'); }, ui => { ui.restart.startedAt = timestamp(4); },
    ui => { ui.restart.sha256 = ui.baseline.sha256; }, ui => { ui.restart.version = '0.3.7'; },
    ui => { delete ui.restart.surface; }, ui => { delete ui.transfer; }, ui => { delete ui.installerFileIdentity; },
    ui => { ui.transfer.source = 'NJU GitLab'; }, ui => { ui.offer.target = '0.3.9'; },
    ui => { ui.transfer.amount = ui.offer.amount; }, ui => { ui.offer.notices = ['Unchecked warning']; },
  ]) {
    const ui = observedUi(); change(ui);
    assert.throws(() => completedDesktopUpdate(ui, uiExpected), /evidence|method|surface/);
  }
  const notices = [{en: 'Exact impact', zh: '精确影响'}];
  const withNotice = observedUi();
  assert.throws(() => completedDesktopUpdate(withNotice, {...uiExpected, notices}), /offer evidence/);
  withNotice.offer.notices = withNotice.transfer.notices = [notices[0].en];
  assert.deepEqual(completedDesktopUpdate(withNotice, {...uiExpected, notices}), {mode: 'delta', layered: false});
});

test('native desktop verifier source fences the only launch and once-only approval without test hooks', async () => {
  const ui = (await fs.readFile(new URL('../../scripts/verify-published-windows-workspace-ui.ps1', import.meta.url), 'utf8')).replaceAll('\r\n', '\n');
  assert.match(ui, /VERIFY_CASE -cne 'in-app'/);
  assert.match(ui, /-Action Registration -Root \$Root -Version \$Version/);
  assert.match(ui, /Assert-WorkspaceRegistration \$from/);
  assert.match(ui, /MainModule\.FileName -ine \$exe/);
  assert.match(ui, /Get-ExecutableHash\) -cne \$Hash/);
  assert.match(ui, /WinSta0/);
  assert.match(ui, /GetForegroundWindow/);
  assert.match(ui, /'CreateNew', 'Write', 'None'/);
  assert.match(ui, /Claim-Once 'ui-apply\.started'[\s\S]*InvokePattern\]\$pattern\)\.Invoke\(\)/);
  assert.equal((ui.match(/Use-Button \$owner \$window \$button \$labels\.apply -ConfirmUpdate/g) ?? []).length, 1);
  assert.equal((ui.match(/\[Diagnostics\.Process\]::Start\(/g) ?? []).length, 1);
  const restart = /function Read-Restart[\s\S]+?(?=\ntry \{\n    if \(\$env:VERIFY_CASE)/.exec(ui)?.[0];
  assert(restart);
  assert.doesNotMatch(restart, /Use-Button|Start-OldDesktop|Process\]::Start/);
  assert.doesNotMatch(ui, /SendKeys|SendInput|PostMessage|Start-Process|Stop-Process|remote-debugging|studio-install-verify|STUDIO_PROFILE_DIR/);
  const verifier = (await fs.readFile(new URL('../../scripts/verify-published-windows-workspace.mjs', import.meta.url), 'utf8')).replaceAll('\r\n', '\n');
  assert.match(ui, /Write-OwnJson "ui-result-\$\(\$Action\.ToLowerInvariant\(\)\)\.json" \$state/);
  assert.match(ui, /function Text-Rows[\s\S]*if \(\$name -and \$name\.Trim\(\)\)/);
  assert.match(ui, /\$state\.scriptLine = \$_\.InvocationInfo\.ScriptLineNumber/);
  assert.match(verifier, /stdio:\s*\['ignore', 'ignore', stderrFd\]/);
});

test('workflow keeps three isolated hosted cases and never expands dispatch input as shell source', async () => {
  const workflow = (await fs.readFile(new URL('../../.github/workflows/verify-windows-release.yml', import.meta.url), 'utf8')).replaceAll('\r\n', '\n');
  assert.match(workflow, /^on:\n  workflow_dispatch:/m);
  assert.doesNotMatch(workflow, /^  (push|pull_request(?:_target)?|workflow_call|schedule):/m);
  assert.match(workflow, /^permissions:\n  contents: read\n\njobs:/m);
  assert.match(workflow, /github\.repository == 'tensor4627\/AIMatterLab' && github\.event_name == 'workflow_dispatch' && github\.ref == 'refs\/heads\/main'/);
  assert.match(workflow, /runs-on: windows-2025/);
  assert.match(workflow, /case: \[fresh, upgrade, in-app\]/);
  assert.match(workflow, /persist-credentials: false/);
  assert.doesNotMatch(workflow, /continue-on-error|secrets\./);
  assert(workflow.includes("if: always() && steps.verify.outputs.evidence != ''"));
  assert(workflow.includes('path: ${{ steps.verify.outputs.evidence }}'));
  const uses = [...workflow.matchAll(/^\s+(?:- )?uses: (\S+)/gm)].map(row => row[1]);
  assert.equal(uses.length, 3);
  for (const use of uses) assert.match(use, /^actions\/(checkout|setup-node|upload-artifact)@[0-9a-f]{40}$/);
  const commands = [...workflow.matchAll(/^\s+run: (.+)$/gm)].map(row => row[1]);
  assert.equal(commands.length, 2);
  assert(commands.every(command => !command.includes('${{')));
  assert(commands.some(command => command.includes('"$env:FROM_VERSION" "$env:TO_VERSION"')));
});

import {execFileSync} from 'node:child_process';
import {createHash, randomUUID} from 'node:crypto';
import {closeSync, createWriteStream, openSync} from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {pipeline} from 'node:stream/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {isDeepStrictEqual} from 'node:util';
import {appOwnershipPath, appPathKind, readAppPayload} from '../desktop/platform/app-payload.mjs';
import {updatePaths} from '../desktop/platform/app-update-transaction.mjs';
import {verifyProgramIntegrity} from '../desktop/platform/release-integrity.mjs';
import {parseBlockmap, readBytes} from '../desktop/platform/update-blocks.mjs';
import {createUpdateFeeds} from '../desktop/platform/update-feeds.mjs';
import {applicableDesktopNotices, appPayloadName, fileDigest, maxReleaseManifest, newerRelease, publisherThumbprint, readSignedRelease, setupName, validReleaseVersion} from '../desktop/platform/update-release.mjs';
import {checkInstalledWorkspace} from './check-installed-workspace.mjs';
import {readDesktopCompatibility} from './worker-compatibility-notice.mjs';
import {workspaceManifest} from './workspace-installer-files.mjs';

const repository = 'tensor4627/AIMatterLab';
const releasePath = `/${repository}/releases/`;
const source = `https://github.com${releasePath}`;
const nativeScript = fileURLToPath(new URL('./verify-published-windows-workspace.ps1', import.meta.url));
const uiScript = fileURLToPath(new URL('./verify-published-windows-workspace-ui.ps1', import.meta.url));
const versionScript = fileURLToPath(new URL('../build/desktop-version.ps1', import.meta.url));
const zipName = version => `AIMatterLab-${version}-win-x64.zip`;
const workspaceMarker = '.aimatterlab-workspace';
const uninstaller = 'Uninstall AIMatterLab.exe';
const installedExtras = new Map([
  [workspaceMarker, 'file'], [uninstaller, 'file'], ['AGENTS.md', 'file'],
  ['.config', 'directory'], ['sources', 'directory'], ['projects', 'directory'], ['user-cache', 'directory'],
]);
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const stable = text => validReleaseVersion(text) && text === text.trim();
// Exact 0.3.7 control names/text from App, SetupAssistant and SoftwareUpdate.
// Keep strings in UTF-8 here (Windows PowerShell 5.1 otherwise needs a BOM).
const uiLabels = [
  {locale: 'en', welcome: 'Welcome to AIMatterLab', skip: 'Skip setup', guide: 'Setup guide', title: 'Software update',
    current: 'Current version', target: 'Latest published version', idle: 'Check for a newer version.', check: 'Check for updates',
    impact: 'Update impact', mirror: 'NJU GitLab', available: 'A new version is available.', downloading: 'Downloading the update…',
    apply: 'Download and restart to install', separator: '·', announcement: 'Update announcement', installed: 'AIMatterLab {version} is installed',
    modes: {app: 'Application update', delta: 'Differential download', full: 'Full installer'}},
  {locale: 'zh-CN', welcome: '欢迎使用 AIMatterLab', skip: '跳过引导', guide: '新手引导', title: '软件更新',
    current: '当前版本', target: '发布源最新版本', idle: '可检查是否有新版本。', check: '检查更新',
    impact: '更新影响', mirror: '南大 GitLab', available: '有新版本可用。', downloading: '正在下载更新…',
    apply: '下载并重启安装', separator: '·', announcement: '更新公告', installed: 'AIMatterLab 已更新到 {version}',
    modes: {app: '应用更新包', delta: '增量下载', full: '完整安装包'}},
];

export function parseArguments([mode, from, to, ...extra]) {
  if (extra.length || !['fresh', 'upgrade', 'in-app'].includes(mode) || !stable(from) || !stable(to) || !newerRelease(to, from)) {
    throw Error('Expected fresh|upgrade|in-app, then two increasing stable X.Y.Z versions (no v prefix).');
  }
  return {mode, from, to};
}

export function requireHostedRun(env, platform, arch) {
  if (platform !== 'win32' || arch !== 'x64' || env.RUNNER_OS !== 'Windows' || env.RUNNER_ARCH !== 'X64' ||
      env.GITHUB_ACTIONS !== 'true' || env.RUNNER_ENVIRONMENT !== 'github-hosted' || env.GITHUB_REPOSITORY !== repository ||
      env.GITHUB_EVENT_NAME !== 'workflow_dispatch' || env.GITHUB_REF !== 'refs/heads/main' ||
      env.GITHUB_WORKFLOW_REF !== `${repository}/.github/workflows/verify-windows-release.yml@refs/heads/main`) {
    throw Error('Only the official manually dispatched hosted Windows workflow may install. Do not run this on a workstation.');
  }
  const temp = env.RUNNER_TEMP;
  if (!/^[A-Za-z]:\\[^\\]/.test(temp ?? '') || /[\x00-\x1f"/]/.test(temp) || temp.endsWith('\\') ||
      path.win32.normalize(temp) !== temp) throw Error('Expected a local RUNNER_TEMP directory.');
  return temp;
}

// The product's public GitHub feed and its observed release-asset CDN are the only network routes.
export function requireAssetUrl(address, versions) {
  const url = new URL(address);
  if (!url.username && !url.password && !url.hash) {
    if (url.origin === 'https://release-assets.githubusercontent.com' && ['/github-production-release-asset/', '/github-production-release-asset-'].some(prefix => url.pathname.startsWith(prefix))) return;
    if (url.origin === 'https://github.com' && !url.search && (url.pathname === `${releasePath}latest/download/latest.yml` ||
        versions.some(version => {
          const prefix = `${releasePath}download/v${version}/`;
          return ['latest.yml', 'SHA256SUMS.txt', zipName(version), setupName(version), setupName(version) + '.blockmap',
            appPayloadName(version)].some(name => url.pathname === prefix + name);
        }))) return;
  }
  throw Error('Unexpected GitHub release URL.');
}

// Native observations must not be confused with a click receipt or an installer
// exit. Check the cross-process identity and the last actually observed transfer.
export function completedDesktopUpdate(ui, {from, to, executable, oldSha256, targetSha256, hasAppPayload, notices = []}) {
  const {baseline, offer, click, oldExit, restart, transfer} = ui;
  const labels = uiLabels.find(row => row.locale === ui.language);
  const time = value => typeof value === 'string' ? Date.parse(value) : NaN;
  const image = row => row && Number.isInteger(row.pid) && row.pid > 0 && Number.isInteger(row.session) && row.session > 0 &&
    Number.isSafeInteger(row.window) && row.window !== 0 && typeof row.path === 'string' && row.path.toLowerCase() === executable.toLowerCase();
  if (ui.status !== 'observed' || ui.observer !== 'Windows UI Automation' || !labels ||
      ui.setup !== labels.skip || ui.entry !== labels.title || click?.label !== labels.apply || click?.attempts !== 1 ||
      !image(baseline) || !image(restart) || baseline.version !== from || restart.version !== to ||
      baseline.sha256 !== oldSha256 || baseline.pid !== oldExit?.pid || oldExit.code !== 0 || baseline.pid === restart.pid ||
      baseline.session !== ui.session || baseline.session !== restart.session || !(time(baseline.startedAt) <= time(offer?.at)) ||
      !(time(click.at) <= time(oldExit.at) && time(oldExit.at) <= time(restart.startedAt))) {
    throw Error('Missing or inconsistent old process exit and automatic desktop restart evidence.');
  }
  const requireMethod = (row, stage) => {
    const transferring = stage === 'transfer';
    const amount = transferring ? /^\d+\.\d MiB\s*\/\s*\d+\.\d MiB$/ : /^\d+\.\d MiB$/;
    if (!row || !Object.hasOwn(labels.modes, row.mode) || row.source !== 'GitHub' || row.current !== from || row.target !== to ||
        row.label !== labels.modes[row.mode] || typeof row.amount !== 'string' || !amount.test(row.amount) ||
        !isDeepStrictEqual(row.notices, notices.map(note => labels.locale === 'en' ? note.en : note.zh)) ||
        !(time(offer?.at) <= time(click.at)) || (transferring && !(time(click.at) <= time(row.at) && time(row.at) <= time(oldExit.at)))) {
      throw Error(`Missing or inconsistent GitHub UI ${stage} evidence.`);
    }
  };
  requireMethod(offer, 'offer');
  requireMethod(transfer, 'transfer');
  if (transfer.mode !== offer.mode && !(offer.mode === 'app' || (offer.mode === 'delta' && transfer.mode === 'full'))) {
    throw Error('Unexpected change of download method in the UI.');
  }
  const layered = transfer.mode === 'app';
  if (restart.sha256 !== (layered ? oldSha256 : targetSha256) || (layered && !hasAppPayload) ||
      (!layered && !/^[a-f0-9]{8}:[a-f0-9]{16}:[a-f0-9]{16}$/.test(ui.installerFileIdentity ?? ''))) {
    throw Error('Restarted executable or promoted installer does not match the observed update method.');
  }
  if (!['software update panel', 'title version button', labels.installed.replace('{version}', to)].includes(restart.surface)) {
    throw Error('Restarted desktop lacks a recognized visible version surface.');
  }
  return {mode: transfer.mode, layered};
}

export function uiExpectation(target, from) {
  const notices = applicableDesktopNotices(target, from);
  const registered = applicableDesktopNotices({version: target.version, desktopCompatibility: readDesktopCompatibility(target.version)}, from);
  if (!isDeepStrictEqual(notices, registered) || target.workerCompatibility) {
    throw Error('Desktop update impact does not match the registered, signed version range; manual review is required.');
  }
  return notices;
}

// Read only the synthetic workspace created here. No account/SSH record values
// are inspected or exported. A novel populated catalog requires human review.
async function assertUiFixture(workspace) {
  for (const name of ['projects', 'sources']) {
    const directory = path.join(workspace, name);
    if (path.relative(directory, await fs.realpath(directory)) ||
        !isDeepStrictEqual(await fs.readdir(directory), ['release-verification.txt'])) {
      throw Error('Unexpected data in the synthetic desktop workspace.');
    }
  }
  const profile = path.join(workspace, '.config');
  for (const name of ['credentials', 'update-access', 'ssh-service-environments']) {
    const directory = path.join(profile, name);
    try {
      if (path.relative(directory, await fs.realpath(directory)) || (await fs.readdir(directory)).length) {
        throw Error('Unexpected credential or SSH state in the synthetic desktop workspace.');
      }
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  const file = path.join(profile, 'studio', 'catalog.sqlite');
  const stat = await regular(file);
  if (stat.size > 4 * 1024 ** 2) throw Error('Unexpected synthetic desktop catalog size.');
  for (const suffix of ['-wal', '-shm']) {
    try { await regular(file + suffix); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  const {DatabaseSync} = await import('node:sqlite');
  const db = new DatabaseSync(file, {readOnly: true});
  try {
    const unexpected = db.prepare(`SELECT 1 FROM records WHERE NOT (
      (kind='settings' AND id='main') OR (kind='setup-guide' AND id='desktop')) LIMIT 1`).get();
    const guide = db.prepare("SELECT data FROM records WHERE kind='setup-guide' AND id='desktop'").get();
    const settings = db.prepare("SELECT data FROM records WHERE kind='settings' AND id='main'").get();
    const saved = settings ? JSON.parse(settings.data) : null;
    const allowedSettings = !settings || ['en', 'zh-CN'].some(language => isDeepStrictEqual(saved, {language}));
    if (unexpected || !allowedSettings || JSON.parse(guide?.data ?? 'null')?.page !== 'complete') {
      throw Error('The synthetic catalog must contain only ordinary settings and completed first-run setup.');
    }
  } finally { db.close(); }
}

export function requiredChecksums(bytes, names) {
  const hashes = new Map();
  for (const line of bytes.toString('utf8').split(/\r?\n/)) {
    if (!line) continue;
    const entry = /^([a-f0-9]{64}) {2}(\S+)$/.exec(line);
    if (!entry || hashes.has(entry[2])) throw Error('Invalid or duplicate release SHA256SUMS entry.');
    hashes.set(entry[2], entry[1]);
  }
  for (const name of names) if (!hashes.has(name)) throw Error(`Missing SHA256SUMS entry: ${name}`);
  return hashes;
}

async function regular(file) {
  const stat = await fs.lstat(file);
  if (!stat.isFile() || stat.nlink !== 1 || path.relative(file, await fs.realpath(file))) {
    throw Error('Expected a workspace-owned regular file: ' + path.basename(file));
  }
  return stat;
}

export async function comparePayload(manifest, packaged, installed, retainedRuntime) {
  const marker = path.join(installed, workspaceMarker);
  if ((await regular(marker)).size > 64) throw Error('Invalid installed workspace marker size.');
  let result = await checkInstalledWorkspace(manifest, packaged, installed);
  if (retainedRuntime) {
    // A layered update keeps the old signed runtime (including its EXE and
    // installer-version marker), but replaces the entire application inventory.
    const baseline = await checkInstalledWorkspace(retainedRuntime.manifestFile, retainedRuntime.packaged, installed);
    const mutable = ({path: name}) => name === appOwnershipPath || appPathKind(name);
    const entries = [...baseline.entries.filter(row => !mutable(row)), ...result.entries.filter(mutable)];
    const files = entries.filter(row => row.type === 'file'), dirs = entries.filter(row => row.type === 'directory');
    result = {manifestSha256: result.manifestSha256, retainedRuntimeManifestSha256: baseline.manifestSha256,
      files: files.length, directories: dirs.length, matchedFiles: files.filter(row => row.status === 'matched').length,
      matchedDirectories: dirs.filter(row => row.status === 'matched').length,
      passed: entries.every(row => row.status === 'matched'), entries};
  }
  const expected = new Set(result.entries.map(row => row.path));
  async function checkExtras(prefix = '') {
    for (const entry of await fs.readdir(path.join(installed, prefix), {withFileTypes: true})) {
      const name = prefix + entry.name;
      const kind = entry.isDirectory() ? 'directory' : entry.isFile() ? 'file' : 'other';
      if (!prefix && installedExtras.get(name) === kind) continue;
      if (!expected.has(name)) result.entries.push({path: name, type: kind, status: 'unexpected'});
      else if (entry.isDirectory()) await checkExtras(name + '/');
    }
  }
  await checkExtras();
  result.passed &&= !result.entries.some(row => row.status === 'unexpected');
  return result;
}

async function checked200(response, name) {
  if (response.status !== 200 || !response.body) {
    await response.body?.cancel();
    throw Error(`Expected HTTP 200 for ${name}; got ${response.status}.`);
  }
  return response;
}

export async function downloadReleaseAsset(file, response, limit, expectedSha256, signed) {
  const name = path.basename(file);
  await checked200(response, name);
  let size = 0;
  const hash = createHash('sha256'), strong = signed ? createHash('sha512') : null;
  await pipeline(response.body, async function* (body) {
    for await (const chunk of body) {
      size += chunk.length;
      if (size > limit) throw Error(`Oversized download: ${name}`);
      hash.update(chunk); strong?.update(chunk);
      yield chunk;
    }
  }, createWriteStream(file, {flags: 'wx'}));
  const digest = {size, sha256: hash.digest('hex'), ...(strong ? {sha512: strong.digest('base64')} : {})};
  if (!size || digest.sha256 !== expectedSha256 || (signed && (size !== signed.size || digest.sha512 !== signed.sha512))) {
    throw Error(`Downloaded size or digest mismatch: ${name}`);
  }
  return {...digest, httpStatus: 200, transfer: 'full'};
}

async function checkRange(asset, release, report) {
  const {url, size} = release.info.files[0];
  const response = await asset(release.info.version, url, {Range: 'bytes=0-0'});
  const contentRange = response.headers.get('content-range');
  report.range = {httpStatus: response.status, contentRange};
  if (response.status !== 206 || contentRange !== `bytes 0-0/${size}`) {
    await response.body?.cancel();
    throw Error('Public installer range probe did not return the requested byte.');
  }
  const body = await readBytes(response, 1);
  report.range.bytes = body.length;
  const file = await fs.open(path.join(release.downloads, url), 'r');
  try {
    const expected = Buffer.alloc(1);
    await file.read(expected, 0, 1, 0);
    if (!body.equals(expected)) throw Error('Public installer range byte differs from the verified full download.');
  } finally { await file.close(); }
}

async function prepareRelease(version, latest, {root, evidence, asset, native, receipt}) {
  const downloads = path.join(root, 'downloads', version);
  const packaged = path.join(root, 'portable', version);
  await fs.mkdir(downloads, {recursive: true});
  const report = receipt.releases[version] = {tagUrl: `${source}tag/v${version}`, downloads: {}};
  const smallAsset = async (tag, name, limit) => readBytes(await checked200(await asset(tag, name), name), limit);
  report.stage = 'signed manifest';
  const manifest = await smallAsset(version, 'latest.yml', maxReleaseManifest);
  const info = readSignedRelease(manifest);
  if (info.version !== version) throw Error('The signed release does not match the requested tag.');
  const raw = JSON.parse(manifest);
  if (!info.appPayload && ['appPayload', 'appPayloadSignature', 'runtimeAbiVersion'].some(key => key in raw)) {
    throw Error('Invalid signed application payload extension.');
  }
  report.manifest = {version, signature: 'verified_with_project_certificate', sha256: sha256(manifest)};
  if (latest) {
    const published = await smallAsset(null, 'latest.yml', maxReleaseManifest);
    if (!manifest.equals(published)) throw Error('The target tag is not the current public latest release.');
    report.matchesLatest = true;
  }
  report.stage = 'published checksums';
  const [setup] = info.files;
  const blockmap = setup.url + '.blockmap';
  const checksums = await smallAsset(version, 'SHA256SUMS.txt', 64 * 1024);
  const sums = requiredChecksums(checksums, ['latest.yml', setup.url, blockmap, zipName(version), ...(info.appPayload ? [info.appPayload.url] : [])]);
  if (report.manifest.sha256 !== sums.get('latest.yml')) throw Error('Signed manifest differs from published SHA256SUMS.');
  report.publishedChecksumsSha256 = sha256(checksums);
  await fs.writeFile(path.join(evidence, `${version}-latest.yml`), manifest, {flag: 'wx'});
  await fs.writeFile(path.join(evidence, `${version}-SHA256SUMS.txt`), checksums, {flag: 'wx'});
  const assets = [[setup.url, setup], [blockmap, info.blockMap], [zipName(version), null]];
  if (info.appPayload) assets.push([info.appPayload.url, info.appPayload]);
  report.stage = 'full asset downloads';
  const downloadsSettled = await Promise.allSettled(assets.map(async ([name, signed]) => {
    report.downloads[name] = await downloadReleaseAsset(path.join(downloads, name), await asset(version, name), signed?.size ?? 1024 ** 3, sums.get(name), signed);
  }));
  const failures = downloadsSettled.flatMap((result, index) => result.status === 'rejected' ? [`${assets[index][0]}: ${result.reason.message}`] : []);
  if (failures.length) throw Error(failures.join('; '));
  report.stage = 'signed block map';
  parseBlockmap(await fs.readFile(path.join(downloads, blockmap)), setup.size, info.blockMap);
  report.stage = 'installer Authenticode';
  report.authenticode = native('Signature', version, ['-Size', String(setup.size), '-Sha512', Buffer.from(setup.sha512, 'base64').toString('hex')]);
  if (report.authenticode?.thumbprint !== publisherThumbprint ||
      !['Valid', 'UnknownError', 'NotTrusted'].includes(report.authenticode.windowsStatus)) throw Error('Unexpected installer Authenticode signer/status.');
  report.stage = 'ZIP program integrity';
  // SHA256SUMS itself is public release metadata, not signed. Check the ZIP's signed program inventories too.
  native('Extract', version, ['-ZipSha256', sums.get(zipName(version))]);
  const manifestFile = path.join(evidence, `${version}-program.files`);
  await fs.writeFile(manifestFile, workspaceManifest(packaged), {flag: 'wx'});
  await verifyProgramIntegrity(packaged, version);
  report.zipProgramSignatures = 'verified_with_project_certificate';
  if (info.appPayload) {
    const {files} = readAppPayload(await fs.readFile(path.join(downloads, info.appPayload.url)), info);
    for (const [name, bytes] of files) {
      if (!bytes.equals(await fs.readFile(path.join(packaged, name)))) throw Error('Signed app payload and ZIP differ: ' + name);
    }
    report.appPayloadFilesMatched = files.size;
  }
  const release = {info, downloads, packaged, manifestFile};
  if (latest) {
    report.stage = 'public byte-range probe';
    await checkRange(asset, release, report);
  }
  report.stage = 'verified';
  return release;
}

async function seedRetention(workspace, liveDesktop = false) {
  const id = randomUUID();
  for (const name of ['sources', '.config', 'user-cache']) {
    const directory = path.join(workspace, name);
    if (!(await fs.lstat(directory)).isDirectory() || path.relative(directory, await fs.realpath(directory))) {
      throw Error('Unexpected workspace data directory: ' + name);
    }
  }
  const files = ['sources/release-verification.txt', '.config/release-verification.txt', 'user-cache/release-verification.txt'];
  for (const name of files) await fs.writeFile(path.join(workspace, name), id + '\n', {flag: 'wx'});
  // Clone the inert SQLite witness separately for the UI case. Creating the real
  // catalog before launch would skip first-run setup without the user's button.
  const catalogFile = liveDesktop ? '.config/release-verification.sqlite' : '.config/studio/catalog.sqlite';
  if (liveDesktop) {
    await fs.mkdir(path.join(workspace, 'projects'));
    const projectFile = 'projects/release-verification.txt';
    await fs.writeFile(path.join(workspace, projectFile), id + '\n', {flag: 'wx'});
    files.push(projectFile);
    await fs.writeFile(path.join(workspace, catalogFile), '', {flag: 'wx'});
  } else await fs.mkdir(path.join(workspace, '.config', 'studio'));
  const dbFile = path.join(workspace, catalogFile);
  const {DatabaseSync} = await import('node:sqlite');
  const db = new DatabaseSync(dbFile);
  try {
    // Same record layout as the desktop catalog, but no executable task, setting or real data.
    db.exec('CREATE TABLE records(kind TEXT,id TEXT,data TEXT,PRIMARY KEY(kind,id))');
    db.prepare('INSERT INTO records VALUES (?,?,?)').run('release-verification', id, JSON.stringify({id}));
  } finally { db.close(); }
  return {id, catalogFile, files: [workspaceMarker, 'AGENTS.md', ...files, catalogFile]};
}

async function retentionSnapshot(workspace, fixture) {
  const files = {};
  for (const name of fixture.files) {
    const file = path.join(workspace, name);
    await regular(file);
    files[name] = await fileDigest(file, 'sha256', 'hex');
  }
  const {DatabaseSync} = await import('node:sqlite');
  const db = new DatabaseSync(path.join(workspace, fixture.catalogFile), {readOnly: true});
  try {
    const found = db.prepare('SELECT data FROM records WHERE kind=? AND id=?').get('release-verification', fixture.id);
    if (found?.data !== JSON.stringify({id: fixture.id})) throw Error('The fixture catalog record was not retained.');
    return {catalogRecordId: fixture.id, files};
  } finally { db.close(); }
}

async function verify(options) {
  const env = process.env;
  const temp = requireHostedRun(env, process.platform, process.arch);
  if ((await fs.realpath(temp)).toLowerCase() !== temp.toLowerCase()) throw Error('Linked RUNNER_TEMP refused.');
  const root = await fs.mkdtemp(path.join(temp, 'aml-release-'));
  const workspace = path.join(root, 'workspace'), evidence = path.join(root, 'evidence');
  await fs.mkdir(evidence);
  await fs.appendFile(env.GITHUB_OUTPUT, `evidence=${evidence}\n`);
  const {mode, from, to} = options;
  const inApp = mode === 'in-app';
  const receipt = {status: 'failed', mode, from, to, source, sourceRevision: env.GITHUB_SHA,
    method: inApp ? 'ordinary_desktop_update' : mode === 'fresh' ? 'signed_nsis_clean_install' : 'signed_nsis_same_directory_upgrade',
    applicationUpdate: inApp ? {status: 'not_run', rollback: 'not_run'} :
      {status: 'not_run', reason: 'No desktop buttons, in-app download/apply, process restart, or app-layer rollback exercised.'},
    publisherThumbprint, workspace, workspacePathLength: workspace.length, imageVersion: env.ImageVersion,
    releases: {}, installations: [], stage: 'clean-runner guard'};
  const pwsh = path.join(env.ProgramFiles, 'PowerShell', '7', 'pwsh.exe');
  const invoke = (script, args, timeout = 120_000) => execFileSync(pwsh,
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, ...args], {cwd: root, timeout, encoding: 'utf8', windowsHide: true}).trim();
  const native = (action, version = '', args = [], timeout) => {
    const result = invoke(nativeScript, ['-Action', action, '-Root', root, ...(version ? ['-Version', version] : []), ...args], timeout);
    return result ? JSON.parse(result) : null;
  };
  async function recordProgram(release, run, retainedRuntime) {
    const {version} = release.info;
    if (invoke(versionScript, ['-Workspace', workspace]) !== `${version}|0`) {
      throw Error('Installed ASAR version does not match the signed release.');
    }
    run.installedVersion = version;
    const result = await comparePayload(release.manifestFile, release.packaged, workspace, retainedRuntime);
    await fs.writeFile(path.join(evidence, `${version}-installed-files.json`), JSON.stringify(result, null, 2) + '\n', {flag: 'wx'});
    const {entries, ...comparison} = result;
    run.comparison = comparison;
    if (!result.passed) throw Error('Installed program differs from the verified release bytes.');
    return entries.find(row => row.path === 'AIMatterLab.exe').installedSha256;
  }
  async function cachedSetup(release) {
    const [setup] = release.info.files;
    const cache = path.join(workspace, 'user-cache', 'updates', 'installer.exe');
    const observed = {size: (await regular(cache)).size, sha512: await fileDigest(cache)};
    if (observed.size !== setup.size || observed.sha512 !== setup.sha512) throw Error('Installed installer cache differs from the signed setup.');
    return observed;
  }
  async function install(release, previous, previousUninstaller) {
    const {version, files: [setup]} = release.info;
    receipt.stage = `NSIS ${version}`;
    const run = {version, previous: previous || null, status: 'unknown', exitCode: null};
    receipt.installations.push(run);
    Object.assign(run, native('Install', version, ['-Size', String(setup.size), '-Sha512', Buffer.from(setup.sha512, 'base64').toString('hex'),
      ...(previous ? ['-Previous', previous, '-PreviousUninstaller', previousUninstaller] : [])], 9 * 60_000));
    if (run.status !== 'exited' || run.exitCode !== 0) throw Error(`NSIS ${version}: ${run.status}, exit code ${run.exitCode ?? 'unknown'}. No retry.`);
    receipt.stage = `installed workspace ${version}`;
    if (!run.registration) throw Error(run.registrationError ?? 'Missing installed registration evidence.');
    const executableSha256 = await recordProgram(release, run);
    run.cachedSetup = await cachedSetup(release);
    run.uninstallerSha256 = await fileDigest(path.join(workspace, uninstaller), 'sha256', 'hex');
    return executableSha256;
  }
  async function runDesktop(old, target, oldSha256, fixture) {
    const ui = receipt.applicationUpdate;
    // System Windows PowerShell hosts the built-in .NET Framework UIAutomation client.
    const host = path.join(env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const executable = path.join(workspace, 'AIMatterLab.exe');
    const targetSha256 = await fileDigest(path.join(target.packaged, 'AIMatterLab.exe'), 'sha256', 'hex');
    let notices;
    try { notices = uiExpectation(target.info, from); }
    catch (error) { ui.status = 'blocked'; throw error; }
    const expectation = {from, to, executable, oldSha256, targetSha256, hasAppPayload: !!target.info.appPayload, notices};
    const spec = path.join(root, 'ui-expectation.json');
    await fs.writeFile(spec, JSON.stringify({from, to, oldSha256, targetSha256, notices, languages: uiLabels}), {flag: 'wx'});
    const ps5Env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toLowerCase() !== 'psmodulepath'));
    const observe = async (action, timeout) => {
      const slug = action.toLowerCase();
      const resultFile = path.join(root, `ui-result-${slug}.json`);
      const stderrFile = path.join(root, `ui-stderr-${slug}.log`);
      const stderrFd = openSync(stderrFile, 'wx');
      try {
        try {
          execFileSync(host, ['-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass',
            '-File', uiScript, '-Action', action, '-Root', root], {cwd: root, env: ps5Env, timeout, stdio: ['ignore', 'ignore', stderrFd], windowsHide: true});
        } catch (error) {
          if (!error.stderr) {
            try {
              const stat = await regular(stderrFile);
              if (stat.size > 0 && stat.size <= 64 * 1024) error.stderr = await fs.readFile(stderrFile);
            } catch { /* Keep the original execution error if no bounded stderr was written. */ }
          }
          throw error;
        }
      } finally {
        closeSync(stderrFd);
      }
      if ((await regular(resultFile)).size > 64 * 1024) throw Error('Unexpected native desktop observation size.');
      const result = JSON.parse(await fs.readFile(resultFile, 'utf8'));
      const expectedStatus = action === 'Inspect' ? 'offered' : 'observed';
      if (![expectedStatus, 'blocked', 'unknown'].includes(result?.status)) throw Error('Unexpected native desktop observation status.');
      Object.assign(ui, result);
      if (['blocked', 'unknown'].includes(result.status)) throw Error(result.reason);
    };
    receipt.stage = 'ordinary desktop: inspect and check';
    ui.status = 'blocked';
    await observe('Inspect', 5 * 60_000);
    receipt.stage = 'ordinary desktop: review original workspace and retention fixture';
    ui.status = 'blocked';
    await assertUiFixture(workspace);
    if (!isDeepStrictEqual(await retentionSnapshot(workspace, fixture), receipt.retention.before)) {
      throw Error('The synthetic witness changed before approval.');
    }
    if (!isDeepStrictEqual(await cachedSetup(old), receipt.installations[0].cachedSetup)) {
      throw Error('The baseline installer cache changed before approval.');
    }
    native('Registration', from);
    ui.syntheticContext = 'fresh workspace; no account, job, SSH or schedule records in the reviewed profile';
    // Apply has its own one-shot guard and re-reads the real offer before invoking.
    receipt.stage = 'ordinary desktop: once-only apply and observe restart';
    ui.status = 'unknown';
    try { await observe('Apply', 15 * 60_000); }
    catch (error) {
      // A lost native response is not permission to repeat. Keep any partial
      // original attempt evidence without mistaking it for completed invocation.
      if (ui.status === 'unknown' && !ui.click) {
        const attempt = path.join(root, 'ui-apply-attempt.json');
        try {
          if ((await regular(attempt)).size <= 32 * 1024) {
            const {click} = JSON.parse(await fs.readFile(attempt, 'utf8'));
            ui.click = click;
          }
        } catch { /* The original attempt remains unknown. */ }
      }
      throw error;
    }
    let route;
    try { route = completedDesktopUpdate(ui, expectation); }
    catch (error) { ui.status = 'unknown'; throw error; }
    ui.status = 'failed'; // UI observation alone does not prove the installed bytes or retention.
    ui.mode = route.mode;
    receipt.stage = 'ordinary desktop: read back the installed program and retained data';
    if (route.layered) {
      if (old.info.runtimeAbiVersion !== target.info.runtimeAbiVersion) throw Error('Layered update crossed the signed runtime ABI.');
      const paths = updatePaths(workspace);
      if (path.relative(paths.cache, await fs.realpath(paths.cache))) throw Error('Unexpected linked update staging directory.');
      const present = async file => {
        try { await fs.lstat(file); return true; }
        catch (error) { if (error.code === 'ENOENT') return false; throw error; }
      };
      const unsettled = async () => await present(paths.journal) || await present(paths.lock) || await present(paths.archive) || await present(paths.release);
      // Wait only for cleanup of the original transaction; never call recovery or relaunch.
      const deadline = Date.now() + 10_000;
      while (await unsettled() && Date.now() < deadline) await delay(250);
      if (await unsettled() || await present(paths.failed)) {
        ui.status = 'unknown';
        throw Error('Layered update transaction did not settle cleanly. No retry.');
      }
    }
    const readBackExe = await recordProgram(target, ui, route.layered ? old : undefined);
    if (readBackExe !== ui.restart.sha256) throw Error('The executable changed after the restarted UI was observed.');
    await verifyProgramIntegrity(workspace, to);
    ui.programSignatures = 'verified_with_project_certificate';
    ui.registration = native('Registration', route.layered ? from : to);
    ui.cachedSetup = await cachedSetup(route.layered ? old : target);
    receipt.retention.after = await retentionSnapshot(workspace, fixture);
    receipt.retention.preserved = isDeepStrictEqual(receipt.retention.before, receipt.retention.after);
    if (!receipt.retention.preserved) throw Error('A synthetic desktop retention witness changed.');
    ui.status = 'passed';
  }
  try {
    native('Clean');
    await fs.mkdir(workspace);
    const feeds = createUpdateFeeds({signal: new AbortController().signal, fetchApi: (address, request) => {
      requireAssetUrl(address, [from, to]);
      return fetch(address, request);
    }});
    const asset = (version, name, headers = {}) => feeds.asset('github', version, name, headers, 2 * 60_000);
    receipt.stage = `public release ${to}`;
    const target = await prepareRelease(to, true, {root, evidence, asset, native, receipt});
    if (inApp && (from !== '0.3.7' || env.VERIFY_CASE !== 'in-app' || env.FROM_VERSION !== from || env.TO_VERSION !== to)) {
      receipt.applicationUpdate.status = 'blocked';
      throw Error('Desktop UI requires the dispatched in-app matrix case and published 0.3.7 baseline.');
    }
    if (mode === 'fresh') await install(target);
    else {
      receipt.stage = `public baseline ${from}`;
      const old = await prepareRelease(from, false, {root, evidence, asset, native, receipt});
      const oldSha256 = await install(old);
      receipt.stage = 'seed local retention fixture';
      const fixture = await seedRetention(workspace, inApp);
      receipt.retention = {before: await retentionSnapshot(workspace, fixture)};
      if (inApp) await runDesktop(old, target, oldSha256, fixture);
      else {
        await install(target, from, receipt.installations[0].uninstallerSha256);
        receipt.stage = 'verify in-place retention';
        receipt.retention.after = await retentionSnapshot(workspace, fixture);
        receipt.retention.preserved = isDeepStrictEqual(receipt.retention.before, receipt.retention.after);
        if (!receipt.retention.preserved) throw Error('Workspace marker, user files or fixture catalog changed during upgrade.');
      }
    }
    receipt.stage = 'complete';
    receipt.status = 'passed';
  } catch (error) {
    const uiStatus = receipt.applicationUpdate.status;
    if (inApp && ['blocked', 'unknown'].includes(uiStatus)) receipt.status = uiStatus;
    if (receipt.installations.some(run => run.status === 'unknown')) receipt.status = 'unknown';
    // Don't print redirect URLs, process arguments from errors, or a runner's environment.
    const diagnostic = error.code === 'ETIMEDOUT' ? 'Native verifier timed out.' :
      error.stderr?.toString().trim() || (error.cmd ? `Native verifier failed (${error.code ?? error.status}).` : error.message);
    receipt.error = diagnostic.replace(/\x1b\[[0-9;]*m/g, '').replace(/https?:\/\/[^\s]+/g, '[URL omitted]').slice(0, 2000);
    process.exitCode = 1;
  } finally {
    await fs.writeFile(path.join(evidence, 'summary.json'), JSON.stringify(receipt, null, 2) + '\n', {flag: 'wx'});
    console.log(JSON.stringify(receipt));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try { await verify(parseArguments(process.argv.slice(2))); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}

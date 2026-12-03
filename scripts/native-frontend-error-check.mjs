// Isolated native test of two renderer controls sharing one business IPC channel.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {desktopRoot, requireLaunchContext, resolveDesktopBinary} from './desktop-launch.mjs';
import {
 launchPreparedNativeCheck, nativeRendererEvidence, parseNativeCheckArgs, prepareNativeConversationCheck,
} from './native-conversation-check.mjs';

function nativeCheck(config) {
 const receipt = {status:'running', version:config.version, checks:[], errors:[]};
 const save = () => fs.writeFileSync(config.receipt, JSON.stringify(receipt, null, 2) + '\n');
 const expectedFailure = 'Synthetic native settings failure';
 const references = name => config.version + '@' + name;
 const pending = new Map();
 const reported = [];
 let owner, finished = false;
 const finish = error => {
  if (finished) return;
  finished = true;
  clearTimeout(deadline);
  receipt.status = error ? 'failed' : 'passed';
  if (error) receipt.errors.push(String(error.stack || error));
  save();
  const code = error ? 1 : 0;
  process.exitCode = code;
  app.once('will-quit', () => app.exit(code));
  app.quit();
  setTimeout(() => app.exit(code), 1500).unref();
 };
 const deadline = setTimeout(() => finish(Error('Native frontend diagnostic test timed out')), config.timeoutMs);
 process.on('uncaughtException', finish);
 process.on('unhandledRejection', finish);

 assert.equal(process.env.STUDIO_PROFILE_DIR, config.profile);
 for (const folder of [config.profile, config.sessionData, config.appData]) fs.mkdirSync(folder);
 app.setPath('appData', config.appData);
 app.setPath('userData', config.profile);
 app.setPath('sessionData', config.sessionData);
 // Seed only the isolated profile locale and catalog identity to skip onboarding.
 const catalog = new Catalog(path.join(config.profile, 'studio'));
 catalog.put('settings', 'main', {language:'zh-CN'});
 catalog.db.close();

 const readOnly = new Set([
  ...config.startupObservations, 'state', 'conversation.list', 'conversation.groups',
  'task.list', 'workflow.list', 'worker.restore', 'worker.status', 'compute.resource.status',
 ].map(method => 'studio:' + method));
 const register = ipcMain.handle.bind(ipcMain);
 ipcMain.handle = (channel, handle) => register(channel, async (event, request) => {
  if (channel === 'studio:settings') {
   assert.equal(event.sender.id, owner.webContents.id);
   const kind = Object.keys(request).length === 1 && 'theme' in request ? 'theme' : 'settings';
   assert(!pending.has(kind), 'Unexpected duplicate settings request');
   await new Promise(resolve => pending.set(kind, resolve));
   pending.delete(kind);
   throw Error(expectedFailure);
  }
  if (channel === 'studio:diagnostics.frontendError') {
   const value = await handle(event, request);
   reported.push(value);
   return value;
  }
  if (!readOnly.has(channel)) {
   const error = Error('Unexpected native IPC: ' + channel);
   finish(error);
   throw error;
  }
  return handle(event, request);
 });
 app.whenReady().then(() => session.defaultSession.webRequest.onBeforeRequest({urls:['<all_urls>']}, (details, done) => {
  const allowed = ['file:', 'about:', 'data:', 'devtools:', 'chrome:'].includes(new URL(details.url).protocol);
  done({cancel:!allowed});
  if (!allowed) finish(Error('Unexpected network request'));
 }));
 app.once('browser-window-created', (_event, window) => {
  owner = window;
  owner.show = () => {};
  owner.setContentSize(1440, 900);
  owner.webContents.setBackgroundThrottling(false);
  owner.webContents.on('preload-error', (_event, _preload, error) => finish(error));
  owner.webContents.on('render-process-gone', (_event, details) => finish(Error(details.reason)));
  owner.webContents.once('did-finish-load', () => void check().then(() => finish(), finish));
 });

 const evaluate = source => owner.webContents.executeJavaScript(source, true);
 async function until(label, inspect) {
  receipt.waitingFor = label;
  save();
  const deadline = Date.now() + 15000;
  while (!finished && Date.now() < deadline) {
   const value = await inspect();
   if (value) return value;
   await new Promise(resolve => setTimeout(resolve, 40));
  }
  throw Error('Timed out while waiting for ' + label);
 }
 function click(selector, label) {
  const exact = JSON.stringify(label ?? null);
  return evaluate(`(() => {
   const nodes = [...document.querySelectorAll(${JSON.stringify(selector)})].filter(node => node.getClientRects().length &&
     getComputedStyle(node).visibility === 'visible' && !node.matches(':disabled,[aria-disabled=true]') &&
     (${exact} === null || node.textContent.trim() === ${exact}));
   if (nodes.length > 1) throw Error('Ambiguous visible diagnostic test control');
   if (nodes.length !== 1) return false;
   nodes[0].click();return true;
  })()`);
 }
 async function toast(edgeId) {
  const reference = references(edgeId);
  return until(reference, () => evaluate(`(() => {
   const toast = document.querySelector('[data-testid="global-diagnostic-toast"]');
   const id = toast?.querySelector('[data-testid="diagnostic-operation-reference"]');
   if (id?.textContent !== ${JSON.stringify(reference)} || !id.getClientRects().length) return null;
   const details = toast.querySelector('details');
   if (!details.open) details.querySelector('summary').click();
   return {reference:id.textContent, raw:details.querySelector('pre').textContent};
  })()`));
 }
 function record(name, details = {}) { delete receipt.waitingFor;receipt.checks.push({name, ...details});save(); }

 async function check() {
  const digest = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  assert.equal(digest(new URL(config.mainUrl)), config.mainSha256);
  const renderer = nativeRendererEvidence({
   preferences:owner.webContents.getLastWebPreferences(), configuredPreload:config.preload,
   expectedHash:config.preloadSha256, actualHash:digest(config.preload),
   sessionPreloads:owner.webContents.session.getPreloadScripts(),
  });
  assert.equal(app.getPath('userData'), config.profile);
  assert.equal(app.getVersion(), config.version);
  await until('real renderer', () => evaluate("typeof window.studio?.invoke==='function' && typeof window.require==='undefined' && !!document.querySelector('.shell')"));
  const geometry=await evaluate("({width:innerWidth,height:innerHeight,sidebarExpanded:!document.querySelector('#workspace-sidebar')?.hidden})");
  record('secure renderer with production preload', {renderer,geometry});

  await until('theme action', () => click('button[aria-label="切换主题"]'));
  await until('pending theme IPC', () => pending.has('theme'));
  await until('settings dialog action', () => click('button[aria-keyshortcuts="Control+,"]'));
  await until('settings save action', () => click('[role="dialog"] button', '保存设置'));
  await until('both settings requests pending', () => pending.size === 2);
  pending.get('settings')();
  const settings = await toast('settings.save');
  pending.get('theme')();
  const theme = await toast('workbench.switch-theme');
  assert.equal(settings.raw, theme.raw, 'Business rejection text must be identical');
  assert(settings.raw.includes(expectedFailure), 'Original rejection must still appear');
  const journal = path.join(config.profile, 'diagnostics/frontend-errors.jsonl');
  await until('both local journal receipts', () => reported.length === 2);
  const rows = fs.readFileSync(journal, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(rows.map(row => [row.appVersion,row.edgeId,row.reference,row.message]), [
   [config.version,'settings.save',settings.reference,settings.raw],
   [config.version,'workbench.switch-theme',theme.reference,theme.raw],
  ]);
  assert.deepEqual(reported, [settings, theme].map(row => ({reference:row.reference, recorded:true})));
  record('out-of-order equal settings errors retain distinct action IDs and journal entries', {references:[settings.reference,theme.reference]});

  const probe = new BrowserWindow({show:false, webPreferences:{
   preload:config.preload, nodeIntegration:false, contextIsolation:true, sandbox:true,
  }});
  try {
   await probe.loadURL('data:text/html,native-sender-fixture');
   const rejected = await probe.webContents.executeJavaScript("window.studio.invoke('diagnostics.frontendError',{edgeId:'settings.save',message:'untrusted sender fixture'}).then(()=>null,error=>error.message)");
   assert.match(rejected, /Untrusted IPC sender/);
  } finally { probe.destroy(); }
  assert.equal(reported.length, 2);
  assert.equal(fs.readFileSync(journal, 'utf8').trim().split('\n').length, 2);
  record('production sender guard rejects a second isolated native window');

  fs.renameSync(journal, journal + '.fixture-kept');
  fs.mkdirSync(journal);
  await until('modal cancel', () => click('[role="dialog"] button','取消'));
  await until('dismiss original diagnostic', () => click('[data-testid="global-diagnostic-toast"] .app-toast-dismiss'));
  await until('old diagnostic dismissed', () => evaluate('!document.querySelector(\'[data-testid="global-diagnostic-toast"]\')'));
  await until('another theme action', () => click('button[aria-label="切换主题"]'));
  await until('another pending theme request', () => pending.has('theme'));
  pending.get('theme')();
  await until('journal write refusal', () => reported.length === 3);
  assert.deepEqual(reported.at(-1), {reference:theme.reference, recorded:false});
  assert.deepEqual(await toast('workbench.switch-theme'), theme);
  record('journal write failure preserves the original application error and its reference', {reference:theme.reference});
 }
 save();
 return import(config.mainUrl).catch(finish);
}

const options = parseNativeCheckArgs(process.argv.slice(2));
try {
 const context = requireLaunchContext();
 const prepared = prepareNativeConversationCheck(options);
 const catalog = pathToFileURL(path.join(desktopRoot,'backend/main/workspace/catalog.mjs')).href;
 const source = [
  "import {app,BrowserWindow,ipcMain,session} from 'electron';",
  "import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {createHash} from 'node:crypto';",
  "import {Catalog} from " + JSON.stringify(catalog) + ";",
  nativeRendererEvidence.toString(),
  'await (' + nativeCheck.toString() + ')(' + JSON.stringify(prepared.config) + ');',
 ].join('\n');
 fs.writeFileSync(path.join(prepared.harness, 'harness.mjs'), source);
 prepared.manifest.scope = 'Native Electron diagnostic attribution and local journal';
 prepared.manifest.harnessSha256 = createHash('sha256').update(source).digest('hex');
 const result = await launchPreparedNativeCheck({prepared, context, binary:await resolveDesktopBinary()});
 console.log(JSON.stringify(result));
 process.exitCode = result.status === 'passed' ? 0 : 1;
} catch (error) {
 console.error(JSON.stringify({status:error.preflight ? 'blocked' : 'failed', reason:error.preflight?.reason, message:error.message}));
 process.exitCode = error.preflight ? 2 : 1;
}

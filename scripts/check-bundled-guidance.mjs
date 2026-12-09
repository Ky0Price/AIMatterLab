import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {ScientificSkills} from '../agent/skills/scientific-skills.mjs';
import {checkProductName, checkSkillContracts} from './check-skill-contracts.mjs';

const projectRoot = fileURLToPath(new URL('../', import.meta.url));
const prompt = 'agent/context/AGENTS.md';
const mapPath = 'agent/skills/scientific-skill-map.json';
const uiGuideModule = 'agent/context/user-interface-guide.mjs';
const uiGuideIndex = 'agent/context/user-interface-guide.json';
const guidanceModules = [
  prompt, mapPath,
  uiGuideModule, uiGuideIndex, 'contracts/frontend/operation-diagnostics.mjs', 'contracts/frontend/custom-fsm-catalog.mjs',
  'agent/context/agent-settings.mjs', 'agent/context/interaction-mode.mjs',
  'agent/context/private-task-context.mjs', 'agent/context/task-turn-context.mjs',
  'backend/main/tools/public-software-docs.mjs',
  'backend/main/workspace/workflow-draft-tool.mjs', 'contracts/workflows/task-draft.schema.json', 'contracts/workflows/roadmap.schema.json',
  'agent/sessions/roadmap-direction.mjs', 'backend/main/workspace/roadmap-user-allocation.mjs',
  'desktop/platform/codex-isolation.mjs', 'desktop/platform/codex-model-ceiling.mjs', 'agent/sessions/roadmap-delegation.mjs', 'agent/tools/roadmap-submission.mjs',
  'contracts/tools/release-tool-sources.mjs', 'agent/skills/release-tool-catalog.mjs',
  'agent/providers/dsh-policy.mjs', 'contracts/agent/managed-compute-capabilities.mjs',
  'agent/providers/contracts.mjs', 'contracts/agent/transcript-sanitizer.mjs',
  'agent/sessions/requests.mjs', 'agent/sessions/conversation-title-reviews.mjs',
  'agent/sessions/resource-routing.mjs', 'agent/sessions/terminal-turn.mjs',
  'agent/skills/skill-context.mjs', 'agent/skills/scientific-context.mjs',
  'agent/skills/scientific-skill-router.mjs', 'agent/skills/scientific-skills.mjs',
  'agent/skills/explicit-setup-stage.mjs', 'agent/skills/read-policy.mjs', 'agent/skills/public-rule-evidence.mjs',
  'agent/skills/policy-io.mjs', 'agent/skills/selected-managed-guidance.mjs', 'agent/skills/managed-tool-context.mjs',
  'agent/tools/tool-failure.mjs', 'contracts/compute/ssh-command-receipt.mjs', 'agent/tools/frontend-fsm.mjs', 'contracts/agent/user-message.mjs', 'contracts/agent/conversation-title.mjs', 'backend/main/workspace/task-authoring.mjs',
];
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

function builderAsar(projectDir) {
  const localRequire = createRequire(path.join(projectDir, 'package.json'));
  const builderRequire = createRequire(localRequire.resolve('electron-builder/package.json'));
  const appBuilderRequire = createRequire(builderRequire.resolve('app-builder-lib/package.json'));
  return appBuilderRequire('@electron/asar');
}

function inventory(directory) {
  const documents = new Map();
  function walk(prefix) {
    for (const entry of fs.readdirSync(path.join(directory, prefix), {withFileTypes: true})) {
      const name = path.posix.join(prefix, entry.name);
      if (entry.isDirectory()) walk(name);
      else if (entry.isFile()) {
        const bytes = fs.readFileSync(path.join(directory, name));
        documents.set(name, {bytes: bytes.length, sha256: sha256(bytes), text: bytes.toString('utf8')});
      } else throw Error('Unsupported bundled guidance entry: ' + name);
    }
  }
  walk('');
  return documents;
}

async function isolatedCheck(check) {
  const parent = fs.realpathSync(os.tmpdir());
  const directory = fs.mkdtempSync(path.join(parent, 'aimatterlab-guidance-'));
  try { return await check(directory); }
  finally {
    if (path.dirname(fs.realpathSync(directory)) !== parent) throw Error('Unexpected guidance check directory');
    fs.rmSync(directory, {recursive: true, force: true});
  }
}

async function checkOfflineToolWorkflows({Service, map, documents, bundledRoot, studioRoot, releaseToolSources}) {
  const service = new Service({map, bundledRoot, studioRoot, releaseToolSources, sources: () => [], settings: () => ({})});
  const scope = {provider: 'deepseek'};
  const read = args => service.call('read_scientific_skill', args, scope);
  const startup = fs.readFileSync(path.join(studioRoot, prompt), 'utf8');
  const receipts = [];
  for (const line of startup.split('\n')) {
    const references = [...line.matchAll(/`(studio-[\w-]+\/references\/[^`\s]+)`/g)];
    if (!references.length) continue;
    const function_id = /`([a-z-]+\.[a-z-]+)`/.exec(line)?.[1];
    assert(function_id, 'Missing scientific function next to ' + references[0][1]);
    const entry = await read({function_id});
    assert.equal(entry.status, 'passed', 'Startup workflow unavailable offline: ' + function_id);
    for (const [, document_id] of references) {
      assert(entry.document_ids.includes(document_id) && !entry.attachments.some(item => item.name === document_id),
        'Startup workflow reference must be offered on demand: ' + document_id);
      const result = await read({function_id, document_id});
      const expected = documents.get(document_id);
      const [attachment] = result.attachments;
      assert(result.status === 'passed' && result.function_id === function_id && result.document_id === document_id &&
        result.attachments.length === 1 && attachment.source === 'studio' && attachment.name === document_id &&
        expected && attachment.bytes === expected.bytes && attachment.sha256 === expected.sha256 && result.text === expected.text,
        'Cannot read startup workflow reference offline: ' + document_id);
      receipts.push({function_id, document_id, sha256: attachment.sha256});
    }
  }
  assert(receipts.length, 'Missing offline startup workflow references');
  const setupGuide = await read({function_id: 'cluster.connection-setup'});
  assert(setupGuide.status === 'passed' && setupGuide.attachments.length > 0, 'Bundled SSH setup guidance must remain readable on demand offline');
  return receipts;
}

async function readBundledRoutes({Service, map, documents, bundledRoot, studioRoot, workerSource, temporary, releaseToolSources, packaged = false}) {
  const offlineToolWorkflows = await checkOfflineToolWorkflows({Service, map, documents, bundledRoot, studioRoot, releaseToolSources});
  // Mixed routes require provider sharing for upstream material. A route can
  // explicitly offer a bundled-only ordinary read. Use only public test entries.
  const bundled = new Set(map.skills.filter(skill => skill.source === 'studio').map(skill => skill.id));
  const routes = map.functions.filter(route => route.skills.some(id => bundled.has(id)));
  const externalIds = new Set(routes.flatMap(route => route.skills.filter(id => !bundled.has(id))));
  const sources = new Map();
  for (const skill of map.skills.filter(skill => externalIds.has(skill.id))) {
    const root = path.join(temporary, 'fixture-sources', skill.source);
    sources.set(skill.source, {id: skill.source, root});
    const folder = path.join(root, 'agents', 'skills', skill.folder);
    fs.mkdirSync(folder, {recursive: true});
    fs.writeFileSync(path.join(folder, 'SKILL.md'), '# Public test fixture for ' + skill.id + '\n');
  }
  const provider = 'deepseek', scope = {provider};
  const settings = {};
  const service = new Service({map, bundledRoot, studioRoot, workerSource, sources: () => [...sources.values()],
    releaseToolSources, settings: () => settings, setupAllowed: () => true});
  const read = (id, document_id) => service.call('read_scientific_skill', {function_id: id, ...(document_id && {document_id})}, scope);
  const mixed = routes.filter(route => route.skills.some(id => externalIds.has(id)));
  for (const route of mixed) {
    const entry = await read(route.id);
    if (!route.ordinary_bundled_fallback) {
      assert(entry.status === 'permission_required' && !entry.attachments.length, 'Missing source consent check for ' + route.id);
      continue;
    }
    assert(entry.status === 'passed' && entry.attachments.every(item => item.source === 'studio'), 'Unavailable or overbroad bundled guidance for ' + route.id);
    assert(entry.document_ids.every(name => documents.has(name)), 'Bundled-only route advertised an upstream document');
    for (const name of entry.document_ids.filter(name => !entry.attachments.some(item => item.name === name))) {
      const focused = await read(route.id, name);
      assert(focused.status === 'passed' && focused.text === documents.get(name).text, 'Cannot read bundled fallback ' + name);
    }
    for (const skill of map.skills.filter(item => route.skills.includes(item.id) && externalIds.has(item.id))) {
      const denied = await read(route.id, skill.folder + '/' + skill.files[0]);
      assert(denied.status === 'permission_required' && !denied.attachments.length, 'Missing source consent check for ' + route.id);
    }
  }
  settings.pygasSkillProviders = [provider];
  settings.scientificSkillProviders = Object.fromEntries([...sources.keys()].filter(id => id !== 'pygas').map(id => [id, [provider]]));
  const catalog = await service.call('scientific_skill_catalog', {}, scope);
  const observed = new Set();
  for (const route of routes) {
    assert(catalog.functions.some(item => item.id === route.id), 'Route absent from catalog: ' + route.id);
    const entry = await read(route.id);
    assert(entry.status === 'passed' && entry.function_id === route.id, 'Cannot read ' + route.id + ': ' + (entry.reason || entry.status));
    assert(entry.text.startsWith('[AIMatterLab scientific function: ' + route.id + ']'), 'Wrong guide header for ' + route.id);
    checkProductName(entry.text, route.id);
    const expectedEntries = route.skills.filter(id => bundled.has(id));
    const attachments = entry.attachments.filter(item => item.source === 'studio');
    assert.deepEqual(attachments.map(a => a.skill), expectedEntries, 'Wrong bundled entries for ' + route.id);
    for (const item of attachments) {
      const expected = documents.get(item.name);
      assert(expected && item.bytes === expected.bytes && item.sha256 === expected.sha256 && entry.text.includes(expected.text),
        'Different skill content for ' + route.id + ' / ' + item.name);
      observed.add(item.name);
    }
    for (const name of entry.document_ids) {
      if (!documents.has(name) || attachments.some(item => item.name === name)) continue;
      const result = await read(route.id, name), expected = documents.get(name);
      const attachment = result.attachments[0];
      assert(result.status === 'passed' && result.function_id === route.id && result.document_id === name &&
        result.attachments.length === 1 && attachment.source === 'studio' && attachment.name === name &&
        attachment.bytes === expected.bytes && attachment.sha256 === expected.sha256 && result.text === expected.text,
        'Cannot read exact reference ' + name + ' for ' + route.id + ': ' + (result.reason || result.status));
      const pins = name.endsWith('.json') ? JSON.parse(expected.text).source_receipt?.local_files || [] : [];
      for (const pin of pins.filter(row => ['studio', 'studio-worker'].includes(row.source_id))) {
        const observation = attachment.source_evidence?.files.find(row => row.path === pin.path && row.source_id === pin.source_id);
        // The application ships built frontend assets, not the original TSX.
        const wanted = packaged && pin.source_id === 'studio' && pin.path.startsWith('frontend/') ? 'blocked' : 'matched';
        assert.equal(observation?.status, wanted, 'Unexpected source evidence for ' + name + ' / ' + pin.path);
      }
      observed.add(name);
    }
  }
  assert.deepEqual([...observed].sort(), [...documents.keys()].sort(), 'Bundled files missing from scientific skill read receipts');
  const manifest = [...observed].sort().map(name => [name, documents.get(name).sha256]);
  return {routes: routes.length, mixedRoutes: mixed.length, documents: observed.size, skillInventorySha256: sha256(JSON.stringify(manifest)), offlineToolWorkflows};
}

async function checkUserInterfaceGuide(root, version) {
  const {bundledFrontendFsm, lookupUserInterfaceGuide} = await import(pathToFileURL(path.join(root, uiGuideModule)).href);
  const digest = sha256(fs.readFileSync(path.join(root, uiGuideIndex)));
  const reference = version + '@conversation.rename';
  const result = await lookupUserInterfaceGuide({operation_id: reference});
  assert.equal(result.status, 'passed', 'Cannot look up the displayed UI diagnostic ' + reference);
  assert.equal(result.source.app_version, version, 'UI knowledge is from another app version');
  assert.equal(result.source.index_sha256, digest, 'UI lookup used a different state-machine index');
  assert(result.results.some(entry => entry.action?.operation_reference === reference), 'UI lookup did not identify the rename operation');
  const home = await lookupUserInterfaceGuide({query: '从首页怎么新建 SSH 连接到集群？', limit: 1});
  assert(home.results[0]?.state.id === 'app.home' && home.results[0]?.action?.to_state.id === 'ops.chooser.sshEditor',
    'UI help did not return the direct homepage action for a new SSH connection');
  const frontend = bundledFrontendFsm();
  assert.match(frontend.revision, /^ui-[a-f0-9]{12,64}$/, 'UI customization has no version-independent frontend revision');
  assert.equal(frontend.catalog.draft?.target, 'chat.composer.draft', 'UI customization has no supported draft target');
  return {revision: result.source.revision, frontendRevision: frontend.revision, indexSha256: digest};
}

async function checkDshToolVisibility(root) {
  const {dshToolAllowed} = await import(pathToFileURL(path.join(root, 'agent/providers/dsh-policy.mjs')).href);
  const {managedComputeCapabilities, subagentReadOnlyTools, workflowDraftToolName} = await import(pathToFileURL(path.join(root, 'contracts/agent/managed-compute-capabilities.mjs')).href);
  // This is the scoped tool catalog, not permission to submit a job. A call still goes through the conversation's worker and grant checks.
  for (const workflow of [false, true]) {
    for (const tool of [...managedComputeCapabilities.dshVisible, 'submit_compute_run', 'submit_run', 'lookup_user_interface_guide', 'read_frontend_customization', 'edit_frontend_customization']) {
      assert(dshToolAllowed(tool, workflow), 'Expected scoped DSH capability: ' + tool);
    }
    for (const tool of ['bash', 'unknown_writer']) assert(!dshToolAllowed(tool, workflow), 'Unexpected DSH capability: ' + tool);
  }
  assert(dshToolAllowed(workflowDraftToolName, false) && !dshToolAllowed(workflowDraftToolName, true), 'First-draft tool must apply only to an unbound chat');
  for (const tool of ['submit_compute_run', 'submit_run', 'write_project_input']) assert(!subagentReadOnlyTools.includes(tool), 'Unexpected read-only subagent capability: ' + tool);
}

export async function verifyGuidanceSource(projectDir = projectRoot) {
  await checkDshToolVisibility(projectDir);
  const bundledRoot = path.join(projectDir, 'agent/builtin-skills');
  const documents = inventory(bundledRoot);
  const map = JSON.parse(fs.readFileSync(path.join(projectDir, mapPath), 'utf8'));
  const contracts = checkSkillContracts({projectDir, map, documents});
  const receipts = await isolatedCheck(temporary => readBundledRoutes({Service: ScientificSkills, map, documents, bundledRoot,
    studioRoot: projectDir, workerSource: path.join(projectDir, 'backend/worker'), temporary}));
  const {version} = JSON.parse(fs.readFileSync(path.join(projectDir, 'package.json')));
  const userInterfaceGuide = await checkUserInterfaceGuide(projectDir, version);
  return {...contracts, ...receipts, userInterfaceGuide};
}

/** Run the packaged reader against the delivered skill tree and worker files. */
export async function verifyBundledGuidance({projectDir = projectRoot, appOutDir, asar = builderAsar(projectDir)}) {
  const resources = path.join(appOutDir, 'resources');
  const archive = path.join(resources, 'app.asar');
  const readAsar = name => asar.extractFile(archive, path.normalize(name));
  const version = JSON.parse(readAsar('package.json')).version;
  assert.equal(version, JSON.parse(fs.readFileSync(path.join(projectDir, 'package.json'))).version, 'Different package version');
  const bundledRoot = path.join(resources, 'studio-skills');
  const documents = inventory(bundledRoot), source = inventory(path.join(projectDir, 'agent/builtin-skills'));
  assert.deepEqual([...documents.keys()].sort(), [...source.keys()].sort(), 'Different skill file inventory');
  for (const [name, item] of source) assert.equal(documents.get(name).sha256, item.sha256, 'Different packaged skill: ' + name);
  const map = JSON.parse(readAsar(mapPath));
  const contracts = checkSkillContracts({projectDir, map, documents});
  for (const [file, shipped] of [['installation/tool-sources.json', 'tool-sources.json'], ['agent/providers/dsh-policy.mjs', 'studio-dsh/agent/providers/dsh-policy.mjs'], ['contracts/agent/managed-compute-capabilities.mjs', 'studio-dsh/contracts/agent/managed-compute-capabilities.mjs'], ['scripts/localize-skill.mjs', 'studio-tools/localize-skill.mjs']]) {
    assert(fs.readFileSync(path.join(projectDir, file)).equals(fs.readFileSync(path.join(resources, shipped))), 'Different packaged file: ' + shipped);
  }
  await checkDshToolVisibility(path.join(resources, 'studio-dsh'));
  return isolatedCheck(async temporary => {
    const studioRoot = path.join(temporary, 'app');
    // Node outside Electron cannot import ASAR modules. Load the exact extracted
    // reader and dependencies in isolation. Include the app's source evidence
    // where shipped. The TSX viewer sources exist only in a source checkout.
    for (const name of [...guidanceModules, 'contracts/tools/engine-contracts.json', 'backend/main/tools/materials-project.mjs']) {
      const bytes = readAsar(name);
      assert(bytes.equals(fs.readFileSync(path.join(projectDir, name))), 'Packaged guidance differs from source: ' + name);
      const target = path.join(studioRoot, name);
      fs.mkdirSync(path.dirname(target), {recursive: true});
      fs.writeFileSync(target, bytes);
    }
    const {ScientificSkills: Service} = await import(pathToFileURL(path.join(studioRoot, 'agent/skills/scientific-skills.mjs')).href);
    const {softwareDocs} = await import(pathToFileURL(path.join(studioRoot, 'backend/main/tools/public-software-docs.mjs')).href);
    const toolSourceFile = path.join(resources, 'tool-sources.json');
    const releaseToolSources = JSON.parse(fs.readFileSync(toolSourceFile, 'utf8'));
    const noNetwork = async () => { throw Error('Bundled tool source lookup must work offline'); };
    const catalog = await softwareDocs('search_software_docs', {}, noNetwork, toolSourceFile);
    assert.deepEqual(catalog.results.map(source => [source.id, source.integration_status, source.validated_commit]),
      releaseToolSources.map(source => [source.id, source.integration_status, source.validated_commit]), 'Packaged tool sources unavailable to ordinary chat');
    const receipts = await readBundledRoutes({Service, map, documents, bundledRoot, studioRoot,
      workerSource: path.join(resources, 'app.asar.unpacked/worker'), temporary, packaged: true,
      releaseToolSources});
    const userInterfaceGuide = await checkUserInterfaceGuide(studioRoot, version);
    return {version, promptSha256: sha256(readAsar(prompt)), guidanceFiles: guidanceModules.length, skillFiles: documents.size, ...contracts, ...receipts, userInterfaceGuide};
  });
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  try {
    if (process.argv.length !== 3) throw Error('Usage: node scripts/check-bundled-guidance.mjs --source | <unpacked-app-directory>');
    const result = process.argv[2] === '--source' ? await verifyGuidanceSource() : await verifyBundledGuidance({appOutDir: path.resolve(process.argv[2])});
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    console.error('AIMatterLab guidance check failed: ' + error.message);
    process.exitCode = 1;
  }
}

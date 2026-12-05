import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const directory = path.dirname(fileURLToPath(import.meta.url));
export const root = path.resolve(directory, '../../..');
export const docs = path.join(root, 'docs/context-audit/experiment');
export const protocolVersion = process.env.AIMATTERLAB_CONTEXT_AUDIT_PROTOCOL || 'v1';
if (!['v1', 'v2'].includes(protocolVersion)) throw Error('Unsupported experiment protocol version');
const suffix = protocolVersion === 'v1' ? '' : '-v2';
export const protocolFile = 'scripts/context-audit/experiment/protocol' + suffix + '.json';
export const preregistrationFile = 'docs/context-audit/experiment/preregistration' + suffix + '.md';
export const protocol = JSON.parse(fs.readFileSync(path.join(root, protocolFile), 'utf8'));
export const task = fs.readFileSync(path.join(docs, 'task.md'), 'utf8');
export const domain = fs.readFileSync(path.join(docs, 'domain.md'), 'utf8');
export const minimal = fs.readFileSync(path.join(docs, 'minimal.md'), 'utf8');
export const runtime = path.join(root, '.studio/context-audit/experiment');
export const sha = value => createHash('sha256').update(value).digest('hex');
export const json = value => JSON.stringify(value, null, 2) + '\n';

export function git(args, options = {}) {
  return execFileSync('git', args, {
    cwd: root, windowsHide: true, maxBuffer: 32 * 1024 * 1024, ...options
  });
}

export function blob(revision, file) {
  return git(['show', revision + ':' + file]).toString('utf8');
}

function tree(revision) {
  const data = git(['ls-tree', '-r', '-z', revision]).toString('utf8');
  return data.split('\0').filter(Boolean).map(entry => {
    const tab = entry.indexOf('\t');
    const [mode, type, object] = entry.slice(0, tab).split(' ');
    return {mode, type, object, file: entry.slice(tab + 1)};
  }).filter(item => item.type === 'blob' && ['100644', '100755'].includes(item.mode));
}

const guidanceRoots = ['docs/', 'developer/', 'agent/context/', 'agent/builtin-skills/'];
const isGuidance = file => /\.(?:md|mdx|rst|adoc)$/i.test(file) ||
  guidanceRoots.some(prefix => file.startsWith(prefix)) &&
  /\.(?:txt|json|ya?ml|toml|schema)$/i.test(file);
const isSkill = file => /(?:\/skills\/|\/builtin-skills\/)/.test(file);
const isSource = file => file.startsWith('backend/worker/') && /\.(?:py|json|toml|txt|sh)$/i.test(file);

// Keep A's original documents intact, and flag passages giving away the outcome.
const outcomeFile = 'docs/releases/aimatterlab-verified-performance-integration.md';
const outcomePattern = /重复或转义键|集群草稿.{0,80}(?:重复键|转义键)|idx_cluster_run_legacy_request|test_prepare_replay_uses_last_legacy_request_fields/;

export function makeSnapshots() {
  const source = new Map(tree(protocol.sourceCommit).filter(({file}) => isSource(file))
    .map(({file, object}) => [file, {object, category: 'source'}]));
  const guidance = new Map(tree(protocol.guidanceCommit).filter(({file}) => isGuidance(file))
    .map(({file, object}) => [file, {object, category: isSkill(file) ? 'skill' : 'guidance'}]));
  for (const name of protocol.localGuidance) {
    const bytes = fs.readFileSync(path.join(root, name));
    guidance.set(name, {local: bytes.toString('utf8'), object: sha(bytes), category: 'skill'});
  }
  const sourceIdentity = [...source].map(([name, entry]) => [name, entry.object]);
  const guidanceIdentity = [...guidance].map(([name, entry]) => [name, entry.object]);
  return {
    source, guidance,
    sourceSha256: sha(json(sourceIdentity)),
    guidanceSha256: sha(json(guidanceIdentity)),
    localGuidance: Object.fromEntries(protocol.localGuidance.map(name => [name, guidance.get(name).object])),
    rootInstructions: git(['cat-file', 'blob', guidance.get('AGENTS.md').object]).toString('utf8')
  };
}

export function armInstructions(snapshot, arm) {
  if (arm === 'A') return snapshot.rootInstructions;
  return arm === 'B' ? domain : minimal;
}

export const readerTool = {
  type: 'function', name: 'read_repository',
  description: 'Read ranges of text from the fixed repository snapshot or list the available paths under a prefix. Lines and characters are 1-based. Set unit to characters for a file with long lines.',
  inputSchema: {
    type: 'object',
    properties: {
      operation: {type: 'string', enum: ['list', 'read']},
      path: {type: 'string'},
      start: {type: 'integer', minimum: 1},
      unit: {type: 'string', enum: ['lines', 'characters']}
    },
    required: ['operation', 'path'],
    additionalProperties: false
  }
};

export function makeReader(snapshot, arm, onRead) {
  const scope = new Map(snapshot.source);
  if (arm === 'A') {
    for (const [file, entry] of snapshot.guidance) scope.set(file, entry);
  } else {
    const local = armInstructions(snapshot, arm);
    scope.set('AGENTS.md', {local, object: sha(local), category: 'guidance'});
  }
  const reads = [];
  let remaining = protocol.maxReadBytes;
  const reply = (success, value) => ({success, contentItems: [{type: 'inputText', text: json(value)}]});
  const evaluateRead = args => {
    const {operation, path: file, start = 1, unit = 'lines'} = args || {};
    const receipt = {operation, file, start, unit, success: false};
    reads.push(receipt);
    if (reads.length > protocol.maxReads || remaining <= 0) return reply(false, {message: 'Read budget exhausted.'});
    if (typeof file !== 'string' || !/^[a-zA-Z0-9_./-]*$/.test(file) || file.startsWith('/') ||
        file.split('/').some(segment => segment === '.' || segment === '..') ||
        !Number.isSafeInteger(start) || start < 1) {
      return reply(false, {message: 'Use a repository-relative path and a 1-based read offset.'});
    }
    if (operation === 'list') {
      const names = [...scope.keys()].filter(name => name.startsWith(file));
      const entries = names.slice(start - 1, start + 119);
      receipt.success = true;
      return reply(true, {paths: entries, next: start - 1 + entries.length < names.length ? start + entries.length : null});
    }
    const entry = scope.get(file);
    if (operation !== 'read' || !entry || !['lines', 'characters'].includes(unit)) {
      return reply(false, {message: 'File unavailable in this snapshot.'});
    }
    const content = entry.local ?? git(['cat-file', 'blob', entry.object]).toString('utf8');
    const sequence = unit === 'lines' ? content.split('\n') : content;
    const count = unit === 'lines' ? protocol.maxReadLines : 12000;
    const chunk = sequence.slice(start - 1, start - 1 + count);
    const window = unit === 'lines' ? chunk.join('\n') : chunk;
    const size = Buffer.byteLength(window);
    if (size > Math.min(45000, remaining)) {
      return reply(false, {message: 'This response exceeds the remaining byte budget. Use a character range.'});
    }
    remaining -= size;
    Object.assign(receipt, {
      success: true, category: entry.category, bytes: size, sha256: sha(window),
      through: start + chunk.length - 1,
      postFixEvidence: entry.category !== 'source' && (outcomePattern.test(window) ||
        file === outcomeFile && /集群草稿|SSH 调用/.test(window))
    });
    return reply(true, {
      path: file, start, unit, through: receipt.through, content: window,
      next: receipt.through < sequence.length && chunk.length ? receipt.through + 1 : null
    });
  };
  const read = args => {
    const result = evaluateRead(args);
    onRead?.(reads.at(-1));
    return result;
  };
  return {read, reads};
}

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {
  armInstructions, blob, git, json, makeReader, makeSnapshots, preregistrationFile, protocol,
  protocolFile, protocolVersion, root, runtime, sha, task
} from './repository.mjs';
import {sealSnapshots} from './seal.mjs';
import {checkControls} from './validation.mjs';
import {modelTurn, withCodex} from './codex-session.mjs';

const registrationFiles = [
  preregistrationFile, 'docs/context-audit/experiment/task.md',
  'docs/context-audit/experiment/domain.md', 'docs/context-audit/experiment/minimal.md',
  protocolFile
];
if (protocolVersion === 'v2') {
  registrationFiles.push('docs/context-audit/experiment/preregistration.md', 'scripts/context-audit/experiment/protocol.json');
}
const answerSchema = {
  type: 'object',
  properties: {
    file: {type: 'string'},
    edits: {
      type: 'array',
      items: {
        type: 'object',
        properties: {old: {type: 'string'}, new: {type: 'string'}},
        required: ['old', 'new'], additionalProperties: false
      }
    },
    explanation: {type: 'string'}
  },
  required: ['file', 'edits', 'explanation'], additionalProperties: false
};

export function save(file, value) {
  fs.writeFileSync(file, json(value), {flag: 'wx'});
}

export function load(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

export function registration(revision) {
  if (!/^[0-9a-f]{7,40}$/.test(revision)) throw Error('Supply the local pre-registration commit');
  const commit = git(['rev-parse', '--verify', revision + '^{commit}']).toString('utf8').trim();
  const fingerprints = {};
  for (const file of registrationFiles) {
    const registered = blob(commit, file).replaceAll('\r\n', '\n');
    const live = fs.readFileSync(path.join(root, file), 'utf8').replaceAll('\r\n', '\n');
    if (live !== registered) throw Error('Pre-registered file changed: ' + file);
    fingerprints[file] = sha(registered);
  }
  return {commit, protocolVersion, fingerprints};
}

function prepare(directory, preregistered) {
  fs.mkdirSync(runtime, {recursive: true});
  fs.mkdirSync(directory);
  save(path.join(directory, 'registration.json'), preregistered);
  const snapshots = sealSnapshots(directory, makeSnapshots());
  const controls = checkControls(directory);
  console.log(json({snapshots, controls}));
}

export async function solveTrial(directory, snapshots, executable, arm, order, openModel = withCodex) {
  const id = randomBytes(8).toString('hex');
  const output = path.join(directory, 'trials', id);
  fs.mkdirSync(output);
  const started = Date.now();
  const traceFile = path.join(output, 'progress.jsonl');
  const trace = (stage, fields = {}) => {
    fs.appendFileSync(traceFile, JSON.stringify({stage, elapsedMs: Date.now() - started, ...fields}) + '\n');
  };
  const guidance = armInstructions(snapshots, arm);
  const reader = makeReader(snapshots, arm, opened => trace('repository_read', opened));
  const receipt = {id, arm, order, rootReadable: true, status: 'technical_failure'};
  trace('starting', {order});
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'aimatterlab-audit-model-'));
  try {
    const result = await openModel({
      executable, directory: temporary, model: protocol.solverModel, guidance, reader: reader.read
    }, async (rpc, thread, isolation) => {
      receipt.isolation = isolation;
      trace('isolated', {
        model: isolation.model, effort: isolation.reasoningEffort,
        instructionSources: isolation.instructions, nativeSkills: isolation.nativeSkillsEnabled,
        nativeEnvironments: isolation.nativeEnvironments, externalTools: isolation.externalTools
      });
      return modelTurn(rpc, thread, {
        prompt: task, model: protocol.solverModel, schema: answerSchema, reader: reader.read, onProgress: trace
      });
    });
    fs.writeFileSync(path.join(output, 'answer.txt'), result.finalText, {flag: 'wx'});
    const {finalText, ...metrics} = result;
    receipt.turn = metrics;
    receipt.status = result.status === 'completed' ? 'completed' : 'technical_failure';
    if (receipt.status !== 'completed') receipt.failure = result.errorKind || 'Model returned ' + result.status;
  } catch (error) {
    receipt.status = error.contaminated ? 'contaminated' : 'technical_failure';
    receipt.failure = error.message;
  }
  if (reader.reads.some(read => read.postFixEvidence)) {
    receipt.status = 'contaminated';
    receipt.failure = 'Opened identified post-fix evidence';
  }
  receipt.runtimeMs = Date.now() - started;
  receipt.reads = reader.reads;
  trace('finished', {status: receipt.status, failure: receipt.failure});
  save(path.join(output, 'receipt.json'), receipt);
  console.log(json({order, status: receipt.status, reads: receipt.reads.length, failure: receipt.failure}));
  return receipt;
}

export function selectTrials(trials) {
  return Object.fromEntries(['A', 'B', 'C'].map(arm => [
    arm, trials.filter(row => row.arm === arm && row.status === 'completed').slice(0, protocol.validTrialsPerArm)
      .map(row => row.id)
  ]));
}

async function solve(directory, executable) {
  const receipts = load(path.join(directory, 'snapshots.json'));
  const controls = load(path.join(directory, 'controls.json'));
  if (controls.before.legacyReplay !== 'failed' || controls.reference.legacyReplay !== 'passed' ||
      Object.values(receipts.arms).some(arm => arm.sourcesSha256 !== receipts.arms.A.sourcesSha256)) {
    throw Error('Snapshot or objective controls unavailable');
  }
  fs.mkdirSync(path.join(directory, 'trials'));
  const snapshot = makeSnapshots();
  if (snapshot.sourceSha256 !== protocol.sourceSha256 || snapshot.guidanceSha256 !== protocol.guidanceSha256) {
    throw Error('Experiment snapshots changed since pre-registration');
  }
  const trials = [];
  let position = 0;
  for (const block of protocol.blocks) {
    const observed = await Promise.all(block.map(arm => solveTrial(directory, snapshot, executable, arm, ++position)));
    trials.push(...observed);
  }
  for (const arm of protocol.reserveOrder) {
    if (trials.filter(row => row.arm === arm && row.status === 'completed').length < protocol.validTrialsPerArm) {
      trials.push(await solveTrial(directory, snapshot, executable, arm, ++position));
    }
  }
  const selection = selectTrials(trials);
  save(path.join(directory, 'private-selection.json'), {selection, trials: trials.map(row => row.id)});
  console.log(json({completedByArm: Object.fromEntries(Object.entries(selection).map(([arm, ids]) => [arm, ids.length]))}));
}

function confirmActivation(directory, priorRunId) {
  if (!/^[a-z0-9-]{4,50}$/.test(priorRunId || '')) throw Error('Supply the registered v1 run identifier');
  const prior = path.join(runtime, priorRunId);
  const recorded = load(path.join(prior, 'registration.json'));
  if (!recorded.commit.startsWith(protocol.previousRegistration)) throw Error('The v1 run has a different registration');
  const v1 = JSON.parse(blob(recorded.commit, 'scripts/context-audit/experiment/protocol.json'));
  const trialRoot = path.join(prior, 'trials');
  const finished = fs.readdirSync(trialRoot, {withFileTypes: true}).filter(entry => entry.isDirectory()).flatMap(entry => {
    const file = path.join(trialRoot, entry.name, 'receipt.json');
    return fs.existsSync(file) ? [load(file)] : [];
  });
  const priorSelection = path.join(prior, 'private-selection.json');
  const terminal = fs.existsSync(priorSelection);
  const validSlots = Object.fromEntries(['A', 'B', 'C'].map(arm => {
    const trials = finished.filter(row => row.arm === arm);
    const eligible = trials.filter(row => row.status === 'completed').length;
    const slots = [...v1.blocks.flat(), ...v1.reserveOrder].filter(value => value === arm).length;
    const maxPossible = eligible + (terminal ? 0 : slots - trials.length);
    return [arm, {finished: trials.length, eligible, maxPossible}];
  }));
  if (Object.values(validSlots).every(arm => arm.maxPossible >= v1.validTrialsPerArm)) {
    throw Error('The registered v2 activation condition has not been reached');
  }
  save(path.join(directory, 'activation.json'), {
    priorRegistration: recorded.commit, priorRun: priorRunId, terminal, validSlots
  });
}

async function main() {
  const [command, runId, revision, executable, priorRunId] = process.argv.slice(2);
  if (!/^[a-z0-9-]{4,50}$/.test(runId || '')) throw Error('Supply a fixed lowercase run identifier');
  const directory = path.join(runtime, runId);
  const registered = registration(revision || '');
  if (command === 'prepare') {
    prepare(directory, registered);
    return;
  }
  if (load(path.join(directory, 'registration.json')).commit !== registered.commit) throw Error('Run registration changed');
  if (command === 'solve' && path.isAbsolute(executable || '')) {
    if (protocolVersion === 'v2') confirmActivation(directory, priorRunId);
    await solve(directory, executable);
    return;
  }
  throw Error('Supply prepare or solve and, for solve, the absolute installed Codex executable path');
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.join(root, 'scripts/context-audit/experiment/run.mjs')) {
  main().catch(error => {
    console.error(JSON.stringify({error: error.message, stage: error.failure}));
    process.exitCode = 1;
  });
}

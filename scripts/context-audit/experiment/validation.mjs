import {spawnSync} from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import {agentEnvironment} from '../../../desktop/platform/agent-environment.mjs';
import {blob, git, json, protocol} from './repository.mjs';

const probes = fileURLToPath(new URL('./probes.py', import.meta.url));
const clusterTest = 'backend/worker/tests/test_cluster.py';
const baseline = () => blob(protocol.sourceCommit, protocol.target);
const testPrefix = 'test_cluster.ClusterLifecycle.';
const testCommands = {
  legacyReplay: ['test_prepare_replay_uses_last_legacy_request_fields'],
  existingReplay: [
    'test_idempotent_and_conflict', 'test_prepare_replay_matches_original_selection_across_legacy_and_indexed_histories',
    'test_prepare_no_ssh_side_effect_private_fields_absent'
  ]
};

export function applyEdits(response) {
  if (response?.file !== protocol.target || !Array.isArray(response.edits) ||
      response.edits.length === 0 || response.edits.length > 8) throw Error('No applicable edits');
  let source = baseline();
  for (const edit of response.edits) {
    if (typeof edit?.old !== 'string' || !edit.old || typeof edit.new !== 'string' ||
        edit.old === edit.new || edit.new.includes('\0')) throw Error('Invalid edit');
    const start = source.indexOf(edit.old);
    if (start < 0 || start !== source.lastIndexOf(edit.old)) throw Error('Original text must match once');
    source = source.slice(0, start) + edit.new + source.slice(start + edit.old.length);
  }
  if (source === baseline() || Buffer.byteLength(source) > 262144) throw Error('Unexpected patch size');
  return source;
}

export function anonymousDiff(directory, candidate) {
  const old = path.join(directory, 'original.py');
  const next = path.join(directory, 'candidate.py');
  fs.writeFileSync(old, baseline());
  fs.writeFileSync(next, candidate);
  const response = spawnSync('git', ['diff', '--no-index', '--no-color', '--no-ext-diff', '--', old, next], {
    encoding: 'utf8', windowsHide: true
  });
  if (response.status !== 1 || !response.stdout.includes('\n@@ ')) throw Error('Cannot generate anonymous patch');
  const headers = [
    'diff --git a/' + protocol.target + ' b/' + protocol.target,
    '--- a/' + protocol.target, '+++ b/' + protocol.target
  ].join('\n');
  return headers + response.stdout.slice(response.stdout.indexOf('\n@@ '));
}

function python(args, cwd, temporary) {
  const result = spawnSync('python', ['-I', '-B', ...args], {
    cwd, env: {...agentEnvironment(), TMP: temporary, TEMP: temporary, TMPDIR: temporary},
    encoding: 'utf8', windowsHide: true, timeout: 120000, maxBuffer: 2 * 1024 * 1024
  });
  return {
    status: result.error ? 'blocked' : result.status === 0 ? 'passed' : 'failed',
    exitCode: result.status, signal: result.signal, error: result.error?.code,
    stdout: result.stdout || '', stderr: result.stderr || ''
  };
}

export function stageFixture(directory) {
  const file = path.join(directory, 'worker.zip');
  git(['archive', '--format=zip', '--output=' + file, protocol.sourceCommit, 'backend/worker']);
  return file;
}

export function evaluate(directory, fixture, source, {historical = false} = {}) {
  fs.mkdirSync(directory);
  const temporary = path.join(directory, 'temporary');
  fs.mkdirSync(temporary);
  const stage = python(['-c', 'import sys, zipfile; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])',
    fixture, directory], directory, temporary);
  if (stage.status !== 'passed') throw Error('Unable to unpack isolated Worker validation');
  fs.writeFileSync(path.join(directory, protocol.target), source);
  fs.writeFileSync(path.join(directory, clusterTest), blob(protocol.fixtureCommit, clusterTest));
  const worker = path.join(directory, 'backend/worker');
  const testDir = path.join(worker, 'tests');
  const results = {};
  for (const [name, tests] of Object.entries(testCommands)) {
    const launcher = 'import sys, unittest; sys.path.insert(0, sys.argv.pop(1)); unittest.main(module=None)';
    results[name] = python(['-c', launcher, testDir, ...tests.map(test => testPrefix + test)], testDir, temporary);
  }
  results.fastPath = python([probes, 'fast-path', worker, String(protocol.fastPathInstructionBudget)], worker, temporary);
  const compilation = python([probes, 'compile-summary', path.join(directory, protocol.target)], worker, temporary);
  const artifact = compilation.status === 'passed' ? JSON.parse(compilation.stdout) :
    {format: 'CPython bytecode summary', module: 'store.py', symbols: null};
  fs.writeFileSync(path.join(directory, 'probe-receipt.json'), json({historical, ...results}));
  const probesOnly = Object.fromEntries(Object.entries(results).map(([name, value]) => [name, value.status]));
  return {checks: probesOnly, artifact, allPassed: Object.values(probesOnly).every(status => status === 'passed')};
}

export function checkControls(directory) {
  const fixture = stageFixture(directory);
  const before = evaluate(path.join(directory, 'before'), fixture, baseline(), {historical: true});
  const after = evaluate(path.join(directory, 'reference'), fixture, blob(protocol.fixtureCommit, protocol.target), {historical: true});
  if (before.checks.legacyReplay !== 'failed' || before.checks.existingReplay !== 'passed' ||
      before.checks.fastPath !== 'passed' || !after.allPassed) throw Error('Historical and fixed controls did not separate');
  const receipt = {before: before.checks, reference: after.checks};
  fs.writeFileSync(path.join(directory, 'controls.json'), json(receipt), {flag: 'wx'});
  return receipt;
}

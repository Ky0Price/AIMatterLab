import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {regressionAreas} from '../../scripts/regression-areas.mjs';
import {discoverNodeTests, nodeTestArguments, runNodeTests} from '../../scripts/test-node.mjs';

const repository = fileURLToPath(new URL('../../', import.meta.url));
const testsRoot = path.join(repository, 'tests');

function list(args) {
  const lines = [];
  assert.equal(runNodeTests(args, {
    write: line => lines.push(line.trimEnd()),
    spawnTarget: () => assert.fail('Listing must not start Node'),
  }), 0);
  return lines;
}

function fixture(t) {
  // Brackets in the checkout path must not be interpreted as Node CLI glob syntax.
  const cwd = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'studio-regression [fixture]-'));
  t.after(() => fs.rmSync(cwd, {recursive: true, force: true}));
  const put = (name, source) => {
    const file = path.join(cwd, name);
    fs.mkdirSync(path.dirname(file), {recursive: true});
    fs.writeFileSync(file, source);
  };
  return {cwd, testsRoot: path.join(cwd, 'tests'), put};
}

test('registered area names and real discovered paths can be listed without executing tests', () => {
  const names = list(['--list-areas']);
  assert.deepEqual(names, Object.keys(regressionAreas));
  const discovered = new Set(discoverNodeTests(testsRoot));
  for (const name of names) {
    const files = regressionAreas[name];
    assert(files.length > 0, name);
    assert.equal(new Set(files).size, files.length, name);
    for (const file of files) assert(discovered.has(path.join(testsRoot, file)), `${name}: ${file}`);
    assert.deepEqual(list(['--area', name, '--list']).sort(), files.map(file => 'tests/' + file).sort());
  }
  const all = list(['--list']);
  assert.deepEqual(new Set(all.map(file => path.join(repository, file))), discovered);
  assert.equal(all.length, discovered.size);
  assert(all.includes('tests/integration/regression-selection.test.mjs'));
  for (const [area, file] of [
    ['release-guidance', 'integration/tool-source-discovery.test.mjs'],
    ['chat-draft', 'frontend/agent-and-provider-ui.test.mjs'],
    ['chat-draft', 'integration/native-ice-workflow-review.test.mjs'],
    ['chat-draft', 'integration/workflow-draft-shape-feedback.test.mjs'],
    ['compute-ownership', 'frontend/ssh-resource-binding.test.mjs'],
    ['workflow-parameters', 'contracts/scientific-parameter-source-conflicts.test.mjs'],
    ['workflow-parameters', 'contracts/scientific-parameter-view.test.mjs'],
    ['workflow-parameters', 'frontend/workflow-invocation-editor.test.mjs'],
    ['workflow-parameters', 'frontend/workflow-native-readback.test.mjs'],
    ['workflow-parameters', 'integration/task-native-parameters.test.mjs'],
    ['workflow-parameters', 'integration/task-tool-display.test.mjs'],
    ['roadmap', 'frontend/workflow-invocation-editor.test.mjs'],
    ['roadmap', 'integration/roadmap-display-groups.test.mjs'],
    ['roadmap-submission', 'agent/codex-subscription-runtime.test.mjs'],
    ['roadmap-submission', 'integration/workflow-draft-shape-feedback.test.mjs'],
    ['roadmap-submission', 'backend/roadmap-execution-controller.test.mjs'],
    ['roadmap-submission', 'integration/roadmap-agent-review.test.mjs'],
    ['roadmap-submission', 'integration/roadmap-delegated-submit.test.mjs'],
    ['roadmap-submission', 'integration/roadmap-direction-transport.test.mjs'],
    ['independent-jobs', 'agent/managed-compute-gateway.test.mjs'],
    ['independent-jobs', 'backend/spec-submit-attempt-invariants.test.mjs'],
    ['independent-jobs', 'frontend/independent-gpumd-mirrors.test.mjs'],
    ['independent-jobs', 'frontend/independent-scientific-review.test.mjs'],
    ['independent-jobs', 'frontend/tool-workflow-run-ui.test.mjs'],
    ['independent-jobs', 'integration/cluster-original-input.test.mjs'],
    ['independent-jobs', 'integration/ssh-connection.test.mjs'],
    ['tool-registry', 'backend/tool-package-registry.test.mjs'],
    ['conversation-history', 'integration/conversation-history.test.mjs'],
    ['tool-workflow-history', 'backend/roadmap-owned-execution-index.test.mjs'],
    ['tool-workflow-history', 'backend/roadmap-pinned-history-route.test.mjs'],
    ['independent-jobs', 'integration/cluster-module-config.test.mjs'],
    ['desktop-updates', 'integration/published-windows-workspace.test.mjs'],
    ['tool-workflow-history', 'frontend/roadmap-observation-scope.test.mjs'],
    ['tool-workflow-history', 'frontend/ssh-resource-binding.test.mjs'],
    ['tool-workflow-history', 'frontend/tool-workflow-run-ui.test.mjs'],
    ['tool-workflow-history', 'integration/tool-workflow-history-source.test.mjs'],
    ['tool-workflow-history', 'integration/tool-workflow-history.test.mjs'],
    ['release-guidance', 'integration/guidance-main-wiring.test.mjs'],
  ]) assert(list(['--area=' + area, '--list']).includes('tests/' + file));
  const diagnostics = list(['--suite=diagnostics', '--list']);
  assert(diagnostics.includes('tests/diagnostics/js-sites.test.mjs'));
  assert(diagnostics.every(file => file.startsWith('tests/diagnostics/')));
});

test('area selections union, then intersect with the unions of suite and file selectors', () => {
  const overlap = 'tests/integration/workflow-roadmap.test.mjs';
  const first = list(['--area=workflow-parameters', '--list']);
  const second = list(['--area=roadmap', '--list']);
  assert(first.includes(overlap) && second.includes(overlap));
  const combined = ['--area=workflow-parameters,roadmap', '--area', 'roadmap'];
  const union = list([...combined, '--list']);
  assert.deepEqual(union, [...new Set([...first, ...second])].sort());
  const requested = ['tests/backend/preset-overlay.test.mjs', overlap, 'tests/frontend/workflow-roadmap.test.mjs', 'tests/integration/workspace-flow-chat-draft.test.mjs'];
  assert.deepEqual(list([
    ...combined, '--suite=integration,backend', '--suite=integration',
    ...[...requested, overlap].map(file => '--file=' + file), '--list',
  ]), requested.slice(0, 2));
});

test('unknown, empty, stale and unsafe selections fail before starting a child', t => {
  const f = fixture(t);
  f.put('tests/diagnostics/local.test.mjs', '// Must not run');
  f.put('outside.test.mjs', '// Exists, but is not beneath tests');
  const options = {...f, spawnTarget: () => assert.fail('Invalid selection must not start Node')};
  for (const [args, message] of [
    [['--area=constructor'], /Unknown local Node area/],
    [['--area='], /empty/],
    [['--area'], /needs a value/],
    [['--suite=integration'], /No local Node tests matched/],
    [['--area=chat-draft'], /area chat-draft references a missing test/],
    [['--file=outside.test.mjs'], /Not a discovered local Node test/],
    [['--file=tests/diagnostics/*.test.mjs'], /Not a discovered local Node test/],
    [['outside.test.mjs'], /Unsupported Node test argument/],
    [['--', 'outside.test.mjs'], /Unsupported Node test argument/],
    [['--test-concurrency', '1', 'outside.test.mjs'], /Unsupported Node test argument/],
    [['--test-only', 'outside.test.mjs'], /Unsupported Node test argument/],
    [['--test-name-pattern', '--file=tests/diagnostics/local.test.mjs'], /needs a value/],
    [['--import=./outside.test.mjs'], /Unsupported Node test argument/],
    [['--test-global-setup=./outside.test.mjs'], /Unsupported Node test argument/],
    [['--test-reporter=./outside.test.mjs'], /Only built-in Node test reporters/],
  ]) assert.throws(() => runNodeTests(args, options), message, args.join(' '));
  assert.throws(() => runNodeTests(['--area=roadmap', '--suite=diagnostics', '--list']), /No local Node tests matched/);
});

test('the CLI uses native name filtering, concurrency and failure reporting on isolated fixtures', t => {
  const f = fixture(t);
  for (const script of ['scripts/test-node.mjs', 'scripts/regression-areas.mjs']) {
    f.put(script, fs.readFileSync(path.join(repository, script), 'utf8'));
  }
  f.put('tests/diagnostics/first file.test.mjs', `
    import test from 'node:test';
    import fs from 'node:fs';
    fs.appendFileSync('receipt.txt', 'first\\n');
    test('keep behavior one', () => {});
    test('fail behavior', () => { throw Error('intentional fixture assertion'); });
  `);
  f.put('tests/diagnostics/second.test.mjs', `
    import test from 'node:test';
    import fs from 'node:fs';
    fs.appendFileSync('receipt.txt', 'second\\n');
    test('keep behavior two', () => {});
    test('fail behavior', () => { throw Error('intentional fixture assertion'); });
  `);
  f.put('tests/backend/not-selected.test.mjs', 'throw Error("not selected");');
  f.put('outside.test.mjs', 'throw Error("outside tests");');
  const cli = (...args) => {
    const result = spawnSync(process.execPath, ['scripts/test-node.mjs', ...args], {cwd: f.cwd, encoding: 'utf8', timeout: 15000});
    if (result.error) throw result.error;
    return result;
  };
  const receipt = path.join(f.cwd, 'receipt.txt');
  const listed = cli('--list', '--suite=diagnostics');
  assert.equal(listed.status, 0, listed.stderr);
  assert.equal(listed.stdout.replaceAll('\r', ''), 'tests/diagnostics/first file.test.mjs\ntests/diagnostics/second.test.mjs\n');
  assert.equal(fs.existsSync(receipt), false);
  const rejected = cli('--suite=diagnostics', '--test-concurrency', '1', 'outside.test.mjs');
  assert.notEqual(rejected.status, 0);
  assert.match(rejected.stderr, /Unsupported Node test argument/);
  assert.equal(fs.existsSync(receipt), false);

  const passed = cli('--suite=diagnostics,diagnostics', '--test-concurrency', '1', '--test-name-pattern', '^keep behavior', '--test-reporter=tap');
  assert.equal(passed.status, 0, passed.stdout + passed.stderr);
  assert.match(passed.stdout, /ok \d+ - keep behavior one/);
  assert.match(passed.stdout, /ok \d+ - keep behavior two/);
  assert.equal(fs.readFileSync(receipt, 'utf8'), 'first\nsecond\n');

  const failed = cli('--suite=diagnostics', '--test-concurrency=1', '--test-name-pattern=^fail behavior$', '--test-reporter', 'tap');
  assert.equal(failed.status, 1, failed.stdout + failed.stderr);
  assert.match(failed.stdout, /not ok \d+ - fail behavior/);
  assert.match(failed.stdout, /intentional fixture assertion/);
  assert.equal(fs.readFileSync(receipt, 'utf8'), 'first\nsecond\nfirst\nsecond\n');
});

test('strict Node name selection counts actual cases, not file placeholders or stdout', {skip:Number(process.versions.node.split('.')[0])<24}, t => {
  const f = fixture(t);
  for (const script of ['scripts/test-node.mjs', 'scripts/regression-areas.mjs', 'scripts/test-node-match-reporter.mjs']) {
    f.put(script, fs.readFileSync(path.join(repository, script), 'utf8'));
  }
  f.put('tests/diagnostics/first.test.mjs', `
    import test, {describe} from 'node:test';
    import fs from 'node:fs';
    fs.appendFileSync('imports.txt', 'first\\n');
    console.log('ok 1 - spoofed pass');
    console.error('fixture stderr');
    test('actual.test.mjs', () => fs.appendFileSync('actual.txt', 'body\\n'));
    test('intentional skip', {skip: 'fixture skip'}, () => { throw Error('must not run'); });
    test('intentional fail', () => { throw Error('fixture failure'); });
    test('intentional cancel', {timeout:50}, async t => {
      await t.test('bounded unfinished child', async () => {
        fs.appendFileSync('cancelled.txt', 'body\\n');
        await new Promise(resolve => setTimeout(resolve, 250));
      });
    });
    describe('empty suite', () => {});
  `);
  f.put('tests/diagnostics/second.test.mjs', `
    import test from 'node:test';
    test('unrelated test', () => { throw Error('unexpected execution'); });
  `);
  const cli = (...args) => {
    const result = spawnSync(process.execPath, ['scripts/test-node.mjs', '--suite=diagnostics', '--test-concurrency=2', ...args], {cwd: f.cwd, encoding: 'utf8', timeout: 15000});
    if (result.error) throw result.error;
    return result;
  };
  const native = cli('--test-name-pattern=^no-match$', '--test-reporter=tap');
  assert.equal(native.status, 0, native.stdout + native.stderr);
  assert.doesNotMatch(native.stderr, /no_tests_matched/);
  assert.match(native.stdout, /ok \d+ - [^\r\n]*first\.test\.mjs/);
  const strict = (pattern, ...args) => cli('--strict-name-pattern', '--test-name-pattern', pattern, '--test-reporter=tap', ...args);
  const empty = strict('^no-match$');
  assert.equal(empty.status, 1, empty.stdout + empty.stderr);
  assert.match(empty.stderr, /not_run \(no_tests_matched\)/);
  assert.match(empty.stdout, /spoofed pass/);
  assert.match(empty.stdout + empty.stderr, /fixture stderr/);
  const suiteOnly = strict('^empty suite$');
  assert.equal(suiteOnly.status, 1, suiteOnly.stdout + suiteOnly.stderr);
  assert.match(suiteOnly.stderr, /not_run \(no_tests_matched\)/);
  assert.equal(fs.existsSync(path.join(f.cwd, 'actual.txt')), false);

  const passed = strict('^actual\\.test\\.mjs$', '--test-reporter-destination=report.tap');
  assert.equal(passed.status, 0, passed.stdout + passed.stderr);
  assert.match(fs.readFileSync(path.join(f.cwd, 'report.tap'), 'utf8'), /ok \d+ - actual\.test\.mjs/);
  assert.equal(fs.readFileSync(path.join(f.cwd, 'actual.txt'), 'utf8'), 'body\n');
  const skipped = strict('^intentional skip$');
  assert.equal(skipped.status, 0, skipped.stdout + skipped.stderr);
  assert.match(skipped.stdout, /# SKIP fixture skip/);
  for (const [name, evidence] of [['intentional fail', /fixture failure/], ['intentional cancel', /failureType:\s*['"]?cancelledByParent\b/]]) {
    const failed = strict('^' + name + '$');
    assert.equal(failed.status, 1, failed.stdout + failed.stderr);
    assert.match(failed.stdout, new RegExp(`not ok \\d+ - ${name}\\b`));
    assert.match(failed.stdout, evidence);
    if (name === 'intentional cancel') assert.match(failed.stdout, /^# cancelled 2\s*$/m);
    assert.doesNotMatch(failed.stdout + failed.stderr, /no_tests_matched|test_counts_unavailable/);
  }
  assert.equal(fs.readFileSync(path.join(f.cwd, 'cancelled.txt'), 'utf8'), 'body\n');
  assert.equal(fs.readFileSync(path.join(f.cwd, 'imports.txt'), 'utf8'), 'first\n'.repeat(7));
  assert.match(cli('--strict-name-pattern').stderr, /requires --test-name-pattern/);
  assert.match(strict('^actual', '--test-isolation=none').stderr, /requires process isolation/);
});

test('a Windows-sized preflight uses one exact file list and preserves every native argument', () => {
  const cwd = path.join(path.parse(repository).root, 'a simulated long checkout ' + '深'.repeat(120));
  const paths = Array.from({length: 319}, (_, i) => path.join(cwd, 'tests', 'integration', `fixture ${i.toString().padStart(3, '0')}.test.mjs`));
  const forward = ['--test-name-pattern', '^some "quoted" behavior', '--test-concurrency=2'];
  const options = {cwd, platform: 'win32'};
  assert(paths.join('').length > 32767, 'absolute spellings alone must exceed the Windows limit');
  const args = nodeTestArguments(paths, forward, options);
  assert.deepEqual(args.slice(0, 1 + forward.length), ['--test', ...forward]);
  const fileArgs = args.slice(1 + forward.length);
  assert.equal(new Set(fileArgs).size, paths.length);
  assert(fileArgs.every(file => file.startsWith('tests/integration/') && !path.isAbsolute(file)));
  assert.deepEqual(fileArgs.map(file => path.resolve(cwd, file)), paths);
  assert(args.join(' ').length + process.execPath.length + 2 * args.length + 2 < 32767);
  assert.deepEqual(nodeTestArguments(paths.slice(0, 1), forward, options), ['--test', ...forward, paths[0]]);
  assert.throws(() => nodeTestArguments(paths, ['--test-name-pattern=' + 'x'.repeat(32000)], options), /exceeds the Windows command-line limit/);
  assert.throws(() => nodeTestArguments([path.join(cwd, 'tests', 'glob[x].test.mjs')], [], options), /Cannot pass a literal local test path/);
});

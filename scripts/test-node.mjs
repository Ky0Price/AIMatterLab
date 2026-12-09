// Node engineering tests only. Native/scientific acceptance remains explicitly invoked.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';
import {regressionAreas} from './regression-areas.mjs';

const repository=fileURLToPath(new URL('..',import.meta.url));
const portablePath = file => file.split(path.sep).join('/');

export function discoverNodeTests(directory=path.join(repository,'tests'),{maxFiles=4096,maxDepth=12}={}){
 if(!Number.isInteger(maxFiles)||maxFiles<1||maxFiles>100000||!Number.isInteger(maxDepth)||maxDepth<0||maxDepth>64)throw Error('Invalid test discovery bounds');
 const root=path.resolve(directory),files=[];
 function visit(current,depth){
  if(depth>maxDepth)throw Error('Node test discovery exceeded its depth bound');
  if(fs.lstatSync(current).isSymbolicLink())throw Error('Linked Node test directory refused: '+current);
  for(const entry of fs.readdirSync(current,{withFileTypes:true}).sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0)){
   const file=path.join(current,entry.name);
   if(entry.isSymbolicLink())throw Error('Linked Node test input refused: '+file);
   if(entry.isDirectory())visit(file,depth+1);
   else if(entry.isFile()&&entry.name.endsWith('.test.mjs')){files.push(file);if(files.length>maxFiles)throw Error('Node test discovery exceeded its file bound');}
  }
 }
 visit(root,0);return files;
}

export const nodeSuites = ['agent','backend','contracts','desktop','diagnostics','frontend','integration'];
const areaNames = Object.keys(regressionAreas);

// Only forward test-runner options of known arity. Bare arguments become file
// globs in Node; preload/global setup modules and custom reporters can execute code.
const nativeSwitches = new Set([
  '--test-only', '--test-force-exit', '--test-forbid-only', '--test-randomize',
  '--test-update-snapshots', '--experimental-test-coverage', '--test-coverage-include-all',
  '--experimental-test-module-mocks',
]);
const nativeValues = new Set([
  '--test-name-pattern', '--test-skip-pattern', '--test-concurrency', '--test-timeout',
  '--test-reporter', '--test-reporter-destination', '--test-shard', '--test-isolation',
  '--experimental-test-isolation', '--test-coverage-branches', '--test-coverage-functions',
  '--test-coverage-lines', '--test-coverage-exclude', '--test-coverage-include',
  '--test-rerun-failures', '--test-random-seed', '--experimental-test-tag-filter',
]);
const builtinReporters = new Set(['dot','junit','lcov','spec','tap']);

export function selectNodeTests(args, files, {testsRoot, cwd}) {
  const suites = new Set(), areas = new Set(), requested = new Set(), forward = [];
  const discovered = new Set(files);
  let list = false, listAreas = false, help = false, strictNamePattern = false;
  let hasNamePattern = false, isolation, reporters = 0, destinations = 0;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--list') { list = true; continue; }
    if (arg === '--list-areas') { listAreas = true; continue; }
    if (arg === '--help') { help = true; continue; }
    if (arg === '--strict-name-pattern') { strictNamePattern = true; continue; }
    const equals = arg.indexOf('=');
    const option = equals === -1 ? arg : arg.slice(0, equals);
    const readValue = () => {
      if (equals !== -1) return arg.slice(equals + 1);
      const value = args[i + 1];
      if (value === undefined || value.startsWith('--')) throw Error(`${option} needs a value (use ${option}=VALUE if it starts with --)`);
      i++;
      return value;
    };
    if (option === '--suite' || option === '--area') {
      const [known, selected] = option === '--suite' ? [nodeSuites, suites] : [areaNames, areas];
      for (const name of readValue().split(',')) {
        if (!known.includes(name)) throw Error(`Unknown local Node ${option.slice(2)}: ${name || '(empty)'}`);
        selected.add(name);
      }
      continue;
    }
    if (option === '--file') {
      const value = readValue();
      if (!value) throw Error('--file needs a local test path');
      const file = path.resolve(cwd, value);
      if (!discovered.has(file)) throw Error('Not a discovered local Node test: ' + value);
      requested.add(file);
      continue;
    }
    const nativeOption = option.replaceAll('_', '-');
    if (nativeSwitches.has(nativeOption) || (nativeOption.startsWith('--no-') && nativeSwitches.has('--' + nativeOption.slice(5)))) {
      forward.push(arg);
      continue;
    }
    if (nativeValues.has(nativeOption)) {
      const value = readValue();
      if (nativeOption === '--test-name-pattern') hasNamePattern = true;
      if (nativeOption === '--test-isolation' || nativeOption === '--experimental-test-isolation') isolation = value;
      if (nativeOption === '--test-reporter') {
        if (!builtinReporters.has(value)) throw Error('Only built-in Node test reporters are supported: ' + value);
        reporters++;
      }
      if (nativeOption === '--test-reporter-destination') destinations++;
      forward.push(arg);
      if (equals === -1) forward.push(value);
      continue;
    }
    throw Error('Unsupported Node test argument: ' + arg + ' (select local paths with --file)');
  }
  if (strictNamePattern && !help && !list && !listAreas) {
    if (!hasNamePattern) throw Error('--strict-name-pattern requires --test-name-pattern');
    if (isolation !== undefined && isolation !== 'process') throw Error('--strict-name-pattern requires process isolation');
    if (destinations && destinations !== Math.max(1, reporters)) throw Error('--strict-name-pattern requires one destination per reporter, or no destinations');
  }
  const areaFiles = new Set();
  for (const area of areas) {
    for (const name of regressionAreas[area]) {
      const file = path.join(testsRoot, name);
      if (!discovered.has(file)) throw Error(`Node regression area ${area} references a missing test: ${name}`);
      areaFiles.add(file);
    }
  }
  const selected = files.filter(file =>
    (!areas.size || areaFiles.has(file)) &&
    (!suites.size || suites.has(path.relative(testsRoot, file).split(path.sep)[0])) &&
    (!requested.size || requested.has(file)));
  if (!help && !selected.length && (!listAreas || areas.size || suites.size || requested.size)) {
    throw Error('No local Node tests matched the selection');
  }
  return {files: selected, forward, list, listAreas, help, strictNamePattern, reporters, destinations};
}

function windowsCommandLength(args) {
  // Conservative UTF-16 count including the executable, separators, NUL and
  // libuv's quoting (backslashes and quotes may need to be doubled).
  return [process.execPath, ...args].reduce((length, arg) => length + 1 + arg.length +
    (arg === '' || /[ \t"]/.test(arg) ? 2 + (arg.match(/[\\"]/g)?.length ?? 0) : 0), 0);
}

export function nodeTestArguments(files, forward, {cwd, platform = process.platform}) {
  const prefix = ['--test', ...forward];
  const absoluteArgs = [...prefix, ...files];
  const globSyntax = /[\\*?\[\]{}()]/;
  const needsRelative = files.some(file => globSyntax.test(portablePath(file))) ||
    (platform === 'win32' && windowsCommandLength(absoluteArgs) >= 32000);
  if (!needsRelative) return absoluteArgs;

  // Keep one native invocation so concurrency, sharding, coverage and reporting
  // still apply to the entire selection. Never fall back to a directory/glob.
  const relativeFiles = files.map(file => {
    const relative = portablePath(path.relative(cwd, file));
    if (path.isAbsolute(relative) || relative === '..' || relative.startsWith('../') || relative.startsWith('-') || globSyntax.test(relative)) {
      throw Error('Cannot pass a literal local test path to Node: ' + file);
    }
    return relative;
  });
  const relativeArgs = [...prefix, ...relativeFiles];
  if (platform === 'win32' && windowsCommandLength(relativeArgs) >= 32767) {
    throw Error('Node test command exceeds the Windows command-line limit; narrow the selection with --area, --suite or --file');
  }
  return relativeArgs;
}

export function runNodeTests(args = process.argv.slice(2), {testsRoot = path.join(repository, 'tests'), cwd = repository, spawnTarget = spawnSync, write = value => process.stdout.write(value)} = {}) {
  testsRoot = path.resolve(testsRoot);
  const selection = selectNodeTests(args, discoverNodeTests(testsRoot), {testsRoot, cwd});
  if (selection.help) {
    write('Local AIMatterLab Node tests (no scientific runs):\n' +
      '  node scripts/test-node.mjs [--area=NAME[,NAME]] [--suite=' + nodeSuites.join(',') + '] [--file=tests/path.test.mjs] [--list]\n' +
      '  node scripts/test-node.mjs --list-areas\n' +
      'No selection runs every discovered test. Repeated selections within each kind are unioned; area, suite and file are intersected.\n' +
      'Native test options (e.g. --test-name-pattern and --test-concurrency) are passed to Node; only built-in reporters are supported.\n' +
      'Add --strict-name-pattern with --test-name-pattern to fail if Node reports no matching test case (Node 24+, process isolation; explicitly skipped matches still count).\n');
    return 0;
  }
  if (selection.listAreas) {
    for (const area of areaNames) write(area + '\n');
    return 0;
  }
  if (selection.list) {
    for (const file of selection.files) write(portablePath(path.relative(cwd, file)) + '\n');
    return 0;
  }
  const forward = selection.forward.slice();
  if (selection.strictNamePattern) {
    if (Number(process.versions.node.split('.')[0]) < 24) throw Error('--strict-name-pattern requires Node 24 or newer');
    // Per-file summaries are available only with process isolation. Keep any
    // requested built-in reporters and add a separate metadata-only consumer.
    forward.push('--test-isolation=process');
    if (!selection.reporters) forward.push('--test-reporter=' + (process.stdout.isTTY ? 'spec' : 'tap'));
    if (!selection.destinations) {
      for (let i = 0; i < Math.max(1, selection.reporters); i++) forward.push('--test-reporter-destination=stdout');
    }
    forward.push('--test-reporter=' + new URL('./test-node-match-reporter.mjs', import.meta.url).href,
      '--test-reporter-destination=stderr');
  }
  const childArgs = nodeTestArguments(selection.files, forward, {cwd});
  const env = {...process.env};
  // This is a fresh runner, even if the wrapper is invoked by another Node test.
  delete env.NODE_TEST_CONTEXT;
  const result = spawnTarget(process.execPath, childArgs, {cwd, stdio: 'inherit', env, windowsHide: true});
  if (result.error) throw result.error;
  if (result.signal) { process.kill(process.pid, result.signal); return 1; }
  return result.status ?? 1;
}

if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
 try{process.exitCode=runNodeTests();}catch(error){console.error(error.stack||String(error));process.exitCode=1;}
}

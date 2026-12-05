import fs from 'node:fs';
import path from 'node:path';
import {armInstructions, git, json, protocol, sha} from './repository.mjs';

export function materialize(directory, entries) {
  const tracked = [...entries].filter(([, entry]) => entry.local === undefined);
  const data = git(['cat-file', '--batch'], {
    input: tracked.map(([, entry]) => entry.object).join('\n') + '\n'
  });
  let offset = 0;
  for (const [name, entry] of tracked) {
    const end = data.indexOf(10, offset);
    const [object, type, sizeText] = data.subarray(offset, end).toString('ascii').split(' ');
    const size = Number(sizeText);
    if (end < 0 || object !== entry.object || type !== 'blob' || !Number.isSafeInteger(size) ||
        size < 0 || data[end + size + 1] !== 10) throw Error('Git blob batch verification failed');
    write(directory, name, data.subarray(end + 1, end + 1 + size));
    offset = end + size + 2;
  }
  for (const [name, entry] of entries) if (entry.local !== undefined) write(directory, name, entry.local);
}

function write(directory, file, data) {
  const target = path.resolve(directory, file);
  if (!target.startsWith(directory + path.sep)) throw Error('Snapshot path escapes its lab directory');
  fs.mkdirSync(path.dirname(target), {recursive: true});
  fs.writeFileSync(target, data, {flag: 'wx'});
}

function labGit(cwd, args, options = {}) {
  return git([
    '-c', 'user.name=AIMatterLab Context Audit', '-c', 'user.email=context-audit@example.invalid',
    '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false',
    '-c', 'core.hooksPath=' + path.join(cwd, 'no-hooks'),
    ...args
  ], {cwd, ...options}).toString('utf8').trim();
}

function commit(cwd, label) {
  labGit(cwd, ['add', '--force', '--all']);
  labGit(cwd, ['commit', '-q', '-m', label]);
  if (labGit(cwd, ['status', '--porcelain'])) throw Error('Snapshot worktree is dirty');
  return labGit(cwd, ['rev-parse', 'HEAD']);
}

export function sealSnapshots(directory, snapshot) {
  if (snapshot.sourceSha256 !== protocol.sourceSha256 || snapshot.guidanceSha256 !== protocol.guidanceSha256) {
    throw Error('The frozen source or guidance inventory has changed');
  }
  const base = path.join(directory, 'source');
  fs.mkdirSync(base);
  labGit(base, ['init', '-q']);
  materialize(base, snapshot.source);
  const sourceCommit = commit(base, 'Shared historical Worker source for the context audit');
  const sourceTree = labGit(base, ['rev-parse', sourceCommit + ':backend/worker']);
  const arms = {};
  for (const arm of ['A', 'B', 'C']) {
    const checkout = path.join(directory, 'arm-' + arm.toLowerCase());
    labGit(base, ['worktree', 'add', '-q', '--detach', checkout, sourceCommit]);
    if (arm === 'A') materialize(checkout, snapshot.guidance);
    else write(checkout, 'AGENTS.md', armInstructions(snapshot, arm));
    const id = commit(checkout, 'Context audit guidelines for configuration ' + arm);
    const changed = labGit(checkout, ['diff-tree', '--no-commit-id', '--name-only', '-r', sourceCommit, id]).split('\n');
    const allowed = arm === 'A' ? snapshot.guidance : new Map([['AGENTS.md', null]]);
    if (changed.length !== allowed.size || changed.some(file => !allowed.has(file))) {
      throw Error('A sealed configuration changed files outside its guidance inventory');
    }
    const sources = labGit(checkout, ['ls-tree', '-r', sourceCommit, '--', ...snapshot.source.keys()]);
    const armSources = labGit(checkout, ['ls-tree', '-r', id, '--', ...snapshot.source.keys()]);
    if (sources !== armSources) throw Error('A sealed configuration has different Worker source bytes');
    arms[arm] = {id, parent: sourceCommit, sourcesSha256: sha(sources), guidanceFiles: changed.length};
  }
  const receipt = {sourceCommit, sourceTree, arms, localGuidance: snapshot.localGuidance};
  fs.writeFileSync(path.join(directory, 'snapshots.json'), json(receipt), {flag: 'wx'});
  return receipt;
}

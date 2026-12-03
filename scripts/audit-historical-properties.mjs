import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {discoverNodeTests} from './test-node.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const baseline = 'eb365da8fb17158ef97e64cc9b848bb98f40f909';
const revision = process.argv[2] ?? baseline;
if (!/^[0-9a-f]{7,40}$/.test(revision)) throw Error('Use a local Git commit ID');
const git = (...args) => execFileSync('git', args, {cwd:root, encoding:'utf8', maxBuffer:32 * 1024 * 1024});
const format = '%x1e%H%x1f%s';
const filter = '\\b(fix|repair|regression|bug|restore|prevent|recover)\\b|修复|纠正';
const normalizedRevision = git('rev-parse', `${revision}^{commit}`).trim();
const matching = new Set(git('log', normalizedRevision, '-i', '--extended-regexp', '--grep=' + filter, '--format=%H').trim().split(/\r?\n/));
const tests = discoverNodeTests();
tests.push(path.join(root, 'backend/worker/tests/test_historical_properties.py'));

const propertyPaths = new Map();
for (const file of tests) {
  const source = readFileSync(file, 'utf8');
  const relative = path.relative(root, file).split(path.sep).join('/');
  const labels = /^\s*(?:test\('([0-9a-f]{8}):|def test_([0-9a-f]{8})_)/gm;
  for (const label of source.matchAll(labels)) {
    const id = label[1] ?? label[2];
    const paths = propertyPaths.get(id) ?? [];
    paths.push(relative);
    propertyPaths.set(id, paths);
  }
}

const isTestPath = file => /(?:^|\/)tests\//.test(file)
  || /(^|\/)(?:test|native-|.+-regression\.)[^/]*\.(?:mjs|py)$/.test(file);
const firstParentLineage = new Set(git('rev-list', '--first-parent', normalizedRevision).trim().split(/\r?\n/));
const immediateChanges = new Map(git('log', normalizedRevision, '--diff-merges=first-parent', '--root',
  '--no-renames', '--format=%x1e%H', '--name-only').split('\x1e').filter(record => record.trim()).map(record => {
    const [hash, ...files] = record.trim().split(/\r?\n/).filter(Boolean);
    return [hash, files];
  }));
const isProductPath = file => !isTestPath(file) && /^(?:agent|backend|contracts|desktop|frontend|installation|shared|src|worker)\//.test(file);
const rows = git('log', normalizedRevision, '--format=' + format, '--name-only').split('\x1e').filter(record => record.trim()).map(record => {
  const [commit, ...files] = record.trim().split(/\r?\n/).filter(Boolean);
  const [hash, subject] = commit.split('\x1f');
  const candidates = [...propertyPaths].filter(([id]) => hash.startsWith(id)).flatMap(([, files]) => files);
  const firstParentChangedPaths = immediateChanges.get(hash);
  if (!firstParentChangedPaths) throw Error(`Missing first-parent inventory record for ${hash}`);
  return {hash, subject, onFirstParentLineage:firstParentLineage.has(hash), matchedFixMessage:matching.has(hash),
    historicalTestPaths:files.filter(isTestPath), firstParentChangedPaths, firstParentProductPaths:firstParentChangedPaths.filter(isProductPath),
    generatedProperties:candidates};
});
const matched = rows.filter(row => row.matchedFixMessage);
const withGeneratedProperties = rows.filter(row => row.generatedProperties.length);
const productRows = rows.filter(row => row.firstParentProductPaths.length);
const unmatchedProductRows = productRows.filter(row => !row.matchedFixMessage);
const unresolvedLabels = [...propertyPaths.keys()].filter(id => !rows.some(row => row.hash.startsWith(id)));
if (unresolvedLabels.length) throw Error(`Unknown property commit labels ${unresolvedLabels.join(', ')}`);

console.log(JSON.stringify({
  revision:normalizedRevision,
  commits:rows.length,
  firstParentLineageCommits:firstParentLineage.size,
  commitsTouchingProductPaths:productRows.length,
  unmatchedProductPathCommits:unmatchedProductRows.length,
  uncoveredUnmatchedProductPathCommits:unmatchedProductRows.filter(row => !row.generatedProperties.length).length,
  messageCandidates:matched.length,
  candidatesTouchingTestPaths:matched.filter(row => row.historicalTestPaths.length).length,
  revisionsWithGeneratedProperties:withGeneratedProperties.length,
  candidateRevisionsWithGeneratedProperties:matched.filter(row => row.generatedProperties.length).length,
  propertyLabels:withGeneratedProperties.reduce((total, row) => total + row.generatedProperties.length, 0),
  inventory:rows,
}, null, 2));

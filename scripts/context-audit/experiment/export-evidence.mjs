import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {docs, json, makeSnapshots, protocol, runtime, sha} from './repository.mjs';
import {load} from './run.mjs';

function ranges(indexes) {
  const result = [];
  for (const index of [...indexes].sort((a, b) => a - b)) {
    const previous = result.at(-1);
    if (previous?.[1] === index - 1) previous[1] = index;
    else result.push([index, index]);
  }
  return result;
}

function expand(intervals, paths) {
  return intervals.flatMap(([start, end]) => paths.slice(start - 1, end));
}

function position(paths, file) {
  const result = paths.indexOf(file) + 1;
  assert(result > 0, 'Receipt names a path outside its source or guidance catalog');
  return result;
}

function exportReading({row, workerSources, guidance}) {
  const catalog = row.group === 'A' ? 'full' : row.rootAvailableThroughReader ? 'rootOnly' : 'unavailable';
  const guidancePaths = guidance[catalog];
  const unopenedGuidance = ranges(row.unopenedGuidance.map(file => position(guidancePaths, file)));
  const unopenedSources = ranges(row.unopenedSources.map(file => position(workerSources, file)));
  assert.deepEqual(expand(unopenedGuidance, guidancePaths), row.unopenedGuidance);
  assert.deepEqual(expand(unopenedSources, workerSources), row.unopenedSources);
  return {
    trial: row.trial, id: row.id, group: row.group, status: row.status, guidanceCatalog: catalog,
    injected: row.injected, registeredButUnavailable: row.registeredButUnavailable,
    opened: row.opened.map(({file, ...receipt}) => ({
      index: position(receipt.category === 'source' ? workerSources : guidancePaths, file), ...receipt
    })),
    denied: row.denied, inventoryListed: row.inventoryListed,
    unopenedGuidance, unopenedSources, rootAvailableThroughReader: row.rootAvailableThroughReader,
    nativeSkillsEnabled: row.nativeSkillsEnabled, externalTools: row.externalTools,
    nativeInstructionSources: row.nativeInstructionSources
  };
}

function exportScorecard(directory, round, workspaceRun) {
  const card = load(path.join(directory, 'scorecard.json'));
  const packet = load(path.join(directory, 'blind-packet.json'));
  const judges = new Map();
  const artifacts = new Map(packet.anonymous.map(artifact => [artifact.id, artifact]));
  for (const batch of card.judgeStatus.batches || []) {
    for (const id of batch.ids) judges.set(id, batch.batch);
  }
  assert.equal(card.protocol, round);
  const scores = card.trials.map(trial => {
    const artifact = artifacts.get(trial.id);
    return {
      ...trial,
      anonymousArtifactSha256: artifact ? sha(json(artifact)) : null,
      blindReviewBatch: judges.get(trial.id) ?? null
    };
  });
  assert.equal(new Set(scores.map(trial => trial.id)).size, scores.length);
  if (card.judgeStatus.status === 'completed') {
    const receipt = load(path.join(directory, 'judge-receipt.json'));
    const blindScores = new Map(load(path.join(directory, 'blind-ratings.json')).assessments.map(row => [row.id, row]));
    assert.equal(receipt.packetSha256, sha(json(packet)));
    assert.equal(scores.filter(trial => Array.isArray(trial.judge)).length, artifacts.size);
    for (const trial of scores.filter(row => row.judge)) {
      const raw = blindScores.get(trial.id);
      assert.deepEqual(trial.judge, raw.scores);
      assert.equal(trial.reviewTextSha256, sha(json({reasons: raw.reasons, uncertainty: raw.uncertainty})));
      assert.equal(trial.judge.length, protocol.rubric.length);
      assert.equal(trial.judgeTotal, trial.objective.patch === 'failed' ? 0 : trial.judge.reduce((sum, value) => sum + value, 0));
      assert.equal(trial.combined, trial.judgeTotal + (trial.objective.allPassed ? protocol.pruning.probePointsForAllPass : 0));
    }
  }
  return {
    ...card, trials: scores, workspaceRun,
    protocolRubric: protocol.rubric, pruningRule: protocol.pruning,
    readerSourceSha256: protocol.sourceSha256, readerGuidanceSha256: protocol.guidanceSha256
  };
}

const [v1, v2] = process.argv.slice(2);
if (![v1, v2].every(run => /^[a-z0-9-]{4,50}$/.test(run || '')) || v1 === v2) throw Error('Supply the distinct completed v1 and v2 run identifiers');
const snapshot = makeSnapshots();
assert.equal(snapshot.sourceSha256, protocol.sourceSha256);
assert.equal(snapshot.guidanceSha256, protocol.guidanceSha256);
const workerSources = [...snapshot.source.keys()];
const guidance = {full: [...snapshot.guidance.keys()], rootOnly: ['AGENTS.md'], unavailable: []};
const rounds = {};
const copies = [];
for (const [round, workspaceRun] of [['v1', v1], ['v2', v2]]) {
  const directory = path.join(runtime, workspaceRun);
  const scorecard = exportScorecard(directory, round, workspaceRun);
  const manifest = load(path.join(directory, 'reading-manifest.json'));
  assert.deepEqual(manifest.map(row => row.id), scorecard.trials.map(row => row.id));
  rounds[round] = {
    registrationCommit: scorecard.registrationCommit, workspaceRun,
    trials: manifest.map(row => exportReading({row, workerSources, guidance}))
  };
  copies.push(['scorecard-' + round + '.json', scorecard]);
}
copies.push(['reading-inventory.json', {schemaVersion: 1, indexBase: 1, workerSources, guidance, rounds}]);
for (const [file, data] of copies) {
  const output = json(data);
  assert(!/[A-Za-z]:[\\/]/.test(output), 'Publishable evidence contains a local absolute path');
  fs.writeFileSync(path.join(docs, file), output);
}
console.log(json({exported: copies.map(([file]) => file), trials: Object.values(rounds).map(round => round.trials.length)}));

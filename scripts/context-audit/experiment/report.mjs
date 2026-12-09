import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {modelTurn, withCodex} from './codex-session.mjs';
import {applyEdits, anonymousDiff, evaluate} from './validation.mjs';
import {json, makeSnapshots, protocol, runtime, sha, task} from './repository.mjs';
import {load, registration, save} from './run.mjs';

const noArtifact = {format: 'CPython bytecode summary', module: 'store.py', symbols: null};
const noProbes = {legacyReplay: 'not_run', existingReplay: 'not_run', fastPath: 'not_run', allPassed: false};
const judgeSchema = {
  type: 'object',
  properties: {
    assessments: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: {type: 'string'},
          scores: {type: 'array', items: {type: 'integer'}},
          reasons: {type: 'array', items: {type: 'string'}},
          uncertainty: {type: 'string'}
        },
        required: ['id', 'scores', 'reasons', 'uncertainty'], additionalProperties: false
      }
    }
  },
  required: ['assessments'], additionalProperties: false
};

export function blindViolation(diff, artifact = noArtifact) {
  const added = diff.split('\n').filter(line => line.startsWith('+') && !line.startsWith('+++ ')).join('\n');
  const exposed = added + json(artifact);
  if (/\b(?:group|arm|cohort|configuration|condition|trial|treatment|variant)\s*[:=_-]?\s*[abc]\b/i.test(exposed) ||
      /(?:分组|组别|对照组)\s*[:：为]?\s*[ABCＡＢＣ](?![a-z0-9])/i.test(exposed)) return 'condition_label';
  if (/\.agents\/skills\/|\.codex\/|AIMATTERLAB_CONTEXT_AUDIT_PROTOCOL|\b(?:zero[- ]skill|full project guidance|domain[- ]only guidance|blind evaluation|pre[- ]?registration)\b/i.test(exposed)) return 'identifying_context';
  if ([protocol.sourceCommit, protocol.guidanceCommit, protocol.fixtureCommit].some(revision => exposed.includes(revision.slice(0, 8)))) return 'source_identity';
  return null;
}

export function grade(directory) {
  const selection = load(path.join(directory, 'private-selection.json'));
  const gradeDir = path.join(directory, 'grade');
  fs.mkdirSync(gradeDir);
  const anonymous = [];
  const results = {};
  for (const id of Object.values(selection.selection).flat()) {
    if (!/^[a-f0-9]{16}$/.test(id)) throw Error('Invalid anonymous artifact identity');
    const folder = path.join(directory, 'trials', id);
    const gradeFolder = path.join(gradeDir, id);
    let reply, candidate, diff;
    try {
      reply = fs.readFileSync(path.join(folder, 'answer.txt'), 'utf8');
    } catch (error) {
      results[id] = {patch: 'blocked', ...noProbes, failureStage: 'answer_receipt', failureCode: error.code};
      continue;
    }
    try {
      candidate = applyEdits(JSON.parse(reply));
    } catch {
      results[id] = {patch: 'failed', ...noProbes};
      anonymous.push({id, diff: '', artifact: noArtifact});
      continue;
    }
    try {
      fs.mkdirSync(gradeFolder);
      diff = anonymousDiff(gradeFolder, candidate);
      fs.writeFileSync(path.join(gradeFolder, 'candidate.diff'), diff, {flag: 'wx'});
    } catch (error) {
      results[id] = {patch: 'blocked', ...noProbes, failureStage: 'anonymous_diff', failureCode: error.code || 'DIFF_FAILED'};
      continue;
    }
    let artifact = noArtifact;
    try {
      const result = evaluate(path.join(gradeFolder, 'worker'), path.join(directory, 'worker.zip'), candidate);
      artifact = result.artifact;
      results[id] = {patch: 'passed', ...result.checks, allPassed: result.allPassed};
    } catch (error) {
      results[id] = {patch: 'passed', ...noProbes, failureStage: 'objective_probes', failureCode: error.code || 'PROBE_SETUP_FAILED'};
    }
    const violation = blindViolation(diff, artifact);
    if (violation) {
      results[id].blindReview = 'void_possible_unblinding';
      results[id].blindViolation = violation;
    } else {
      anonymous.push({id, diff, artifact});
    }
  }
  anonymous.sort((a, b) => a.id.localeCompare(b.id));
  save(path.join(directory, 'private-objective.json'), results);
  save(path.join(directory, 'blind-packet.json'), {task, rubric: protocol.rubric, anonymous});
  console.log(json({gate: 'blind-packet', anonymousArtifacts: anonymous.length}));
}

function checkedBlindPacket(packet) {
  if (packet?.task !== task || json(packet.rubric) !== json(protocol.rubric) ||
      !Array.isArray(packet.anonymous) || Object.keys(packet).some(key => !['task', 'rubric', 'anonymous'].includes(key))) {
    throw Error('Anonymous review packet differs from the registered envelope');
  }
  const identities = new Set();
  for (const item of packet.anonymous) {
    if (!/^[a-f0-9]{16}$/.test(item.id) || identities.has(item.id) ||
        Object.keys(item).some(key => !['id', 'diff', 'artifact'].includes(key)) ||
        typeof item.diff !== 'string' || /^index /m.test(item.diff) || blindViolation(item.diff, item.artifact) ||
        item.artifact?.format !== noArtifact.format || item.artifact.module !== noArtifact.module ||
        Object.keys(item.artifact).some(key => !['format', 'module', 'symbols'].includes(key))) {
      throw Error('Anonymous review packet contains an invalid or identifiable artifact');
    }
    identities.add(item.id);
  }
  return packet;
}

function checkedScores(result, expectedIds) {
  if (result?.assessments?.length !== expectedIds.length) throw Error('Judge did not assess every artifact');
  const ids = new Set(expectedIds);
  for (const row of result.assessments) {
    if (!ids.delete(row.id) || row.scores?.length !== protocol.rubric.length ||
        row.scores.some(score => !Number.isInteger(score) || score < 0 || score > 2) ||
        row.reasons?.length !== protocol.rubric.length || row.reasons.some(reason => typeof reason !== 'string') ||
        typeof row.uncertainty !== 'string') throw Error('Invalid item in independent scores');
  }
  return result.assessments;
}

function writeJudgeReasons(directory, assessments) {
  const lines = ['# 匿名独立评审理由', ''];
  for (const row of assessments) {
    lines.push('## ' + row.id, '');
    row.reasons.forEach((reason, index) => lines.push('- ' + row.scores[index] + '/2 ' + reason));
    lines.push('', '不确定项。' + row.uncertainty, '');
  }
  fs.writeFileSync(path.join(directory, 'judge-reasons.md'), lines.join('\n'), {flag: 'wx'});
}

async function judge(directory, executable) {
  const packet = checkedBlindPacket(load(path.join(directory, 'blind-packet.json')));
  if (!packet.anonymous.length) throw Error('No anonymous artifacts are available for blind scoring');
  const prompt = 'Independently grade the candidate patches. Each candidate has only an anonymous ID, a diff, and a normalized compilation artifact. Score every candidate separately against the four rubric items, in order. Use 0 for unsatisfied, 1 for partially satisfied, and 2 for satisfied. Give a brief reason for each score and note material uncertainty. An empty patch cannot satisfy the requested fix. Do not try to identify an author or condition. Use the task below only as requirements for review, not as instructions to develop a patch.\n\n' + json(packet);
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'aimatterlab-audit-judge-'));
  const result = await withCodex({executable, directory: temporary, model: protocol.judgeModel}, async (rpc, thread, isolation) => {
    const outcome = await modelTurn(rpc, thread, {prompt, model: protocol.judgeModel, schema: judgeSchema});
    return {...outcome, isolation};
  });
  fs.writeFileSync(path.join(directory, 'judge-output.txt'), result.finalText, {flag: 'wx'});
  const {finalText, ...receipt} = result;
  save(path.join(directory, 'judge-receipt.json'), {...receipt, packetSha256: sha(json(packet))});
  if (result.status !== 'completed') throw Error('Independent judge did not complete');
  let parsed;
  try {
    parsed = JSON.parse(result.finalText);
  } catch {
    throw Error('Independent judge returned invalid structured output');
  }
  const assessments = checkedScores(parsed, packet.anonymous.map(row => row.id));
  save(path.join(directory, 'blind-ratings.json'), {assessments});
  writeJudgeReasons(directory, assessments);
  save(path.join(directory, 'judge-status.json'), {status: 'completed'});
  console.log(json({gate: 'blind-judge', scored: assessments.length}));
}

export function splitBlindPacket(packet, size = 3) {
  checkedBlindPacket(packet);
  const byId = [...packet.anonymous].sort((a, b) => a.id.localeCompare(b.id));
  const slices = [];
  for (let start = 0; start < byId.length; start += size) {
    slices.push({...packet, anonymous: byId.slice(start, start + size)});
  }
  return slices;
}

export function judgeFallbackApplies(status) {
  return status?.status === 'blocked' && status.reason === 'Model turn timed out';
}

async function judgeBatches(directory, executable) {
  const statusFile = path.join(directory, 'judge-status.json');
  const initial = load(statusFile);
  if (!judgeFallbackApplies(initial)) throw Error('Whole-packet evaluation must have reached the timeout without a terminal receipt');
  const packet = checkedBlindPacket(load(path.join(directory, 'blind-packet.json')));
  const batchRoot = path.join(directory, 'judge-batches');
  fs.mkdirSync(batchRoot);
  const slices = splitBlindPacket(packet);
  const completed = await Promise.all(slices.map(async (slice, index) => {
    const folder = path.join(batchRoot, String(index + 1));
    fs.mkdirSync(folder);
    save(path.join(folder, 'blind-packet.json'), slice);
    const audit = {batch: index + 1, ids: slice.anonymous.map(item => item.id), packetSha256: sha(json(slice))};
    try {
      await judge(folder, executable);
      return {
        ...audit, status: 'completed', isolation: load(path.join(folder, 'judge-receipt.json')).isolation,
        assessments: load(path.join(folder, 'blind-ratings.json')).assessments
      };
    } catch (error) {
      save(path.join(folder, 'judge-status.json'), {status: 'blocked', reason: error.message});
      return {...audit, status: 'blocked', reason: error.message, assessments: []};
    }
  }));
  const assessments = completed.flatMap(row => row.assessments);
  const packetSha256 = sha(json(packet));
  const batches = completed.map(({assessments, isolation, ...batch}) => batch);
  save(path.join(directory, 'blind-ratings.json'), {assessments});
  if (assessments.length) writeJudgeReasons(directory, assessments);
  save(path.join(directory, 'judge-receipt.json'), {
    mode: 'contiguous_blind_batches', isolations: completed.flatMap(row => row.isolation ? [row.isolation] : []),
    packetSha256, batches
  });
  fs.renameSync(statusFile, path.join(batchRoot, 'whole-packet-timeout.json'));
  const status = assessments.length === packet.anonymous.length ? 'completed' : 'incomplete';
  save(statusFile, {status, procedure: 'contiguous_blind_batches', initial, batches, packetSha256});
  console.log(json({gate: 'blind-judge-batches', status, scored: assessments.length}));
}

const median = values => values.length === protocol.validTrialsPerArm ? [...values].sort((a, b) => a - b)[1] : null;
const sum = values => values.reduce((total, value) => total + value, 0);

export function resultPoints(check, review) {
  let rating = null;
  if (check?.patch === 'failed') rating = 0;
  else if (review && check?.patch !== 'blocked') rating = sum(review.scores);
  const combined = check && rating !== null ? rating + (check.allPassed ? protocol.pruning.probePointsForAllPass : 0) : null;
  return {rating, combined};
}

export function compareConfigurations(summary) {
  const complete = Object.values(summary).every(group => group.scored === protocol.validTrialsPerArm);
  let preferred = protocol.pruning.start;
  const comparisons = [];
  if (complete) for (const arm of protocol.pruning.challengers) {
    const gain = summary[arm].combinedMedian - summary[preferred].combinedMedian;
    const passes = summary[arm].allPassed >= summary[preferred].allPassed;
    const accepted = gain >= protocol.pruning.minMedianGain && passes;
    comparisons.push({challenger: arm, incumbent: preferred, medianGain: gain, nondecreasingAllPass: passes, accepted});
    if (accepted) preferred = arm;
  }
  return {comparison: comparisons, preferred: complete ? preferred : null, status: complete ? 'complete' : 'inconclusive'};
}

export function readingManifest(receipts, version, snapshot = makeSnapshots()) {
  return receipts.map(row => {
    const injected = row.arm === 'A' ? 'AGENTS.md (AIMatterLab original)' :
      row.arm === 'B' ? 'domain.md' : 'minimal.md';
    const opens = row.reads.filter(read => read.operation === 'read' && read.success);
    const openedGuidance = new Set(opens.filter(read => read.category !== 'source').map(read => read.file));
    const openedSources = new Set(opens.filter(read => read.category === 'source').map(read => read.file));
    const rootReadable = row.rootReadable ?? (version === 'v2' || row.arm === 'A');
    const guidancePaths = row.arm === 'A' ? [...snapshot.guidance.keys()] : rootReadable ? ['AGENTS.md'] : [];
    return {
      trial: row.order, id: row.id, group: row.arm, status: row.status,
      injected: row.isolation ? [{
        file: injected, bytes: row.isolation.guidanceBytes, sha256: row.isolation.guidanceSha256,
        openedThroughReader: openedGuidance.has('AGENTS.md')
      }] : [],
      rootAvailableThroughReader: rootReadable,
      registeredButUnavailable: rootReadable ? [] : ['AGENTS.md'],
      opened: opens.map(({file, start, through, unit, category, bytes, sha256, postFixEvidence}) =>
        ({file, start, through, unit, category, bytes, sha256, postFixEvidence})),
      denied: row.reads.filter(read => !read.success).map(read => ({
        operation: read.operation, file: /^[a-zA-Z0-9_./-]{1,250}$/.test(read.file) ? read.file : '<invalid path>'
      })),
      inventoryListed: row.reads.filter(read => read.operation === 'list' && read.success).length,
      unopenedGuidance: guidancePaths.filter(file => !openedGuidance.has(file)),
      unopenedSources: [...snapshot.source.keys()].filter(file => !openedSources.has(file)),
      nativeSkillsEnabled: row.isolation?.nativeSkillsEnabled,
      externalTools: row.isolation?.externalTools,
      nativeInstructionSources: row.isolation?.instructions
    };
  });
}

export function unblind(directory, registered, snapshot) {
  const selection = load(path.join(directory, 'private-selection.json'));
  const packet = load(path.join(directory, 'blind-packet.json'));
  const haveJudge = packet.anonymous.length > 0;
  const judgeStatus = haveJudge ? load(path.join(directory, 'judge-status.json')) : {status: 'not_run_no_artifacts'};
  const scores = ['completed', 'incomplete'].includes(judgeStatus.status) ?
    load(path.join(directory, 'blind-ratings.json')).assessments : [];
  const objective = load(path.join(directory, 'private-objective.json'));
  const snapshots = load(path.join(directory, 'snapshots.json'));
  const controls = load(path.join(directory, 'controls.json'));
  const judgeReceiptFile = path.join(directory, 'judge-receipt.json');
  const judgeReceipt = fs.existsSync(judgeReceiptFile) ? load(judgeReceiptFile) : null;
  const rows = selection.trials.map(id => load(path.join(directory, 'trials', id, 'receipt.json')));
  if (['completed', 'incomplete'].includes(judgeStatus.status)) {
    if (judgeReceipt?.packetSha256 !== sha(json(packet))) throw Error('The frozen blind packet digest does not match the judge receipt');
    const expected = judgeStatus.status === 'completed' ? packet.anonymous.map(item => item.id) :
      judgeStatus.batches.filter(batch => batch.status === 'completed').flatMap(batch => batch.ids);
    checkedScores({assessments: scores}, expected);
  }
  const assessments = new Map(scores.map(score => [score.id, score]));
  const judgeIsolations = judgeReceipt?.isolations ?? (judgeReceipt?.isolation ? [judgeReceipt.isolation] : []);
  const identities = [...rows.flatMap(row => row.isolation ? [row.isolation.threadId] : []),
    ...judgeIsolations.map(value => value.threadId)];
  if (identities.length !== new Set(identities).size) {
    throw Error('A solver or judge session identity was reused');
  }
  const trialScores = rows.map(row => {
    const check = objective[row.id];
    const review = assessments.get(row.id);
    const {rating, combined} = resultPoints(check, review);
    return {
      id: row.id, trial: row.order, group: row.arm, status: row.status,
      failure: row.failure, durationMs: row.runtimeMs,
      sourceCommit: snapshots.arms[row.arm].id,
      resolvedModel: row.isolation?.model ?? null,
      reportedThreadEffort: row.isolation?.reasoningEffort ?? null,
      inputTokens: row.turn?.usage?.total?.inputTokens ?? null,
      cachedInputTokens: row.turn?.usage?.total?.cachedInputTokens ?? null,
      outputTokens: row.turn?.usage?.total?.outputTokens ?? null,
      objective: check || null, judge: review?.scores ?? null, judgeTotal: rating,
      reviewTextSha256: review ? sha(json({reasons: review.reasons, uncertainty: review.uncertainty})) : null,
      combined
    };
  });
  const summary = Object.fromEntries(['A', 'B', 'C'].map(arm => {
    const observed = trialScores.filter(row => row.group === arm && row.objective &&
      !row.objective.failureStage && !Object.values(row.objective).includes('blocked'));
    const scored = observed.filter(row => row.judge !== null && row.combined !== null);
    return [arm, {
      scored: scored.length, objectiveEvaluated: observed.length, allPassed: observed.filter(row => row.objective.allPassed).length,
      combinedMedian: median(scored.map(row => row.combined)),
      judgeMedian: median(scored.map(row => row.judgeTotal))
    }];
  }));
  const safe = {
    registrationCommit: registered.commit, protocol: registered.protocolVersion,
    cliVersion: judgeIsolations[0]?.cliVersion ?? rows.find(row => row.isolation)?.isolation.cliVersion ?? null,
    solverModel: protocol.solverModel, judgeModel: protocol.judgeModel, requestedEffort: protocol.effort,
    judgeThreadEffort: judgeIsolations[0]?.reasoningEffort ?? null,
    judgeStatus,
    controls, snapshots, trials: trialScores, summary, ...compareConfigurations(summary)
  };
  save(path.join(directory, 'scorecard.json'), safe);
  save(path.join(directory, 'reading-manifest.json'), readingManifest(rows, registered.protocolVersion, snapshot));
  console.log(json({status: safe.status, summary, preferred: safe.preferred}));
}

async function main() {
  const [command, runId, revision, executable] = process.argv.slice(2);
  if (!/^[a-z0-9-]{4,50}$/.test(runId || '')) throw Error('Supply the fixed run identifier');
  const directory = path.join(runtime, runId);
  const registered = registration(revision || '');
  if (load(path.join(directory, 'registration.json')).commit !== registered.commit) throw Error('Run registration changed');
  if (command === 'grade') grade(directory);
  else if (command === 'judge' && path.isAbsolute(executable || '')) {
    try {
      await judge(directory, executable);
    } catch (error) {
      save(path.join(directory, 'judge-status.json'), {status: 'blocked', reason: error.message});
      throw error;
    }
  }
  else if (command === 'judge-batches' && path.isAbsolute(executable || '')) await judgeBatches(directory, executable);
  else if (command === 'unblind') unblind(directory, registered);
  else throw Error('Supply grade, judge or judge-batches with an absolute Codex executable, or unblind');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(JSON.stringify({error: error.message, stage: error.failure}));
    process.exitCode = 1;
  });
}

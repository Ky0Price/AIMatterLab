import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {analyzeRoadmap, validateRoadmap} from '../contracts/workflows/roadmap.mjs';

// Independent specification model. Reachability comes from a Boolean
// transitive closure rather than either implementation's DFS.
const nodes = [0, 1, 2];
const edges = nodes.flatMap(from => nodes.filter(to => to !== from).map(to => [from, to]));
const step = index => 'step-' + index;
const artifact = index => 'artifact-' + index;

function topology(relationships) {
  const reaches = nodes.map(() => nodes.map(() => false));
  for (const [from, to] of relationships) reaches[from][to] = true;
  for (const via of nodes)
    for (const from of nodes)
      for (const to of nodes)
        reaches[from][to] ||= reaches[from][via] && reaches[via][to];
  const cyclic = nodes.some(node => reaches[node][node]);
  return {cyclic, reaches};
}

function graph(data, prerequisites, outputs) {
  return {
    schema_version: 1,
    resources: nodes.map(index => ({id: artifact(index), label: 'Artifact ' + index, basis: 'user'})),
    inputs: [],
    steps: [...nodes].reverse().map(index => ({
      id: step(index),
      label: 'Step ' + index,
      tool: 'test.tool',
      inputs: data.filter(([, to]) => to === index)
        .map(([from]) => ({port: 'from-' + from, resource: artifact(from)})),
      outputs: [{port: 'result', resource: artifact(index)}],
      depends_on: prerequisites.filter(([, to]) => to === index).map(([from]) => step(from)),
    })),
    outputs: outputs.map(artifact),
  };
}

function enumerateRelations() {
  const cases = [];
  for (let mask = 0; mask < 4 ** edges.length; mask++) {
    const data = edges.filter((_, index) => (mask >> (2 * index)) & 1);
    const prerequisites = edges.filter((_, index) => (mask >> (2 * index)) & 2);
    cases.push({name: 'edge mask ' + mask, data, prerequisites});
  }
  // Each step's self-dependency, with both independently representable routes.
  for (const node of nodes) {
    const edge = [node, node];
    cases.push(
      {name: 'data self-cycle ' + node, data: [edge], prerequisites: []},
      {name: 'prerequisite self-cycle ' + node, data: [], prerequisites: [edge]},
      {name: 'dual self-cycle ' + node, data: [edge], prerequisites: [edge]},
    );
  }
  return cases;
}

function accept(plan) {
  try {
    return {accepted: true, plan: validateRoadmap(plan)};
  } catch (error) {
    return {accepted: false, error: error.message};
  }
}

const plans = [];
const expectations = [];
let acyclic = 0;
let goalProjections = 0;
for (const {name, data, prerequisites} of enumerateRelations()) {
  const {cyclic, reaches} = topology([...data, ...prerequisites]);
  const candidate = graph(data, prerequisites, nodes);
  plans.push(candidate);
  expectations.push({name, accepted: !cyclic});
  const observed = accept(candidate);
  assert.equal(observed.accepted, !cyclic, name);
  if (cyclic) continue;
  acyclic++;
  for (let goalMask = 0; goalMask < 2 ** nodes.length; goalMask++) {
    const goals = nodes.filter(node => goalMask & (1 << node));
    const result = analyzeRoadmap({...observed.plan, outputs: goals.map(artifact)});
    const description = name + ', goal mask ' + goalMask;
    const required = nodes.filter(from => goals.some(to => from === to || reaches[from][to]));
    assert.deepEqual([...result.order].sort(), required.map(step), description);
    assert.deepEqual(result.goals.map(goal => goal.output), goals.map(artifact), description);
    for (const [index, goal] of result.goals.entries()) {
      const target = goals[index];
      assert.deepEqual([...goal.steps].sort(),
        nodes.filter(from => from === target || reaches[from][target]).map(step), description);
      assert.deepEqual(goal.inputs, [], description);
      assert.deepEqual(goal.unresolved, [], description);
    }
    for (const from of required)
      for (const to of required)
        if (reaches[from][to]) assert(result.order.indexOf(step(from)) < result.order.indexOf(step(to)), description);
    goalProjections++;
  }
}

const structureCases = [
  ['duplicate resource', plan => plan.resources.push(plan.resources[0]), false],
  ['duplicate step', plan => plan.steps.push(plan.steps[0]), false],
  ['duplicate boundary', plan => plan.outputs.push(plan.outputs[0]), false],
  ['unknown boundary', plan => plan.outputs.push('unknown'), false],
  ['unknown port reference', plan => plan.steps[0].inputs.push({port: 'extra', resource: 'unknown'}), false],
  ['unknown prerequisite', plan => plan.steps[0].depends_on.push('unknown'), false],
  ['duplicate producers', plan => {plan.steps[0].outputs[0].resource = plan.steps[1].outputs[0].resource;}, false],
  ['initial input with producer', plan => plan.inputs.push('artifact-0'), false],
  ['unproduced draft goal', plan => {plan.steps = [];}, true],
];
for (const [name, mutate, accepted] of structureCases) {
  const candidate = graph([], [], [0]);
  mutate(candidate);
  assert.equal(accept(candidate).accepted, accepted, name);
  plans.push(candidate);
  expectations.push({name, accepted});
  if (name === 'unproduced draft goal') {
    const draft = analyzeRoadmap(validateRoadmap(candidate));
    assert.deepEqual(draft.order, []);
    assert.deepEqual(draft.goals[0].unresolved, ['artifact-0']);
    assert(draft.findings.some(finding => finding.code === 'no_source' && finding.resource === 'artifact-0'));
  }
}

const textCases = [
  ['trailing LF in resource and binding ID', plan => {
    plan.resources[0].id += '\n';
    plan.outputs[0] += '\n';
    plan.steps.at(-1).outputs[0].resource += '\n';
  }, false],
  ['label containing only U+0085', plan => {plan.resources[0].label = '\u0085';}, true],
  ['label containing only U+FEFF', plan => {plan.resources[0].label = '\uFEFF';}, false],
  ['surrounded label', plan => {plan.resources[0].label = '\uFEFFAIMatterLab\u2028';}, true],
  ['localized label and compact name', plan => {
    plan.resources[0].label = '自由能 φ';
    plan.resources[0].short_label = '自由能🧪';
  }, true],
  ['compact label with trailing LF', plan => {plan.resources[0].short_label = 'label\n';}, false],
];
const textPlans = textCases.map(([name, change, accepted]) => {
  const candidate = graph([], [], [0]);
  change(candidate);
  assert.equal(accept(candidate).accepted, accepted, name);
  return candidate;
});

const python = String.raw`
import json
import sys
from studio_worker.transport.roadmap import validate_roadmap
from studio_worker.transport.task_schema import field_key

def check(plan):
    try:
        validate_roadmap(plan, field_key)
    except (ValueError, UnicodeError) as error:
        return {'accepted': False, 'error': str(error)}
    return {'accepted': True}

plans = json.loads(sys.stdin.buffer.read().decode('utf-8'))
print(json.dumps([check(plan) for plan in plans]))
`;
const workerRoot = process.argv[2] || fileURLToPath(new URL('../backend/worker', import.meta.url));
const interpreter = process.env.STUDIO_SPEC_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
const result = spawnSync(interpreter, ['-I', '-B', '-c',
  'import sys; sys.path.insert(0, sys.argv[1]);\n' + python,
  workerRoot],
{input: JSON.stringify([...plans, ...textPlans]), encoding: 'utf8', maxBuffer: 4 * 1024 * 1024});
if (result.error) throw result.error;
assert.equal(result.status, 0, result.stderr);
const worker = JSON.parse(result.stdout);
assert.equal(worker.length, plans.length + textCases.length);
for (const [index, {name, accepted}] of expectations.entries())
  assert.equal(worker[index].accepted, accepted, name + ' (worker)');

const counterexamples = textCases.flatMap(([name], index) => {
  const {plan: _normalized, ...renderer} = accept(textPlans[index]);
  const observedWorker = worker[plans.length + index];
  return renderer.accepted !== observedWorker.accepted ? [{name, renderer, worker: observedWorker}] : [];
});
process.stdout.write(JSON.stringify({
  cases: {graphs: plans.length - structureCases.length, acyclic, goalProjections, structural: structureCases.length, text: textCases.length},
  counterexamples,
}, null, 2) + '\n');
if (counterexamples.length) process.exitCode = 1;

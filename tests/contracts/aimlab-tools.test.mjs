import test from 'node:test';
import assert from 'node:assert/strict';
import {aimlabToolPackageShape, validateAimlabTools} from '../../contracts/tools/aimlab-tools.mjs';
import {aimlabManifest as manifest} from '../helpers/aimlab-tools-fixture.mjs';
import {checkGenerated} from '../helpers/historical-properties.mjs';

test('004fb7a5: every production placeholder resolves against that function declaration before registration',()=>checkGenerated(({pick,string,index})=>{
 const name='structure-'+string('abcdefghijklmnopqrstuvwxyz',4,10);
 const declared={id:name,type:'file',format:'text',description:'Approved structure input',required:true,
  display:{priority:90,advanced:false,reason:'Selected execution input'}};
 const value=manifest(),operation=value.functions[0].operation;
 value.functions[0].inputs=[declared];
 const command=[pick(['{python}','{executable:gpumd}','{executable:pydyn}']),'{entrypoint}','--input={'+name+'}'];
 operation.command=command;
 const unchanged=structuredClone(value);
 assert.doesNotThrow(()=>validateAimlabTools(value));
 assert.deepEqual(value,unchanged);
 operation.command=[...command,`--check={undefined-input-${index}}`];
 assert.throws(()=>validateAimlabTools(value),/unknown operation token/);
 operation.command=[...command,'--check={'+name];
 assert.throws(()=>validateAimlabTools(value),/invalid operation token syntax/);
 operation.command=command;
 value.functions[0].inputs=[{...declared,id:'different-'+name}];
 assert.throws(()=>validateAimlabTools(value),/unknown operation token/);
}));

test('a valid internal declaration maps to the shared package contract', () => {
  const shape = aimlabToolPackageShape(manifest(), {commit: 'a'.repeat(40)});
  assert.equal(shape.repository.path, 'demo-tool');
  assert.equal(shape.repository.commit, 'a'.repeat(40));
  assert.equal(shape.manual, 'manual.md');
  assert.equal(shape.guidance.delivery, 'SKILL.md');
  assert.equal(shape.tests.directory, 'demo-tool-tests');
  assert.equal(shape.tests.introduction, 'demo-tool-tests/README.md');
  assert.equal(shape.tests.cases[0].directory, 'demo-tool-tests/basic');
  assert.equal(shape.tests.cases[0].instructions, 'demo-tool-tests/basic/README.md');
  assert.equal(shape.functions[0].entrypoint, 'demo-tool/tool.py');
  assert.equal(shape.tests.cases[0].entrypoint, 'demo-tool-tests/basic/run-test.py');
});

test('test case directories must stay under aimlab-tools/tests', () => {
  const value = manifest();
  value.tests.cases[0].directory = 'tests/basic';
  value.tests.cases[0].instructions = 'tests/basic/README.md';
  assert.throws(() => validateAimlabTools(value), /must be under aimlab-tools\/tests\//);
});

test('optional parameters require an executable default, behavior and source', () => {
  const value = manifest();
  value.functions[0].parameters = [{
    id: 'label',
    type: 'string',
    description: 'Optional label',
    required: false,
    display: {priority: 10, advanced: true, reason: 'Rarely changed'}
  }];
  assert.throws(() => validateAimlabTools(value), /requires a default, default_behavior and default_source/);
});

test('declared instructions must be Markdown inside the case directory', () => {
  const value = manifest();
  value.tests.cases[0].instructions = 'aimlab-tools/tests/README.md';
  assert.throws(() => validateAimlabTools(value), /must be Markdown inside the case directory/);
});

test('unknown declaration fields are rejected', () => {
  const value = manifest();
  value.extra = true;
  assert.throws(() => validateAimlabTools(value), /unknown field extra/);
});

test('declaration paths must be portable repository-relative paths', () => {
  const value = manifest();
  value.functions[0].entrypoint = '..\\tool.py';
  assert.throws(() => validateAimlabTools(value), /portable repository-relative path required/);
});

test('operation tokens must reference declared ids or reserved executable tokens', () => {
  const value = manifest();
  value.functions[0].operation.command = ['{python}', '{entrypoint}', '{model-file}'];
  assert.throws(() => validateAimlabTools(value), /unknown operation token \{model-file\}/);
  value.functions[0].inputs = [{
    id: 'model-file',
    type: 'file',
    format: 'text',
    description: 'Model checkpoint consumed by the production command.',
    required: true,
    display: {priority: 90, advanced: false, reason: 'Production input'}
  }];
  value.functions[0].operation.command = ['{executable:hotpp}', 'eval', '-m', '{model-file}'];
  assert.doesNotThrow(() => validateAimlabTools(value));
  value.functions[0].operation.command = ['{executable:Not A Name}'];
  assert.throws(() => validateAimlabTools(value), /unknown operation token/);
});

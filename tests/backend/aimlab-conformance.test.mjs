import test from 'node:test';
import assert from 'node:assert/strict';
import {checkAimlabAdapterConformance, summarizeConformance} from '../../backend/main/tools/aimlab-conformance.mjs';
import {checkGenerated} from '../helpers/historical-properties.mjs';

const contracts = {
  engines: {
    'demo.run': {
      required_inputs: ['run.in', 'model.xyz'],
      required_parameters: ['mode'],
      declaration_tokens: ['run.in', 'model.xyz', 'mode', 'validation_history'],
      aimlab_tool_id: 'demo-tool'
    }
  }
};

function declaration(overrides = {}) {
  return {
    tool_id: 'demo-tool',
    function: {
      id: 'demo.run',
      engine: 'demo.run',
      entrypoint: 'bin/run.py',
      inputs: [
        {id: 'run-in'},
        {id: 'model-xyz'}
      ],
      parameters: [
        {id: 'mode'},
        {id: 'validation_history', required: false, default: null}
      ],
      operation: {command: ['{python}', '{entrypoint}', '{run-in}', '{model-xyz}', '--mode', '{mode}', '--history', '{validation_history}']},
      ...overrides
    }
  };
}

test('a complete production declaration passes every conformance check', () => {
  const result = checkAimlabAdapterConformance({declaration: declaration(), engineContracts: contracts});
  assert.equal(result.status, 'passed');
  assert.deepEqual(result.checks.map(item => item.status), ['passed', 'passed', 'passed', 'passed', 'passed']);
});

test('missing required ports, required tokens, tool identity and wrapper-only operations fail', () => {
  const value = declaration({
    entrypoint: 'aimlab-tools/tests/demo/run-test.py',
    inputs: [{id: 'run-in'}],
    parameters: [],
    operation: {command: ['{python}', '{entrypoint}']}
  });
  value.tool_id = 'other-tool';
  const result = checkAimlabAdapterConformance({declaration: value, engineContracts: contracts});
  assert.equal(result.status, 'failed');
  assert.deepEqual(result.checks.map(item => item.status), ['failed', 'failed', 'failed', 'failed', 'failed']);
  assert.match(result.checks.find(item => item.id === 'production_operation').detail, /test-wrapper/);
  assert.match(result.checks.find(item => item.id === 'declaration_tokens').detail, /Undeclared|omits/);
  assert.match(result.checks.find(item => item.id === 'tool_identity').detail, /does not match/);
});

test('declared tokens must appear in the production command', () => {
  const value = declaration({operation: {command: ['{python}', '{entrypoint}', '{run-in}', '{model-xyz}', '--mode', '{mode}']}});
  const result = checkAimlabAdapterConformance({declaration: value, engineContracts: contracts});
  assert.equal(result.status, 'failed');
  const tokenCheck = result.checks.find(item => item.id === 'declaration_tokens');
  assert.equal(tokenCheck.status, 'failed');
  assert.match(tokenCheck.detail, /omits required token/);
});

test('engines without a built-in adapter contract are pending rather than passing', () => {
  const value = declaration({id: 'torchnep.train', engine: 'torchnep.train'});
  const result = checkAimlabAdapterConformance({declaration: value, engineContracts: contracts});
  assert.equal(result.status, 'pending_adapter');
  assert.deepEqual(summarizeConformance([result, checkAimlabAdapterConformance({declaration: declaration(), engineContracts: contracts})]), {passed: 1, failed: 0, pending_adapter: 1});
});

test('an implicit engine is adopted only by exact tool and function identity', () => {
  const value = declaration({id:'run', engine:undefined});
  const rule = contracts.engines['demo.run'];
  const scoped = {engines:{'demo.run':{...rule,aimlab_function_id:'run',declaration_command:value.function.operation.command}}};
  assert.equal(checkAimlabAdapterConformance({declaration:value,engineContracts:scoped}).engine,'demo.run');
  assert.equal(checkAimlabAdapterConformance({declaration:value,engineContracts:scoped}).status,'passed');
  const foreign = {...value,tool_id:'other-tool'};
  assert.equal(checkAimlabAdapterConformance({declaration:foreign,engineContracts:scoped}).status,'pending_adapter');
  value.function = {...value.function,operation:{command:[...rule.declaration_tokens.map(name=>`{${name}}`),'{python}']}};
  const changed = checkAimlabAdapterConformance({declaration:value,engineContracts:scoped});
  assert.equal(changed.status,'failed');
  assert.match(changed.checks.at(-1).detail,/production CLI contract/);
});
test('1e2cd746: generated pending-adapter diagnostics identify AIMatterLab correctly without changing adapter state',()=>checkGenerated(({integer,index})=>{
  const engine=`example${index}.stage${integer(1,80)}`;
  const value=declaration({tool_id:`fixture-${index}`,engine});
  assert.deepEqual(checkAimlabAdapterConformance({declaration:value,engineContracts:contracts}),{
    tool_id:value.tool_id,engine,status:'pending_adapter',
    checks:[{id:'adapter_contract',status:'not_run',detail:'No built-in engine contract; an AIMatterLab adapter must be implemented separately'}],
  });
}));

test('prefix-similar ports cannot satisfy a different required contract name', () => {
  const value = declaration({
    parameters: [{id: 'model-file'}],
    operation: {command: ['{python}', '{entrypoint}', '{run-in}', '{model-xyz}', '--mode', '{model-file}', '--history', '{validation_history}']}
  });
  const result = checkAimlabAdapterConformance({declaration: value, engineContracts: contracts});
  assert.equal(result.status, 'failed');
  const parameterCheck = result.checks.find(item => item.id === 'declared_required_parameters');
  assert.equal(parameterCheck.status, 'failed');
  assert.match(parameterCheck.detail, /Undeclared parameter: mode/);
  const tokenCheck = result.checks.find(item => item.id === 'declaration_tokens');
  assert.equal(tokenCheck.status, 'failed');
  assert.match(tokenCheck.detail, /Undeclared contract token ports: mode/);
});

test('451bc4f6: adapter conformance requires the contract tool and all declared science tokens in the actual command',()=>checkGenerated(({index,pick})=>{
 const token='history-'+index;
 const tool='tool-'+index;
 const engineContracts={engines:{'demo.run':{...contracts.engines['demo.run'],aimlab_tool_id:tool,
  declaration_tokens:['run.in','model.xyz','mode',token]}}};
 const value=declaration({parameters:[{id:'mode'},{id:token,required:false}]});
 value.tool_id=tool;
 value.function.operation.command=['{python}','{entrypoint}','{run-in}','{model-xyz}','{mode}','{'+token+'}'];
 const check=declaration=>checkAimlabAdapterConformance({declaration,engineContracts});
 assert.equal(check(value).status,'passed');
 const altered=structuredClone(value),identity=pick([true,false]);
 if(identity)altered.tool_id='another-'+tool;
 else altered.function.operation.command.pop();
 const result=check(altered);
 assert.equal(result.status,'failed');
 assert.equal(result.checks.find(row=>row.id===(identity?'tool_identity':'declaration_tokens'))?.status,'failed');
}));

test('c92f7e4d: conformance accepts file-extension aliases but never treats a common prefix as a required port',()=>checkGenerated(({index,pick})=>{
 const stem='model-'+index,extension=pick(['yaml','json','dat']);
 const engineContracts={engines:{'demo.run':{required_inputs:[stem+'.'+extension],
  required_parameters:['mode'],declaration_tokens:[stem+'.'+extension,'mode'],aimlab_tool_id:'demo-tool'}}};
 const build=(input,parameter)=>declaration({inputs:[{id:input}],parameters:[{id:parameter}],
  operation:{command:['{python}','{entrypoint}','{'+input+'}','{'+parameter+'}']}});
 const check=value=>checkAimlabAdapterConformance({declaration:value,engineContracts});
 assert.equal(check(build(stem,'mode')).status,'passed');
 const rejected=check(build(stem,'mode-choice-'+index));
 assert.equal(rejected.status,'failed');
 assert.match(rejected.checks.find(row=>row.id==='declared_required_parameters').detail,/Undeclared parameter: mode/);
}));

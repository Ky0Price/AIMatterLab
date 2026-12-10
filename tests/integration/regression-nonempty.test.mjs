import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {runWorkerTests} from '../../scripts/test-worker.mjs';

const repository=fileURLToPath(new URL('../../',import.meta.url));
const python=process.env.STUDIO_TEST_PYTHON||(process.platform==='win32'?'python':'python3');
function fixture(t){
 const cwd=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'studio-nonempty [fixture]-'));
 t.after(()=>fs.rmSync(cwd,{recursive:true,force:true}));
 function put(name,source){
  const file=path.join(cwd,name);
  fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,source);return file;
 }
 return {cwd,put};
}
function run(file,args,options){
 const result=spawnSync(file,args,{...options,stdio:'pipe',encoding:'utf8',timeout:15000});
 if(result.error)throw result.error;
 return result;
}

test('worker rejects a directory-only match, including a disguised test package, without probing or dispatching',t=>{
 const {cwd,put}=fixture(t),messages=[];
 put('backend/worker/tests/test_only.py/__init__.py','raise AssertionError("must not import this directory")\n');
 put('backend/worker/tests/utility.txt','not a test file');
 const options={cwd,preflight:()=>assert.fail('must not probe'),spawnTarget:()=>assert.fail('must not dispatch'),write:value=>messages.push(value)};
 assert.equal(runWorkerTests({...options,args:['--list']}).exitCode,0);
 assert.deepEqual(messages.pop().files,[]);
 assert.equal(runWorkerTests({...options,args:['--pattern=test_only.py']}).exitCode,2);
 assert.equal(messages.pop().reason,'no_tests_matched');
 assert.equal(runWorkerTests({...options,preflight:()=>({status:'allowed'}),args:[]}).exitCode,2);
 assert.equal(messages.pop().reason,'no_tests_matched');
});

test('worker excludes an outside symlink from inventory and dispatch',t=>{
 const {cwd,put}=fixture(t),messages=[];
 const target=put('elsewhere/test_target.py','raise AssertionError("must not import this link")\n');
 fs.mkdirSync(path.join(cwd,'backend/worker/tests'),{recursive:true});
 try{fs.symlinkSync(target,path.join(cwd,'backend/worker/tests/test_link.py'),'file');}
 catch(error){if(process.platform==='win32'&&['EPERM','EACCES'].includes(error.code)){t.skip('This Windows identity cannot create file symlinks');return;}throw error;}
 const options={cwd,preflight:()=>assert.fail('must not probe'),spawnTarget:()=>assert.fail('must not dispatch'),write:value=>messages.push(value)};
 assert.equal(runWorkerTests({...options,args:['--list']}).exitCode,0);
 assert.deepEqual(messages.pop().files,[]);
 assert.equal(runWorkerTests({...options,args:['--pattern=test_*.py']}).exitCode,2);
 assert.equal(messages.pop().reason,'no_tests_matched');
 const plain=put('backend/worker/tests/test_plain.py','import unittest\nclass Case(unittest.TestCase):\n def test_one(self): pass\n');
 let invocation;
 runWorkerTests({...options,args:['--pattern=test_*.py'],platform:'linux',env:{},preflight:()=>({status:'allowed'}),spawnTarget:(_file,args)=>{invocation=args;return {};}});
 assert.deepEqual(invocation.slice(invocation.indexOf('--')+1),[path.basename(plain)]);
});

test('worker counts unittest cases in the process that loaded them and keeps errors and exit status',t=>{
 const {cwd,put}=fixture(t);
 put('backend/worker/tests/test_empty.py','import unittest\nclass Empty(unittest.TestCase):\n pass\n');
 put('backend/worker/tests/test_valid.py',`import os
import unittest
from pathlib import Path
assert os.environ['STUDIO_FIXTURE_VALUE'] == 'preserved'
assert Path.cwd().name == 'worker'
with open('imports.txt', 'a') as receipt:
    receipt.write('import\\n')
def load_tests(loader, tests, pattern):
    assert pattern == 'test_valid.py'
    with open('loads.txt', 'a') as receipt:
        receipt.write('load\\n')
    def generated_case():
        with open('runs.txt', 'a') as receipt:
            receipt.write('case\\n')
    return unittest.TestSuite([unittest.FunctionTestCase(generated_case)])
`);
 put('backend/worker/tests/test_fail.py','import unittest\nclass Case(unittest.TestCase):\n def test_failure(self): self.fail("intentional worker failure")\n');
 put('backend/worker/tests/test_broken.py','raise RuntimeError("intentional import failure")\n');
 put('backend/worker/tests/test_ignored/__init__.py','raise RuntimeError("must not recurse into packages")\n');
 const env={...process.env,STUDIO_WORKER_TEST_PYTHON:python,STUDIO_FIXTURE_VALUE:'preserved'};
 const launch=pattern=>{
  let starts=0;
  const {child}=runWorkerTests({cwd,env,platform:'linux',args:['--pattern='+pattern],spawnTarget:(file,args,options)=>{
   starts++;assert.equal(file,python);assert.equal(options.env,env);assert.equal(options.stdio,'inherit');
   return run(file,args,options);
  }});
  assert.equal(starts,1);return child;
 };
 const empty=launch('test_empty.py');
 assert.equal(empty.status,2,empty.stderr);
 assert.deepEqual(JSON.parse(empty.stderr),{status:'not_run',reason:'no_unittest_cases',message:"No unittest cases loaded for pattern 'test_empty.py'."});
 const valid=launch('test_valid.py');
 assert.equal(valid.status,0,valid.stderr);
 assert.match(valid.stderr,/generated_case/);assert.match(valid.stderr,/Ran 1 test\b/);
 for(const [file,receipt] of [['imports.txt','import'],['loads.txt','load'],['runs.txt','case']]){
  assert.equal(fs.readFileSync(path.join(cwd,'backend/worker',file),'utf8').trimEnd(),receipt);
 }
 const failed=launch('test_fail.py');
 assert.equal(failed.status,1,failed.stderr);
 assert.match(failed.stderr,/Ran 1 test\b/);assert.match(failed.stderr,/AssertionError: intentional worker failure/);
 const broken=launch('test_broken.py');
 assert.equal(broken.status,1,broken.stderr);
 assert.match(broken.stderr,/test_broken\.py/);assert.match(broken.stderr,/RuntimeError: intentional import failure/);
});

test('worker retains a blocked runtime receipt even when the pattern matches a real file',t=>{
 const {cwd,put}=fixture(t),messages=[];
 put('backend/worker/tests/test_fixture.py','raise AssertionError("must not enter Python")\n');
 const denied={status:'blocked',reason:'wsl_access_denied'};
 const result=runWorkerTests({cwd,platform:'win32',env:{STUDIO_WSL_DISTRO:'Debian',STUDIO_WORKER_TEST_PYTHON:'/explicit/python'},args:['--pattern=test_fixture.py'],
  preflight:()=>denied,probePython:()=>assert.fail('must not probe Python'),spawnTarget:()=>assert.fail('must not dispatch'),write:value=>messages.push(value)});
 assert.equal(result.exitCode,2);assert.deepEqual(messages,[denied]);
});

test('pyGAS empty filter selection overwrites a stale success without loading Vite or starting a browser',t=>{
 const {cwd,put}=fixture(t);
 // A selected case reaches Vite, but this fixture cannot open a browser or a socket.
 put('node_modules/vite/package.json',JSON.stringify({type:'module',exports:'./index.mjs'}));
 put('node_modules/vite/index.mjs','throw Error("synthetic Vite setup refusal");');
 const script=put('scripts/pygas-composer-regression.mjs',fs.readFileSync(path.join(repository,'scripts/pygas-composer-regression.mjs'),'utf8'));
 const catalog=put('catalog.json',JSON.stringify({catalog:{cv:[{name:'FixtureCV',semantics:{output_rank:0}}]}}));
 const receipt=put('output/results.json',JSON.stringify({status:'passed',checks:[{name:'stale',status:'passed'}]}));
 const launch=filter=>run(process.execPath,[script],{cwd,env:{...process.env,STUDIO_PYGAS_TEST_OUT:path.dirname(receipt),STUDIO_PYGAS_CATALOG:catalog,STUDIO_FRONTEND_FILTER:filter}});
 const filter='^not-a-composer-case$';
 const result=launch(filter);
 assert.equal(result.status,1,result.stdout+result.stderr);
 assert.match(result.stderr,/not_run \(no_checks_matched\).*STUDIO_FRONTEND_FILTER/);
 const {scope,...report}=JSON.parse(fs.readFileSync(receipt,'utf8'));
 assert.match(scope,/no engine import.*numerical\/scientific validation/);
 assert.deepEqual(report,{filter,selected:0,checks:[],status:'not_run',reason:'no_checks_matched'});
 assert.equal(fs.existsSync(path.join(path.dirname(receipt),'harness.html')),false);
 const invalid=launch('[');
 assert.notEqual(invalid.status,0);
 assert.equal(JSON.parse(fs.readFileSync(receipt,'utf8')).reason,'invalid_filter');
 // The dynamically enumerated, catalog-derived cases must count as matches too.
 const matched=launch('^actual-scalar-FixtureCV-needs-explicit-identity-before-collect$');
 assert.notEqual(matched.status,0);
 assert.match(matched.stderr,/synthetic Vite setup refusal/);
 assert.deepEqual(JSON.parse(fs.readFileSync(receipt,'utf8')),{scope,
  filter:'^actual-scalar-FixtureCV-needs-explicit-identity-before-collect$',selected:1,checks:[],status:'not_run',reason:'checks_incomplete'});
});

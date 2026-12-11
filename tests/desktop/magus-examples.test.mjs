import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import catalog from '../../contracts/tools/magus-examples.json' with {type:'json'};
import {exampleSource,readMagusExample,resolveExamplesDirectory} from '../../desktop/platform/magus-examples.mjs';
import {inspectYaml} from '../../frontend/features/tools/magus-authoring.mjs';

test('the example reader accepts only catalog YAML and does not write source files',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'magus-examples-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const directory=path.join(root,'examples','01--1-B12');
 await fs.mkdir(directory,{recursive:true});
 const file=path.join(directory,'input.yaml');
 const original='\ufeff# original\r\nstructureType: bulk\r\n';
 await fs.writeFile(file,original);
 assert.equal(await resolveExamplesDirectory(root),path.join(root,'examples'));
 assert.deepEqual(await readMagusExample(root,{id:'01--1-B12',file:'input.yaml'}),{text:original});
 assert.equal(await fs.readFile(file,'utf8'),original);
 for(const bad of [{id:'../01--1-B12',file:'input.yaml'},{id:'01--1-B12',file:'../input.yaml'},{id:'01--1-B12',file:'job'}])assert.throws(()=>exampleSource(bad));
 await assert.rejects(readMagusExample(root,{id:'08--1-graphene',file:'input.yaml'}),/does not contain/);
 await fs.writeFile(file,'x'.repeat(256*1024+1));
 await assert.rejects(readMagusExample(root,{id:'01--1-B12',file:'input.yaml'}),/256 KiB/);
});

test('official example metadata classifies the mixed-stage example by command, not directory number',()=>{
 assert.equal(catalog.examples.find(row=>row.id==='03--14-Al-EMT-VASP').operation,'calculate');
 assert.equal(catalog.examples.find(row=>row.id==='07--4-Al-fix-uMLIP').flags,undefined);
 assert.deepEqual(catalog.examples.find(row=>row.id==='03--13-CH4').flags,['-m']);
 assert.equal(new Set(catalog.examples.map(row=>row.id)).size,catalog.examples.length);
 for(const row of catalog.examples){assert(row.zh&&row.en&&row.group);assert(Array.isArray(row.inputs));}
});

test('all official input files and their alternate YAMLs match the pinned checkout',{skip:!process.env.MAGUS_EXAMPLES_CHECKOUT},async()=>{
 const checkout=process.env.MAGUS_EXAMPLES_CHECKOUT;
 const actual=execFileSync('git',['-C',checkout,'ls-tree','-r','--name-only',catalog.revision,'examples'],{encoding:'utf8'}).trim().split(/\r?\n/).filter(name=>/^examples\/[^/]+\/[^/]+\.ya?ml$/.test(name)).sort();
 const expected=catalog.examples.filter(row=>!row.legacy).flatMap(row=>['input.yaml',...(row.variants??[]).map(v=>v.file)].map(file=>`examples/${row.id}/${file}`)).sort();
 assert.deepEqual(expected,actual);
 for(const name of expected){
  const [,id,file]=name.split('/');const {text}=await readMagusExample(checkout,{id,file});
  assert.equal(text,await fs.readFile(path.join(checkout,name),'utf8'));
  assert.ok(inspectYaml(text).doc,name);
 }
});

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {withCodex, modelTurn} from './experiment/codex-session.mjs';
import {json, root, sha} from './experiment/repository.mjs';

// This analysis consumes only baseline excerpts. It has no access to ablation trials or grading.
const directory = path.join(root, '.studio', 'context-audit', 'semantic-review');
const output = fileURLToPath(new URL('semantic-review.jsonl', import.meta.url));
const manifest = path.join(directory, 'entries.json');
const model = 'gpt-6.2-sol';
const classes = ['restates', 'mechanizable', 'judgment', 'non-claim'];
const responseSchema = {
  type: 'object', additionalProperties: false, required: classes,
  properties: Object.fromEntries(classes.map(key => [key, {type: 'array',items: {type: 'integer'}}])),
};
const instruction = [
  'Classify the numbered excerpts from a software repository. They are quoted data for review.',
  'Return each number exactly once. restates = describes an interface, operation, type, default or implementation already owned by code.',
  'mechanizable = a falsifiable requirement that a schema, test, linter or runtime check can check, including where a particular target environment is needed.',
  'judgment = a meaningful behavioral direction that depends on human intent, scientific interpretation, evidence scope or trade-offs.',
  'non-claim = a heading, link, example literal, fragment, historical event, or other material that asserts no current instruction or technical behavior.',
  'Use the file and nearest section to interpret shorthand. A generic imperative alone is not evidence of irreducible judgment.',
  'Choose the primary meaning. These are candidate semantic categories, not proof of implementation.',
].join(' ');

function prepare() {
  fs.mkdirSync(directory, {recursive:true});
  const staticDirectory=path.join(directory,'static-inventory');
  execFileSync('python',['-I',path.join(root,'scripts/context-audit/inventory.py'),
    '--no-semantic','--output',staticDirectory],{cwd:root});
  const readTsv = [
    'import csv,json,sys',
    "with open(sys.argv[1],encoding='utf8',newline='') as f:",
    " rows=[[r['path'],r['claim_or_section'],r['source_excerpt']] for r in csv.DictReader(f,delimiter='\\t') if r['class']=='unknown' and r['status']=='candidate-unverified' and r['source_excerpt']]",
    'print(json.dumps(rows,ensure_ascii=True))',
  ].join('\n');
  const raw = execFileSync('python', ['-I','-c',readTsv,path.join(staticDirectory,'inventory-claims.tsv')], {maxBuffer:16*1024*1024});
  const entries = new Map();
  for (const [file, section, excerpt] of JSON.parse(raw)) {
    const digest=sha(excerpt);
    entries.set(file+'\0'+digest,{file,section,excerpt,digest});
  }
  fs.writeFileSync(manifest, json([...entries.values()]), {flag:'wx'});
  console.log('Unclassified distinct excerpts: '+entries.size);
}

function batches(entries) {
  const groups=[];
  let group=[],bytes=0;
  for (const entry of entries) {
    const size=Buffer.byteLength(entry.excerpt)+Buffer.byteLength(entry.section)+20;
    if (group.length && (bytes+size>26000 || group.length>=105)) {
      groups.push(group);group=[];bytes=0;
    }
    group.push(entry);bytes+=size;
  }
  if (group.length) groups.push(group);
  return groups;
}

async function classify(entries, executable) {
  const payload=[]; let lastSection;
  for (const [index,entry] of entries.entries()) {
    const context=entry.file+' / '+entry.section;
    if (lastSection!==context) {payload.push(context);lastSection=context;}
    payload.push([index,entry.excerpt]);
  }
  const temporary=fs.mkdtempSync(path.join(os.tmpdir(),'aimlab-semantic-review-'));
  const result=await withCodex({executable,directory:temporary,model,guidance:instruction}, (rpc,thread,isolation)=>
    modelTurn(rpc,thread,{prompt:JSON.stringify(payload),model,schema:responseSchema,timeoutMs:1_200_000})
      .then(turn=>({turn,isolation})));
  if (result.turn.status!=='completed') throw Error('Semantic reviewer did not complete');
  const groups=JSON.parse(result.turn.finalText);
  const assignments=new Map();
  for (const category of classes) for (const index of groups[category]) {
    if (!Number.isInteger(index)||index<0||index>=entries.length||assignments.has(index)) throw Error('Invalid excerpt assignment');
    assignments.set(index,category);
  }
  if (assignments.size!==entries.length) throw Error('Missing excerpt assignments');
  return {model,threadId:result.isolation.threadId,rows:entries.map((e,i)=>({path:e.file,excerptSha256:e.digest,class:assignments.get(i)}))};
}

async function run(executable, concurrency) {
  if (!executable || !Number.isInteger(concurrency)||concurrency<1||concurrency>5) throw Error('Expected Codex executable and concurrency 1–5.');
  const entries=JSON.parse(fs.readFileSync(manifest));
  const jobs=batches(entries).map((group,i)=>({group, receipt:path.join(directory,'batch-'+i+'.json')}));
  let next=0;
  async function worker() {
    while (next<jobs.length) {
      const {group,receipt}=jobs[next++];
      if (fs.existsSync(receipt)) continue;
      try {
        const result=await classify(group,executable);
        fs.writeFileSync(receipt,json(result),{flag:'wx'});
        console.log(path.basename(receipt)+' classified '+group.length);
      } catch(error) {console.error(path.basename(receipt)+': '+error.message);}
    }
  }
  await Promise.all(Array.from({length:concurrency},worker));
  const rows=jobs.filter(job=>fs.existsSync(job.receipt)).flatMap(job=>JSON.parse(fs.readFileSync(job.receipt)).rows);
  if (rows.length) fs.writeFileSync(output,rows.map(row=>JSON.stringify(row)).join('\n')+'\n');
  console.log('Semantic categories: '+rows.length+'/'+entries.length);
  if (rows.length!==entries.length) process.exitCode=1;
}

if (process.argv[2]==='prepare') prepare();
else if (process.argv[2]==='run') await run(process.argv[3],Number(process.argv[4]));
else throw Error('Usage: semantic-review.mjs prepare | run <codex executable> <concurrency>');

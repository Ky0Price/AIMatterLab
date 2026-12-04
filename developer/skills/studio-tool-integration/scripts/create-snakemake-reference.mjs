import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {validateToolPackage} from '../references/tool-package.mjs';
import {commitExampleSource} from './example-source.mjs';

const id = 'snakemake-series';
const suite = id + '-tests';
const entrypoint = 'source/series.py';
const files = new URL('../assets/snakemake-series/', import.meta.url);
const operations = [
  {action:'preview', name:'Preview the series workflow', output:'plan', filename:'plan.txt', format:'text',
    description:'The Snakemake dry-run report for the selected series input.',
    criteria:'The dry-run report lists the observe and summarize rules.'},
  {action:'run', name:'Summarize the series', output:'summary', filename:'summary.json', format:'json',
    description:'Count, arithmetic mean, bytes read and SHA-256 of the input received by the observe rule.',
    criteria:'For the supplied series, require count 3, mean 4, bytes_read 6 and input_sha256 matching series.txt.'},
];

function port(id, format, description) {
  return {id, type:'file', format, description, required:true, display:{priority:100, advanced:false, reason:description}};
}

export function createSnakemakeReference(output) {
  const root = path.resolve(output);
  if (path.basename(root) !== id + '-package') throw Error('Select a new snakemake-series-package directory');
  fs.mkdirSync(path.dirname(root), {recursive:true});
  fs.mkdirSync(root);
  const source = path.join(root, 'source');
  fs.mkdirSync(source);
  for (const file of ['series.py','Snakefile']) fs.copyFileSync(new URL(file, files), path.join(source,file));
  const commit = commitExampleSource(source, ['series.py','Snakefile'], 'Add the Snakemake series workflow');
  const functions = operations.map(({action,name,output,format,description}) => ({
    id:'series.' + action, name, description, entrypoint,
    inputs:[port('series','text','One finite observation per line in UTF-8, with a common unit.')],
    outputs:[port(output,format,description)],
    operation:{command:['{python}','{entrypoint}',action,'{series}','{' + output + '}'],
      failure_handling:'Preserve the worker exit and logs. Reconcile the original attempt after a lost reply.'},
    tests:[action],
  }));
  const cases = operations.map(({action,filename,format,description,criteria}) => ({
    id:action, function_id:'series.' + action, directory:suite + '/' + action,
    instructions:suite + '/' + action + '/README.md', entrypoint, resources:[suite + '/series.txt'],
    expected_outputs:[{path:filename,format,description}], pass_criteria:[criteria],
  }));
  const manifest = validateToolPackage({schema_version:1, id, name:'Snakemake series workflow',
    repository:{path:'source',commit}, manual:'manual.md', guidance:{delivery:'SKILL.md'},
    environment:{hardware:'cpu', requirements:['Selected Python environment with Snakemake; reference version 9.27.2.'],
      parallelism:{supported:['serial'], threads:1, gpus:0}}, functions,
    tests:{directory:suite,introduction:suite + '/README.md',cases},
  });
  fs.writeFileSync(path.join(root,'tool.json'), JSON.stringify(manifest,null,2) + '\n');
  fs.copyFileSync(fileURLToPath(new URL('manual.md',files)), path.join(root,'manual.md'));
  fs.writeFileSync(path.join(root,'SKILL.md'), [
    '---','name: snakemake-series-delivery','description: Preview and run a versioned two-rule Snakemake series analysis.','---',
    '# Snakemake series workflow','',
    'Select the package version and the Python environment on the actual resource. See [the manual](manual.md) for ports, the work directory, resource limits and failure handling.',
    'The [function declarations](tool.json) and [test cases](' + suite + '/README.md) describe the evidence required on that resource.',
  ].join('\n') + '\n');
  const tests = path.join(root,suite);
  fs.mkdirSync(tests);
  fs.writeFileSync(path.join(tests,'series.txt'),'2\n4\n6\n');
  fs.writeFileSync(path.join(tests,'README.md'),'# Reference cases\n\nRun the [preview](preview/README.md) and [summary](run/README.md) in distinct new work directories, using the configured Python interpreter. Each case uses one CPU and no GPU.\n');
  for (const op of operations) {
    const dir = path.join(tests,op.action);
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir,'README.md'), [
      '# ' + op.name,'','From a fresh job directory use the actual interpreter selected for this resource.','',
      '```text','<python> <package>/source/series.py ' + op.action + ' <package>/' + suite + '/series.txt ' + op.filename,'```','',
      op.criteria + ' Preserve the exit status and output in the original job directory.',
    ].join('\n') + '\n');
  }
  return {scope:'generated_only',package_root:root,source_commit:commit,tests:{status:'not_run'}};
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    if (process.argv.length !== 4 || process.argv[2] !== '--output') throw Error('Usage: node create-snakemake-reference.mjs --output <new snakemake-series-package directory>');
    console.log(JSON.stringify(createSnakemakeReference(process.argv[3]),null,2));
  } catch (error) {console.error(error.message); process.exitCode = 1;}
}

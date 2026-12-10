import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('../../',import.meta.url));
export const canvasFile='developer/frontend-state-machine.html';
export const guideFile='agent/context/user-interface-guide.json';
const baselineFile='docs/development/frontend-state-machine-20261201.html';
export const operationFile='contracts/frontend/operation-edges.json';
export const readSource=file=>fs.readFileSync(path.join(root,file),'utf8').replaceAll('\r\n','\n');
export const hash=value=>createHash('sha256').update(value).digest('hex');
const packageMetadata=()=>JSON.parse(readSource('package.json'));
export const appVersion=()=>packageMetadata().version;

export function readBaseline() {
  const prefix='<script type="application/json" id="fsm">',suffix='</script>';
  const entry=readSource(baselineFile).split('\n').find(line=>line.startsWith(prefix));
  if(!entry?.endsWith(suffix))throw Error('The archived canvas does not contain its state model.');
  // The archived viewer includes a separate source inventory. The graph export has always omitted it.
  const {inventory,...graph}=JSON.parse(entry.slice(prefix.length,-suffix.length));
  return graph;
}

const modelFiles=[baselineFile,operationFile,'contracts/frontend/operation-diagnostics.mjs','scripts/fsm/build-canvas.mjs','scripts/fsm/canvas.html',
  'scripts/fsm/portable-canvas.mjs','scripts/fsm/revise-customization.mjs','contracts/frontend/custom-fsm-catalog.mjs','scripts/fsm/revise-resources.mjs','scripts/fsm/revise-shell.mjs','scripts/fsm/revise-task.mjs',
  'scripts/fsm/revise-original-worker-update.mjs','scripts/fsm/revise-magus.mjs','scripts/fsm/revise-terminal-dock.mjs','scripts/fsm/revise-historical-tool-workflows.mjs','scripts/fsm/user-interface-guide.mjs'];

export function frontendModules(directory='frontend') {
  return fs.readdirSync(path.join(root,directory),{withFileTypes:true}).flatMap(item=>{
    const file=directory+'/'+item.name;
    if(item.isDirectory())return frontendModules(file);
    return /\.(tsx?|mjs|css)$/.test(file)||file==='frontend/ui/locales/magus.json'?[file]:[];
  }).sort();
}

export function sourceDigest(snapshots,modules=frontendModules()) {
  const anchored=Object.values(snapshots).filter(entry=>entry.origin==='checkout').map(entry=>entry.file);
  const files=[...new Set([...modules,...anchored])].sort();
  return hash(JSON.stringify(files.map(file=>[file,hash(readSource(file))])));
}

export function portableInputsDigest(digest,version=appVersion()) {
  const typescript=packageMetadata().devDependencies.typescript;
  return hash(JSON.stringify([version,typescript,digest,...modelFiles.map(file=>[file,hash(readSource(file))])]));
}

// CI verifies tracked inputs without fetching the historical source baseline.
// The full --portable --check rebuild compares both generated outputs byte for byte.
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  try {
    if(process.argv[2]==='--export-baseline') {
      process.stdout.write(JSON.stringify(readBaseline(),null,2)+'\n');
    } else {
      const prefix='const {graph,evidence={}}=';
      const encoded=readSource(canvasFile).split('\n').find(line=>line.startsWith(prefix));
      if(!encoded)throw Error('The canvas does not contain a generated graph.');
      const {graph}=JSON.parse(encoded.slice(prefix.length,-1));
      const version=appVersion();
      const digest=sourceDigest(graph.sourceSnapshots);
      if(graph.version!==version||graph.sourceDigest!==digest||graph.portableInputsDigest!==portableInputsDigest(digest,version)){
        throw Error('The frontend inputs differ from the checked-in canvas.');
      }
      if(graph.userInterfaceGuideDigest!==hash(fs.readFileSync(path.join(root,guideFile)))){
        throw Error('The generated UI guide differs from the checked-in canvas.');
      }
      console.log('FRONTEND_FSM_INPUTS_OK '+graph.revision);
    }
  } catch(error) {
    console.error(`${canvasFile}: ${error.message}\nRun pnpm run build:frontend-fsm and include the regenerated outputs.`);
    process.exitCode=1;
  }
}

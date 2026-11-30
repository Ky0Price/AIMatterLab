import {checkAimlabAdapterConformance} from './aimlab-conformance.mjs';
import externalContract from '../../../contracts/tools/magus-external-programs.json' with {type:'json'};
import engineContracts from '../../../contracts/tools/engine-contracts.json' with {type:'json'};
import {createVerifiedWorkerScope} from '../compute/verified-worker-scope.mjs';

const required = Object.keys(engineContracts.engines).filter(engine=>engineContracts.engines[engine].aimlab_tool_id==='magus');
const linuxAbsolute = value=>typeof value==='string' && value.startsWith('/') && value.length<=4096 && !/[\\\r\n\0]/.test(value) && value.slice(1).split('/').every(part=>part && part!=='.' && part!=='..');

function target(value) {
  if (!value || Array.isArray(value) || typeof value!=='object' || Object.keys(value).some(key=>!['declaration_sha256','name','python','vasp','trainer','pw','lmp','dftb','programs'].includes(key)) ||
      typeof value.declaration_sha256!=='string' || !/^[0-9a-f]{64}$/.test(value.declaration_sha256) ||
      typeof value.name!=='string' || !value.name.trim() || value.name.length>120 || !linuxAbsolute(value.python)) {
    throw Error('Select a registered MAGUS version and an absolute Linux Python environment');
  }
  if('programs' in value && (!value.programs || typeof value.programs!=='object' || Array.isArray(value.programs) || Object.entries(value.programs).some(([key,path])=>!externalContract.programs.includes(key)||!linuxAbsolute(path))))throw Error('Select named programs with absolute Linux executable paths');
  if('dftb' in value&&!linuxAbsolute(value.dftb))throw Error('Select an absolute DFTB+ executable path');
  if('lmp' in value&&!linuxAbsolute(value.lmp))throw Error('Select an absolute LAMMPS executable path');
  if('pw' in value&&!linuxAbsolute(value.pw))throw Error('Select an absolute pw.x executable path');
  if('trainer' in value&&!linuxAbsolute(value.trainer))throw Error('Select an absolute NEP training executable path');
  if('vasp' in value&&(!value.vasp||Object.keys(value.vasp).sort().join(',')!=='executable,potentials'||!linuxAbsolute(value.vasp.executable)||!linuxAbsolute(value.vasp.potentials)))throw Error('Select the existing licensed VASP binary and PAW directory');
  return {declaration_sha256:value.declaration_sha256,name:value.name.trim(),python:value.python,...value.programs&&{programs:{...value.programs}},...value.dftb&&{dftb:value.dftb},...value.lmp&&{lmp:value.lmp},...value.pw&&{pw:value.pw},...value.trainer&&{trainer:value.trainer},...value.vasp&&{vasp:{...value.vasp}}};
}

/** Verify an existing runtime on the selected service. No installation or project grant. */
export function registerMagusRoutes({handle,sources,worker,getSettings,current,toWorkerPath,confirm,assertIdle}) {
  const scope = createVerifiedWorkerScope({worker,getSettings,current,label:'MAGUS environment'});
  let busy=false;
  handle('tools.magus.environment',async (value,event)=>{
    if(busy)throw Error('A MAGUS environment review is already in progress');
    busy=true;
    try {
      assertIdle();
      const reviewed=target(value);
      if(worker.identity?.kind==='ssh')throw Error('This registration is for local WSL. For SSH, select MAGUS on the resource and choose its environment and queue.');
      const ticket=await scope.verified();
      const selected=sources.read({tool_id:'magus',declaration_sha256:reviewed.declaration_sha256}).version;
      const report=sources.inspect({repo_root:selected.source_repo_root,commit:selected.source_commit});
      if(report.id!=='magus'||report.declaration_sha256!==selected.declaration_sha256)throw Error('Registered MAGUS source no longer matches the reviewed version');
      const checked=report.manifest.functions.map(fn=>checkAimlabAdapterConformance({declaration:{tool_id:'magus',function:fn},engineContracts}));
      if(checked.length!==required.length||checked.some(item=>item.status!=='passed')||required.some(engine=>!checked.some(item=>item.engine===engine)))throw Error('The MAGUS declaration does not cover the six supported CPU functions');
      const root=toWorkerPath(report.source_repo_root,ticket.binding.distribution);
      if(!linuxAbsolute(root))throw Error('Choose a MAGUS source accessible in the selected local Linux worker');
      ticket.assert();
      const {declaration_sha256,...registration}=reviewed;
      const approved=await confirm({...registration,source_root:root,source_commit:report.source_commit},event);
      ticket.assert();assertIdle();
      if(!approved)return {status:'cancelled'};
      const magus_source=Object.fromEntries(['source_commit','manifest_sha256','declaration_sha256','files'].map(key=>[key,report[key]]));
      const result=await worker.request('POST','/api/tool-magus/environment',{...registration,source_root:root,magus_source});
      ticket.assert();
      if(result?.declaration_sha256!==reviewed.declaration_sha256||result?.source_commit!==report.source_commit)throw Error('MAGUS environment response is for a different source version');
      return result;
    }finally{busy=false;}
  });
}

/** A WSL UNC path is meaningful only inside its owning distribution. */
export function magusWorkerPath(value,distribution,translate) {
  const match=/^\\\\(?:wsl\$|wsl\.localhost)\\([^\\]+)\\(.+)$/i.exec(value);
  if(!match)return translate(value);
  if(match[1].toLowerCase()!==distribution.toLowerCase())throw Error('MAGUS source is in a different WSL distribution');
  return '/'+match[2].replaceAll('\\','/');
}

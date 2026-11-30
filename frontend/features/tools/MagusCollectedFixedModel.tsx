import type {MagusFixedModelRuntime} from '../../../contracts/dto/resource-tools';
import MatterSimResults from './MagusMatterSim';
import ChgnetResults from './MagusChgnet';

type Asset={name:string;run_id:string;project_id:string;sha256:string};
type Run={id:string;project_id:string;engine:string;status:string;resources:{gpus:number};snapshots:{name:string;sha256:string}[];bound_invocation?:{version?:{magus_fixed_model?:MagusFixedModelRuntime}}};
export function fixedReport(run:Run){
 const rt=run.bound_invocation?.version?.magus_fixed_model;if(!rt)return null;
 const chg=rt.calculator==='chgnet';const id=chg?'chgnet-'+rt.device+(rt.mode==='relax'?'-relax':''):'mattersim-'+rt.mode;
 return run.engine==='private.magus-calculate-'+id?'simulation/'+(chg?'chgnet':'mattersim')+'-results.json':null;
}
export default function CollectedFixedModel({run,files,preview}:{run:Run;files:Asset[];preview:{name:string;sha256:string;text?:string}|null}){
 const name=fixedReport(run),rt=run.bound_invocation?.version?.magus_fixed_model;
 const owned=(n:string)=>files.find(f=>f.name===n&&f.project_id===run.project_id&&f.run_id===run.id)?.sha256;
 if(run.status!=='succeeded'||!rt||!name||!preview?.text||preview.name!==name||owned(name)!==preview.sha256)return null;
 try{
  const q=JSON.parse(preview.text),snap=(n:string)=>run.snapshots.find(s=>s.name===n)?.sha256;
  if(q.calculator!==rt.calculator||q.mode!==rt.mode||q.device!==(rt.device==='cpu'?'cpu':'cuda:0')||run.resources.gpus!==Number(rt.device==='cuda')||
    !q.output_sha256||q.output_sha256!==owned('simulation/out.traj')||q.config_sha256!==snap('config.yaml')||q.input_sha256!==snap('structures.traj')||
    Object.entries(rt).some(([k,v])=>!['mode','device','calculator'].includes(k)&&q.runtime?.[k]!==v)||!Array.isArray(q.frames)||!q.frames.length)return null;
  if(rt.mode==='relax'){
    const archive=rt.calculator==='chgnet'?'chgnet-histories.zip':'mattersim-histories.zip',sha=owned('simulation/'+archive);
    if(!sha||((rt.calculator==='chgnet'||q.history_archive!==undefined)&&(q.history_archive?.name!==archive||q.history_archive.sha256!==sha)))return null;
   }
   if(rt.calculator==='chgnet')return run.snapshots.length===2&&!!rt.sha256?<ChgnetResults report={q}/>:null;
  const stage='inputFold/'+q.stage+'/';
  if(run.snapshots.length!==4||q.model!==stage+'msim_pot.pth'||!q.model_sha256||q.model_sha256!==snap(q.model)||!q.template_sha256||q.template_sha256!==snap(stage+'mattersim_setting.yaml'))return null;
  return <MatterSimResults report={q}/>;
 }catch{return null;}
}

import {magusText} from '../../ui/magus-text';
import Disclosure from '../../ui/Disclosure';
import type {MagusSharedMtp,MtpAction,MtpComparison} from '../../../contracts/dto/runs';
import levels from '../../../contracts/tools/magus-mtp-levels.json';
import {t} from '../../ui/i18n';

export const mtpActions=[...Object.keys(levels.predictions),...Object.keys(levels.selection),...Object.keys(levels.updates),...Object.keys(levels.evaluations),...Object.keys(levels.training_only)] as MtpAction[];
export const trainingOnly=(a:string):a is keyof typeof levels.training_only=>Object.hasOwn(levels.training_only,a);
const labels:Record<MtpAction,string>={fit:'只拟合两级 MTP，不预测','predict':'用已有精确级 MTP 预测，不训练','predict-robust':'用已有 Robust 势预测，不训练','compare':'比较两级已有 MTP，不训练','fit-predict':'先拟合两级 MTP，再用精确级预测','fit-predict-robust':'拟合两级 MTP，再用 Robust 预测','fit-compare':'拟合后比较两级 MTP',select:'用已有 Robust 势选点，不训练','fit-select':'先拟合两级 MTP，再用 Robust 选点',evaluate:'评估 Accurate 势的参考误差','evaluate-robust':'评估 Robust 势的参考误差','evaluate-both':'用相同标签评估两级势',append:'追加已有标注，不拟合','append-fit':'追加已有标注后拟合两级 MTP'};
const evaluateAction=(a:MtpAction):a is keyof typeof levels.evaluations=>Object.hasOwn(levels.evaluations,a);
const selectionAction=(a:MtpAction):a is keyof typeof levels.selection=>Object.hasOwn(levels.selection,a);
const updateAction=(a:MtpAction):a is keyof typeof levels.updates=>Object.hasOwn(levels.updates,a);
const known=(a:unknown):a is MtpAction=>typeof a==='string'&&Object.hasOwn(labels,a);
export const mtpLabel=(a:string)=>known(a)?t(labels[a]):a;
export function MtpInputHint({action}:{action:unknown}){if(known(action)&&trainingOnly(action))return <p>{magusText('copy.2a0d5ec9ced2')}</p>;if(known(action)&&evaluateAction(action))return <p>{magusText('copy.d0b7d9864b0b')}</p>;return known(action)&&updateAction(action)?<p>{magusText('copy.27bb40c8e81f')}</p>:null;}
export const isMtpRecipe=(engine:string)=>mtpActions.some(a=>engine==='private.magus-mtp-shared-'+a);
const sha=(h:unknown)=>typeof h==='string'&&/^[a-f0-9]{64}$/.test(h);
function paired(c:MtpComparison|undefined){return !!c&&c.direction==='Accurate-Robust'&&[c.source_sha256,c.robust_sha256,c.accurate_sha256].every(sha)&&Array.isArray(c.frames)&&c.frames.length>0&&c.frames.length<=1000&&c.frames.every((f,i)=>f?.frame===i&&typeof f.formula==='string'&&Number.isInteger(f.atoms)&&f.atoms>0&&f.atoms<=256&&Number.isFinite(f.delta_energy_eV_atom)&&Number.isFinite(f.max_delta_force_eV_A)&&f.max_delta_force_eV_A>=0&&Number.isFinite(f.max_delta_stress_eV_A3)&&f.max_delta_stress_eV_A3>=0);}
function valid(r:MagusSharedMtp){
 if(!known(r.action)||!Array.isArray(r.calls)||!Number.isInteger(r.dataset_frames)||r.dataset_frames<0)return false;
 const fit=levels.fit.includes(r.action),training=fit?['Robust:train','Accurate:train']:[];
 if(trainingOnly(r.action)){
  const f=r.fit_report,stages=levels.training_only[r.action];
  return !!f&&!r.evaluation&&!r.selection&&!r.dataset_update&&!r.comparison&&r.dataset_frames>=2&&r.dataset_frames<=50000&&f.reference_calculations===0&&Number.isSafeInteger(f.max_iterations)&&f.max_iterations>=1&&Array.isArray(f.weights)&&f.weights.length===3&&Array.isArray(f.force_scales)&&f.force_scales.length===2&&[...f.weights,...f.force_scales].every(x=>Number.isFinite(x)&&x>=0)&&r.calls.length===2&&r.calls.every((c,i)=>c.stage===stages[i]&&c.operation==='train'&&[c.data_sha256,c.input_model_sha256,c.output_sha256].every(sha))&&r.calls[0].data_sha256===f.shared_sha256&&r.calls[1].data_sha256===f.accurate_data_sha256;
 }
 if(r.fit_report)return false;
 if(evaluateAction(r.action)){
  const e=r.evaluation,stages=levels.evaluations[r.action];
  if(!e||r.selection||r.comparison||r.dataset_update||e.r2!==null||e.independent_test_set!==null||!sha(e.source_sha256)||!sha(e.cfg_sha256)||!Number.isInteger(e.frames)||e.frames<1||e.frames>1000||!Array.isArray(e.levels)||e.levels.length!==stages.length||r.calls.length!==stages.length)return false;
  return e.levels.every((x,i)=>{const c=r.calls[i];return x?.stage===stages[i]&&x.stage===c?.stage&&c.operation==='evaluate'&&sha(x.model_sha256)&&sha(x.stdout_sha256)&&c.input_model_sha256===x.model_sha256&&c.data_sha256===e.cfg_sha256&&c.output_sha256===x.stdout_sha256&&Array.isArray(x.metrics)&&x.metrics.length===3&&x.metrics.every((m,j)=>m?.quantity===['energy_per_atom','forces','stress'][j]&&Number.isFinite(m.value)&&m.value>=0&&typeof m.heading==='string'&&m.heading.length>0&&m.heading.length<=256&&typeof m.line==='string'&&m.line.length<=512&&Number(m.line.trim().split(/\s+/)[4])===m.value);});
 }
 if(r.evaluation)return false;
 if(updateAction(r.action)){
  const u=r.dataset_update;
  return !!u&&!r.selection&&!r.comparison&&u.reference_calculations===0&&JSON.stringify(u.levels)===JSON.stringify(['Robust','Accurate'])&&u.previous_frames===r.dataset_frames&&Number.isInteger(u.added_frames)&&u.added_frames>=1&&u.added_frames<=1000&&u.total_frames===u.previous_frames+u.added_frames&&u.total_frames<=50000&&[u.previous_sha256,u.source_sha256,u.added_sha256,u.merged_sha256].every(sha)&&r.calls.length===training.length&&r.calls.every((c,i)=>c.stage+':'+c.operation===training[i]&&[c.input_model_sha256,c.data_sha256,c.output_sha256].every(sha))&&(!fit||r.calls[0].data_sha256===u.merged_sha256);
 }
 if(r.dataset_update)return false;
 if(selectionAction(r.action)){
  const s=r.selection,c=r.calls.at(-1),expected=[...training,'Robust:select'];
  if(!s||r.comparison||r.dataset_frames<1||r.calls.length!==expected.length||!r.calls.every((v,i)=>v.stage+':'+v.operation===expected[i]&&[v.data_sha256,v.input_model_sha256,v.output_sha256].every(sha))||!c||!sha(c.train_sha256))return false;
  return s.stage==='Robust'&&s.reference_labels===false&&sha(s.archive_sha256)&&sha(s.source_sha256)&&Number.isInteger(s.candidate_count)&&s.candidate_count>=1&&s.candidate_count<=1000&&Array.isArray(s.frames)&&s.selected_count===s.frames.length&&s.selected_count<=s.candidate_count&&s.frames.every(f=>Number.isInteger(f.source_frame)&&f.source_frame>=0&&f.source_frame<s.candidate_count&&typeof f.formula==='string'&&Number.isInteger(f.atoms)&&f.atoms>=1&&f.atoms<=256)&&new Set(s.frames.map(f=>f.source_frame)).size===s.frames.length&&s.members?.['mlFold/Robust/new.cfg']===c.data_sha256&&s.members?.['mlFold/Robust/diff.cfg']===c.output_sha256&&(s.frames.length?sha(s.members['selected.traj']):!Object.hasOwn(s.members,'selected.traj'));
 }
 if(r.selection)return false;
 const selected=levels.predictions[r.action],expected=[...training,...selected.map(k=>k+':predict')];
 return r.calls.length===expected.length&&r.calls.every((c,i)=>c.stage+':'+c.operation===expected[i]&&[c.input_model_sha256,c.data_sha256,c.output_sha256].every(sha))&&(selected.length===2?paired(r.comparison)&&r.calls.at(-1)?.data_sha256===r.calls.at(-2)?.data_sha256:!r.comparison);
}
export default function SharedMtpResults({report:r}:{report:MagusSharedMtp}){
 if(!valid(r))return null;
 return <section data-testid="magus-shared-mtp"><h4>MTP · share-trainset</h4><p>{mtpLabel(r.action)} · {magusText('copy.e561569ed877')}：{r.dataset_frames}</p><ol>{r.calls.map(c=><li key={c.stage+c.operation}>{c.stage} · <code>{c.operation==='train'?`fitted-${c.stage.toLowerCase()}.mtp`:c.operation==='select'?'select-add':c.operation==='evaluate'?'calc-errors':'calc-efs'}</code><br/>SHA-256 · <code>{c.operation==='train'?c.output_sha256:c.input_model_sha256}</code></li>)}</ol>
 {r.fit_report&&<section data-testid="mtp-standalone-fit"><h5>{magusText('copy.f880a1cf4d35')}</h5><p>Robust · shared-train.cfg · SHA-256 <code>{r.fit_report.shared_sha256}</code><br/>Accurate · accurate-fit-input.cfg · SHA-256 <code>{r.fit_report.accurate_data_sha256}</code></p><p>{magusText('copy.7857ae0e5b7f')}：{r.fit_report.max_iterations}<br/>{magusText('copy.204d4f8436a1')}：{r.fit_report.weights.join(' / ')}<br/>{magusText('copy.ed0a88d7148d')}：{r.fit_report.force_scales.join(' / ')}</p><p>{magusText('copy.84c6bc33cb27')}</p></section>}
  {r.evaluation&&<section data-testid="mtp-reference-errors"><h5>{magusText('copy.40540ae83e73')}</h5><p>{magusText('copy.01afa5363e74')}：{r.evaluation.frames} · {magusText('copy.91d50f8bd2b0')}</p><table><thead><tr><th>MTP</th><th>{magusText('copy.1720a265b02e')}</th><th>MAE</th></tr></thead><tbody>{r.evaluation.levels.flatMap(l=>l.metrics.map(m=><tr key={l.stage+m.quantity}><td>{l.stage}</td><td>{m.heading}</td><td><code>{m.line}</code></td></tr>))}</tbody></table><small>CFG · SHA-256 <code>{r.evaluation.cfg_sha256}</code></small></section>}
 {r.dataset_update&&<div data-testid="mtp-dataset-update"><h5>{magusText('copy.8440c413402e')}</h5><p>{magusText('copy.4a05a2d27869')}：{r.dataset_update.previous_frames} / {r.dataset_update.added_frames} / {r.dataset_update.total_frames}</p><p>{magusText('copy.5b10613176a0')}</p>{[['structures.traj',r.dataset_update.source_sha256],['shared-train.cfg',r.dataset_update.previous_sha256],['added-labels.cfg',r.dataset_update.added_sha256],['updated-train.cfg',r.dataset_update.merged_sha256]].map(([name,h])=><p key={name}>{name} · SHA-256 <code>{h}</code></p>)}</div>}
 {r.selection&&<div data-testid="mtp-selected-candidates"><p>{magusText('copy.f81b1fb1c60b')}：{r.selection.selected_count} / {r.selection.candidate_count} · {magusText('copy.680de5a869d2')}</p>{r.selection.frames.length?<table><thead><tr><th>{magusText('copy.cc24dcc0642f')}</th><th>{magusText('copy.543f71de8497')}</th><th>{magusText('copy.bca88651c4e2')}</th></tr></thead><tbody>{r.selection.frames.map(f=><tr key={f.source_frame}><td>{f.source_frame+1}</td><td>{f.formula}</td><td>{f.atoms}</td></tr>)}</tbody></table>:<p>{magusText('copy.9cf6cca72d6a')}</p>}<small>mtp-selection.zip · SHA-256 <code>{r.selection.archive_sha256}</code></small></div>}
 {r.comparison&&<Disclosure summary={<> {magusText('copy.f63f25c40c62')} · {r.comparison.frames.length}</>}><p>Accurate − Robust · {magusText('copy.b42fa8d5d8ab')}</p><table><thead><tr><th>{magusText('copy.b9d33622822b')}</th><th>{magusText('copy.543f71de8497')}</th><th>{magusText('copy.8fdea3772029')} (eV/atom)</th><th>{magusText('copy.a28002b0e0e5')} (eV/Å)</th><th>{magusText('copy.2988bbe2695c')} (eV/Å³)</th></tr></thead><tbody>{r.comparison.frames.map(f=><tr key={f.frame}><td>{f.frame+1}</td><td>{f.formula}</td><td>{f.delta_energy_eV_atom.toPrecision(6)}</td><td>{f.max_delta_force_eV_A.toPrecision(6)}</td><td>{f.max_delta_stress_eV_A3.toPrecision(6)}</td></tr>)}</tbody></table></Disclosure>}</section>;
}

type File={name:string;run_id:string;project_id:string;sha256:string};
export function collectedSharedMtp(text:string,run:{status:string;id:string;project_id:string;engine:string;command?:string[];snapshots:{name:string;sha256:string}[];bound_invocation?:{owner?:{kind?:string;activation_id?:string};version?:{activation_id?:string;tool_executable?:string;magus_programs?:{mlp?:{path:string;sha256:string;size:number}}}}},files:File[]):MagusSharedMtp|null{
 try{
  const r=JSON.parse(text),a:unknown=r.plan.action,program=run.bound_invocation?.version?.magus_programs?.mlp;
  const owned=(name:string)=>files.find(f=>f.run_id===run.id&&f.project_id===run.project_id&&f.name==='simulation/'+name)?.sha256;
  if(!known(a)||run.status!=='succeeded'||run.engine!=='private.magus-mtp-shared-'+a||JSON.stringify(run.command?.slice(2))!==JSON.stringify(['queue',a])||!program||program.sha256!==r.program.sha256||program.path!==r.program.path||program.size!==r.program.size||!owned('mtp-shared.json')||r.plan.connector!=='share-trainset'||Object.keys(r.inputs).length!==run.snapshots.length||!run.snapshots.every(s=>r.inputs[s.name]===s.sha256))return null;
  if(trainingOnly(a)){
   const f:MagusSharedMtp['fit_report']=r.fit_report,b=run.bound_invocation;
   if(!f)return null;
   const value:MagusSharedMtp={action:a,dataset_frames:r.dataset_frames,calls:r.calls,report:'mtp-shared.json',fit_report:f};
   const models=levels.training_only[a],outputs=['accurate-fit-input.cfg',...models.map(l=>`fitted-${l.toLowerCase()}.mtp`)];
   if(!valid(value)||!b?.owner?.activation_id||b.owner.kind!=='magus-job'||b.owner.activation_id!==b.version?.activation_id||run.command?.[1]!==b.version?.tool_executable||run.snapshots.length!==4||!sha(r.inputs['config.yaml'])||['frames','dataset_update','selection','comparison','evaluation','predictions'].some(k=>k in r))return null;
   if(f.max_iterations!==r.plan.epochs||JSON.stringify(f.weights)!==JSON.stringify(r.plan.weights)||JSON.stringify(f.force_scales)!==JSON.stringify(r.plan.scales)||f.shared_sha256!==r.inputs['shared-train.cfg']||f.accurate_data_sha256!==owned(outputs[0])||Object.keys(r.outputs).length!==outputs.length||outputs.some(n=>!owned(n)||owned(n)!==r.outputs[n]?.sha256))return null;
   if(r.shared_copies?.length!==1||r.shared_copies[0].from!=='Robust'||r.shared_copies[0].to!=='Accurate'||r.shared_copies[0].sha256!==f.shared_sha256||models.some((l,i)=>r.calls[i].input_model_sha256!==r.inputs[`inputFold/${l}/pot.mtp`]||r.calls[i].output_sha256!==owned(outputs[1+i])))return null;
   return value;
  }
  if(evaluateAction(a)){
   const e:MagusSharedMtp['evaluation']=r.evaluation,b=run.bound_invocation;
   if(!e)return null;
   const value:MagusSharedMtp={action:a,dataset_frames:r.dataset_frames,calls:r.calls,report:'mtp-shared.json',evaluation:e};
   if(!valid(value)||!b?.owner?.activation_id||b.owner.kind!=='magus-job'||b.owner.activation_id!==b.version?.activation_id||run.command?.[1]!==b.version?.tool_executable||e.frames!==r.frames||e.source_sha256!==r.inputs['structures.traj']||r.shared_copies?.length!==0||['dataset_update','selection','comparison','predictions'].some(k=>k in r))return null;
   if(e.cfg_sha256!==owned('evaluation-labels.cfg')||e.cfg_sha256!==r.outputs['evaluation-labels.cfg']?.sha256||Object.keys(r.outputs).length!==e.levels.length+1)return null;
   for(const l of e.levels){const name=`errors-${l.stage.toLowerCase()}.txt`;if(l.model_sha256!==r.inputs[`inputFold/${l.stage}/pot.mtp`]||l.stdout_sha256!==owned(name)||l.stdout_sha256!==r.outputs[name]?.sha256)return null;}
   return value;
  }
  const fit=levels.fit.includes(a),selecting=selectionAction(a),updating=updateAction(a),selected=selectionAction(a)||updateAction(a)?[]:levels.predictions[a],outputs=[...(updating?['updated-train.cfg','added-labels.cfg']:[selecting?'mtp-selection.zip':'out.traj']),...(fit?['fitted-robust.mtp','fitted-accurate.mtp']:[]),...(selected.length===2?['robust-predictions.traj']:[])];
  const value:MagusSharedMtp={action:a,dataset_frames:r.dataset_frames,calls:r.calls,report:'mtp-shared.json',...(r.dataset_update?{dataset_update:r.dataset_update}:{}),...(r.selection?{selection:r.selection}:{}),...(r.comparison?{comparison:r.comparison}:{})};
  if(!valid(value)||outputs.some(n=>!owned(n)||owned(n)!==r.outputs[n]?.sha256)||selected.some((s,i)=>r.calls[r.calls.length-selected.length+i].input_model_sha256!==(fit?owned(`fitted-${s.toLowerCase()}.mtp`):r.inputs[`inputFold/${s}/pot.mtp`])))return null;
  const trainingSha=updating?owned('updated-train.cfg'):r.inputs['shared-train.cfg'];
   if(updating){const u=r.dataset_update;if(u.added_frames!==r.frames||u.previous_sha256!==r.inputs['shared-train.cfg']||u.source_sha256!==r.inputs['structures.traj']||u.merged_sha256!==trainingSha||u.added_sha256!==owned('added-labels.cfg')||(!fit&&r.shared_copies?.length!==0)||'predictions' in r)return null;}
   if(fit&&(['Robust','Accurate'].some((s,i)=>r.calls[i].output_sha256!==owned(`fitted-${s.toLowerCase()}.mtp`)||r.calls[i].input_model_sha256!==r.inputs[`inputFold/${s}/pot.mtp`])||r.shared_copies?.length!==1||r.shared_copies[0].from!=='Robust'||r.shared_copies[0].to!=='Accurate'||r.shared_copies[0].sha256!==trainingSha||r.calls[0].data_sha256!==trainingSha))return null;
  if(selecting){const c=r.calls.at(-1),s=r.selection;if(s.candidate_count!==r.frames||s.source_sha256!==r.inputs['structures.traj']||s.archive_sha256!==owned('mtp-selection.zip')||c.train_sha256!==r.inputs['shared-train.cfg']||c.input_model_sha256!==(fit?owned('fitted-robust.mtp'):r.inputs['inputFold/Robust/pot.mtp'])||'predictions' in r)return null;}
   if(selected.length===2&&(r.comparison.frames.length!==r.frames||r.comparison.source_sha256!==r.inputs['structures.traj']||r.comparison.robust_sha256!==owned('robust-predictions.traj')||r.comparison.accurate_sha256!==owned('out.traj')))return null;
  return value;
 }catch{return null;}
}

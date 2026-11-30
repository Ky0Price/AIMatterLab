import {useEffect,useRef,useState} from 'react';
import type {AimlabSourceInspection,AimlabSourceSummary,MagusEnvironmentReceipt} from '../../../contracts/dto/tools';
import {aimlabSources} from '../../api/tools';
import externalContract from '../../../contracts/tools/magus-external-programs.json';
import {t} from '../../ui/i18n';

export default function AimlabSourcesPanel(){
 const [records,setRecords]=useState<AimlabSourceSummary[]>([]),[candidate,setCandidate]=useState<AimlabSourceInspection|null>(null);
 const [digest,setDigest]=useState(''),[name,setName]=useState('MAGUS · WSL'),[python,setPython]=useState('');
 const [receipt,setReceipt]=useState<Exclude<MagusEnvironmentReceipt,{status:'cancelled'}>|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [vasp,setVasp]=useState(''),[paw,setPaw]=useState(''),[trainer,setTrainer]=useState(''),[pw,setPw]=useState(''),[lmp,setLmp]=useState(''),[dftb,setDftb]=useState('');
 const [programs,setPrograms]=useState<Record<string,string>>({});
 const mounted=useRef(false),operation=useRef(false);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 async function action(work:()=>Promise<void>){
  if(operation.current)return;operation.current=true;setBusy(true);setError('');
  try{await work();}catch(e){if(mounted.current)setError(e instanceof Error?e.message:String(e));}
  finally{operation.current=false;if(mounted.current)setBusy(false);}
 }
 async function refresh(){const values=await aimlabSources.list();if(mounted.current)setRecords(values);}
 const registered=records.find(item=>item.tool_id===candidate?.id);
 const versions=records.find(item=>item.tool_id==='magus')?.versions||[];
 function choose(){void action(async()=>{
  const result=await aimlabSources.choose();if(!result.source_root||!mounted.current)return;
  const checked=await aimlabSources.inspect(result.source_root);
  if(!mounted.current)return;
  setCandidate(checked);await refresh();
 });}
 function save(){if(!candidate)return;const checked=candidate;void action(async()=>{
  const value={source_root:checked.source_repo_root,commit:checked.source_commit,expected_declaration_sha256:checked.declaration_sha256};
  const stored=registered?await aimlabSources.update({...value,tool_id:checked.id,expected_revision:registered.revision}):await aimlabSources.register(value);
  if(stored.version.declaration_sha256!==checked.declaration_sha256)throw Error(t('登记版本与已检查的声明不符。'));
  if(!mounted.current)return;
  setCandidate(null);if(stored.tool_id==='magus'){setDigest(stored.version.declaration_sha256);setReceipt(null);}await refresh();
 });}
 function configure(){if(!versions.includes(digest))return;void action(async()=>{
  setReceipt(null);
  const value=await aimlabSources.configureMagus({declaration_sha256:digest,name,python,...(Object.keys(programs).length?{programs}:{}),...(dftb?{dftb}:{}),...(lmp?{lmp}:{}),...(pw?{pw}:{}),...(trainer?{trainer}:{}),...(vasp||paw?{vasp:{executable:vasp,potentials:paw}}:{})});
  if(!mounted.current||value.status==='cancelled')return;
  if(value.declaration_sha256!==digest)throw Error(t('所选 MAGUS 版本已变化，请重新核验。'));
  setReceipt(value);
 });}
 return <details className="card tool-packages-panel" data-testid="aimlab-sources-panel">
  <summary>{t('内部源码声明与 MAGUS 环境')}</summary>
  <p>{t('选择含内部声明的已提交 Git 仓库。登记固定提交，不复制源码、不安装软件。')}</p>
  <div className="button-row"><button className="button" data-testid="aimlab-source-choose" disabled={busy} onClick={choose}>{t('选择并检查源码')}</button><button className="button" disabled={busy} onClick={()=>void action(refresh)}>{t('读取已登记源码')}</button></div>
  {busy&&<p role="status">{t('处理中…')}</p>}{error&&<p role="alert">{error}</p>}
  {candidate&&<div data-testid="aimlab-source-candidate"><h3>{candidate.name}</h3><p>{t('声明检查通过；软件安装与功能测试未执行。')}</p><p><code>{candidate.source_commit}</code></p><p>{candidate.function_count} {t('项功能')} · {candidate.test_case_count} {t('项用例')}</p>{candidate.worktree_dirty&&<p>{t('工作树有修改；运行环境必须使用干净的候选提交。')}</p>}<button className="button primary" data-testid="aimlab-source-register" disabled={busy||registered?.declaration_sha256===candidate.declaration_sha256} onClick={save}>{t(registered?'更新已登记源码':'登记此源码')}</button></div>}
  {records.length>0&&<ul>{records.map(item=><li key={item.tool_id}>{item.name} · <code>{item.source_commit.slice(0,12)}</code> · {t('声明已登记')}</li>)}</ul>}
  {versions.length>0&&<div data-testid="magus-runtime-setup"><h3>{t('核验已有 MAGUS 本地环境')}</h3><p>{t('先按 MAGUS 上游指南完成独立安装。选择同一 Linux 工作树的固定版本及其虚拟环境。核验不会安装、授权项目或提交作业。')}</p>
   <label>{t('MAGUS 声明版本')}<select aria-label={t('MAGUS 声明版本')} value={digest} disabled={busy} onChange={e=>{setDigest(e.target.value);setReceipt(null);}}><option value="">{t('明确选择版本')}</option>{versions.map(version=><option key={version} value={version}>{version.slice(0,12)}</option>)}</select></label>
   <label>{t('环境名称')}<input aria-label={t('环境名称')} value={name} disabled={busy} maxLength={120} onChange={e=>{setName(e.target.value);setReceipt(null);}}/></label>
   <label>{t('MAGUS Python 绝对路径')}<input aria-label={t('MAGUS Python 绝对路径')} placeholder="/home/user/venv/bin/python" maxLength={4096} value={python} disabled={busy} onChange={e=>{setPython(e.target.value);setReceipt(null);}}/></label>
   <details><summary>{t('外部计算与训练程序（按需登记）')}</summary><p>{t('登记程序会记录文件哈希；只有已接入的计算器才能使用它。')}</p>{externalContract.programs.map(key=><label key={key}>{key}<input value={programs[key]||''} disabled={busy} maxLength={4096} placeholder={'/…/bin/'+key} onChange={e=>{const next={...programs};if(e.target.value)next[key]=e.target.value;else delete next[key];setPrograms(next);setReceipt(null);}}/></label>)}</details>
   <label>{t('NEP 训练程序（选填）')}<input value={trainer} disabled={busy} placeholder="/…/nep" onChange={e=>{setTrainer(e.currentTarget.value);setReceipt(null);}}/></label>
    <label>DFTB+<input value={dftb} disabled={busy} placeholder="/…/bin/dftb+" onChange={e=>{setDftb(e.currentTarget.value);setReceipt(null);}}/></label>
    <label>LAMMPS · lmp<input value={lmp} disabled={busy} placeholder="/…/bin/lmp" onChange={e=>{setLmp(e.currentTarget.value);setReceipt(null);}}/></label>
    <label>Quantum ESPRESSO · pw.x<input value={pw} disabled={busy} placeholder="/…/bin/pw.x" onChange={e=>{setPw(e.currentTarget.value);setReceipt(null);}}/></label>
    <details><summary>VASP · DFT</summary><label>VASP executable<input value={vasp} disabled={busy} placeholder="/…/vasp_std" onChange={e=>{setVasp(e.currentTarget.value);setReceipt(null);}}/></label><label>VASP_PP_PATH<input value={paw} disabled={busy} onChange={e=>{setPaw(e.currentTarget.value);setReceipt(null);}}/></label></details>
   <button className="button primary" data-testid="magus-environment-verify" disabled={busy||!versions.includes(digest)||!name.trim()||!python.startsWith('/')||!!dftb&&!dftb.startsWith('/')||!!lmp&&!lmp.startsWith('/')||!!pw&&!pw.startsWith('/')||!!trainer&&!trainer.startsWith('/')||!!(vasp||paw)&&!(vasp.startsWith('/')&&paw.startsWith('/'))} onClick={configure}>{t('核验并登记已有环境')}</button>
   {receipt&&<div role="status" data-testid="magus-runtime-receipt"><p>{t('运行环境观察')}: {receipt.status} · {t('功能测试')}: {receipt.tests}</p><p>{receipt.name} · <code>{receipt.environment_id}</code></p><p>{t('接下来在计算项目中显式授权这个环境和需要的 MAGUS 功能。')}</p></div>}
  </div>}
 </details>;
}
